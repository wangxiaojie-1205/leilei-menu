"""Publish the signed bundle for HEAD. The Windows release entry point is publish.ps1."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile

from package_release import ARCHIVE, ROOT, release_commit

REPO = "wangxiaojie-1205/leilei-menu"
GH_REPO = "github.com/" + REPO
TAG = re.compile(r"v[0-9]+\.[0-9]+\.[0-9]+-build([1-9][0-9]*)")
APK = "leilei-menu.apk"
ASSETS = ("bundle.json", ARCHIVE, APK)


def run(*args):
    return subprocess.check_output(args, cwd=ROOT, encoding="utf-8").strip()


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def check_origin():
    allowed = {"https://github.com/" + REPO, "git@github.com:" + REPO, "ssh://git@github.com/" + REPO}
    for flags in ([], ["--push"]):
        urls = run("git", "remote", "get-url", *flags, "--all", "origin").splitlines()
        if not urls or any(url.removesuffix(".git") not in allowed for url in urls):
            raise SystemExit("Unexpected Git origin. Expected " + REPO)


def release_state(tag, commit):
    version = TAG.fullmatch(tag)
    if not version:
        raise SystemExit("Invalid Android release tag: " + tag)
    # A successful empty list means no release. Authentication/network failures propagate.
    rows = run("gh", "api", "--hostname", "github.com", "--paginate", f"repos/{REPO}/releases?per_page=100",
               "--jq", ".[] | {tag: .tag_name, draft, prerelease, target: .target_commitish,"
                       " assets: [.assets[].name]} | @json")
    releases = [json.loads(line) for line in rows.splitlines()]
    current = next((r for r in releases if r["tag"] == tag), None)
    ref = "refs/tags/" + tag
    refs = {}
    for line in run("git", "ls-remote", "--tags", "origin", ref, ref + "^{}").splitlines():
        oid, name = line.split()
        refs[name] = oid
    target = refs.get(ref + "^{}", refs.get(ref))
    if target and target != commit:
        raise SystemExit(f"Tag {tag} already points to a different commit.")
    if current:
        if current["prerelease"] or (current["draft"] and current["target"] != commit):
            raise SystemExit(f"Release {tag} has a different channel or source.")
        if not current["draft"]:
            if target != commit:
                raise SystemExit(f"Published tag {tag} does not resolve to HEAD.")
            return current
    for other in releases:
        previous = TAG.fullmatch(other["tag"])
        if previous and not other["draft"] and not other["prerelease"] and int(previous[1]) >= int(version[1]):
            raise SystemExit("Increase Android versionCode above the published build " + other["tag"])
    return current


def download(tag, folder, names=ASSETS):
    patterns = [arg for name in names for arg in ("--pattern", name)]
    run("gh", "release", "download", tag, "--repo", GH_REPO, "--dir", str(folder), *patterns)


def verify_bundle(folder, tag, commit, apk):
    index = json.loads((folder / "bundle.json").read_text(encoding="utf-8"))
    if index["kind"] != "release" or index["sourceCommit"] != commit or index["tag"] != tag:
        raise SystemExit("Expected a production bundle for the current commit and version.")
    if sha(apk) != index["sha256"]:
        raise SystemExit("Standalone APK differs from bundle.json.")
    # Use the very same archive, manifest and embedded APK checks that run on the VPS.
    run(sys.executable, "-B", "deployment/sync_release.py", "--verify", str(folder))
    return index


def published_index(tag, commit):
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        download(tag, folder)
        return verify_bundle(folder, tag, commit, folder / APK)


def compare_assets(tag, files):
    with tempfile.TemporaryDirectory() as tmp:
        download(tag, tmp, [file.name for file in files])
        for file in files:
            if sha(Path(tmp) / file.name) != sha(file):
                raise SystemExit(f"Draft asset differs: {file.name}. Use the matching build for this draft.")


def publish(folder, tag, commit, current):
    if current and not current["draft"]:
        return published_index(tag, commit)
    apk = folder / APK
    if not apk.exists():  # Bundles produced before versioned APK copies were introduced.
        apk = folder.parent / APK
    index = verify_bundle(folder, tag, commit, apk)
    files = [folder / "bundle.json", folder / ARCHIVE, apk]
    existing = current["assets"] if current else []
    present = [file for file in files if file.name in existing]
    missing = [str(file) for file in files if file.name not in existing]
    if present and missing:
        compare_assets(tag, present)
    run("git", "push", "origin", commit + ":refs/heads/main")
    if not current:
        run("gh", "release", "create", tag, "--repo", GH_REPO, "--target", commit, "--draft",
            "--title", tag, "--notes", "蕾蕾菜单 Android 与共享厨房服务")
    if missing:
        run("gh", "release", "upload", tag, "--repo", GH_REPO, *missing)
    compare_assets(tag, files)
    current = release_state(tag, commit)
    if not current:
        raise SystemExit("The verified draft disappeared.")
    if current["draft"]:
        run("gh", "release", "edit", tag, "--repo", GH_REPO, "--draft=false", "--latest")
        current = release_state(tag, commit)
        if not current or current["draft"]:
            raise SystemExit("GitHub did not report the verified release as published.")
    return index


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--inspect", metavar="TAG", help="read verified publication state as JSON")
    mode.add_argument("folder", nargs="?", type=Path)
    parser.add_argument("--json", action="store_true", help="return the verified published index")
    args = parser.parse_args()
    commit = release_commit()
    check_origin()
    if args.inspect:
        tag = args.inspect
    else:
        folder = args.folder.resolve()
        tag = json.loads((folder / "bundle.json").read_text(encoding="utf-8"))["tag"]
    current = release_state(tag, commit)
    if args.inspect:
        index = published_index(tag, commit) if current and not current["draft"] else None
        print(json.dumps({"commit": commit, "published": index}))
    else:
        index = publish(folder, tag, commit, current)
        print(json.dumps(index) if args.json else f"https://github.com/{REPO}/releases/tag/{tag}")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, subprocess.CalledProcessError) as exc:
        sys.exit(f"Release failed: {exc}")
