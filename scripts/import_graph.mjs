// The repository's JavaScript import graph, read statically: which module imports which names
// from which file. It finds problems a browser only meets when it loads a page, and a Node check
// only when it reaches the line: an import of a file that is not there, of a name the target does
// not export, a default import from a module with no default export, the headless simulation
// reaching Three.js or the renderer, import cycles, exports nothing imports, modules nothing
// reaches, and the Node checks a change can affect.
//
//   node scripts/import_graph.mjs --check              # fail on broken imports or a layer break
//   node scripts/import_graph.mjs --cycles             # import cycles (report only)
//   node scripts/import_graph.mjs --unused             # exports no module imports (report only)
//   node scripts/import_graph.mjs --orphans            # modules nothing reaches (report only)
//   node scripts/import_graph.mjs --importers static/js/sim/vehicle.js
//   node scripts/import_graph.mjs --why scripts/test_replay.mjs --to static/js/sim/world.js
//   node scripts/import_graph.mjs --affected static/js/sim/vehicle.js,data/maps/x.json
//   node scripts/import_graph.mjs --since main         # the checks the branch's changes reach
//
// The reader masks comments, strings, template literals and regular expressions before it looks
// for `import` and `export`, so an example in a comment or a string is not an import. Dynamic
// imports count when their specifier is a literal; `view: () => import(...)` render modules are
// dynamic, so they never break the headless layer.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isMain, parseOptions, writeArtifact } from "./cli_tools.mjs";

export const REPO = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "..");

const USAGE = `Usage: node scripts/import_graph.mjs MODE [--json PATH] [--github]
Modes (choose one):
  --check            fail on unresolved imports, missing names or a headless layer break
  --cycles           list import cycles
  --unused           list exports that no module imports
  --orphans          list modules nothing reaches from a page, a test or a script
  --importers FILE   list the modules that import FILE, directly and through others
  --why FILE --to TARGET   print the shortest import chain from FILE to TARGET
  --affected LIST    the Node checks (scripts/test_*.mjs) a comma-separated list of changed files can affect
  --since REF        the same for the files changed since the merge base with REF (and uncommitted ones)
  --stats            module counts per directory and the most imported and importing modules
  --dot              a Graphviz digraph of the imports between directories (dot -Tsvg)
Options:
  --json PATH        also write the result as JSON (- for standard output)
  --github           print --check findings as GitHub Actions annotations
  -h, --help         show this help`;

// The modules Node runs without a browser: the simulation, the driving brain, the map, the agents,
// the benchmark runner and the arena evaluation. Nothing they import statically may need Three.js,
// the renderer or the page UI.
export const HEADLESS_ROOTS = [
  "static/js/sim/",
  "static/js/brain/",
  "static/js/map/",
  "static/js/agents/",
  "static/js/bench/runner.js",
  "static/js/bench/metrics.js",
  "static/js/bench/scenarios.js",
  "static/js/lab/evaluation.js",
  "static/js/lab/challenges.js",
  "static/js/lab/challenges/",
];
export const BROWSER_ONLY = ["static/js/render/", "static/js/ui/", "three"];

const SOURCE_DIRS = ["static/js", "static/tests", "scripts"];
const EXT = /\.(?:m?js)$/;

