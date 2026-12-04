// Questions about the Markdown docs that come up before an edit: who links to this page or
// heading, which pages nothing links to, what a page's heading anchors are, and how big the docs
// are. The link check itself is scripts/demo_doc_links.py; this reads the same files to answer
// "what breaks if I rename this?" before the rename.
//
//   node scripts/doc_tools.mjs --links-to docs/agents.md                 # every link to the page
//   node scripts/doc_tools.mjs --links-to docs/agents.md#decision-models # every link to one heading
//   node scripts/doc_tools.mjs --orphans                                 # pages no page links to
//   node scripts/doc_tools.mjs --outline docs/reference/ci.md            # headings with their anchors
//   node scripts/doc_tools.mjs --stats                                   # pages, words and links
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isMain, parseOptions, writeArtifact } from "./cli_tools.mjs";

const USAGE = `Usage: node scripts/doc_tools.mjs MODE [options]
Modes (one):
  --links-to PAGE[#ANCHOR]  list every link to a page, or to one heading of it
  --orphans                 list the pages under docs/ that no other page links to
  --outline PAGE            print a page's headings with the anchor each gets
  --stats                   print the number of pages, words and links, and the longest pages
  --retarget OLD --to NEW   list every link to a moved page or renamed heading (PAGE or PAGE#ANCHOR)
                            with what it becomes; --write rewrites them
Options:
  --root DIR                read the docs of another checkout
  --check                   with --orphans, exit 1 when there is one
  --write                   with --retarget, change the pages
  --json PATH               also write the result as JSON (- for standard output)
  -h, --help                show this help`;

const REPO = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "..");

// The anchor GitHub gives a heading: links reduced to their text, HTML tags and escapes removed,
// lower case, letters, digits, hyphens and underscores kept, spaces turned into hyphens.
export function slug(heading) {
  const text = heading
    .replace(/!?\[([^\]]*)\](?:\([^)]*\)|\[[^\]]*\])/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/\\([!-/:-@[-`{-~])/g, "$1")
    .trim()
    .toLowerCase();
  let out = "";
  for (const c of text) {
    if (c === " " || c === "\t") out += "-";
    else if (c === "-" || c === "_" || /[\p{L}\p{M}\p{N}]/u.test(c)) out += c;
  }
  return out;
}

// A page with its fenced code blocks blanked, line numbers kept.
function prose(text) {
  let fence = null;
  return text.split("\n").map((line) => {
    const m = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length) fence = null;
      return "";
    }
    if (m) {
      fence = m[1];
      return "";
    }
    return line;
  });
}

// A page's headings as { level, text, anchor, line }; a repeated heading gets -1, -2 as on GitHub.
export function outline(text) {
  const out = [];
  const used = new Map();
  prose(text).forEach((line, index) => {
    const m = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (!m) return;
    const base = slug(m[2]);
    const n = used.get(base) ?? 0;
    used.set(base, n + 1);
    out.push({ level: m[1].length, text: m[2], anchor: n ? `${base}-${n}` : base, line: index + 1 });
  });
  return out;
}

// A page's links to repository files as { line, target, file, anchor }, `file` being the linked
// path from the repository root. Links to other sites and bare anchors on the page itself keep
// file as the page.
export function links(text, page) {
  const out = [];
  prose(text).forEach((line, index) => {
    const spans = line.replace(/`[^`]*`/g, (s) => " ".repeat(s.length));
    for (const m of spans.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)|(?:href|src)="([^"]+)"/g)) {
      const target = m[1] ?? m[2];
      if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(target)) continue;
      const [rawPath, anchor = null] = target.split("#");
      let file = page;
      if (rawPath) {
        try {
          file = path.posix.normalize(path.posix.join(path.posix.dirname(page), decodeURIComponent(rawPath)));
        } catch {
          file = path.posix.normalize(path.posix.join(path.posix.dirname(page), rawPath));
        }
      }
      out.push({
        line: index + 1,
        target,
        file,
        anchor: anchor === null ? null : decodeURIComponent(anchor).toLowerCase(),
      });
    }
  });
  return out;
}

