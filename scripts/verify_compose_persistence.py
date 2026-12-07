#!/usr/bin/env python3
"""Isolated Compose rebuild audit for the released v0.2.3-build5 service."""
import hashlib
import json
import os
from pathlib import Path
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from urllib.request import Request, urlopen
from uuid import UUID, uuid4

RELEASE = Path("/opt/leilei-menu/releases/v0.2.3-build5")


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def check_host_files(data, photo, expected_sha):
    # build5 exposes /dish-images/<uuid>.jpg but stores pictures/<uuid>.
    photo_id = str(UUID(Path(photo).stem))
    require(photo == f"/dish-images/{photo_id}.jpg", "unexpected upload URL")
    db = data / "kitchen.sqlite"
    image = data / "pictures" / photo_id
    require(db.is_file(), f"missing database: {db}")
    require(image.is_file(), f"missing uploaded image: {image}")
    require(digest(image.read_bytes()) == expected_sha, f"host image digest mismatch: {image}")
    print("PASS host database and uploaded image", photo_id, flush=True)


class Api:
    def __init__(self, port):
        self.origin = f"http://127.0.0.1:{port}"

    def call(self, path, user=None, body=None):
        headers = {}
        if user:
            headers.update(Authorization="Bearer " + user["token"])
            headers["X-Kitchen-Id"] = user.get("kitchen", "")
        if isinstance(body, bytes):
            headers["Content-Type"] = "image/jpeg"
        elif body is not None:
            headers["Content-Type"] = "application/json"
            body = json.dumps(body).encode()
        with urlopen(Request(self.origin + path, data=body, headers=headers), timeout=8) as r:
            if path.startswith("/dish-images/"):
                return r.read()
            value = json.load(r)
        require(value.get("ok", True) if isinstance(value, dict) else True,
                f"{path} business action rejected")
        return value

    def login(self, login, password):
        user = self.call("/api/login", body=dict(login=login, password=password))
        user.update(self.call("/api/me", user))
        return user

    def wait(self):
        for _ in range(40):
            try:
                if self.call("/api/health").get("protocol") == 2:
                    return
            except OSError:
                pass
            time.sleep(1)
        raise RuntimeError("isolated service did not become healthy")


def audit(api, password, jpeg, rebuild):
    admin = api.login("auditadmin", password)
    for login in ["membera", "memberb"]:
        api.call("/api/users", admin, dict(action="create", login=login, name=login, password=password))
    a, b = [api.login(name, password) for name in ["membera", "memberb"]]
    a.update(api.call("/api/pair", a, dict(action="join", invite=b["invite"], target=b["id"])))
    require(a["kitchen"] == b["kitchen"], "pair failed")
    menu = api.call("/api/dishes", a, dict(action="get"))["data"]
    dish = dict(menu[0]["dishes"][0], id="audit-dish", name="Audit dish")
    menu[0]["dishes"].append(dish)
    api.call("/api/dishes", a, dict(action="save", categories=menu))
    recipe = api.call("/api/recipes", b, dict(action="save", dish=dish["id"], name="Audit recipe", steps=["Mix", "Cook"]))["versions"][0]
    photo = api.call("/api/images", b, jpeg)["fileID"]
    line = dict(id="audit-line", dishId=dish["id"], name=dish["name"], quantity=1, recipeId=recipe["id"])
    for _ in range(2):
        api.call("/api/cart", a, dict(action="add", item=line))

    def order(expected):
        return api.call("/api/orders", a, dict(action="create", order=dict(id=uuid4().hex, items=[dict(line, expectedQuantity=expected)])))["data"]

    first = order(2)
    for step, actor in enumerate([b, b, a]):
        api.call("/api/orders", actor, dict(action="advance", orderId=first["id"], expectedStatus=step))

    def snapshot():
        return dict(
            members=[api.call("/api/me", u) for u in (a,b)],
            menu=api.call("/api/dishes", b, dict(action="get"))["data"],
            recipe=api.call("/api/recipes", a, dict(action="get", dish=dish["id"])),
            cart=api.call("/api/cart", a, dict(action="get"))["data"],
            orders=api.call("/api/orders", b, dict(action="list"))["data"],
            picture=digest(api.call(photo, a)),
        )

    before = snapshot()
    require([m["partner"]["id"] for m in before["members"]] == [b["id"],a["id"]], "partner mismatch")
    require(any(d["id"] == dish["id"] for c in before["menu"] for d in c["dishes"]), "dish missing")
    require(before["recipe"]["versions"] == [recipe], "recipe mismatch")
    require(len(before["cart"]) == 1 and before["cart"][0]["quantity"] == 1, "invalid cart fixture")
    require(len(before["orders"]) == 1 and before["orders"][0]["statusIndex"] == 3, "order incomplete")
    require(before["picture"] == digest(jpeg), "uploaded JPEG mismatch")
    print("kitchen", a["kitchen"], "order", first["id"], "number", first["number"], "photo", photo, "sha256", before["picture"], flush=True)
    rebuild(photo, before["picture"])
    api.wait()
    after = snapshot()
    for key in before:
        require(after[key] == before[key], f"changed after rebuild: {key}")
        print("PASS", key)
    second = order(1)
    require(int(second["number"]) == int(first["number"]) + 1, "order counter mismatch")
    require(api.login("membera", password)["kitchen"] == a["kitchen"], "fresh login failed")
    print("PASS next order", second["number"], "and fresh login")