// Replace comments, string contents, template literal text and regular expression bodies with
// spaces (newlines kept, so offsets and line numbers survive). Each string or template literal
// without substitutions is returned with the offset of its opening quote.
export function mask(source) {
  const out = source.split("");
  const strings = new Map();
  const blank = (from, to) => {
    for (let k = from; k < to; k++) if (out[k] !== "\n") out[k] = " ";
  };
  let i = 0;
  let last = ""; // the last significant character outside comments and literals
  let lastWord = "";
  const n = source.length;
  const regexAllowed = () =>
    !last ||
    "(,=:[!&|?{};+-*%<>~^".includes(last) ||
    ["return", "typeof", "case", "do", "else", "in", "of", "new", "delete", "void", "throw", "yield", "await"].includes(
      lastWord,
    );
  const braceStack = []; // template literal nesting: true marks a `${` brace
  while (i < n) {
    const c = source[i];
    const d = source[i + 1];
    if (c === "/" && d === "/") {
      const end = source.indexOf("\n", i);
      const stop = end < 0 ? n : end;
      blank(i, stop);
      i = stop;
      continue;
    }
    if (c === "/" && d === "*") {
      const end = source.indexOf("*/", i + 2);
      const stop = end < 0 ? n : end + 2;
      blank(i, stop);
      i = stop;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      let value = "";
      while (j < n && source[j] !== c && source[j] !== "\n") {
        if (source[j] === "\\") {
          value += source[j + 1] ?? "";
          j += 2;
        } else value += source[j++];
      }
      strings.set(i, value);
      blank(i + 1, j);
      i = j + 1;
      last = c;
      lastWord = "";
      continue;
    }
    if (c === "`" || (c === "}" && braceStack.at(-1) === true)) {
      // a template literal, or its text after a substitution
      if (c === "}") braceStack.pop();
      const start = i;
      let j = i + 1;
      let value = "";
      let substituted = c === "}";
      while (j < n && source[j] !== "`") {
        if (source[j] === "\\") {
          value += source[j + 1] ?? "";
          j += 2;
        } else if (source[j] === "$" && source[j + 1] === "{") {
          substituted = true;
          break;
        } else value += source[j++];
      }
      if (j < n && source[j] === "$") {
        blank(start + 1, j);
        braceStack.push(true);
        i = j + 2;
        last = "{";
        lastWord = "";
        continue;
      }
      if (!substituted) strings.set(start, value);
      blank(start + 1, j);
      i = j + 1;
      last = "`";
      lastWord = "";
      continue;
    }
    if (c === "/" && regexAllowed()) {
      let j = i + 1;
      let inClass = false;
      while (j < n && source[j] !== "\n") {
        if (source[j] === "\\") {
          j += 2;
          continue;
        }
        if (source[j] === "/" && !inClass) break;
        if (source[j] === "[") inClass = true;
        else if (source[j] === "]") inClass = false;
        j++;
      }
      blank(i + 1, j);
      i = j + 1;
      while (i < n && /[a-z]/i.test(source[i])) i++;
      last = "/";
      lastWord = "";
      continue;
    }
    if (c === "{") braceStack.push(false);
    else if (c === "}") braceStack.pop();
    if (/[A-Za-z_$]/.test(c)) {
      let j = i;
      while (j < n && /[\w$]/.test(source[j])) j++;
      lastWord = source.slice(i, j);
      last = source[j - 1];
      i = j;
      continue;
    }
    if (!/\s/.test(c)) {
      last = c;
      lastWord = "";
    }
    i++;
  }
  return { code: out.join(""), strings };
}

const lineAt = (text, offset) => {
  let line = 1;
  for (let k = 0; k < offset; k++) if (text.charCodeAt(k) === 10) line++;
  return line;
};

// `a as b, default as c` → [{ imported: "a", local: "b" }, ...]
function specifierList(body) {
  return body
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const m = /^([\w$]+)(?:\s+as\s+([\w$]+))?$/.exec(part);
      return m ? { imported: m[1], local: m[2] ?? m[1] } : null;
    })
    .filter(Boolean);
}