// The Markdown pages of a checkout (tracked files when it is a git checkout), sorted.
export function pages(root = REPO) {
  let files;
  try {
    files = execFileSync("git", ["ls-files", "-z", "*.md"], {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 64 << 20,
      stdio: ["ignore", "pipe", "ignore"],
    })
      .split("\0")
      .filter(Boolean);
  } catch {
    files = [];
    const walk = (dir) => {
      for (const e of readdirSync(path.join(root, dir), { withFileTypes: true })) {
        if (e.name === ".git" || e.name === "node_modules" || e.name === ".venv") continue;
        const p = dir ? `${dir}/${e.name}` : e.name;
        if (e.isDirectory()) walk(p);
        else if (p.endsWith(".md")) files.push(p);
      }
    };
    walk("");
  }
  return files.filter((f) => existsSync(path.join(root, f))).sort();
}

const read = (root, file) => readFileSync(path.join(root, file), "utf8");

// Every link to `page` (and to `anchor` on it, when given) as { from, line, target }.
export function linksTo(root, page, anchor = null) {
  const out = [];
  for (const from of pages(root))
    for (const link of links(read(root, from), from)) {
      if (link.file !== page) continue;
      if (anchor !== null && link.anchor !== anchor) continue;
      if (anchor === null && from === page && link.anchor !== null && !link.target.includes(path.posix.basename(page)))
        continue;
      out.push({ from, line: link.line, target: link.target });
    }
  return out;
}

