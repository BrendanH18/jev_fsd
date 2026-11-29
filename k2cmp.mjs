// Temporary: compare two JSON reports, ignoring timing and provenance fields. Prints differing paths.
import fs from "node:fs";
import zlib from "node:zlib";
const read = (p) => JSON.parse((p.endsWith(".gz") ? zlib.gunzipSync(fs.readFileSync(p)) : fs.readFileSync(p)).toString());
const SKIP = /(^|_)(ms|time|timing|timings|elapsed|duration|wall|saved_at|started_at|finished_at|generated_at|host|commit|git|runtime|engine|node|platform|provenance|compute_ms|latency_ms|wall_ms|date)$|Ms$|^timings$|At$/i;
const diffs = [];
function walk(a, b, path) {
  if (diffs.length > 40) return;
  if (typeof a !== typeof b || Array.isArray(a) !== Array.isArray(b) || (a === null) !== (b === null)) { diffs.push(path + " type"); return; }
  if (a && typeof a === "object") {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) { if (SKIP.test(k)) continue; if (!(k in a) || !(k in b)) { diffs.push(path + "." + k + " missing"); continue; } walk(a[k], b[k], path + "." + k); }
    return;
  }
  if (a !== b) diffs.push(`${path}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
}
const [x, y] = process.argv.slice(2);
walk(read(x), read(y), "$");
const skipped = new Set();
(function collect(o) { if (o && typeof o === "object") for (const k of Object.keys(o)) { if (SKIP.test(k)) skipped.add(k); collect(o[k]); } })(read(x));
console.log(`${x} vs ${y}: ${diffs.length ? "DIFFER" : "MATCH"}; ignored keys: ${[...skipped].sort().join(",")}`);
for (const d of diffs) console.log("  " + d);
