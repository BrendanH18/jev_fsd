// Reads CHANGELOG.md and helps keep it current (ROADMAP 5.7: each pull request adds its line, and a
// release is cut each month). It parses the file into sections and entries, checks its structure,
// answers what is unreleased and whether a release is due, says whether a change needs a line, and
// prints the file with Unreleased cut into a release.
//
//   node scripts/changelog.mjs --check                 # structure, order, dates, duplicates, version
//   node scripts/changelog.mjs --list                  # every section with its entry count
//   node scripts/changelog.mjs --unreleased            # the entries waiting for a release
//   node scripts/changelog.mjs --notes 0.4.0           # one release's notes (a GitHub release body)
//   node scripts/changelog.mjs --since 0.3.0           # everything newer than a release
//   node scripts/changelog.mjs --find "bus lane"       # which release shipped an entry
//   node scripts/changelog.mjs --stats                 # entries and days between releases
//   node scripts/changelog.mjs --next minor            # the next version number
//   node scripts/changelog.mjs --due                   # is the monthly release due?
//   node scripts/changelog.mjs --pr-line --base main   # does this change need a line, and has it one?
//   node scripts/changelog.mjs --cut 0.5.0 [--write]   # the file with Unreleased cut into 0.5.0
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isMain, parseOptions, wholeNumber, writeArtifact } from "./cli_tools.mjs";

const USAGE = `Usage: node scripts/changelog.mjs MODE [options]
Modes (one):
  --check            fail on a structural problem (see docs/reference/development.md#changelog-and-releases)
  --list             print every section with its date and entry count
  --unreleased       print the entries under Unreleased
  --notes VERSION    print one release's notes (VERSION may be "unreleased")
  --since VERSION    print every entry newer than that release
  --find TEXT        print the entries containing TEXT with the release each shipped in
  --stats            print each release's entry count and the days since the release before it
  --next KIND        print the version after the newest release (KIND: major, minor or patch)
  --due              say whether a release is due (--days after the newest dated release)
  --pr-line          say whether a change needs a changelog line and whether it added one
  --cut VERSION      print the changelog with Unreleased cut into VERSION
Options:
  --file PATH        the changelog (default: CHANGELOG.md in the repository)
  --today DATE       the date to measure from, YYYY-MM-DD (default: today)
  --date DATE        with --cut, the release date, YYYY-MM-DD (default: --today)
  --days N           with --due, the days a release may wait (default: 31)
  --base REF         with --pr-line, compare the working tree with this git revision
  --changed LIST     with --pr-line, the changed files, comma-separated (- reads one a line from stdin)
  --base-url URL     with --notes, --since and --unreleased, make relative links absolute under URL
  --strict           with --due and --pr-line, exit 1 when a release is due or a line is missing
  --write            with --cut, rewrite the file instead of printing it
  --github           print findings and notices as GitHub Actions annotations
  --json PATH        also write the result as JSON (- for standard output)
  -h, --help         show this help`;

const REPO = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const VERSION = /^(\d+)\.(\d+)\.(\d+)$/;