// Every link to `from` ({ file, anchor }) as it should read to reach `to` instead:
// { from, line, target, next }. With no anchor in `from`, links to the page keep their own anchors.
export function retarget(root, from, to) {
  return linksTo(root, from.file, from.anchor).map((link) => {
    const anchor = to.anchor ?? (from.anchor === null ? (link.target.split("#")[1] ?? null) : null);
    const relative = path.posix.relative(path.posix.dirname(link.from), to.file);
    const page = link.from === to.file && anchor !== null ? "" : relative;
    return { ...link, next: `${page}${anchor === null ? "" : `#${anchor}`}` };
  });
}

// Writes the links `retarget` lists into their pages.
export function applyRetarget(root, changes) {
  for (const file of new Set(changes.map((c) => c.from))) {
    const lines = read(root, file).split("\n");
    for (const c of changes)
      if (c.from === file)
        lines[c.line - 1] = lines[c.line - 1]
          .split(`](${c.target})`)
          .join(`](${c.next})`)
          .split(`"${c.target}"`)
          .join(`"${c.next}"`);
    writeArtifact(path.join(root, file), lines.join("\n"));
  }
}

// The pages under docs/ that no other page links to. Batch inventories and dated records are
// reached from their directory's README, so a README counts as linking its own directory.
export function orphans(root = REPO) {
  const all = pages(root);
  const linked = new Set();
  for (const from of all)
    for (const link of links(read(root, from), from)) if (link.file !== from) linked.add(link.file);
  return all.filter((f) => f.startsWith("docs/") && !linked.has(f));
}

export function stats(root = REPO) {
  const rows = pages(root).map((file) => {
    const text = read(root, file);
    const words = prose(text).join(" ").split(/\s+/).filter(Boolean).length;
    return { file, words, links: links(text, file).length, headings: outline(text).length };
  });
  return {
    pages: rows.length,
    words: rows.reduce((sum, r) => sum + r.words, 0),
    links: rows.reduce((sum, r) => sum + r.links, 0),
    longest: [...rows].sort((a, b) => b.words - a.words || a.file.localeCompare(b.file)).slice(0, 10),
  };
}

function main(argv) {
  const { help, args } = parseOptions(
    argv,
    ["links-to", "outline", "retarget", "to", "root", "json"],
    ["orphans", "stats", "check", "write"],
  );
  if (help) {
    console.log(USAGE);
    return 0;
  }
  const chosen = ["links-to", "orphans", "outline", "stats", "retarget"].filter((name) => args[name] !== undefined);
  if (chosen.length !== 1) throw new Error("Choose one mode: --links-to, --orphans, --outline, --stats or --retarget.");
  if (args.check && !args.orphans) throw new Error("--check goes with --orphans.");
  if (Boolean(args.retarget) !== Boolean(args.to)) throw new Error("--retarget and --to go together.");
  if (args.write && !args.retarget) throw new Error("--write goes with --retarget.");
  const root = args.root ? path.resolve(args.root) : REPO;
  const page = (value) => {
    const file = value.split("#")[0].replace(/^\.\//, "");
    if (!existsSync(path.join(root, file))) throw new Error(`There is no page ${file}.`);
    return file;
  };
  let result;
  let code = 0;
  if (args["links-to"]) {
    const file = page(args["links-to"]);
    const anchor = args["links-to"].includes("#") ? args["links-to"].split("#")[1].toLowerCase() : null;
    if (anchor !== null && !outline(read(root, file)).some((h) => h.anchor === anchor)) {
      const near = outline(read(root, file))
        .map((h) => h.anchor)
        .filter((a) => a.includes(anchor.split("-")[0]))
        .slice(0, 5);
      throw new Error(
        `${file} has no heading with the anchor #${anchor}${near.length ? `; it has ${near.map((a) => `#${a}`).join(", ")}` : ""}.`,
      );
    }
    result = linksTo(root, file, anchor);
    for (const l of result) console.log(`${l.from}:${l.line}: ${l.target}`);
    console.error(`doc_tools: ${result.length} link${result.length === 1 ? "" : "s"} to ${args["links-to"]}`);
  } else if (args.retarget) {
    const end = (value) => {
      const [file, anchor = null] = value.replace(/^\.\//, "").split("#");
      return { file, anchor: anchor?.toLowerCase() ?? null };
    };
    const to = end(args.to);
    page(args.to); // (the new place has to exist, or every link would be rewritten to a dead end)
    if (to.anchor !== null && !outline(read(root, to.file)).some((h) => h.anchor === to.anchor))
      throw new Error(`${to.file} has no heading with the anchor #${to.anchor}.`);
    result = retarget(root, end(args.retarget), to);
    for (const c of result) console.log(`${c.from}:${c.line}: ${c.target} -> ${c.next}`);
    if (args.write) applyRetarget(root, result);
    console.error(
      `doc_tools: ${args.write ? "rewrote" : "would rewrite"} ${result.length} link${result.length === 1 ? "" : "s"}`,
    );
  } else if (args.orphans) {
    result = orphans(root);
    for (const f of result) console.log(f);
    console.error(
      result.length
        ? `doc_tools: ${result.length} page${result.length === 1 ? "" : "s"} under docs/ that no page links to`
        : "doc_tools: every page under docs/ is linked from another page",
    );
    if (args.check && result.length) code = 1;
  } else if (args.outline) {
    result = outline(read(root, page(args.outline)));
    for (const h of result) console.log(`${"  ".repeat(h.level - 1)}${h.text}  #${h.anchor}  (line ${h.line})`);
  } else {
    result = stats(root);
    console.log(`${result.pages} pages, ${result.words} words, ${result.links} links to repository files`);
    console.log("Longest:");
    for (const r of result.longest) console.log(`  ${String(r.words).padStart(7)} words  ${r.file}`);
  }
  if (args.json) {
    const text = `${JSON.stringify(result, null, 2)}\n`;
    if (args.json === "-") process.stdout.write(text);
    else writeArtifact(args.json, text);
  }
  return code;
}

if (isMain(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(`doc_tools: ${error.message}`);
    process.exitCode = 2;
  }
}
