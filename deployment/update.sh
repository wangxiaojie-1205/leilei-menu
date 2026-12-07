#!/usr/bin/env bash
set -euo pipefail
tag=${1:-}
[[ $# == 1 && $tag =~ ^v[0-9]+\.[0-9]+\.[0-9]+-build[1-9][0-9]*$ ]] || { echo 'Usage: update.sh vX.Y.Z-buildN' >&2; exit 2; }
[[ $EUID == 0 ]] || { echo 'Run with sudo' >&2; exit 1; }
root=/opt/leilei-menu
repo=https://api.github.com/repos/wangxiaojie-1205/leilei-menu
install -d "$root/releases/$tag"
exec 8>"$root/update.lock"
flock -x 8
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
if [[ -f /etc/leilei-menu/github.env ]]; then set -a; source /etc/leilei-menu/github.env; set +a; fi
headers=()
if [[ -n ${GH_TOKEN:-} ]]; then headers=(-H "Authorization: Bearer $GH_TOKEN"); fi
get(){ curl -fsSL --retry 3 "${headers[@]}" "$@"; }
echo "CHECK $tag"
docker compose version >/dev/null
get "$repo/commits/$tag" -o "$tmp/commit"
get "$repo/releases/tags/$tag" -o "$tmp/release"
asset=$(python3 - "$tmp/release" "$tag" <<'PY'
import json,sys
r=json.load(open(sys.argv[1]))
if r['draft'] or r['prerelease'] or r['tag_name']!=sys.argv[2]: sys.exit('Invalid release')
print(next(int(a['id']) for a in r['assets'] if a['name']=='bundle.json'))
PY
)
get -H 'Accept: application/octet-stream' "$repo/releases/assets/$asset" -o "$tmp/index"
values=$(python3 - "$tmp" "$tag" <<'PY'
import json,re,sys
from pathlib import Path
p=Path(sys.argv[1])
m=json.loads((p/'index').read_bytes())
commit=json.loads((p/'commit').read_bytes())['sha']
if (m['kind']!='release' or m['tag']!=sys.argv[2] or m['sourceCommit']!=commit
    or not re.fullmatch('[0-9a-f]{40}',commit)
    or not all(re.fullmatch('[0-9a-f]{64}',m[k]) for k in ('sha256','bundleSha256'))):
    sys.exit('Release metadata mismatch')
print(commit,m['sha256'],m['bundleSha256'])
PY
)
read -r commit sha bundle <<< "$values"
dir="$root/releases/$tag"
for f in deploy.sh compose.yaml; do
    get -H 'Accept: application/vnd.github.raw+json' "$repo/contents/deployment/$f?ref=$commit" -o "$tmp/$f"
done
bash -n "$tmp/deploy.sh"
docker compose -f "$tmp/compose.yaml" config -q
for f in deploy.sh compose.yaml; do install -m644 "$tmp/$f" "$dir/.$f.new"; mv -f "$dir/.$f.new" "$dir/$f"; done
echo "APPLY $tag"
bash "$dir/deploy.sh" "$tag" "$commit" "$sha" "$bundle"
curl -fsS --max-time 10 http://127.0.0.1:8765/api/health | python3 -c "import json,sys; sys.exit(0 if json.load(sys.stdin).get('protocol')==2 else 1)"
echo "VERIFY PASSED $tag"
