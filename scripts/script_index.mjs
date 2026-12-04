// Builds the index of the tools in scripts/ (docs/reference/scripts.md): one row per script with
// what its opening comment or docstring says it does. The checks (scripts/test_*) are left out;
// node scripts/node_checks.mjs --list names those.
//
//   node scripts/script_index.mjs               # print the table
//   node scripts/script_index.mjs --write       # refresh docs/reference/scripts.md between its markers
//   node scripts/script_index.mjs --check       # exit 1 when the page is out of date
//   node scripts/script_index.mjs --missing     # the scripts that open with no description
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isMain, parseOptions, writeArtifact } from "./cli_tools.mjs";

const USAGE = `Usage: node scripts/script_index.mjs [--write | --check | --missing | --find TEXT] [--root DIR] [--json PATH]
  --write      rewrite the table in docs/reference/scripts.md between its markers
  --check      exit 1 when that table is out of date
  --missing    list the scripts whose first lines say nothing about what they do
  --find TEXT  list the tools whose name, description or usage text holds every word of TEXT
  --root DIR   index another checkout
  --json PATH  also write the index as JSON (- for standard output)
  -h, --help   show this help`;

const REPO = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
export const DOC = "docs/reference/scripts.md";
const START = "<!-- scripts:start -->";
const END = "<!-- scripts:end -->";

