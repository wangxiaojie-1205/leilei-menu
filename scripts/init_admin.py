"""Create the first administrator without putting a password in command history."""
import argparse
import getpass
import json
import os
from pathlib import Path
import subprocess

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument("--login", required=True)
parser.add_argument("--name", required=True)
parser.add_argument("--data-dir", default=os.environ.get("DATA_DIR", str(root / ".var" / "preview-accounts")))
args = parser.parse_args()
password = getpass.getpass("Password (8-128 characters): ")
if password != getpass.getpass("Confirm password: "):
    raise SystemExit("Passwords do not match.")
result = subprocess.run(["node", "server/init-admin.mjs"], cwd=root,
    env={**os.environ, "DATA_DIR": str(Path(args.data_dir).resolve())},
    input=json.dumps(dict(login=args.login, name=args.name, password=password)).encode("utf-8"))
raise SystemExit(result.returncode)