// Names declared by `export const|let|var` from `from` on, through every top-level declarator.
function declaredNames(code, from) {
  const names = [];
  let depth = 0;
  let expectName = true;
  for (let i = from; i < code.length; i++) {
    const c = code[i];
    if (expectName) {
      if (/\s/.test(c)) continue;
      if (c === "{" || c === "[") {
        // destructuring: every identifier not followed by `:` is a binding (good enough here)
        const close = c === "{" ? "}" : "]";
        let d = 0;
        let j = i;
        for (; j < code.length; j++) {
          if (code[j] === c) d++;
          else if (code[j] === close && --d === 0) break;
        }
        const inner = code.slice(i + 1, j).replace(/[{}[\]]/g, " ");
        for (const piece of inner.split(",")) {
          const m = /([\w$]+)\s*(?:=.*)?$/.exec(piece.split(":").at(-1).trim());
          if (m) names.push(m[1]);
        }
        i = j;
        expectName = false;
        continue;
      }
      const m = /^[A-Za-z_$][\w$]*/.exec(code.slice(i, i + 200));
      if (!m) return names;
      names.push(m[0]);
      i += m[0].length - 1;
      expectName = false;
      continue;
    }
    if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) {
      if (depth === 0) return names;
      depth--;
    } else if (depth === 0 && c === ",") expectName = true;
    else if (depth === 0 && c === ";") return names;
    else if (depth === 0 && c === "\n") {
      const before = code.slice(from, i).trimEnd();
      const after = code.slice(i + 1).trimStart();
      if (!/[=,?:+\-*/&|(<>.[{!]$/.test(before) && !/^[?:.+\-*/&|=,)]/.test(after)) return names;
    }
  }
  return names;
}

// One module's imports and exports.
export function parseModule(source) {
  const { code, strings } = mask(source);
  const imports = [];
  const exports = new Set();
  const stars = [];
  const quoted = (offset) => strings.get(offset);
  const add = (kind, at, names, extra = {}) => {
    const spec = quoted(at);
    if (spec === undefined) return;
    imports.push({ kind, specifier: spec, names, line: lineAt(code, at), ...extra });
  };
  let m;
  // import ... from "x" / import "x"
  const importRe = /(^|[^\w$.])import\s*(?:([\w$]+)\s*,?\s*)?(\*\s*as\s+[\w$]+|\{[^}]*\})?\s*(from\s*)?(["'])/g;
  while ((m = importRe.exec(code))) {
    const [, , def, group, from] = m;
    const at = m.index + m[0].length - 1;
    if (!from && (def || group)) continue;
    const names = [];
    if (def && def !== "from") names.push("default");
    if (group?.startsWith("{")) names.push(...specifierList(group.slice(1, -1)).map((s) => s.imported));
    add("static", at, names, { namespace: Boolean(group?.startsWith("*")) });
  }
  // export { a } from "x", export * from "x", export * as ns from "x"
  const reexportRe = /(^|[^\w$.])export\s*(\*(?:\s*as\s+([\w$]+))?|\{[^}]*\})\s*from\s*(["'])/g;
  while ((m = reexportRe.exec(code))) {
    const [, , what, nsName] = m;
    const at = m.index + m[0].length - 1;
    if (what.startsWith("{")) {
      const list = specifierList(what.slice(1, -1));
      add(
        "reexport",
        at,
        list.map((s) => s.imported),
      );
      for (const s of list) exports.add(s.local);
    } else if (nsName) {
      add("static", at, [], { namespace: true });
      exports.add(nsName);
    } else {
      add("star", at, []);
      stars.push(quoted(at));
    }
  }
  // import("x") with a literal specifier, and the names destructured from `await import("x")`
  const dynamicRe = /(^|[^\w$.])import\s*\(\s*(["'`])/g;
  while ((m = dynamicRe.exec(code))) {
    const at = m.index + m[0].length - 1;
    const before = code.slice(Math.max(0, m.index - 300), m.index + m[1].length);
    const destructured = /(?:const|let|var)\s*\{([^}]*)\}\s*=\s*await\s*$/.exec(before);
    const names = destructured
      ? destructured[1]
          .split(",")
          .map((p) => p.split(":")[0].split("=")[0].trim())
          .filter((p) => /^[\w$]+$/.test(p))
      : [];
    add("dynamic", at, names);
  }
  // local exports
  for (const re of [
    /(^|[^\w$.])export\s+(?:async\s+)?function\s*\*?\s*([\w$]+)/g,
    /(^|[^\w$.])export\s+class\s+([\w$]+)/g,
  ]) {
    while ((m = re.exec(code))) exports.add(m[2]);
  }
  const declRe = /(^|[^\w$.])export\s+(?:const|let|var)\s/g;
  while ((m = declRe.exec(code))) for (const name of declaredNames(code, m.index + m[0].length)) exports.add(name);
  if (/(^|[^\w$.])export\s+default\b/.test(code)) exports.add("default");
  // new URL("../data/x.json", import.meta.url): a file the module reads or starts by URL
  const urls = [];
  const urlRe = /\bnew\s+URL\(\s*(["'`])/g;
  while ((m = urlRe.exec(code))) {
    const at = m.index + m[0].length - 1;
    const spec = quoted(at);
    if (spec === undefined) continue;
    const close = code.indexOf(")", at + spec.length + 1);
    if (close > 0 && /^\s*,\s*import\.meta\.url\s*$/.test(code.slice(at + spec.length + 2, close)))
      urls.push({ specifier: spec, line: lineAt(code, at) });
  }
  const localRe = /(^|[^\w$.])export\s*\{([^}]*)\}(?!\s*from\s*["'])/g;
  while ((m = localRe.exec(code))) for (const s of specifierList(m[2])) exports.add(s.local);
  return { imports, exports, stars, urls };
}

function walk(dir, out) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "vendor") continue;
      walk(full, out);
    } else if (entry.isFile() && EXT.test(entry.name)) out.push(full);
  }
  return out;
}

const rel = (root, file) => path.relative(root, file).split(path.sep).join("/");

// The page import map (static/index.html): "three" and "three/addons/" are the only bare names a
// browser module can import.
export function importMap(root) {
  const file = path.join(root, "static/index.html");
  if (!existsSync(file)) return {};
  const m = /<script\s+type=["']importmap["']\s*>([\s\S]*?)<\/script>/.exec(readFileSync(file, "utf8"));
  return m ? (JSON.parse(m[1]).imports ?? {}) : {};
}

// Where a specifier points from the module `from` (repository-relative): a repository file,
// a vendored package, a Node built-in, or nothing.
export function resolve(root, from, specifier, map = importMap(root)) {
  if (specifier.startsWith("node:")) return { external: specifier };
  let target;
  if (specifier === "three" || specifier.startsWith("three/")) {
    const key = Object.keys(map)
      .filter((k) => (k.endsWith("/") ? specifier.startsWith(k) : specifier === k))
      .sort((a, b) => b.length - a.length)[0];
    if (!key) return { bare: specifier };
    const mapped = map[key] + specifier.slice(key.length);
    const file = `static${mapped}`;
    return existsSync(path.join(root, file))
      ? { external: "three", vendor: specifier, vendorFile: file }
      : { external: "three", vendor: specifier, missing: file };
  }
  if (specifier.startsWith("./") || specifier.startsWith("../"))
    target = path.resolve(root, path.dirname(from), specifier);
  else if (specifier.startsWith("/js/") || specifier.startsWith("/tests/"))
    target = path.join(root, "static", specifier);
  else return { bare: specifier };
  const file = rel(root, target.split(/[?#]/)[0]);
  if (file.startsWith("..")) return { missing: file, outside: true };
  const full = path.join(root, file);
  // macOS's file system ignores case and Linux's (CI's) does not: the path must match exactly.
  const actual = exactCase(root, file);
  if (!(existsSync(full) && statSync(full).isFile()))
    return actual && actual !== file
      ? { missing: file, caseOf: actual }
      : { missing: file, suggestion: suggest(root, file) };
  return actual === file ? { file } : { missing: file, caseOf: actual };
}

// The path as the directory listings spell it, or null.
const listings = new Map();
const listing = (dir) => {
  if (!listings.has(dir)) {
    let names = [];
    try {
      names = readdirSync(dir);
    } catch {
      // not a directory
    }
    listings.set(dir, names);
  }
  return listings.get(dir);
};
function exactCase(root, file) {
  let at = root;
  const parts = [];
  for (const part of file.split("/")) {
    const names = listing(at);
    const name = names.includes(part) ? part : names.find((n) => n.toLowerCase() === part.toLowerCase());
    if (!name) return null;
    parts.push(name);
    at = path.join(at, name);
  }
  return parts.join("/");
}

// A likely intended target for a path that names no file: a missing extension, or a file of the
// same name with the other JavaScript extension.
function suggest(root, file) {
  for (const candidate of [
    `${file}.js`,
    `${file}.mjs`,
    `${file}/index.js`,
    file.replace(/\.js$/, ".mjs"),
    file.replace(/\.mjs$/, ".js"),
  ])
    if (candidate !== file && existsSync(path.join(root, candidate)) && statSync(path.join(root, candidate)).isFile())
      return candidate;
  return null;
}

// Build the graph of every module under static/js, static/tests and scripts.
export function buildGraph(root = REPO, { dirs = SOURCE_DIRS } = {}) {
  const modules = new Map();
  for (const dir of dirs) {
    for (const file of walk(path.join(root, dir), []).sort()) {
      const id = rel(root, file);
      modules.set(id, { id, ...parseModule(readFileSync(file, "utf8")) });
    }
  }
  const map = importMap(root);
  for (const mod of modules.values()) {
    for (const imp of mod.imports) imp.target = resolve(root, mod.id, imp.specifier, map);
  }
  return { root, modules };
}

// Every name a module exports, following `export *` (never `default` through a star).
export function exportedNames(graph, id, seen = new Set()) {
  const mod = graph.modules.get(id);
  if (!mod || seen.has(id)) return new Set();
  seen.add(id);
  const names = new Set(mod.exports);
  for (const imp of mod.imports) {
    if (imp.kind !== "star" || !imp.target.file) continue;
    for (const name of exportedNames(graph, imp.target.file, seen)) if (name !== "default") names.add(name);
  }
  return names;
}

const inside = (id, prefixes) => prefixes.some((p) => (p.endsWith("/") ? id.startsWith(p) : id === p));

// The modules `start` reaches through static imports (and dynamic ones with `dynamic`).
export function closure(graph, start, { dynamic = true } = {}) {
  const seen = new Set();
  const stack = [...start];
  while (stack.length) {
    const id = stack.pop();
    if (seen.has(id)) continue;
    seen.add(id);
    for (const imp of graph.modules.get(id)?.imports ?? []) {
      if (!dynamic && imp.kind === "dynamic") continue;
      if (imp.target.file) stack.push(imp.target.file);
    }
  }
  return seen;
}

// Broken imports and the headless layer, as findings { file, line, rule, message }.
export function check(graph, { headless = HEADLESS_ROOTS, browserOnly = BROWSER_ONLY } = {}) {
  const findings = [];
  for (const mod of graph.modules.values()) {
    for (const imp of mod.imports) {
      const at = { file: mod.id, line: imp.line };
      const t = imp.target;
      if (t.missing && t.vendor) {
        // Node has no import map, so only the browser modules' bare Three.js names are checked.
        if (mod.id.startsWith("static/"))
          findings.push({
            ...at,
            rule: "unresolved",
            message: `import "${imp.specifier}" names no vendored file (${t.missing})`,
          });
        continue;
      }
      if (t.missing) {
        findings.push({
          ...at,
          rule: "unresolved",
          message: t.outside
            ? `import "${imp.specifier}" leaves the repository`
            : t.caseOf
              ? `import "${imp.specifier}" differs in case from ${t.caseOf}; it resolves only on a case-insensitive file system`
              : `import "${imp.specifier}" names no file (${t.missing})${t.suggestion ? `; did you mean ${t.suggestion}?` : ""}`,
        });
        continue;
      }
      if (t.bare) {
        findings.push({
          ...at,
          rule: "bare-specifier",
          message: `import "${imp.specifier}" is a bare package name; only "three", "three/addons/..." (the import map) and node: built-ins resolve`,
        });
        continue;
      }
      // Names are checked against the repository's own modules and JSON (whose one export is
      // its default), not against the vendored Three.js build.
      if (!t.file || !imp.names.length) continue;
      if (!t.file.endsWith(".json") && !graph.modules.has(t.file)) continue;
      const names = t.file.endsWith(".json") ? new Set(["default"]) : exportedNames(graph, t.file);
      for (const name of imp.names) {
        if (names.has(name)) continue;
        findings.push({
          ...at,
          rule: name === "default" ? "missing-default" : "missing-export",
          message:
            name === "default"
              ? `default import from ${t.file}, which has no default export`
              : `${t.file} does not export ${name}${imp.kind === "reexport" ? " (re-exported here)" : ""}`,
        });
      }
    }
  }
  for (const finding of layerBreaks(graph, headless, browserOnly)) findings.push(finding);
  // The app never loads its own tests: a module under static/js/ that imports one under
  // static/tests/ would pull the browser test code into every page that loads it.
  for (const mod of graph.modules.values()) {
    if (!mod.id.startsWith("static/js/")) continue;
    for (const imp of mod.imports)
      if (imp.target.file?.startsWith("static/tests/"))
        findings.push({
          file: mod.id,
          line: imp.line,
          rule: "test-import",
          message: `app code imports the test module ${imp.target.file}; move what it needs into static/js/`,
        });
  }
  // Files a script names by URL relative to itself (map packs, fixtures, workers) must exist. A
  // browser module's URL is a served path, which the demo build can create (demo-data/), so only
  // scripts/ is held to this.
  for (const mod of graph.modules.values()) {
    if (!mod.id.startsWith("scripts/")) continue;
    for (const u of mod.urls ?? []) {
      if (!/^\.{1,2}(?:\/|$)/.test(u.specifier)) continue;
      const target = path.resolve(graph.root, path.dirname(mod.id), u.specifier);
      if (!existsSync(target))
        findings.push({
          file: mod.id,
          line: u.line,
          rule: "missing-url",
          message: `new URL("${u.specifier}", import.meta.url) names ${rel(graph.root, target)}, which does not exist`,
        });
    }
  }
  // The server and the demo serve static/ alone, so a browser module cannot load scripts/ or data/.
  for (const mod of graph.modules.values()) {
    if (!mod.id.startsWith("static/")) continue;
    for (const imp of mod.imports) {
      if (imp.target.file && !imp.target.file.startsWith("static/"))
        findings.push({
          file: mod.id,
          line: imp.line,
          rule: "unserved",
          message: `imports ${imp.target.file}, outside static/, which neither the server nor the demo serves`,
        });
    }
  }
  return findings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.message.localeCompare(b.message));
}

// A headless module whose static imports reach Three.js, the renderer or the page UI.
export function layerBreaks(graph, headless = HEADLESS_ROOTS, browserOnly = BROWSER_ONLY) {
  const findings = [];
  const roots = [...graph.modules.keys()].filter((id) => inside(id, headless));
  for (const id of roots) {
    for (const imp of graph.modules.get(id).imports) {
      if (imp.kind === "dynamic") continue;
      const target = imp.target.file ?? imp.target.external;
      if (!target) continue;
      if (inside(target, browserOnly)) {
        findings.push({
          file: id,
          line: imp.line,
          rule: "headless-layer",
          message: `headless module imports ${target}; Node runs it without a browser (use a feature view or a dynamic import)`,
        });
      }
    }
  }
  // Also through other modules: the shortest chain from a headless module, through modules that
  // are not browser-only themselves, to one that is (a direct import is reported above).
  for (const id of roots) {
    const previous = new Map([[id, null]]);
    const queue = [id];
    let chain = null;
    while (queue.length && !chain) {
      const at = queue.shift();
      for (const imp of graph.modules.get(at)?.imports ?? []) {
        if (imp.kind === "dynamic") continue;
        const next = imp.target.file ?? imp.target.external;
        if (!next || previous.has(next)) continue;
        if (inside(next, browserOnly)) {
          if (at === id) continue;
          chain = [next];
          for (let k = at; k !== null; k = previous.get(k)) chain.unshift(k);
          break;
        }
        previous.set(next, at);
        if (imp.target.file) queue.push(next);
      }
    }
    if (chain)
      findings.push({
        file: id,
        line: 1,
        rule: "headless-layer",
        message: `headless module reaches ${chain.at(-1)} through ${chain.slice(1, -1).join(" → ")}`,
      });
  }
  return findings;
}

// The shortest import chain from `from` to a module `isTarget` accepts, or null.
export function shortestPath(graph, from, isTarget, { dynamic = true, external = false } = {}) {
  const previous = new Map([[from, null]]);
  const queue = [from];
  while (queue.length) {
    const id = queue.shift();
    for (const imp of graph.modules.get(id)?.imports ?? []) {
      if (!dynamic && imp.kind === "dynamic") continue;
      const next = imp.target.file ?? (external ? imp.target.external : null);
      if (!next || previous.has(next)) continue;
      previous.set(next, id);
      if (isTarget(next)) {
        const chain = [next];
        for (let at = id; at !== null; at = previous.get(at)) chain.unshift(at);
        return chain;
      }
      if (imp.target.file) queue.push(next);
    }
  }
  return null;
}

// Import cycles: the strongly connected components with more than one module (Tarjan), each
// with one loop through it, static imports only.
export function cycles(graph) {
  let index = 0;
  const order = new Map();
  const low = new Map();
  const stack = [];
  const onStack = new Set();
  const found = [];
  const edges = (id) =>
    (graph.modules.get(id)?.imports ?? [])
      .filter((i) => i.kind !== "dynamic" && i.target.file)
      .map((i) => i.target.file);
  const visit = (v) => {
    order.set(v, index);
    low.set(v, index++);
    stack.push(v);
    onStack.add(v);
    for (const w of edges(v)) {
      if (!order.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v), low.get(w)));
      } else if (onStack.has(w)) low.set(v, Math.min(low.get(v), order.get(w)));
    }
    if (low.get(v) === order.get(v)) {
      const component = [];
      let w;
      do {
        w = stack.pop();
        onStack.delete(w);
        component.push(w);
      } while (w !== v);
      if (component.length > 1) found.push(component.sort());
    }
  };
  for (const id of [...graph.modules.keys()].sort()) if (!order.has(id)) visit(id);
  return found
    .map((members) => {
      const set = new Set(members);
      const start = members[0];
      const sub = { modules: new Map(members.map((m) => [m, graph.modules.get(m)])) };
      const back = edges(start).find((t) => set.has(t));
      const loop = back === start ? [start] : (shortestPath(sub, back, (t) => t === start, { dynamic: false }) ?? []);
      return { modules: members, loop: [start, ...loop] };
    })
    .sort((a, b) => b.modules.length - a.modules.length || a.modules[0].localeCompare(b.modules[0]));
}

// Pages, tests, workers and scripts: what a browser or Node starts from.
export function entryPoints(graph) {
  const entries = new Set();
  const root = graph.root;
  for (const dir of ["static", "static/tests"]) {
    if (!existsSync(path.join(root, dir))) continue;
    for (const name of readdirSync(path.join(root, dir))) {
      if (!name.endsWith(".html")) continue;
      const html = readFileSync(path.join(root, dir, name), "utf8");
      for (const m of html.matchAll(/<script[^>]*\bsrc=["']([^"']+)["']/g)) {
        const t = resolve(root, `${dir}/${name}`, m[1].startsWith("/") ? m[1] : `./${m[1]}`);
        if (t.file) entries.add(t.file);
      }
      for (const m of html.matchAll(/import\(\s*["']([^"']+)["']\s*\)|from\s*["']([^"']+)["']/g)) {
        const t = resolve(root, `${dir}/${name}`, m[1] ?? m[2]);
        if (t.file) entries.add(t.file);
      }
    }
  }
  for (const id of graph.modules.keys()) {
    if (id.startsWith("scripts/") || id.startsWith("static/tests/")) entries.add(id);
    // Modules started by URL at run time: workers, agents loaded by path, the challenge modules
    // the registry imports by id and the feature views a record names.
    if (/(?:^|\/)agents\//.test(id) || /worker/i.test(path.basename(id))) entries.add(id);
  }
  return entries;
}

// Modules nothing reaches from an entry point.
export function orphans(graph) {
  const reached = closure(graph, entryPoints(graph));
  return [...graph.modules.keys()].filter((id) => id.startsWith("static/js/") && !reached.has(id)).sort();
}

// Exports of static/js modules that no module imports by name (namespace and star imports count
// as using every name). Entry points' exports are kept: pages, tests and scripts read them.
export function unusedExports(graph) {
  const used = new Map();
  const all = new Set();
  const mark = (file, name) => {
    if (!used.has(file)) used.set(file, new Set());
    used.get(file).add(name);
  };
  for (const mod of graph.modules.values()) {
    for (const imp of mod.imports) {
      if (!imp.target.file) continue;
      if (imp.namespace || imp.kind === "star" || (imp.kind === "dynamic" && !imp.names.length))
        all.add(imp.target.file);
      for (const name of imp.names) mark(imp.target.file, name);
    }
  }
  // Names re-exported through a star reach their source.
  const sources = (id, seen = new Set()) => {
    if (seen.has(id)) return [];
    seen.add(id);
    const mod = graph.modules.get(id);
    return [
      id,
      ...(mod?.imports ?? [])
        .filter((i) => i.kind === "star" && i.target.file)
        .flatMap((i) => sources(i.target.file, seen)),
    ];
  };
  for (const [file, names] of [...used]) {
    for (const src of sources(file).slice(1)) for (const name of names) mark(src, name);
  }
  for (const file of [...all]) for (const src of sources(file)) all.add(src);
  const out = [];
  for (const mod of graph.modules.values()) {
    if (!mod.id.startsWith("static/js/") || all.has(mod.id)) continue;
    for (const name of [...mod.exports].sort()) {
      if (name === "default") continue;
      if (!used.get(mod.id)?.has(name)) out.push({ file: mod.id, name });
    }
  }
  return out.sort((a, b) => a.file.localeCompare(b.file) || a.name.localeCompare(b.name));
}

// Every module that imports `target`, directly or through others.
export function importers(graph, target) {
  const reverse = new Map();
  for (const mod of graph.modules.values()) {
    for (const imp of mod.imports) {
      if (!imp.target.file) continue;
      if (!reverse.has(imp.target.file)) reverse.set(imp.target.file, new Set());
      reverse.get(imp.target.file).add(mod.id);
    }
  }
  const direct = [...(reverse.get(target) ?? [])].sort();
  const seen = new Set([target]);
  const stack = [target];
  while (stack.length) {
    for (const up of reverse.get(stack.pop()) ?? []) {
      if (seen.has(up)) continue;
      seen.add(up);
      stack.push(up);
    }
  }
  seen.delete(target);
  return { direct, all: [...seen].sort() };
}

// The directory a module belongs to for the overview: static/js/<dir>, static/tests or scripts.
export const area = (id) => {
  const m = /^static\/js\/([^/]+)\//.exec(id);
  if (m) return `static/js/${m[1]}`;
  if (id.startsWith("static/js/")) return "static/js";
  return id
    .split("/")
    .slice(0, id.startsWith("static/") ? 2 : 1)
    .join("/");
};

// Static imports between areas, counted: Map "from\tto" -> count.
export function areaEdges(graph) {
  const edges = new Map();
  for (const mod of graph.modules.values()) {
    for (const imp of mod.imports) {
      if (imp.kind === "dynamic" || !imp.target.file) continue;
      const from = area(mod.id);
      const to = area(imp.target.file);
      if (from === to) continue;
      const key = `${from}\t${to}`;
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }
  return edges;
}

// Module counts per area and the most imported and most importing modules.
export function stats(graph, top = 10) {
  const areas = new Map();
  const fanIn = new Map();
  let edges = 0;
  for (const mod of graph.modules.values()) {
    areas.set(area(mod.id), (areas.get(area(mod.id)) ?? 0) + 1);
    const targets = new Set(mod.imports.filter((i) => i.target.file).map((i) => i.target.file));
    edges += targets.size;
    for (const t of targets) fanIn.set(t, (fanIn.get(t) ?? 0) + 1);
  }
  const fanOut = [...graph.modules.values()].map((m) => [
    m.id,
    new Set(m.imports.filter((i) => i.target.file).map((i) => i.target.file)).size,
  ]);
  const rank = (list) => list.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, top);
  return {
    modules: graph.modules.size,
    edges,
    areas: Object.fromEntries([...areas].sort((a, b) => a[0].localeCompare(b[0]))),
    most_imported: rank([...fanIn].filter(([id]) => id.startsWith("static/"))).map(([file, count]) => ({
      file,
      count,
    })),
    most_importing: rank(fanOut.filter(([id]) => id.startsWith("static/"))).map(([file, count]) => ({ file, count })),
  };
}

// A Graphviz digraph of the static imports between areas, labelled with their counts.
export function dot(graph) {
  const lines = ["digraph imports {", "  rankdir=LR;", '  node [shape=box, fontname="sans-serif"];'];
  for (const [key, count] of [...areaEdges(graph)].sort()) {
    const [from, to] = key.split("\t");
    lines.push(`  "${from}" -> "${to}" [label="${count}"];`);
  }
  lines.push("}");
  return `${lines.join("\n")}\n`;
}

const isCheck = (id) => /^scripts\/test_[^/]*\.mjs$/.test(id);

// The Node checks a set of changed files can affect: checks that changed, checks whose imports
// reach a changed module, and checks whose source names a changed non-module file (a map pack,
// a fixture, a workflow) by its repository path or its file name.
export function affectedChecks(graph, changed) {
  const result = new Map();
  const why = (check, reason) => {
    if (!result.has(check)) result.set(check, reason);
  };
  const checks = [...graph.modules.keys()].filter(isCheck);
  const reach = new Map(checks.map((c) => [c, closure(graph, [c])]));
  const sources = new Map();
  const text = (c) => {
    if (!sources.has(c)) sources.set(c, readFileSync(path.join(graph.root, c), "utf8"));
    return sources.get(c);
  };
  for (const file of changed) {
    if (isCheck(file) && graph.modules.has(file)) why(file, "changed");
    if (graph.modules.has(file)) {
      for (const c of checks) if (c !== file && reach.get(c).has(file)) why(c, `imports ${file}`);
      continue;
    }
    const base = path.basename(file);
    if (!base) continue;
    for (const c of checks)
      if (text(c).includes(file) || (base.length > 6 && text(c).includes(base))) why(c, `names ${file}`);
  }
  return [...result].map(([file, reason]) => ({ file, reason })).sort((a, b) => a.file.localeCompare(b.file));
}

// Files changed since the merge base with `ref`, with uncommitted and untracked ones.
export function changedSince(root, ref) {
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
  const base = git("merge-base", ref, "HEAD").trim();
  const files = new Set();
  for (const out of [git("diff", "--name-only", base), git("ls-files", "--others", "--exclude-standard")])
    for (const line of out.split("\n")) if (line) files.add(line);
  return [...files].sort();
}

const annotate = (s) => s.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");

function main(argv) {
  const { help, args } = parseOptions(
    argv,
    ["importers", "why", "to", "affected", "since", "json"],
    ["check", "cycles", "unused", "orphans", "github", "stats", "dot"],
  );
  if (help) {
    console.log(USAGE);
    return 0;
  }
  const modes = [
    "check",
    "cycles",
    "unused",
    "orphans",
    "importers",
    "why",
    "affected",
    "since",
    "stats",
    "dot",
  ].filter((m) => args[m]);
  if (modes.length !== 1) throw new Error("Choose one mode. Use --help for usage.");
  const [mode] = modes;
  if (args.to && mode !== "why") throw new Error("--to goes with --why.");
  if (mode === "why" && !args.to) throw new Error("--why needs --to TARGET.");
  if (args.github && mode !== "check") throw new Error("--github goes with --check.");
  const graph = buildGraph(REPO);
  const known = (file, option) => {
    const id = rel(REPO, path.resolve(file));
    if (!graph.modules.has(id))
      throw new Error(`--${option}: ${file} is not a module under ${SOURCE_DIRS.join(", ")}.`);
    return id;
  };
  let result;
  let status = 0;
  if (mode === "check") {
    result = check(graph);
    for (const f of result) {
      if (args.github) console.log(`::error file=${f.file},line=${f.line},title=${f.rule}::${annotate(f.message)}`);
      else console.log(`${f.file}:${f.line}: ${f.rule}: ${f.message}`);
    }
    console.error(
      result.length
        ? `import graph: ${result.length} problem${result.length === 1 ? "" : "s"} in ${graph.modules.size} modules`
        : `import graph: ${graph.modules.size} modules, every import resolves and the headless layer is clean`,
    );
    status = result.length ? 1 : 0;
  } else if (mode === "stats") {
    result = stats(graph);
    console.log(`${result.modules} modules, ${result.edges} imports`);
    for (const [name, count] of Object.entries(result.areas)) console.log(`  ${String(count).padStart(4)}  ${name}`);
    console.log("most imported:");
    for (const r of result.most_imported) console.log(`  ${String(r.count).padStart(4)}  ${r.file}`);
    console.log("most importing:");
    for (const r of result.most_importing) console.log(`  ${String(r.count).padStart(4)}  ${r.file}`);
  } else if (mode === "dot") {
    result = dot(graph);
    process.stdout.write(result);
  } else if (mode === "cycles") {
    result = cycles(graph);
    for (const c of result) console.log(`${c.modules.length} modules: ${c.loop.join(" → ")}`);
    console.error(`${result.length} import cycle${result.length === 1 ? "" : "s"}`);
  } else if (mode === "unused") {
    result = unusedExports(graph);
    for (const u of result) console.log(`${u.file}\t${u.name}`);
    console.error(`${result.length} export${result.length === 1 ? "" : "s"} no module imports`);
  } else if (mode === "orphans") {
    result = orphans(graph);
    for (const o of result) console.log(o);
    console.error(`${result.length} module${result.length === 1 ? "" : "s"} nothing reaches`);
  } else if (mode === "importers") {
    result = importers(graph, known(args.importers, "importers"));
    for (const id of result.all) console.log(`${result.direct.includes(id) ? "direct " : "through"}\t${id}`);
    console.error(`${result.direct.length} direct, ${result.all.length} in all`);
  } else if (mode === "why") {
    const from = known(args.why, "why");
    const to = known(args.to, "to");
    const chain = shortestPath(graph, from, (t) => t === to);
    result = chain ?? [];
    if (chain) console.log(chain.join("\n  → "));
    else console.error(`${from} does not import ${to}, directly or through others`);
    status = chain ? 0 : 1;
  } else {
    const changed =
      mode === "since"
        ? changedSince(REPO, args.since)
        : args.affected
            .split(",")
            .map((f) => f.trim())
            .filter(Boolean)
            .map((f) => rel(REPO, path.resolve(f)));
    result = affectedChecks(graph, changed);
    for (const r of result) console.log(r.file);
    console.error(
      `${result.length} Node check${result.length === 1 ? "" : "s"} for ${changed.length} changed file${changed.length === 1 ? "" : "s"}`,
    );
  }
  if (args.json) {
    const text = `${JSON.stringify({ mode, result }, null, 2)}\n`;
    if (args.json === "-") process.stdout.write(text);
    else writeArtifact(args.json, text, { gzip: args.json.endsWith(".gz") });
  }
  return status;
}

if (isMain(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (err) {
    console.error(`import_graph: ${err.message}`);
    process.exitCode = 2;
  }
}
