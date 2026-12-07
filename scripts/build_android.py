"""Package the bundled interface with the Android SDK. Run npm run build first."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import xml.etree.ElementTree as ET
import zipfile
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument("--release", action="store_true")
parser.add_argument("--update-origin", default="", help="fixed HTTPS origin for app updates, including local kitchen mode")
args = parser.parse_args()
origin = args.update_origin.rstrip("/")
if origin:
    parsed = urlsplit(origin)
    if (parsed.scheme != "https" or not parsed.hostname or parsed.username is not None
            or origin != "https://" + parsed.netloc or not parsed.netloc.isascii()
            or any(c.isspace() or c in '\\"' for c in origin)):
        parser.error("--update-origin requires an HTTPS origin without credentials, path or query")
sdk = Path(os.environ.get("ANDROID_HOME") or os.environ["ANDROID_SDK_ROOT"])
jdk = Path(os.environ["JAVA_HOME"])
tools = sdk / "build-tools" / "36.0.0"
android = sdk / "platforms/android-36/android.jar"
suffix = ".exe" if os.name == "nt" else ""
def java(name):
    return str(jdk / "bin" / (name + suffix))
def tool(name):
    return str(tools / (name + suffix))
def run(*cmd):
    subprocess.run([str(arg) for arg in cmd], check=True, cwd=ROOT)

if not (ROOT / "dist/app.js").is_file():
    raise SystemExit("Build the interface first with npm run build.")
out = ROOT / ".local" / ("release" if args.release else "preview")
out.mkdir(parents=True, exist_ok=True)
if args.release:
    key = Path(os.environ["ANDROID_KEYSTORE"]).resolve()
    alias = os.environ["ANDROID_KEY_ALIAS"]
    password_var = "ANDROID_STORE_PASSWORD"
else:
    key = ROOT / ".local/preview.jks"
    alias = "preview"
    password_var = "LEILEI_DEBUG_PASSWORD"
    os.environ[password_var] = "android"
    if not key.exists():
        run(java("keytool"), "-genkeypair", "-alias", alias, "-keyalg", "RSA", "-keysize", "3072",
            "-validity", "3650", "-keystore", key, "-storepass:env", password_var,
            "-keypass:env", password_var, "-dname", "CN=Leilei Local Preview")

manifest = ROOT / "android/AndroidManifest.xml"
with tempfile.TemporaryDirectory(prefix="kitchen-apk-") as tmp:
    build = Path(tmp)
    classes = build / "classes"
    classes.mkdir()
    res = build / "res/drawable-nodpi"
    res.mkdir(parents=True)
    shutil.copyfile(ROOT / "public/images/tabbar/home-active.png", res / "kitchen.png")
    packed_manifest = manifest
    if not args.release:
        # The USB preview port is reachable only through the phone's own loopback interface.
        tree = ET.parse(manifest)
        xml_dir = res.parent / "xml"
        xml_dir.mkdir()
        trust=""
        if origin=="https://localhost:9443":
            raw=res.parent/"raw"
            raw.mkdir()
            shutil.copyfile(ROOT/".local/update-lab/cert.pem",raw/"update_lab.pem")
            trust='<domain-config><domain>localhost</domain><trust-anchors><certificates src="@raw/update_lab"/></trust-anchors></domain-config>'
        (xml_dir / "preview_network.xml").write_text(
            '<network-security-config><base-config cleartextTrafficPermitted="false"/>'
            '<domain-config cleartextTrafficPermitted="true"><domain>127.0.0.1</domain></domain-config>'
            + trust + '</network-security-config>', encoding="utf-8")
        tree.getroot().find("application").set("{http://schemas.android.com/apk/res/android}networkSecurityConfig", "@xml/preview_network")
        packed_manifest = build / "AndroidManifest.xml"
        tree.write(packed_manifest, encoding="utf-8", xml_declaration=True)
    config = build / "ReleaseConfig.java"
    config.write_text("package cn.leilei.kitchen; final class ReleaseConfig { static final String UPDATE_ORIGIN = "
                      + json.dumps(origin) + "; static final String USB_ORIGIN = "
                      + json.dumps("" if args.release else "http://127.0.0.1:8876") + "; }", encoding="utf-8")
    assets = build / "assets"
    for source in (ROOT / "public").rglob("*"):
        if source.is_file():
            relative = source.relative_to(ROOT / "public")
            target = assets / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / "dist" / relative, target)
    shutil.copyfile(ROOT / "dist/app.js", assets / "app.js")
    run(tool("aapt2"), "compile", "--dir", res.parent, "-o", build/"res.zip")
    run(tool("aapt2"), "link", "-o", build/"base.apk", "--manifest", packed_manifest, "-I", android,
        "-A", assets, build/"res.zip")
    run(java("javac"), "--release", "8", "-encoding", "UTF-8", "-classpath", android, "-d", classes,
        config, *sorted((ROOT/"android/src").rglob("*.java")))
    archive = build/"classes.jar"
    with zipfile.ZipFile(archive, "w") as jar:
        for f in classes.rglob("*.class"):
            jar.write(f, f.relative_to(classes).as_posix())
    run(java("java"), "-cp", tools/"lib/d8.jar", "com.android.tools.r8.D8", "--min-api", "28",
        "--lib", android, "--output", build, archive)
    with zipfile.ZipFile(build/"base.apk") as resources, zipfile.ZipFile(build/"merged.apk", "w", compression=zipfile.ZIP_DEFLATED) as apk:
        for entry in resources.infolist():
            apk.writestr(entry.filename, resources.read(entry), compress_type=entry.compress_type)
        apk.write(build/"classes.dex", "classes.dex")
    run(tool("zipalign"), "-f", "4", build/"merged.apk", build/"aligned.apk")
    apk = out / "leilei-menu.apk"
    run(java("java"), "-jar", tools/"lib/apksigner.jar", "sign", "--ks", key, "--ks-key-alias", alias,
        "--ks-pass", "env:"+password_var, "--key-pass", "env:"+("ANDROID_KEY_PASSWORD" if args.release else password_var),
        "--out", apk, build/"aligned.apk")
    run(java("java"), "-jar", tools/"lib/apksigner.jar", "verify", "--verbose", apk)
ns = "{http://schemas.android.com/apk/res/android}"
attrs = ET.parse(manifest).getroot().attrib
(out/"release.json").write_text(json.dumps({"versionCode":int(attrs[ns+"versionCode"]),
    "versionName":attrs[ns+"versionName"], "apk":"/leilei-menu.apk",
    "sha256":hashlib.sha256(apk.read_bytes()).hexdigest()}, indent=2), encoding="utf-8")
print(apk)
