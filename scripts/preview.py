"""Build the current checkout and open a phone-sized, local-only kitchen."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import time
from urllib.error import URLError
from urllib.request import urlopen
import webbrowser

ROOT = Path(__file__).resolve().parents[1]
LOCAL = ROOT / ".local"

def same_app(port, digests):
    try:
        with urlopen(f"http://127.0.0.1:{port}/api/health", timeout=1) as health:
            if json.load(health).get("protocol") != 2:
                return False
        for name, expected in digests.items():
            with urlopen(f"http://127.0.0.1:{port}/{name}", timeout=1) as response:
                if hashlib.sha256(response.read(8 * 1024 * 1024)).digest() != expected:
                    return False
        return True
    except (OSError, ValueError, URLError):
        return False

def launch():
    args = argparse.ArgumentParser()
    args.add_argument("--no-open", action="store_true")
    options = args.parse_args()
    node = shutil.which("node")
    npm = shutil.which("npm.cmd" if os.name == "nt" else "npm")
    if not node or not npm or int(subprocess.check_output([node, "-p", "process.versions.node.split('.')[0]"], text=True)) < 24:
        raise SystemExit("Node.js 24 or newer and npm are required.")
    if not (ROOT / "node_modules/@vue/compiler-dom/package.json").exists() or not (ROOT / "node_modules/esbuild/package.json").exists():
        subprocess.run([npm, "ci"], cwd=ROOT, check=True)
    subprocess.run([npm, "run", "build"], cwd=ROOT, check=True)
    digests = {name: hashlib.sha256((ROOT / "dist" / name).read_bytes()).digest()
               for name in ("preview.html", "app.js")}
    LOCAL.mkdir(exist_ok=True)
    for port in range(8765, 8776):
        if same_app(port, digests):
            break
        with socket.socket() as probe:
            try:
                probe.bind(("127.0.0.1", port))
            except OSError:
                continue
        log_path = LOCAL / "launcher.log"
        with log_path.open("ab") as log:
            child = subprocess.Popen([node, "server/main.mjs"], cwd=ROOT, stdin=subprocess.DEVNULL,
                stdout=log, stderr=log, env={**os.environ, "HOST": "127.0.0.1", "PORT": str(port), "DATA_DIR": str(ROOT / ".var" / "preview-accounts")},
                creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0)
        for _ in range(60):
            if same_app(port, digests):
                break
            if child.poll() is not None:
                raise SystemExit(f"Preview failed to start. See {log_path}")
            time.sleep(0.15)
        else:
            child.terminate()
            raise SystemExit(f"Preview did not become ready. See {log_path}")
        break
    else:
        raise SystemExit("No available preview port in 8765-8775.")
    url = f"http://127.0.0.1:{port}/preview.html"
    print(url, flush=True)
    if not options.no_open:
        webbrowser.open(url)

if __name__ == "__main__":
    launch()
