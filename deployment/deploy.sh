#!/bin/bash
set -Eeuo pipefail
tag=$1; commit=$2; sha=$3; bundle=$4
root=/opt/leilei-menu
site=/srv/leilei-menu-app
rel=$root/releases/$tag
cd "$rel"
exec 9>"$root/deploy.lock"; flock -x 9
stage=$(mktemp -d "$rel/stage.XXXXXX")
trap 'rm -rf -- "$stage"' EXIT
curlargs=(-fsSL --retry 3)
auth=()
if [[ -n ${GH_TOKEN:-} ]]; then auth=(-H "Authorization: Bearer $GH_TOKEN"); fi
api=https://api.github.com/repos/wangxiaojie-1205/leilei-menu
curl "${curlargs[@]}" "${auth[@]}" "$api/releases/tags/$tag" > "$stage/release"
asset() {
    local url
    url=$(python3 -c 'import json,sys; r=json.load(open(sys.argv[1])); assert not r["draft"] and not r["prerelease"]; print(next(a["url"] for a in r["assets"] if a["name"]==sys.argv[2]))' "$stage/release" "$1")
    curl "${curlargs[@]}" "${auth[@]}" -H 'Accept: application/octet-stream' "$url" -o "$stage/$1"
}
asset bundle.json
asset leilei-menu.tar.gz
echo "$bundle  $stage/leilei-menu.tar.gz" | sha256sum -c -
python3 - "$stage" "$tag" "$commit" "$sha" <<'PY'
import json,sys
from pathlib import Path
d=Path(sys.argv[1]); m=json.loads((d/'bundle.json').read_bytes())
assert [m['tag'],m['sourceCommit'],m['sha256'],m['kind']]==[*sys.argv[2:],'release']
PY
mkdir "$stage/payload"; tar xzf "$stage/leilei-menu.tar.gz" -C "$stage/payload"
if [[ -d payload ]]; then diff -qr payload "$stage/payload"; else mv "$stage/payload" payload; fi
install -m644 "$stage/bundle.json" bundle.json
mkdir -p "$site" /var/lib/leilei-menu
apk="leilei-menu-${tag#v}.apk"
echo "$sha  payload/dist/leilei-menu.apk" | sha256sum -c -
if [[ -e "$site/$apk" ]]; then cmp "$site/$apk" payload/dist/leilei-menu.apk; else install -m644 payload/dist/leilei-menu.apk "$site/.$apk"; mv "$site/.$apk" "$site/$apk"; fi
mkdir -p "$site/releases/$tag"
out="$site/releases/$tag"
sed "s|/leilei-menu.apk|/app/$apk|g" payload/dist/download/index.html > "$out/index.tmp"
mv -f "$out/index.tmp" "$out/index.html"
python3 - "$apk" "$out/version.tmp" <<'PY'
import json,sys
m=json.load(open('payload/dist/release.json'))
m.update(apk='/app/'+sys.argv[1],version_name=m['versionName'],version_code=m['versionCode'])
json.dump(m,open(sys.argv[2],'w'))
PY
mv -f "$out/version.tmp" "$out/version.json"
compose(){ docker compose -p leilei-menu -f "$1/compose.yaml" "${@:2}"; }
oldsite=$(readlink "$site/current" || true)
prev=$(readlink -f "$root/current" || true)
legacy=0
if systemctl is-active --quiet leilei-menu.service; then legacy=1; fi
for u in leilei-menu-sync.timer leilei-menu-sync.service; do if systemctl cat "$u" >/dev/null 2>&1; then systemctl disable --now "$u"; fi; done
rollback(){
    trap - ERR
    if [[ -f "$prev/compose.yaml" ]]; then compose "$prev" up -d; else compose "$rel" down; if ((legacy)); then systemctl enable --now leilei-menu.service; fi; fi
    if [[ -n "$oldsite" ]]; then ln -sfn "$oldsite" "$site/.restore"; mv -Tf "$site/.restore" "$site/current"; else unlink "$site/current" 2>/dev/null || true; fi
    exit 1
}
trap rollback ERR
if ((legacy)); then systemctl disable --now leilei-menu.service; fi
compose "$rel" up -d
for i in {1..30}; do if curl -fsS http://127.0.0.1:8765/release.json | cmp -s - payload/dist/release.json; then break; fi; sleep 1; done
curl -fsS http://127.0.0.1:8765/release.json | cmp -s - payload/dist/release.json
for f in version.json index.html; do ln -sfn "current/$f" "$site/$f"; done
ln -sfn "releases/$tag" "$site/.next"; mv -Tf "$site/.next" "$site/current"
origin=$(python3 -c "import json;print(json.load(open('bundle.json'))['updateOrigin'])")
curl -fsS "$origin/app/version.json" | cmp -s - "$out/version.json"
curl -fsS "$origin/app/" | cmp -s - "$out/index.html"
test "$(curl -fsS "$origin/app/$apk" | sha256sum | cut -d' ' -f1)" = "$sha"
ln -sfn "$rel" "$root/.next"; mv -Tf "$root/.next" "$root/current"
echo "Verified $tag: $origin/app/"
