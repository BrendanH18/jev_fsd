// More repository rules for scripts/check_repo.mjs: how the workflows are wired (read through
// scripts/workflow_tools.mjs), files every machine and tool can read, the changelog's structure,
// and the structure of the docs. check_repo.mjs registers these beside its own rules; this file
// holds them so that one stays readable.
import { execFileSync, spawnSync } from "node:child_process";
import { statSync } from "node:fs";
import path from "node:path";
import { checkChangelog, projectVersion } from "./changelog.mjs";
import { DOC as INDEX_DOC, refreshIndex, scriptIndex } from "./script_index.mjs";
import {
  actionUses,
  DOC as CI_DOC,
  gates,
  jobsOf,
  lineOf,
  matrixLegs,
  parseYaml,
  readCron,
  refreshDoc,
} from "./workflow_tools.mjs";

// The workflows of a checkout as { file, name, text, doc }, read through the rule's repo view so a
// test tree works; a file that does not parse is left to the workflow-yaml rule.
function workflows(r) {
  if (!r._workflows) {
    r._workflows = [];
    for (const file of r.tracked().filter((f) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(f))) {
      try {
        const text = r.read(file);
        const doc = parseYaml(text);
        if (doc && typeof doc === "object") r._workflows.push({ file, name: doc.name ?? file, text, doc });
      } catch {
        // reported by workflow-yaml
      }
    }
  }
  return r._workflows;
}

const steps = (job) => (Array.isArray(job?.steps) ? job.steps : []);

// A shell script with its quoted strings and comments blanked, so a "|" inside one is not a pipe.
function unquoted(script) {
  return script
    .replace(/'[^']*'/g, "''")
    .replace(/"(?:[^"\\]|\\.)*"/g, '""')
    .replace(/(^|\s)#.*$/gm, "$1");
}

// The cells of one Markdown table row: split on "|" outside code spans, with "\|" kept as text.
export function tableCells(line) {
  const cells = [];
  let cell = "";
  let ticks = 0;
  const text = line.trim();
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\\" && text[i + 1] === "|") {
      cell += "\\|";
      i++;
    } else if (c === "`") {
      const run = /^`+/.exec(text.slice(i))[0];
      if (!ticks) {
        // a code span opens only if the same run closes it later on the line
        if (text.indexOf(run, i + run.length) >= 0) ticks = run.length;
      } else if (run.length === ticks) ticks = 0;
      cell += run;
      i += run.length - 1;
    } else if (c === "|" && !ticks) {
      cells.push(cell);
      cell = "";
    } else cell += c;
  }
  cells.push(cell);
  if (text.startsWith("|")) cells.shift();
  if (text.endsWith("|") && !text.endsWith("\\|")) cells.pop();
  return cells.map((s) => s.trim());
}

const DELIMITER = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;

// The tables of Markdown prose as { line, columns, rows: [{ line, cells }] }.
export function markdownTables(prose) {
  const lines = prose.split("\n");
  const tables = [];
  for (let i = 0; i + 1 < lines.length; i++) {
    if (!lines[i].includes("|") || !DELIMITER.test(lines[i + 1]) || !lines[i + 1].includes("-")) continue;
    const columns = tableCells(lines[i]).length;
    if (tableCells(lines[i + 1]).length !== columns) continue;
    const table = { line: i + 1, columns, rows: [] };
    let j = i + 2;
    for (; j < lines.length && lines[j].trim() && lines[j].includes("|"); j++)
      table.rows.push({ line: j + 1, cells: tableCells(lines[j]).length });
    tables.push(table);
    i = j - 1;
  }
  return tables;
}

// The line on which a fenced code block opens and never closes, or 0.
export function openFence(text) {
  let fence = null;
  let opened = 0;
  text.split("\n").forEach((line, index) => {
    const m = /^\s{0,3}(?:>\s?)*(`{3,}|~{3,})(.*)$/.exec(line);
    if (!m) return;
    if (!fence) {
      if (m[1][0] === "`" && m[2].includes("`")) return;
      fence = m[1];
      opened = index + 1;
    } else if (m[1][0] === fence[0] && m[1].length >= fence.length && !m[2].trim()) fence = null;
  });
  return fence ? opened : 0;
}

