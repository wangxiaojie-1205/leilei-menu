"""Install a published Release in /opt/leilei-menu; data stays in /var/lib/leilei-menu."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tarfile
import tempfile
import time
from urllib.request import urlopen

REPO = "github.com/wangxiaojie-1205/leilei-menu"
ROOT = Path("/opt/leilei-menu")
TAG = re.compile(r"v\d+\.\d+\.\d+-build[1-9]\d*")
ARCHIVE = "leilei-menu.tar.gz"

def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()

def read(path):
    return json.loads(path.read_text(encoding="utf8"))

def unpack(source, stage, tag, kind):
    index = read(source / "bundle.json")
    if not TAG.fullmatch(tag) or index["kind"] != kind or index["tag"] != tag:
        raise ValueError("Unexpected release identity")
    archive = source / ARCHIVE
    if archive.stat().st_size > 192 << 20 or digest(archive) != index["bundleSha256"]:
        raise ValueError("Bundle digest or size mismatch")
    seen = set()
    total = 0
    with tarfile.open(archive, "r:gz") as tar:
        for member in tar:
            name = member.name
            parts = name.split("/")
            valid = name in {"package.json","scripts/init_admin.py"} or (parts[0] in {"domain","server","dist"} and len(parts) > 1)
            if (not valid or not member.isfile() or name in seen or
                any(not re.fullmatch(r"[a-zA-Z0-9_-][a-zA-Z0-9._-]*", p) for p in parts)):
                raise ValueError(f"Unexpected archive entry: {name}")
            total += member.size
            if len(seen) >= 5000 or total > 384 << 20:
                raise ValueError("Release exceeds size limit")
            seen.add(name)
            dest = stage / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            with tar.extractfile(member) as src, dest.open("xb") as dst:
                shutil.copyfileobj(src, dst)
    required = {"package.json","server/main.mjs","domain/engine.js","dist/app.js","dist/index.html",
                "dist/release.json","dist/download/index.html","dist/leilei-menu.apk"}
    if not required <= seen:
        raise ValueError("Incomplete release")
    release = read(stage / "dist/release.json")
    if (any(release[k] != index[k] for k in ("versionName","versionCode","apk","sha256")) or
        f"v{release['versionName']}-build{release['versionCode']}" != tag or
        release["apk"] != "/leilei-menu.apk" or digest(stage / "dist/leilei-menu.apk") != release["sha256"]):
        raise ValueError("APK or manifest mismatch")
    return release

def switch(current, target):
    temporary = current.with_name("next")
    temporary.unlink(missing_ok=True)
    temporary.symlink_to(target, target_is_directory=True)
    temporary.replace(current)

def wait_healthy(manifest):
    url = "http://127.0.0.1:" + os.getenv("PORT", "8765") + "/release.json"
    for _ in range(30):
        try:
            with urlopen(url, timeout=2) as response:
                if json.load(response) == manifest:
                    return
        except (OSError, ValueError):
            pass
        time.sleep(1)
    raise RuntimeError("The service did not serve the expected release.json")

def sync(requested_tag=None, expected_sha=None):
    import fcntl
    releases = ROOT / "releases"
    releases.mkdir(parents=True, exist_ok=True)
    with (ROOT / "sync.lock").open("w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        selection = [requested_tag] if requested_tag else []
        info = json.loads(subprocess.check_output(["gh", "release", "view", *selection, "--repo", REPO,
                                                  "--json", "tagName,isDraft,isPrerelease"], text=True))
        tag = info["tagName"]
        if info["isDraft"] or info["isPrerelease"] or (requested_tag and tag != requested_tag):
            raise ValueError("Expected a published production release")
        if not TAG.fullmatch(tag):
            raise ValueError("Unexpected GitHub release tag")
        current = ROOT / "current"
        previous = current.resolve(strict=True) if current.is_symlink() else None
        if previous:
            installed = read(previous / "dist/release.json")
            previous_code = installed["versionCode"]
            if int(tag.rsplit("build",1)[1]) <= previous_code:
                if requested_tag:
                    if (f"v{installed['versionName']}-build{previous_code}" != tag or
                            installed["sha256"] != expected_sha):
                        raise ValueError("An equal or newer build with a different identity is installed")
                    subprocess.run(["systemctl","start","leilei-menu.service"],check=True)
                    wait_healthy(installed)
                return
        with tempfile.TemporaryDirectory(dir=releases) as tmp:
            src = Path(tmp)
            subprocess.run(["gh","release","download",tag,"--repo",REPO,"--dir",tmp,
                            "--pattern",ARCHIVE,"--pattern","bundle.json"],check=True)
            stage = src / "app"
            stage.mkdir(mode=0o755)
            manifest = unpack(src,stage,tag,"release")
            if requested_tag and manifest["sha256"] != expected_sha:
                raise ValueError("Published APK digest differs from the deployment command")
            target = releases / (tag + "-" + digest(src / ARCHIVE)[:16])
            if not target.exists():
                stage.rename(target)
        switch(current,target)
        try:
            subprocess.run(["systemctl","restart","leilei-menu.service"],check=True)
            wait_healthy(manifest)
        except BaseException:
            if previous:
                switch(current,previous)
                subprocess.run(["systemctl","restart","leilei-menu.service"],check=True)
            else:
                subprocess.run(["systemctl","stop","leilei-menu.service"],check=True)
                current.unlink()
            raise

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--verify", type=Path, help="verify a local bundle without installing")
    mode.add_argument("--tag", help="install this exact published tag")
    parser.add_argument("--sha256", help="expected standalone APK digest for --tag")
    args = parser.parse_args()
    if (args.tag or args.sha256) and not (TAG.fullmatch(args.tag or "") and re.fullmatch("[0-9a-f]{64}", args.sha256 or "")):
        parser.error("provide both a valid --tag and its --sha256")
    if args.verify:
        index = read(args.verify / "bundle.json")
        with tempfile.TemporaryDirectory() as stage:
            print(unpack(args.verify,Path(stage),index["tag"],index["kind"]))
    else:
        sync(args.tag, args.sha256)