// "26 November 2026" or "2026-11-26" as a day number (days since 1970), or null when it is no
// calendar date (31 November, month 13).
export function dayNumber(text) {
  let y;
  let m;
  let d;
  let match = /^(\d{1,2}) ([A-Z][a-z]+) (\d{4})$/.exec(text);
  if (match) {
    d = Number(match[1]);
    m = MONTHS.indexOf(match[2]);
    y = Number(match[3]);
  } else {
    match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
    if (!match) return null;
    y = Number(match[1]);
    m = Number(match[2]) - 1;
    d = Number(match[3]);
  }
  if (m < 0 || m > 11) return null;
  const date = new Date(Date.UTC(y, m, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m || date.getUTCDate() !== d) return null;
  return Math.round(date.getTime() / 86_400_000);
}

// A day number as the changelog writes dates: "26 November 2026".
export function longDate(day) {
  const date = new Date(day * 86_400_000);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

export function compareVersions(a, b) {
  const x = VERSION.exec(a).slice(1).map(Number);
  const y = VERSION.exec(b).slice(1).map(Number);
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

// The file as { title, sections }. A section is { name, version, date, day, line, intro, entries, end }
// where name is "Unreleased" or the version; an entry is { line, text, group } with its
// continuation lines and nested bullets joined in `text` (line breaks kept), and group the "###"
// heading it sits under, if any. Lines are 1-based.
export function parseChangelog(text) {
  const lines = text.split("\n");
  const sections = [];
  let section = null;
  let entry = null;
  let group = null;
  let title = null;
  const stray = [];
  lines.forEach((raw, index) => {
    const line = index + 1;
    if (/^# /.test(raw) && !section && title === null) {
      title = { line, text: raw.slice(2).trim() };
      return;
    }
    if (/^## /.test(raw)) {
      const heading = raw.slice(3).trim();
      const match = /^(\d+\.\d+\.\d+)(?: \((.+)\))?$/.exec(heading);
      section = {
        name: match ? match[1] : heading,
        heading,
        version: match ? match[1] : null,
        date: match?.[2] ?? null,
        day: match?.[2] ? dayNumber(match[2]) : null,
        line,
        intro: [],
        entries: [],
        end: lines.length,
      };
      if (sections.length) sections.at(-1).end = line - 1;
      sections.push(section);
      entry = null;
      group = null;
      return;
    }
    if (!section) {
      if (raw.trim()) stray.push({ line, text: raw });
      return;
    }
    if (/^### /.test(raw)) {
      group = raw.slice(4).trim();
      entry = null;
      return;
    }
    if (/^- /.test(raw)) {
      entry = { line, text: raw.slice(2), group };
      section.entries.push(entry);
      return;
    }
    if (!raw.trim()) {
      entry = null;
      return;
    }
    if (entry) entry.text += `\n${raw}`;
    else section.intro.push({ line, text: raw });
  });
  return { title, sections, stray, lines: lines.length };
}

const normal = (text) => text.replace(/\s+/g, " ").trim().toLowerCase();

// Findings { line, code, message } for a parsed changelog. `version` is pyproject.toml's version and
// `today` a day number; either may be omitted, which skips the checks that need it.
export function checkChangelog(text, { version, today } = {}) {
  const out = [];
  const add = (line, code, message) => out.push({ line, code, message });
  const log = parseChangelog(text);
  if (log.title?.text !== "Changelog" || log.title.line !== 1)
    add(log.title?.line ?? 1, "title", "the first line is `# Changelog`");
  for (const s of log.stray) add(s.line, "stray", "text before the first section belongs under a `## ` heading");
  const unreleased = log.sections.filter((s) => s.name === "Unreleased");
  if (!unreleased.length) add(1, "unreleased", "there is no `## Unreleased` section for the next pull request's line");
  else if (log.sections[0] !== unreleased[0])
    add(unreleased[0].line, "unreleased", "`## Unreleased` comes first, above every release");
  for (const extra of unreleased.slice(1))
    add(extra.line, "unreleased", "there is a second `## Unreleased` section; merge it into the first");
  const releases = [];
  for (const s of log.sections) {
    if (s.name === "Unreleased") continue;
    if (!s.version) {
      add(
        s.line,
        "heading",
        `a section heading is \`Unreleased\`, \`X.Y.Z\` or \`X.Y.Z (D Month YYYY)\`, not "${s.heading}"`,
      );
      continue;
    }
    if (s.date && (s.day === null || !/^\d{1,2} [A-Z]/.test(s.date)))
      add(s.line, "date", `"${s.date}" is not a calendar date written as D Month YYYY (26 November 2026)`);
    if (!s.entries.length && !s.intro.length) add(s.line, "empty", `release ${s.version} has no entries`);
    releases.push(s);
  }
  const seen = new Map();
  for (const [i, s] of releases.entries()) {
    if (seen.has(s.version))
      add(s.line, "duplicate-version", `release ${s.version} is also on line ${seen.get(s.version)}`);
    else seen.set(s.version, s.line);
    const newer = releases[i - 1];
    if (!newer) continue;
    if (compareVersions(newer.version, s.version) <= 0 && newer.version !== s.version)
      add(s.line, "order", `release ${s.version} is below ${newer.version}; releases run newest first`);
    if (s.day !== null && newer.day !== null && s.day > newer.day)
      add(s.line, "date-order", `release ${s.version} (${s.date}) is dated after ${newer.version} (${newer.date})`);
    if (s.date && !newer.date)
      add(newer.line, "date", `release ${newer.version} has no date, though the older ${s.version} has one`);
  }
  if (today !== undefined)
    for (const s of releases)
      if (s.day !== null && s.day > today)
        add(s.line, "future", `release ${s.version} is dated in the future (${s.date})`);
  const texts = new Map();
  for (const s of log.sections)
    for (const e of s.entries) {
      const key = normal(e.text);
      if (key.length < 20) continue;
      const first = texts.get(key);
      if (first) add(e.line, "duplicate-entry", `this entry repeats the one on line ${first.line} (${first.section})`);
      else texts.set(key, { line: e.line, section: s.name });
    }
  if (version !== undefined && releases.length && releases[0].version !== version)
    add(
      releases[0].line,
      "version",
      `the newest release is ${releases[0].version} but pyproject.toml's version is ${version}; a release bumps both`,
    );
  return out.sort((a, b) => a.line - b.line || a.code.localeCompare(b.code));
}

// The version in a pyproject.toml's [project] table, or undefined.
export function projectVersion(text) {
  const table = /^\[project\]\s*$([\s\S]*?)(?=^\[|(?![\s\S]))/m.exec(text)?.[1] ?? "";
  return /^version\s*=\s*"([^"]+)"/m.exec(table)?.[1];
}

export const releases = (log) => log.sections.filter((s) => s.version);
export const unreleasedOf = (log) => log.sections.find((s) => s.name === "Unreleased");

// The next version after `current`: a major, minor or patch step.
export function nextVersion(current, kind = "minor") {
  const m = VERSION.exec(current);
  if (!m) throw new Error(`"${current}" is not a version (X.Y.Z).`);
  const [major, minor, patch] = m.slice(1).map(Number);
  if (kind === "major") return `${major + 1}.0.0`;
  if (kind === "minor") return `${major}.${minor + 1}.0`;
  if (kind === "patch") return `${major}.${minor}.${patch + 1}`;
  throw new Error("--next takes major, minor or patch.");
}

// Whether a release is due: the newest dated release, the days since it, and the entries waiting.
export function releaseDue(log, today, days = 31) {
  const newest = releases(log).find((s) => s.day !== null);
  const waiting = unreleasedOf(log)?.entries.length ?? 0;
  const since = newest ? today - newest.day : null;
  return {
    newest: newest?.version ?? null,
    released: newest?.date ?? null,
    days_since: since,
    waiting,
    limit_days: days,
    due: waiting > 0 && (since === null || since > days),
  };
}

// The Markdown lines of one section's body (what sits between its heading and the next), trimmed
// of blank lines at both ends.
export function sectionBody(text, section) {
  const lines = text.split("\n").slice(section.line, section.end);
  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines.at(-1).trim()) lines.pop();
  return lines.join("\n");
}

// Relative Markdown links made absolute under `base` (https://github.com/owner/repo/blob/main).
export function absoluteLinks(markdown, base) {
  const root = base.replace(/\/+$/, "");
  return markdown.replace(/\]\((?!(?:[a-z][a-z0-9+.-]*:|#|\/\/))([^)\s]+)\)/gi, (_, target) => {
    return `](${root}/${target.replace(/^\.\//, "")})`;
  });
}

// The changelog with Unreleased cut into `version`, dated `day`. Throws when there is nothing to
// release or the version does not follow the newest release.
export function cutRelease(text, version, day) {
  if (!VERSION.test(version)) throw new Error(`"${version}" is not a version (X.Y.Z).`);
  const log = parseChangelog(text);
  const pending = unreleasedOf(log);
  if (!pending) throw new Error("There is no Unreleased section to cut.");
  if (!pending.entries.length) throw new Error("Unreleased has no entries; there is nothing to release.");
  const newest = releases(log)[0];
  if (newest && compareVersions(version, newest.version) <= 0)
    throw new Error(`${version} does not come after the newest release, ${newest.version}.`);
  if (newest?.day != null && day < newest.day)
    throw new Error(`The release date is before ${newest.version}'s (${newest.date}).`);
  const lines = text.split("\n");
  lines.splice(pending.line, 0, "", `## ${version} (${longDate(day)})`);
  return lines.join("\n");
}

// Paths whose change a user, a driver author or a model's results can notice. Tests, CI, the
// tooling checks and dated validation records need no changelog line.
export function needsLine(file) {
  if (file === "CHANGELOG.md") return false;
  if (/^scripts\/test_|^tests\/|^static\/tests\/|^\.github\/|^docs\/validation\//.test(file)) return false;
  if (/^(static|jev|data\/maps|data\/suites|data\/results|data\/recordings)\//.test(file)) return true;
  if (/^(server\.py|pyproject\.toml|README\.md|data\/results\.json)$/.test(file)) return true;
  if (/^scripts\/[^/]+\.(py|mjs|sh|swift)$/.test(file)) return true;
  return /^docs\/[^/]+\.md$|^docs\/reference\//.test(file);
}

// Whether the changed files need a changelog line and whether Unreleased gained an entry over
// `before` (the base revision's changelog text; null when it is unknown, when a changed
// CHANGELOG.md counts as the line).
export function prLine(changed, text, before) {
  const visible = changed.filter(needsLine);
  const now = unreleasedOf(parseChangelog(text))?.entries ?? [];
  let added;
  if (before === null || before === undefined) added = changed.includes("CHANGELOG.md") ? now.slice(0, 1) : [];
  else {
    const old = new Set((unreleasedOf(parseChangelog(before))?.entries ?? []).map((e) => normal(e.text)));
    added = now.filter((e) => !old.has(normal(e.text)));
  }
  return {
    changed: changed.length,
    visible,
    needs_line: visible.length > 0,
    added: added.map((e) => ({ line: e.line, text: e.text.split("\n")[0] })),
    ok: !visible.length || added.length > 0,
  };
}

// Entry counts and release spacing, newest first.
export function changelogStats(log) {
  const list = releases(log);
  return {
    unreleased: unreleasedOf(log)?.entries.length ?? 0,
    releases: list.map((s, i) => {
      const older = list.slice(i + 1).find((o) => o.day !== null);
      return {
        version: s.version,
        date: s.date,
        entries: s.entries.length,
        days_since_previous: s.day !== null && older ? s.day - older.day : null,
      };
    }),
  };
}

function todayNumber(value) {
  if (value === undefined) return Math.floor(Date.now() / 86_400_000);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(value) ? dayNumber(value) : null;
  if (day === null) throw new Error(`"${value}" is not a date written YYYY-MM-DD.`);
  return day;
}

const annotate = (s) => s.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");

function main(argv, { stdin = () => readFileSync(0, "utf8") } = {}) {
  const modes = ["notes", "since", "find", "next", "cut"];
  const flags = ["check", "list", "unreleased", "stats", "due", "pr-line"];
  const { help, args } = parseOptions(
    argv,
    [...modes, "file", "today", "date", "days", "base", "changed", "base-url", "json"],
    [...flags, "strict", "write", "github"],
  );
  if (help) {
    console.log(USAGE);
    return 0;
  }
  const chosen = [...modes, ...flags].filter((name) => args[name] !== undefined);
  if (chosen.length !== 1) throw new Error(`Choose one mode: ${[...flags, ...modes].map((m) => `--${m}`).join(", ")}.`);
  const mode = chosen[0];
  const only = (option, allowed) => {
    if (args[option] !== undefined && !allowed.includes(mode))
      throw new Error(`--${option} goes with ${allowed.map((m) => `--${m}`).join(" or ")}.`);
  };
  only("date", ["cut"]);
  only("write", ["cut"]);
  only("days", ["due"]);
  only("base", ["pr-line"]);
  only("changed", ["pr-line"]);
  only("strict", ["due", "pr-line"]);
  only("base-url", ["notes", "since", "unreleased"]);
  const file = args.file ?? path.join(REPO, "CHANGELOG.md");
  const root = args.file ? path.dirname(path.resolve(file)) : REPO;
  if (!existsSync(file)) throw new Error(`There is no changelog at ${file}.`);
  const text = readFileSync(file, "utf8");
  const log = parseChangelog(text);
  const label = path.relative(process.cwd(), file) || file;
  let result;
  let code = 0;
  const print = (line = "") => console.log(line);
  const linked = (markdown) => (args["base-url"] ? absoluteLinks(markdown, args["base-url"]) : markdown);
  const section = (name) => {
    const found =
      name.toLowerCase() === "unreleased" ? unreleasedOf(log) : log.sections.find((s) => s.version === name);
    if (!found) {
      const known = releases(log).map((s) => s.version);
      throw new Error(`There is no release ${name}; the changelog has ${known.join(", ") || "none"}.`);
    }
    return found;
  };
  if (mode === "check") {
    const pyproject = path.join(root, "pyproject.toml");
    const version = existsSync(pyproject) ? projectVersion(readFileSync(pyproject, "utf8")) : undefined;
    const findings = checkChangelog(text, { version, today: todayNumber(args.today) });
    for (const f of findings)
      print(
        args.github
          ? `::error file=${label},line=${f.line},title=changelog ${f.code}::${annotate(f.message)}`
          : `${label}:${f.line}: ${f.code}: ${f.message}`,
      );
    console.error(
      findings.length
        ? `changelog: ${findings.length} finding${findings.length === 1 ? "" : "s"}`
        : `changelog: ${log.sections.length} sections, no findings`,
    );
    result = findings;
    code = findings.length ? 1 : 0;
  } else if (mode === "list") {
    result = log.sections.map((s) => ({ name: s.name, date: s.date, line: s.line, entries: s.entries.length }));
    for (const s of result)
      print(
        `${s.name.padEnd(12)} ${(s.date ?? "").padEnd(18)} ${String(s.entries).padStart(4)} entries  line ${s.line}`,
      );
  } else if (mode === "unreleased" || mode === "notes") {
    const s = mode === "unreleased" ? unreleasedOf(log) : section(args.notes);
    if (!s) throw new Error("There is no Unreleased section.");
    const body = linked(sectionBody(text, s));
    result = { name: s.name, date: s.date, entries: s.entries.length, markdown: body };
    if (body) print(body);
    else console.error(`changelog: ${s.name} has no entries`);
  } else if (mode === "since") {
    const from = section(args.since);
    if (!from.version) throw new Error("--since takes a released version.");
    const newer = log.sections.filter((s) => s.line < from.line);
    result = newer.map((s) => ({ name: s.name, date: s.date, entries: s.entries.length }));
    for (const s of newer) {
      print(`## ${s.heading}`);
      print();
      print(linked(sectionBody(text, s)));
      print();
    }
  } else if (mode === "find") {
    const needle = args.find.toLowerCase();
    result = [];
    for (const s of log.sections)
      for (const e of s.entries)
        if (e.text.toLowerCase().includes(needle))
          result.push({ release: s.name, date: s.date, line: e.line, text: e.text.replace(/\s*\n\s*/g, " ") });
    for (const hit of result) print(`${hit.release}${hit.date ? ` (${hit.date})` : ""}, line ${hit.line}: ${hit.text}`);
    if (!result.length) {
      console.error(`changelog: no entry contains "${args.find}"`);
      code = 1;
    }
  } else if (mode === "stats") {
    result = changelogStats(log);
    print(`Unreleased: ${result.unreleased} entries`);
    for (const r of result.releases)
      print(
        `${r.version.padEnd(8)} ${(r.date ?? "undated").padEnd(18)} ${String(r.entries).padStart(4)} entries${
          r.days_since_previous === null ? "" : `, ${r.days_since_previous} days after the release before`
        }`,
      );
  } else if (mode === "next") {
    const newest = releases(log)[0];
    if (!newest) throw new Error("The changelog has no release to count from.");
    result = { newest: newest.version, next: nextVersion(newest.version, args.next) };
    print(result.next);
  } else if (mode === "due") {
    result = releaseDue(log, todayNumber(args.today), wholeNumber("days", args.days, 31, { min: 1, max: 3660 }));
    const message = !result.waiting
      ? "No release is due: nothing is unreleased."
      : result.days_since === null
        ? `A release is due: ${result.waiting} entries wait and no release carries a date.`
        : `${result.due ? "A release is due" : "No release is due yet"}: ${result.waiting} entries wait, ${result.days_since} days after ${result.newest} (${result.released}); the limit is ${result.limit_days} days.`;
    print(args.github ? `::${result.due ? "warning" : "notice"} title=Release::${annotate(message)}` : message);
    if (result.due && args.strict) code = 1;
  } else if (mode === "pr-line") {
    if ((args.base === undefined) === (args.changed === undefined))
      throw new Error("--pr-line needs --base REF or --changed LIST (one of them).");
    let changed;
    let before = null;
    if (args.changed !== undefined) {
      const raw = args.changed === "-" ? stdin().split("\n") : args.changed.split(",");
      changed = raw.map((f) => f.trim()).filter(Boolean);
    } else {
      const git = (...a) => execFileSync("git", a, { cwd: root, encoding: "utf8", maxBuffer: 64 << 20 });
      try {
        changed = git("diff", "--name-only", args.base, "--").split("\n").filter(Boolean);
      } catch (error) {
        throw new Error(`Cannot compare with ${args.base}: ${String(error.stderr || error.message).trim()}`);
      }
      const name = path.relative(root, path.resolve(file)).split(path.sep).join("/");
      try {
        before = git("show", `${args.base}:${name}`);
      } catch {
        before = "";
      }
    }
    result = prLine(changed, text, before);
    const message = !result.needs_line
      ? `No changelog line needed: none of the ${result.changed} changed files is one a user would notice.`
      : result.ok
        ? `Changelog line found: "${result.added[0].text}"`
        : `This change touches ${result.visible.length} file${result.visible.length === 1 ? "" : "s"} a user would notice (${result.visible.slice(0, 3).join(", ")}${result.visible.length > 3 ? ", ..." : ""}) and adds no line under Unreleased in CHANGELOG.md.`;
    print(
      args.github
        ? `::${result.ok ? "notice" : "warning"} ${result.ok ? "" : `file=${label},line=${unreleasedOf(log)?.line ?? 1},`}title=Changelog line::${annotate(message)}`
        : message,
    );
    if (!result.ok && args.strict) code = 1;
  } else if (mode === "cut") {
    const today = todayNumber(args.today);
    const day = args.date === undefined ? today : todayNumber(args.date);
    const cut = cutRelease(text, args.cut, day);
    const left = checkChangelog(cut, { today: Math.max(today, day) });
    if (left.length) throw new Error(`The cut changelog would fail --check: line ${left[0].line}: ${left[0].message}`);
    result = { version: args.cut, date: longDate(day), entries: unreleasedOf(log).entries.length };
    if (args.write) {
      writeArtifact(file, cut);
      console.error(
        `changelog: cut ${result.entries} entries into ${args.cut} (${result.date}); now set pyproject.toml's version`,
      );
    } else process.stdout.write(cut);
  }
  if (args.json) {
    const out = `${JSON.stringify({ mode, result }, null, 2)}\n`;
    if (args.json === "-") process.stdout.write(out);
    else writeArtifact(args.json, out);
  }
  return code;
}

if (isMain(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(`changelog: ${error.message}`);
    process.exitCode = 2;
  }
}