// The opening description of a script: its leading comment block (// or #, after any shebang and
// Python script metadata), or a Python module docstring.
export function opening(text, file) {
  const lines = text.split("\n");
  let i = 0;
  if (lines[0]?.startsWith("#!")) i++;
  if (file.endsWith(".py")) {
    // PEP 723 inline metadata: "# /// script" ... "# ///"
    while (i < lines.length && !lines[i].trim()) i++;
    if (/^# \/\/\/ script/.test(lines[i] ?? "")) {
      i++;
      while (i < lines.length && !/^# \/\/\/\s*$/.test(lines[i])) i++;
      i++;
    }
    while (i < lines.length && !lines[i].trim()) i++;
    const quote = /^[rR]?("""|''')/.exec(lines[i] ?? "")?.[1];
    if (quote) {
      const rest = lines
        .slice(i)
        .join("\n")
        .replace(/^[rR]?("""|''')/, "");
      const end = rest.indexOf(quote);
      return (end < 0 ? rest : rest.slice(0, end))
        .split(/\n\s*\n/)[0]
        .replace(/\s+/g, " ")
        .trim();
    }
  }
  const mark = /\.(mjs|js|swift)$/.test(file) ? "//" : "#";
  const out = [];
  while (i < lines.length && !lines[i].trim()) i++;
  for (; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line.startsWith(mark)) break;
    const body = line.slice(mark.length).trim();
    if (!body) {
      if (out.length) break;
      continue;
    }
    // A usage line ("node scripts/x.mjs ...", "Usage:") ends the description.
    if (out.length && /^(node |uv run |python3? |swift |scripts\/|Usage:|\$ )/.test(body)) break;
    out.push(body);
  }
  return out.join(" ").replace(/\s+/g, " ").trim();
}

// The first sentence of a description, without Markdown that would break a table cell.
export function firstSentence(text, limit = 220) {
  const clean = text.replace(/`/g, "").replace(/\|/g, "/").replace(/\s+/g, " ").trim();
  const end = /[.!?](?=\s+[A-Z(]|$)|:(?=\s*$)/.exec(clean);
  let sentence = end ? clean.slice(0, end.index + 1) : clean;
  if (sentence.endsWith(":")) sentence = `${sentence.slice(0, -1)}.`;
  if (sentence.length > limit) sentence = `${sentence.slice(0, limit - 1).replace(/\s+\S*$/, "")}…`;
  return sentence;
}

// The tools of a checkout as { file, about }, by name. Checks, data files and directories are left out.
export function scriptIndex(root = REPO) {
  let files;
  try {
    files = execFileSync("git", ["ls-files", "-z", "scripts"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    })
      .split("\0")
      .filter(Boolean);
  } catch {
    files = readdirSync(path.join(root, "scripts")).map((f) => `scripts/${f}`);
  }
  return files
    .filter((f) => /^scripts\/[^/]+\.(mjs|py|sh|swift)$/.test(f) && !/^scripts\/test_/.test(f))
    .filter((f) => existsSync(path.join(root, f)))
    .sort()
    .map((file) => ({ file, about: firstSentence(opening(readFileSync(path.join(root, file), "utf8"), file)) }));
}

export function indexTable(index) {
  const out = ["| Script | What it does |", "|---|---|"];
  for (const row of index) out.push(`| \`${row.file}\` | ${row.about || "No description at the top of the file."} |`);
  return out.join("\n");
}

// The page with its generated table replaced, or null when the page has no markers.
export function refreshIndex(page, index) {
  const from = page.indexOf(START);
  const to = page.indexOf(END);
  if (from < 0 || to < from) return null;
  return `${page.slice(0, from + START.length)}\n${indexTable(index)}\n${page.slice(to)}`;
}

// The tools that hold every word of `text` in their name, opening comment or usage text, each with the
// usage lines that hold one of the words (the options to use), the best described first.
export function findScripts(root, text, index = scriptIndex(root)) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const out = [];
  for (const row of index) {
    const source = readFileSync(path.join(root, row.file), "utf8");
    const usage = /(?:USAGE|HELP|usage)\s*=\s*`([^`]*)`/.exec(source)?.[1] ?? "";
    const about = `${row.file} ${opening(source, row.file)}`.toLowerCase();
    if (!words.length || !words.every((w) => about.includes(w) || usage.toLowerCase().includes(w))) continue;
    const options = usage.split("\n").filter((line) => {
      const low = line.toLowerCase();
      return /^\s*-/.test(line) && words.some((w) => low.includes(w));
    });
    out.push({
      ...row,
      options: options.map((line) => line.trim()),
      hits: words.filter((w) => about.includes(w)).length,
    });
  }
  return out.sort((a, b) => b.hits - a.hits || a.file.localeCompare(b.file)).map(({ hits: _hits, ...row }) => row);
}

function main(argv) {
  const { help, args } = parseOptions(argv, ["find", "root", "json"], ["write", "check", "missing"]);
  if (help) {
    console.log(USAGE);
    return 0;
  }
  if (["write", "check", "missing", "find"].filter((name) => args[name] !== undefined).length > 1)
    throw new Error("Choose one of --write, --check, --missing and --find.");
  const root = args.root ? path.resolve(args.root) : REPO;
  let index = scriptIndex(root);
  let code = 0;
  if (args.find !== undefined) {
    index = findScripts(root, args.find, index);
    for (const row of index) {
      console.log(`${row.file}: ${row.about}`);
      for (const line of row.options) console.log(`    ${line}`);
    }
    if (!index.length) {
      console.error(`script_index: no tool mentions "${args.find}"`);
      code = 1;
    }
  } else if (args.missing) {
    const missing = index.filter((row) => !row.about);
    for (const row of missing) console.log(row.file);
    console.error(`script_index: ${missing.length} of ${index.length} scripts open with no description`);
  } else if (args.write || args.check) {
    const file = path.join(root, DOC);
    if (!existsSync(file)) throw new Error(`There is no ${DOC}.`);
    const page = readFileSync(file, "utf8");
    const fresh = refreshIndex(page, index);
    if (fresh === null) throw new Error(`${DOC} has no ${START} and ${END} markers.`);
    if (fresh === page) console.error(`script_index: ${DOC} is up to date (${index.length} scripts)`);
    else if (args.write) {
      writeArtifact(file, fresh);
      console.error(`script_index: rewrote the table in ${DOC} (${index.length} scripts)`);
    } else {
      console.error(`script_index: the table in ${DOC} is out of date; run node scripts/script_index.mjs --write`);
      code = 1;
    }
  } else console.log(indexTable(index));
  if (args.json) {
    const text = `${JSON.stringify(index, null, 2)}\n`;
    if (args.json === "-") process.stdout.write(text);
    else writeArtifact(args.json, text);
  }
  return code;
}

if (isMain(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(`script_index: ${error.message}`);
    process.exitCode = 2;
  }
}
