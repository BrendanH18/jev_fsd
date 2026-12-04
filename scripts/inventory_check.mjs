// Checks a batch inventory (docs/validation/<batch>/NN-<area>.md) against the format its brief
// sets: a title, a paragraph, entries numbered from 1 with no gap, each ending `Validated by:`
// with checks that exist, a "Check times" section that lists the area's new Node checks with
// their seconds, and a "Shared files touched" section. With --batch it checks every area of a
// batch and adds up their entries, which is what the agent merging the areas needs to know.
//
//   node scripts/inventory_check.mjs docs/validation/third-thousand/10-tooling-docs.md --count 100
//   node scripts/inventory_check.mjs --batch docs/validation/third-thousand --count 100 --areas 10
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isMain, wholeNumber, writeArtifact } from "./cli_tools.mjs";

const USAGE = `Usage: node scripts/inventory_check.mjs (FILE... | --batch DIR) [options]
  --batch DIR     check every NN-<area>.md of a batch directory and total their entries
  --count N       require exactly N entries in each inventory
  --areas N       with --batch, require N area inventories
  --prefix TEXT   the batch's check prefix (default: k3), as in scripts/test_k3_<area>_<topic>.mjs
  --max-checks N  the most new Node check files an area may add (default: 5)
  --max-seconds S the longest a new Node check may take (default: 30)
  --root DIR      resolve the checks an entry names in another checkout
  --github        print findings as GitHub Actions annotations
  --json PATH     also write the result as JSON (- for standard output)
  -h, --help      show this help`;

const REPO = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "..");

// An inventory as { title, intro, entries: [{ number, line, text, validated }], sections }.
export function parseInventory(text) {
  const lines = text.split("\n");
  const out = { title: null, intro: [], entries: [], sections: {}, stray: [] };
  let section = null;
  let entry = null;
  lines.forEach((raw, index) => {
    const line = index + 1;
    if (index === 0 && raw.startsWith("# ")) {
      out.title = raw.slice(2).trim();
      return;
    }
    const heading = /^## (.+)$/.exec(raw);
    if (heading) {
      section = { name: heading[1].trim(), line, lines: [] };
      out.sections[section.name] = section;
      entry = null;
      return;
    }
    if (section) {
      section.lines.push({ line, text: raw });
      return;
    }
    const numbered = /^(\d+)\. (.*)$/.exec(raw);
    if (numbered) {
      entry = { number: Number(numbered[1]), line, text: numbered[2] };
      out.entries.push(entry);
      return;
    }
    if (!raw.trim()) {
      entry = null;
      return;
    }
    if (entry) entry.text += ` ${raw.trim()}`;
    else if (out.entries.length) out.stray.push({ line, text: raw });
    else out.intro.push({ line, text: raw });
  });
  for (const e of out.entries) {
    const m = /Validated by: (.*)$/.exec(e.text);
    e.validated = m ? m[1].trim() : null;
  }
  return out;
}

