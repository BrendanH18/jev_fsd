#!/bin/bash
# Temporary: before (c69d21fe, rebuilt by reversing this branch's patch) and after, one server each.
set -u
ROOT=/home/user/jev_fsd
OUT=/tmp/k2out; rm -rf "$OUT" /tmp/base; mkdir -p "$OUT"
rsync -a --exclude node_modules --exclude .venv --exclude .git "$ROOT"/ /tmp/base/
cd /tmp/base && git init -q && git apply -R --binary k2base.patch && rm -f k2base.patch k2cmp.mjs k2compare.sh || { echo "REVERSE PATCH FAILED"; exit 1; }
ln -s "$ROOT/node_modules" /tmp/base/node_modules
grep -c "_route_cache" /tmp/base/jev/routing.py; grep -c "_route_cache" "$ROOT/jev/routing.py"
PY="$ROOT/.venv/bin/python"
(cd /tmp/base && PYTHONHASHSEED=0 PORT=8411 JEV_FSD_QUIET=1 "$PY" server.py > "$OUT/base-server.log" 2>&1 &)
(cd "$ROOT" && PYTHONHASHSEED=0 PORT=8412 JEV_FSD_QUIET=1 "$PY" server.py > "$OUT/new-server.log" 2>&1 &)
for p in 8411 8412; do for i in $(seq 1 60); do curl -sf "http://127.0.0.1:$p/api/health" >/dev/null && break; sleep 1; done; done
run() { # tree port tag args...
  local tree=$1 port=$2 tag=$3; shift 3
  local t0=$(date +%s)
  (cd "$tree" && node --experimental-default-type=module "$@" --port "$port" > "$OUT/$tag.log" 2>&1; echo "$tag exit $? $(( $(date +%s) - t0 )) s" >> "$OUT/exits.txt")
}
for side in base new; do
  if [ $side = base ]; then T=/tmp/base; P=8411; else T=$ROOT; P=8412; fi
  run $T $P $side-bare scripts/bench_node.mjs --json "$OUT/$side-bare.json" --quiet &
  run $T $P $side-city scripts/bench_node.mjs --features city --json "$OUT/$side-city.json" --quiet &
done
wait
for side in base new; do
  if [ $side = base ]; then T=/tmp/base; P=8411; else T=$ROOT; P=8412; fi
  run $T $P $side-arena-rules scripts/arena_node.mjs --brain rules --set all --json "$OUT/$side-arena-rules.json" &
  run $T $P $side-arena-cautious scripts/arena_node.mjs --brain cautious --set all --json "$OUT/$side-arena-cautious.json" &
done
wait
cat "$OUT/exits.txt"
for f in bare city arena-rules arena-cautious; do node "$ROOT/k2cmp.mjs" "$OUT/base-$f.json" "$OUT/new-$f.json"; done
for f in bare city; do node -e "const r=JSON.parse(require('fs').readFileSync('$OUT/new-$f.json'));const s=r.summary||{};console.log('$f summary', JSON.stringify({passed:s.passed,total:s.total??s.count,failed:s.failed}))"; done
for f in arena-rules arena-cautious; do node -e "const r=JSON.parse(require('fs').readFileSync('$OUT/new-$f.json'));const d=r.drives||r.results||r;console.log('$f keys', Object.keys(r).join(','), Array.isArray(d)?d.length:'')"; done
grep -i "gzip\|error\|Traceback" "$OUT/new-server.log" | head
