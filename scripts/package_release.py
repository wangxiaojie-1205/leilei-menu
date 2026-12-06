"""Build matching APK, update manifest, static frontend and Node/SQLite service."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parents[1]
ARCHIVE = "leilei-menu.tar.gz"

def release_commit():
    paths = ["android", "client", "deployment", "domain", "public", "scripts", "server",
             "package.json", "package-lock.json", "publish.ps1"]
    if subprocess.check_output(["git", "status", "--porcelain", "--untracked-files=all", "--", *paths], cwd=ROOT):
        raise SystemExit("Commit the release inputs first. Run git status to see the pending changes.")
    return subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()

def build(preview, origin):
    npm = shutil.which("npm.cmd" if os.name == "nt" else "npm")
    if not npm:
        raise SystemExit("npm is required")
    source_commit = (subprocess.check_output(["git","rev-parse","HEAD"], cwd=ROOT, text=True).strip()
                     if preview else release_commit())
    subprocess.run([npm, "run", "build"], cwd=ROOT, check=True)
    cmd = [sys.executable, "scripts/build_android.py"]
    if preview and origin:
        cmd += ["--update-origin", origin]
    if not preview:
        if not origin:
            raise SystemExit("Set --update-origin to the public HTTPS origin for phone updates.")
        cmd += ["--release", "--update-origin", origin]
    subprocess.run(cmd, cwd=ROOT, check=True)
    kind = "preview" if preview else "release"
    output = ROOT / ".local" / kind
    manifest = json.loads((output / "release.json").read_text(encoding="utf8"))
    apk = output / "leilei-menu.apk"
    if hashlib.sha256(apk.read_bytes()).hexdigest() != manifest["sha256"]:
        raise ValueError("APK differs from release.json")
    tag = f"v{manifest['versionName']}-build{manifest['versionCode']}"
    result = output / tag
    result.mkdir(parents=True, exist_ok=True)
    files = {"scripts/init_admin.py": ROOT / "scripts/init_admin.py", "package.json": ROOT / "package.json", "dist/app.js": ROOT / "dist/app.js",
             "dist/download/index.html": ROOT / "deployment/download.html",
             "dist/leilei-menu.apk": apk, "dist/release.json": output / "release.json"}
    for folder, glob in (("server", "*.mjs"), ("domain", "*.js")):
        for path in (ROOT / folder).rglob(glob):
            files[path.relative_to(ROOT).as_posix()] = path
    for path in (ROOT / "public").rglob("*"):
        if path.is_file():
            name = path.relative_to(ROOT / "public").as_posix()
            files["dist/" + name] = ROOT / "dist" / name
    with tempfile.TemporaryDirectory(dir=result) as temp:
        stage = Path(temp)
        with tarfile.open(stage / ARCHIVE, "w:gz") as bundle:
            for name, source in sorted(files.items()):
                bundle.add(source, arcname=name, recursive=False)
        digest = hashlib.sha256((stage / ARCHIVE).read_bytes()).hexdigest()
        index = {"tag": tag, "kind": kind, "sourceCommit": source_commit, "bundleSha256": digest, **manifest}
        if not preview:
            if release_commit() != source_commit:
                raise SystemExit("The release source changed during the build.")
            index["updateOrigin"] = origin.rstrip("/")
        shutil.copyfile(apk, stage / apk.name)
        (stage / "bundle.json").write_text(json.dumps(index, indent=2) + "\n", encoding="utf8")
        for name in (ARCHIVE, apk.name, "bundle.json"):
            (stage / name).replace(result / name)
    print(f"{kind} {tag}: {result}", flush=True)

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--preview", action="store_true", help="use local preview signing and mark bundle as rehearsal")
    parser.add_argument("--update-origin")
    args = parser.parse_args()
    build(args.preview, args.update_origin)