def main():
    subprocess.run(["docker","compose","version"],check=True)
    subprocess.run(["docker","info","--format","{{.ServerVersion}}"],check=True)
    project = "leilei-audit-" + uuid4().hex
    password = secrets.token_urlsafe(24)
    with tempfile.TemporaryDirectory(prefix=project+"-", dir="/tmp") as name:
        work = Path(name)
        data = work / "data"
        data.mkdir()
        payload = work / "payload"
        shutil.copytree(RELEASE / "payload", payload)
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        require(port != 8765, "reserved port selected")
        config = (RELEASE / "compose.yaml").read_text()
        for old,new in [("/var/lib/leilei-menu:/data","./data:/data"),("127.0.0.1:8765:8765",f"127.0.0.1:{port}:8765"),
                        ("/etc/leilei-menu/kitchen.env","./audit.env")]:
            require(config.count(old) == 1, "unexpected Compose layout: "+old)
            config = config.replace(old,new)
        (work/"audit.env").touch()
        file = work/"compose.yaml"
        file.write_text(config)
        dc = ["docker","compose","--project-directory",name,"--env-file",str(work/"audit.env"),"-p",project,"-f",str(file)]
        def output(*cmd):
            return subprocess.check_output(cmd,text=True).strip()
        cfg = json.loads(output(*dc,"config","--format","json"))
        require(cfg["name"] == project and set(cfg["services"]) == {"kitchen"}, "unexpected project/services")
        k = cfg["services"]["kitchen"]
        mounts = {v["target"]:v["source"] for v in k["volumes"] if v["type"]=="bind"}
        expected = {"/app":str(payload),"/data":str(data)}
        require(mounts == expected and len(k["volumes"]) == 2, "unsafe mount")
        require(k["image"] == "node:24-bookworm-slim" and k["command"] == ["node","server/main.mjs"] and k["environment"]["DATA_DIR"] == "/data","unexpected entry point")
        ports=k["ports"]
        require(len(ports)==1 and ports[0]["host_ip"]=="127.0.0.1" and int(ports[0]["published"])==port and int(ports[0]["target"])==8765,"unsafe port")
        print("CONFIG", RELEASE/"compose.yaml", project, mounts, ports, flush=True)
        api = Api(port)
        def container():
            cid=output(*dc,"ps","-q","kitchen")
            obj=json.loads(output("docker","inspect",cid))[0]
            require(obj["Config"]["Labels"]["com.docker.compose.project"]==project,"container project mismatch")
            require({v["Destination"]:v["Source"] for v in obj["Mounts"]}==expected,"runtime mount mismatch")
            return obj["Id"]
        try:
            subprocess.run([*dc,"up","-d","kitchen"],check=True)
            api.wait()
            old=container()
            print("OLD",old,flush=True)
            subprocess.run([*dc,"exec","-T","kitchen","node","server/init-admin.mjs"],input=json.dumps(dict(login="auditadmin",name="Test admin",password=password)),text=True,check=True)
            def rebuild(photo, expected_sha):
                check_host_files(data, photo, expected_sha)
                subprocess.run([*dc,"up","-d","--force-recreate","--no-deps","kitchen"],check=True)
                new=container()
                require(new!=old,"container unchanged")
                print("NEW",new,"mounts unchanged",expected,flush=True)
            audit(api,password,(payload/"dist/images/dishes/mapo-tofu.jpg").read_bytes(),rebuild)
        finally:
            subprocess.run([*dc,"down"],check=True)
    print("PERSISTENCE VERIFY PASSED")


if __name__=="__main__":
    try:
        main()
    except Exception as error:
        sys.exit(f"PERSISTENCE VERIFY FAILED: {error}")