// The repository files an entry's `Validated by:` names in backticks (scripts, tests and docs).
export function namedChecks(validated) {
  const out = [];
  for (const [, name] of validated.matchAll(/`([^`]+)`/g)) {
    const file = name.split(/\s/)[0];
    if (/^(scripts|tests|static|docs|\.github)\/[\w./-]+\.\w+$/.test(file)) out.push(file);
    else if (/^[\w-]+\.(mjs|py|sh)$/.test(file)) out.push(`scripts/${file}`);
  }
  return [...new Set(out)];
}

// Findings { line, code, message } for one inventory. `area` is its slug (tooling-docs), taken
// from the file name; `exists(file)` says whether a repository path is there.
export function checkInventory(
  text,
  {
    area = null,
    count,
    prefix = "k3",
    maxChecks = 5,
    maxSeconds = 30,
    exists = () => true,
    listChecks = () => [],
  } = {},
) {
  const out = [];
  const add = (line, code, message) => out.push({ line, code, message });
  const inv = parseInventory(text);
  if (!inv.title) add(1, "title", "the first line is a `# ` title");
  if (!inv.intro.length) add(2, "intro", "a paragraph between the title and the first entry says what the area gained");
  for (const s of inv.stray) add(s.line, "stray", "text between entries belongs to an entry or a section");
  inv.entries.forEach((e, index) => {
    if (e.number !== index + 1) add(e.line, "numbering", `entry ${index + 1} is numbered ${e.number}`);
    if (!e.validated) add(e.line, "validated", `entry ${e.number} does not end with \`Validated by: <check>\``);
    else {
      if (!/\.$/.test(e.validated))
        add(e.line, "validated", `entry ${e.number}'s \`Validated by:\` does not end the entry with a full stop`);
      const checks = namedChecks(e.validated);
      if (!checks.length && !/`[^`]+`/.test(e.validated))
        add(e.line, "validated", `entry ${e.number} names no check in backticks`);
      for (const file of checks)
        if (!exists(file))
          add(e.line, "missing-check", `entry ${e.number} is validated by ${file}, which does not exist`);
    }
    if (/—/.test(e.text))
      add(e.line, "dash", `entry ${e.number} has an em dash; the brief asks for plain sentences without one`);
    if (e.text.replace(/Validated by:.*$/, "").trim().length < 30)
      add(e.line, "thin", `entry ${e.number} does not say what changed and where`);
  });
  const seen = new Map();
  for (const e of inv.entries) {
    const key = e.text
      .replace(/Validated by:.*$/, "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
    if (seen.has(key)) add(e.line, "duplicate", `entry ${e.number} repeats entry ${seen.get(key)}`);
    else seen.set(key, e.number);
  }
  if (count !== undefined && inv.entries.length !== count)
    add(1, "count", `${inv.entries.length} entries, where the batch asks for exactly ${count}`);
  for (const line of inv.intro) if (/—/.test(line.text)) add(line.line, "dash", "the opening paragraph has an em dash");
  const times = inv.sections["Check times"];
  if (!times) add(1, "check-times", "there is no `## Check times` section");
  const shared = inv.sections["Shared files touched"];
  if (!shared) add(1, "shared-files", "there is no `## Shared files touched` section");
  else if (!shared.lines.some((l) => l.text.trim()))
    add(shared.line, "shared-files", "the section is empty; write None when no shared file was touched");
  if (times && area) {
    const pattern = new RegExp(`^scripts/test_${prefix}_${area.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}_[\\w-]+\\.mjs$`);
    const mine = listChecks().filter((f) => pattern.test(f));
    if (mine.length > maxChecks)
      add(times.line, "check-count", `${mine.length} new Node check files, where an area may add at most ${maxChecks}`);
    const listed = new Map();
    let column = -1; // the `Seconds` column of the table being read: its figures need no unit
    for (const l of times.lines) {
      const cells = l.text.trim().startsWith("|") ? l.text.split("|").map((cell) => cell.trim()) : [];
      const heading = cells.findIndex((cell) => /^seconds$/i.test(cell));
      if (heading > 0 || !cells.length) column = heading;
      if (/^\d+(\.\d+)?$/.test(cells[column] ?? "")) cells[column] += " s";
      const m = /`(scripts\/test_[\w-]+\.mjs)`[^\d]*(\d+(?:\.\d+)?)\s*s\b/.exec(cells.join("|") || l.text);
      if (m) listed.set(m[1], { seconds: Number(m[2]), line: l.line });
      else if (/`scripts\/test_[\w-]+\.mjs`/.test(l.text))
        add(
          l.line,
          "check-times",
          "this line names a check without its measured seconds (12.3 s, or a Seconds column)",
        );
    }
    for (const file of mine)
      if (!listed.has(file)) add(times.line, "check-times", `${file} is not listed with its measured seconds`);
    for (const [file, t] of listed) {
      if (!exists(file)) add(t.line, "missing-check", `${file} is listed but does not exist`);
      if (t.seconds >= maxSeconds)
        add(t.line, "check-seconds", `${file} takes ${t.seconds} s, where a new check stays under ${maxSeconds} s`);
    }
  }
  return { entries: inv.entries.length, findings: out.sort((a, b) => a.line - b.line) };
}

// The area slug of an inventory file name: "10-tooling-docs.md" gives "tooling-docs".
export const areaOf = (file) => /^\d+-(.+)\.md$/.exec(path.basename(file))?.[1] ?? null;

function parseArgs(argv) {
  const opts = { files: [] };
  const values = ["batch", "count", "areas", "prefix", "max-checks", "max-seconds", "root", "json"];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") return { help: true };
    if (a === "--github") opts.github = true;
    else if (a.startsWith("--")) {
      const [name, inline] = a.slice(2).split(/=(.*)/s);
      if (!values.includes(name)) throw new Error(`Unknown option --${name}. Use --help for usage.`);
      const value = inline ?? argv[++i];
      if (!value) throw new Error(`--${name} needs a value.`);
      opts[name] = value;
    } else opts.files.push(a);
  }
  return opts;
}

function main(argv) {
  const opts = parseArgs(argv);
  if (opts.help) {
    console.log(USAGE);
    return 0;
  }
  if (Boolean(opts.batch) === Boolean(opts.files.length))
    throw new Error("Name inventory files, or a batch directory with --batch (one of the two).");
  if (opts.areas !== undefined && !opts.batch) throw new Error("--areas goes with --batch.");
  const root = opts.root ? path.resolve(opts.root) : REPO;
  const count = opts.count === undefined ? undefined : wholeNumber("count", opts.count, undefined, { min: 1 });
  let files = opts.files;
  if (opts.batch) {
    if (!existsSync(opts.batch)) throw new Error(`There is no directory ${opts.batch}.`);
    files = readdirSync(opts.batch)
      .filter((f) => /^\d+-.+\.md$/.test(f))
      .sort()
      .map((f) => path.join(opts.batch, f));
  }
  const scripts = existsSync(path.join(root, "scripts"))
    ? readdirSync(path.join(root, "scripts")).map((f) => `scripts/${f}`)
    : [];
  const results = [];
  let total = 0;
  let bad = 0;
  for (const file of files) {
    if (!existsSync(file)) throw new Error(`There is no inventory ${file}.`);
    const { entries, findings } = checkInventory(readFileSync(file, "utf8"), {
      area: areaOf(file),
      count,
      prefix: opts.prefix ?? "k3",
      maxChecks: wholeNumber("max-checks", opts["max-checks"], 5, { min: 1 }),
      maxSeconds: wholeNumber("max-seconds", opts["max-seconds"], 30, { min: 1 }),
      exists: (f) => existsSync(path.join(root, f)),
      listChecks: () => scripts,
    });
    total += entries;
    bad += findings.length;
    results.push({ file, area: areaOf(file), entries, findings });
    const label = path.relative(process.cwd(), file) || file;
    for (const f of findings)
      console.log(
        opts.github
          ? `::error file=${label},line=${f.line},title=inventory ${f.code}::${f.message.replace(/%/g, "%25").replace(/\n/g, "%0A")}`
          : `${label}:${f.line}: ${f.code}: ${f.message}`,
      );
  }
  if (opts.batch) {
    for (const r of results)
      console.log(
        `${path.basename(r.file).padEnd(28)} ${String(r.entries).padStart(4)} entries${r.findings.length ? `, ${r.findings.length} finding${r.findings.length === 1 ? "" : "s"}` : ""}`,
      );
    console.log(
      `${"total".padEnd(28)} ${String(total).padStart(4)} entries in ${results.length} area${results.length === 1 ? "" : "s"}`,
    );
    if (opts.areas !== undefined) {
      const wanted = wholeNumber("areas", opts.areas, undefined, { min: 1 });
      if (results.length !== wanted) {
        console.log(`${opts.batch}: ${results.length} area inventories, where the batch has ${wanted}`);
        bad++;
      }
    }
  }
  console.error(
    bad
      ? `inventory_check: ${bad} finding${bad === 1 ? "" : "s"}`
      : `inventory_check: ${results.length} inventor${results.length === 1 ? "y" : "ies"}, ${total} entries, no findings`,
  );
  if (opts.json) {
    const text = `${JSON.stringify({ total, inventories: results }, null, 2)}\n`;
    if (opts.json === "-") process.stdout.write(text);
    else writeArtifact(opts.json, text);
  }
  return bad ? 1 : 0;
}

if (isMain(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(`inventory_check: ${error.message}`);
    process.exitCode = 2;
  }
}