// Simple .editorconfig reading: { root, sections: [{ glob, values }] }.
export function readEditorconfig(text) {
  const out = { root: false, sections: [] };
  let section = null;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith(";")) continue;
    const head = /^\[(.+)\]$/.exec(line);
    if (head) {
      section = { glob: head[1], values: {} };
      out.sections.push(section);
      continue;
    }
    const pair = /^([\w-]+)\s*=\s*(.*)$/.exec(line);
    if (!pair) continue;
    if (section) section.values[pair[1].toLowerCase()] = pair[2].trim().toLowerCase();
    else if (pair[1].toLowerCase() === "root") out.root = pair[2].trim().toLowerCase() === "true";
  }
  return out;
}

// Whether an editorconfig glob such as "*.{js,mjs}" covers a file extension.
const covers = (glob, extension) => {
  const braces = /^\*\.\{([^}]+)\}$/.exec(glob);
  if (braces) return braces[1].split(",").includes(extension);
  return glob === `*.${extension}`;
};

// A .gitattributes pattern as a regular expression over repository paths.
export function attributePattern(pattern) {
  const anchored = pattern.includes("/");
  const body = pattern
    .replace(/^\//, "")
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*\//g, "\uE000")
    .replace(/\*\*/g, "\uE001")
    .replace(/\*/g, "[^/]*")
    .replace(/\?/g, "[^/]")
    .replace(/\uE000/g, "(?:.*/)?")
    .replace(/\uE001/g, ".*");
  return new RegExp(`${anchored ? "^" : "(?:^|/)"}${body}$`);
}

// Trees a reviewer never reads line by line: GitHub folds a path marked linguist-generated or
// linguist-vendored in a pull request's diff.
export const GENERATED = [
  "static/vendor/three/build/three.module.js",
  "data/maps/kitsilano.v6.pack.json",
  "data/results.json",
  "data/recordings/x.json.gz",
  "data/runs/x.json",
  "package-lock.json",
  "uv.lock",
];

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;

export function registerMore(rule, { docFiles, markdownParts }) {
  // -------------------------------------------------------------------------------------------
  // CI wiring

  rule("workflow-yaml", "every workflow and .github YAML file parses, with no key given twice", (r) => {
    const out = [];
    for (const file of r.tracked().filter((f) => /^\.github\/.*\.ya?ml$/.test(f))) {
      try {
        const doc = parseYaml(r.read(file));
        if (!doc || typeof doc !== "object") out.push({ file, line: 1, message: "the file holds no mapping" });
      } catch (error) {
        const line = Number(/^line (\d+)/.exec(error.message)?.[1] ?? 1);
        out.push({ file, line, message: error.message.replace(/^line \d+: /, "") });
      }
    }
    return out;
  });

  rule(
    "run-expressions",
    "no workflow `run:` script holds a $\u007b{ }} expression: values reach a script through `env:`",
    (r) => {
      const out = [];
      for (const w of workflows(r))
        for (const { id, job } of jobsOf(w))
          for (const step of steps(job)) {
            if (typeof step?.run !== "string") continue;
            const base = lineOf(step, "run");
            const block = /^\s*run:\s*[|>]/.test(w.text.split("\n")[base - 1] ?? "") ? 1 : 0;
            step.run.split("\n").forEach((text, index) => {
              const m = /\$\{\{\s*([^}]*?)\s*\}\}/.exec(text);
              if (m)
                out.push({
                  file: w.file,
                  line: base + block + index,
                  message: `job ${id}: \${{ ${m[1]} }} is pasted into the script before the shell reads it; set it in the step's env and use "$NAME"`,
                });
            });
          }
      return out;
    },
  );

  rule("gate-needs", "each gate job (a required check) waits for every other job of its workflow", (r) => {
    const out = [];
    for (const w of workflows(r))
      for (const gate of gates(w))
        if (gate.missing.length)
          out.push({
            file: w.file,
            line: lineOf(w.doc.jobs, gate.id),
            message: `the gate ${gate.name} does not wait for ${gate.missing.join(", ")}: add ${gate.missing.length === 1 ? "it" : "them"} to its needs, or the check passes whatever ${gate.missing.length === 1 ? "that job does" : "those jobs do"}`,
          });
    return out;
  });

  rule(
    "workflow-permissions",
    "each workflow grants read-only permissions at the top, and a job that writes says so itself",
    (r) => {
      const out = [];
      for (const w of workflows(r)) {
        const top = w.doc.permissions;
        if (top === undefined) {
          out.push({
            file: w.file,
            line: 1,
            message: "no top-level `permissions`: the token gets the repository's default, which may write",
          });
          continue;
        }
        if (typeof top === "string") {
          if (top !== "read-all")
            out.push({
              file: w.file,
              line: lineOf(w.doc, "permissions"),
              message: `top-level permissions are ${top}; grant read access there and write access in the job that needs it`,
            });
          continue;
        }
        for (const [scope, level] of Object.entries(top ?? {}))
          if (level === "write")
            out.push({
              file: w.file,
              line: lineOf(top, scope),
              message: `${scope}: write is granted to every job; move it to the job that needs it`,
            });
        for (const { id, job } of jobsOf(w))
          if (job.permissions === "write-all")
            out.push({
              file: w.file,
              line: lineOf(job, "permissions"),
              message: `job ${id} takes write-all; name the scopes it writes`,
            });
      }
      return out;
    },
  );

  rule(
    "schedule-spread",
    "scheduled benchmark workflows run on different weekdays, and no schedule fires on the hour",
    (r) => {
      const out = [];
      const heavy = new Map();
      for (const w of workflows(r)) {
        const entries = Array.isArray(w.doc.on?.schedule) ? w.doc.on.schedule : [];
        const drives = /scripts\/(soak\.mjs|bench_node\.mjs|report_replay_drift\.py)/.test(w.text);
        for (const entry of entries) {
          const line = lineOf(entry, "cron");
          const cron = readCron(entry?.cron);
          if (!cron) {
            out.push({
              file: w.file,
              line,
              message: `cron "${entry?.cron}" is not five fields of numbers, lists and *`,
            });
            continue;
          }
          if (cron.minute === 0)
            out.push({
              file: w.file,
              line,
              message:
                "the schedule fires on the hour, when GitHub's queue is longest and runs start late; pick another minute",
            });
          if (!drives) continue;
          for (const day of cron.days ?? [0, 1, 2, 3, 4, 5, 6]) {
            const other = heavy.get(day);
            if (other && other.file !== w.file)
              out.push({
                file: w.file,
                line,
                message: `runs drives on the same weekday as ${other.file}; two benchmark workflows at once slow each other, so give each its own day`,
              });
            else heavy.set(day, { file: w.file });
          }
        }
      }
      return out;
    },
  );

  rule("action-versions", "an action is pinned to one commit and one version in every workflow that uses it", (r) => {
    const out = [];
    const first = new Map();
    for (const use of actionUses(workflows(r))) {
      const seen = first.get(use.action);
      if (!seen) {
        first.set(use.action, use);
        continue;
      }
      if (seen.ref !== use.ref || seen.version !== use.version)
        out.push({
          file: use.file,
          line: use.line,
          message: `${use.action} is ${use.version ?? "unversioned"} (${use.ref.slice(0, 12)}) here and ${seen.version ?? "unversioned"} (${seen.ref.slice(0, 12)}) in ${seen.file}; use one`,
        });
    }
    return out;
  });

  rule("required-checks", "every job has a name, and the checks AGENTS.md says main requires are job names", (r) => {
    const out = [];
    const names = new Set();
    for (const w of workflows(r))
      for (const { id, job } of jobsOf(w)) {
        if (typeof job.name !== "string" || !job.name.trim())
          out.push({
            file: w.file,
            line: lineOf(w.doc.jobs, id),
            message: `job ${id} has no name; the checks page would show its id`,
          });
        else names.add(job.name);
      }
    if (!r.has("AGENTS.md")) return out;
    const text = r.read("AGENTS.md");
    const m = /ruleset requires \w+ checks?:([\s\S]*?)\.(?:\s|$)/.exec(text);
    if (!m) return out;
    const line = text.slice(0, m.index).split("\n").length;
    for (const [, name] of m[1].matchAll(/`([^`]+)`/g)) {
      if (/\.ya?ml$/.test(name)) {
        if (!r.has(`.github/workflows/${name}`))
          out.push({ file: "AGENTS.md", line, message: `there is no workflow ${name}` });
      } else if (!names.has(name))
        out.push({
          file: "AGENTS.md",
          line,
          message: `no workflow job is named "${name}", so the required check would never report`,
        });
    }
    return out;
  });

  rule("run-pipefail", "a workflow script that pipes one command into another sets pipefail", (r) => {
    const out = [];
    for (const w of workflows(r))
      for (const { id, job } of jobsOf(w))
        for (const step of steps(job)) {
          if (typeof step?.run !== "string" || step.shell !== undefined) continue;
          const script = unquoted(step.run);
          if (!/[^|&>]\|(?![|&])/.test(script) || /set -[a-z]*o pipefail|set -o pipefail/.test(step.run)) continue;
          out.push({
            file: w.file,
            line: lineOf(step, "run"),
            message: `job ${id}: the script pipes without \`set -o pipefail\`, so a failure before the last command of the pipe passes the step`,
          });
        }
    return out;
  });

  rule("artifact-names", "an artifact uploaded from a matrix job is named for its leg", (r) => {
    const out = [];
    for (const w of workflows(r))
      for (const { id, job } of jobsOf(w)) {
        const dynamic = typeof job.strategy?.matrix === "string";
        if (!dynamic && matrixLegs(job).length < 2) continue;
        const perLeg = (text) => /matrix\.|strategy\.job-index/.test(String(text ?? ""));
        for (const step of steps(job)) {
          if (!/^actions\/upload-artifact@/.test(String(step?.uses ?? ""))) continue;
          const name = step.with?.name;
          let ok = perLeg(name);
          for (const [, key] of String(name ?? "").matchAll(/env\.(\w+)/g))
            ok ||= perLeg(job.env?.[key]) || perLeg(step.env?.[key]);
          // (an upload guarded by a matrix value runs in one leg only)
          if (!ok && perLeg(step.if)) ok = true;
          if (!ok)
            out.push({
              file: w.file,
              line: lineOf(step, "uses"),
              message: `job ${id} runs ${dynamic ? "several" : matrixLegs(job).length} legs and uploads "${name ?? "artifact"}" from each; a second upload of one name fails, so put a matrix value or strategy.job-index in the name`,
            });
        }
      }
    return out;
  });

  rule(
    "report-only-jobs",
    "a job that may fail without failing the run is read by a later job that reports it",
    (r) => {
      const out = [];
      for (const w of workflows(r)) {
        const all = jobsOf(w);
        for (const { id, job } of all) {
          if (job["continue-on-error"] !== true) continue;
          if (!all.some((o) => o.id !== id && [].concat(o.job.needs ?? []).includes(id)))
            out.push({
              file: w.file,
              line: lineOf(job, "continue-on-error"),
              message: `job ${id} is report-only and no job waits for it, so nothing lists what failed`,
            });
        }
      }
      return out;
    },
  );

  rule("ci-doc", `the workflow table in ${CI_DOC} is the one scripts/workflow_tools.mjs generates`, (r) => {
    if (!r.has(CI_DOC)) return [];
    const page = r.read(CI_DOC);
    const fresh = refreshDoc(page, workflows(r));
    if (fresh === null)
      return [
        {
          file: CI_DOC,
          line: 1,
          message: "the page has no <!-- workflows:start --> and <!-- workflows:end --> markers",
        },
      ];
    if (fresh === page) return [];
    const line = page.slice(0, page.indexOf("<!-- workflows:start -->")).split("\n").length;
    return [
      {
        file: CI_DOC,
        line,
        message: "the workflow table is out of date; run node scripts/workflow_tools.mjs --doc --write",
      },
    ];
  });

  rule("script-index", `the table in ${INDEX_DOC} is the one scripts/script_index.mjs generates`, (r) => {
    if (!r.has(INDEX_DOC) || !r.has("scripts")) return [];
    const page = r.read(INDEX_DOC);
    const fresh = refreshIndex(page, scriptIndex(r.root));
    if (fresh === null)
      return [
        {
          file: INDEX_DOC,
          line: 1,
          message: "the page has no <!-- scripts:start --> and <!-- scripts:end --> markers",
        },
      ];
    if (fresh === page) return [];
    const line = page.slice(0, page.indexOf("<!-- scripts:start -->")).split("\n").length;
    return [
      { file: INDEX_DOC, line, message: "the script table is out of date; run node scripts/script_index.mjs --write" },
    ];
  });

  // -------------------------------------------------------------------------------------------
  // Files every machine and tool can read

  rule("shell-syntax", "every tracked shell script parses (`bash -n`)", (r) => {
    const out = [];
    for (const file of r.tracked().filter((f) => f.endsWith(".sh"))) {
      const run = spawnSync("bash", ["-n", path.join(r.root, file)], { encoding: "utf8" });
      if (run.error) return [];
      if (run.status !== 0) {
        const m = /line (\d+): (.*)/.exec(run.stderr);
        out.push({ file, line: Number(m?.[1] ?? 1), message: m?.[2] ?? run.stderr.trim() });
      }
    }
    return out;
  });

  rule("json-syntax", "tracked JSON files outside the data and vendored trees parse", (r) => {
    const out = [];
    for (const file of r.tracked().filter((f) => f.endsWith(".json") && !/^(data|static\/vendor)\//.test(f))) {
      if (statSync(path.join(r.root, file)).size > 4 << 20) continue;
      try {
        JSON.parse(r.read(file).replace(/^﻿/, ""));
      } catch (error) {
        const at = Number(/position (\d+)/.exec(error.message)?.[1] ?? 0);
        out.push({ file, line: r.read(file).slice(0, at).split("\n").length, message: `not JSON: ${error.message}` });
      }
    }
    return out;
  });

  rule(
    "portable-paths",
    "no tracked path is a symbolic link, differs from another only by case, or is a name Windows refuses",
    (r) => {
      const out = [];
      let modes = "";
      try {
        modes = execFileSync("git", ["ls-files", "-s", "-z"], {
          cwd: r.root,
          encoding: "utf8",
          maxBuffer: 64 << 20,
          stdio: ["ignore", "pipe", "ignore"],
        });
      } catch {
        // not a git checkout: the mode check is skipped
      }
      for (const entry of modes.split("\0").filter(Boolean)) {
        const [meta, file] = entry.split("\t");
        if (meta.startsWith("120000"))
          out.push({
            file,
            line: 1,
            message:
              "a symbolic link: the Boat sync, the demo build and Windows checkouts do not follow it; commit the file",
          });
      }
      const folded = new Map();
      for (const file of r.tracked()) {
        const key = file.toLowerCase();
        if (folded.has(key))
          out.push({
            file,
            line: 1,
            message: `differs from ${folded.get(key)} only by case; one replaces the other on a Mac or Windows checkout`,
          });
        else folded.set(key, file);
        for (const part of file.split("/")) {
          if (/[<>:"|?*\\]/.test(part) || /[. ]$/.test(part) || WINDOWS_RESERVED.test(part)) {
            out.push({ file, line: 1, message: `"${part}" is not a file name Windows accepts` });
            break;
          }
        }
      }
      return out;
    },
  );

  rule("editorconfig", ".editorconfig gives editors the indent and line width Biome and Ruff enforce", (r) => {
    const file = ".editorconfig";
    if (!r.isTracked(file)) return [{ file, line: 1, message: "there is no tracked .editorconfig" }];
    const config = readEditorconfig(r.read(file));
    const out = [];
    const at = (message) => out.push({ file, line: 1, message });
    if (!config.root) at("`root = true` is missing, so an editor keeps reading parent directories");
    const value = (extension, key) => {
      let found;
      for (const section of config.sections)
        if ((section.glob === "*" || covers(section.glob, extension)) && key in section.values)
          found = section.values[key];
      return found;
    };
    const expect = (extension, key, wanted, source) => {
      const got = value(extension, key);
      if (got !== String(wanted)) at(`*.${extension}: ${key} is ${got ?? "unset"} but ${source} uses ${wanted}`);
    };
    if (value("md", "end_of_line") !== "lf")
      at("end_of_line = lf is not set for every file (the line-endings rule requires LF)");
    if (r.has("biome.jsonc")) {
      const biome = r.read("biome.jsonc");
      const width = /"lineWidth":\s*(\d+)/.exec(biome)?.[1];
      const indent = /"indentWidth":\s*(\d+)/.exec(biome)?.[1];
      for (const extension of ["js", "mjs"]) {
        if (width) expect(extension, "max_line_length", width, "biome.jsonc");
        if (indent) expect(extension, "indent_size", indent, "biome.jsonc");
        expect(extension, "indent_style", "space", "biome.jsonc");
      }
    }
    if (r.has("pyproject.toml")) {
      const width = /^line-length\s*=\s*(\d+)/m.exec(r.read("pyproject.toml"))?.[1];
      if (width) expect("py", "max_line_length", width, "pyproject.toml's Ruff settings");
      expect("py", "indent_size", 4, "Ruff's formatter");
    }
    return out;
  });

  rule(
    "generated-attributes",
    ".gitattributes marks the generated and vendored trees, and each of its patterns matches a tracked file",
    (r) => {
      const file = ".gitattributes";
      if (!r.isTracked(file)) return [{ file, line: 1, message: "there is no tracked .gitattributes" }];
      const out = [];
      const marked = [];
      r.lines(file).forEach((raw, index) => {
        const line = raw.trim();
        if (!line || line.startsWith("#")) return;
        const [pattern, ...attributes] = line.split(/\s+/);
        const re = attributePattern(pattern);
        if (!r.tracked().some((f) => re.test(f)))
          out.push({ file, line: index + 1, message: `${pattern} matches no tracked file` });
        if (attributes.some((a) => /^linguist-(generated|vendored)(=true)?$/.test(a))) marked.push(re);
      });
      for (const sample of GENERATED) {
        // A sample named x.* or a pack or vendored module stands for its whole directory.
        const tree = /\/(x\.[\w.]+|[^/]+\.pack\.json|three\.module\.js)$/.test(sample);
        const kind = tree ? path.posix.dirname(sample) : sample;
        const present = r.tracked().some((f) => f === sample || (tree && f.startsWith(`${kind}/`)));
        if (present && !marked.some((re) => re.test(sample)))
          out.push({
            file,
            line: 1,
            message: `${kind} is generated or vendored but not marked linguist-generated or linguist-vendored, so its diffs open in every review`,
          });
      }
      return out;
    },
  );

  rule(
    "changelog",
    "CHANGELOG.md keeps its structure: Unreleased first, releases newest first, dated, none repeated",
    (r) => {
      const file = "CHANGELOG.md";
      if (!r.has(file)) return [];
      const version = r.has("pyproject.toml") ? projectVersion(r.read("pyproject.toml")) : undefined;
      return checkChangelog(r.read(file), { version, today: Math.floor(Date.now() / 86_400_000) }).map((f) => ({
        file,
        line: f.line,
        message: f.message,
      }));
    },
  );

  // -------------------------------------------------------------------------------------------
  // The structure of the docs and the checks

  rule("doc-tables", "every row of a Markdown table has as many cells as its header", (r) => {
    const out = [];
    for (const file of docFiles(r))
      for (const table of markdownTables(markdownParts(r.read(file)).prose))
        for (const row of table.rows)
          if (row.cells !== table.columns)
            out.push({
              file,
              line: row.line,
              message: `this row has ${row.cells} cell${row.cells === 1 ? "" : "s"} and the table's header has ${table.columns}; GitHub drops or blanks the difference (write a literal bar as \\|)`,
            });
    return out;
  });

  rule("doc-fences", "every fenced code block in a Markdown file closes", (r) => {
    const out = [];
    for (const file of r.tracked().filter((f) => f.endsWith(".md"))) {
      const line = openFence(r.read(file));
      if (line)
        out.push({ file, line, message: "this code fence never closes, so the rest of the page renders as code" });
    }
    return out;
  });

  rule("doc-http-links", "links in the docs use https, except to this machine", (r) => {
    const out = [];
    for (const file of docFiles(r)) {
      const prose = markdownParts(r.read(file)).prose;
      for (const m of prose.matchAll(/\]\((http:\/\/[^)\s]+)\)|<(http:\/\/[^>\s]+)>/g)) {
        const url = m[1] ?? m[2];
        if (/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])([:/]|$)/.test(url)) continue;
        out.push({
          file,
          line: prose.slice(0, m.index).split("\n").length,
          message: `${url} is an http link; use https`,
        });
      }
    }
    return out;
  });

  rule("console-imports", "a documented console import reaches a served module, in the demo too", (r) => {
    const out = [];
    const files = r.tracked().filter((f) => /^static\/js\/.*\.js$/.test(f));
    for (const file of [...docFiles(r), ...files]) {
      const text = r.read(file);
      const report = (index, message) => out.push({ file, line: text.slice(0, index).split("\n").length, message });
      // (the server and the demo serve static/ itself, so no page has a /static/ path)
      for (const m of text.matchAll(/["'`]\/static\/(js\/[\w./-]+\.js)["'`]/g))
        report(m.index, `no page serves /static/${m[1]}; import(new URL("${m[1]}", document.baseURI))`);
      for (const m of text.matchAll(/new URL\("(js\/[\w./-]+\.js)", document\.baseURI\)/g))
        if (!r.has(`static/${m[1]}`)) report(m.index, `there is no static/${m[1]} to import`);
    }
    return out;
  });

  rule("empty-checks", "every Python test file defines a test and every Node check asserts something", (r) => {
    const out = [];
    for (const file of r.tracked()) {
      if (/^tests\/test_[^/]*\.py$/.test(file) && !/^\s*(async\s+)?def test\w*\(/m.test(r.read(file)))
        out.push({
          file,
          line: 1,
          message: "defines no `def test...`, so unittest runs nothing from it and it always passes",
        });
      if (
        /^scripts\/test_[^/]*\.mjs$/.test(file) &&
        !/\bassert\b|\bexpect\w*\(|process\.exit(Code)?\b|throw new Error/.test(r.read(file))
      )
        out.push({ file, line: 1, message: "asserts nothing, so it passes whatever the code does" });
    }
    return out;
  });

  rule("tool-usage", "a script's usage text lists every option it parses", (r) => {
    const out = [];
    for (const file of r.tracked().filter((f) => /^scripts\/[^/]+\.mjs$/.test(f) && !/^scripts\/test_/.test(f))) {
      const text = r.read(file);
      const usage = /const USAGE =\s*(`[\s\S]*?`|\[[\s\S]*?\]\.join)/.exec(text)?.[1];
      const call = /parseOptions\(\s*\w+,\s*(\[[^\]]*\])\s*(?:,\s*(\[[^\]]*\]))?/.exec(text);
      if (!usage || !call) continue;
      const names = [...`${call[1]}${call[2] ?? ""}`.matchAll(/"([\w-]+)"/g)].map((m) => m[1]);
      // (a spread such as ...modes names options a literal list does not show; those scripts are skipped)
      if (/\.\.\./.test(`${call[1]}${call[2] ?? ""}`)) continue;
      for (const name of names)
        if (!new RegExp(`--${name}(?![\\w-])`).test(usage))
          out.push({
            file,
            line: text.slice(0, call.index).split("\n").length,
            message: `--${name} is parsed but the usage text does not mention it`,
          });
    }
    return out;
  });
}

// Which group each rule belongs to, for `check_repo.mjs --group` and the table in the development guide.
export const GROUPS = {
  ci: [
    "browser-tests-in-ci",
    "workflow-paths",
    "node-version",
    "python-version",
    "workflow-timeouts",
    "dependabot",
    "browser-groups",
    "workflow-yaml",
    "run-expressions",
    "gate-needs",
    "workflow-permissions",
    "schedule-spread",
    "action-versions",
    "required-checks",
    "run-pipefail",
    "artifact-names",
    "report-only-jobs",
  ],
  docs: [
    "reference-index",
    "doc-identifiers",
    "doc-paths",
    "doc-options",
    "boat-check-docs",
    "node-checks-docs",
    "challenge-docs",
    "doc-constants",
    "doc-url-flags",
    "doc-titles",
    "challenge-count",
    "feature-table",
    "issue-templates",
    "ci-doc",
    "script-index",
    "changelog",
    "doc-tables",
    "doc-fences",
    "doc-http-links",
    "console-imports",
  ],
  tests: [
    "python-test-names",
    "node-check-exit",
    "sim-asserts",
    "fixtures-used",
    "pack-filenames",
    "empty-checks",
    "tool-usage",
  ],
  repo: [
    "claude-md",
    "instructions-tracked",
    "tool-config",
    "env-example",
    "executable-scripts",
    "line-endings",
    "large-files",
    "no-secrets",
    "gitignore-secrets",
    "shell-syntax",
    "json-syntax",
    "portable-paths",
    "editorconfig",
    "generated-attributes",
  ],
};
