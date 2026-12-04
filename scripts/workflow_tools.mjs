// Reads the GitHub Actions workflows without running them: a small YAML reader for the subset the
// workflows and dependabot.yml use, the jobs' matrix legs, schedules and pinned actions, and the
// reports built from them. The repository rules about CI (scripts/check_repo.mjs), the weekly
// triage (scripts/triage.mjs) and the CI reference page (docs/reference/ci.md) all read workflows
// through this file, so they agree on what a workflow says.
//
//   node scripts/workflow_tools.mjs --map              # every workflow: triggers, jobs, legs, limits
//   node scripts/workflow_tools.mjs --schedule         # the scheduled runs in week order (UTC)
//   node scripts/workflow_tools.mjs --actions          # every pinned action, its version and users
//   node scripts/workflow_tools.mjs --legs soak.yml    # one workflow's matrix legs with their env
//   node scripts/workflow_tools.mjs --required         # the gate jobs and what each waits for
//   node scripts/workflow_tools.mjs --doc --write      # refresh the generated table in docs/reference/ci.md
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isMain, parseOptions, writeArtifact } from "./cli_tools.mjs";

const USAGE = `Usage: node scripts/workflow_tools.mjs MODE [options]
Modes (one):
  --map             print every workflow with its triggers, jobs, matrix legs, time limits and needs
  --schedule        print the scheduled runs in week order, with their UTC day and time
  --actions         print every action the workflows use, its pinned commit and version, and its users
  --legs FILE       print one workflow's matrix legs, each with the env values it runs with
  --job FILE[:JOB]  print a job as a shell script: its run steps in order, with the values they run with
  --required        print the gate jobs (the required checks) and the jobs each waits for
  --doc             print the generated workflow table of docs/reference/ci.md
Options:
  --root DIR        read .github/workflows/ under another checkout
  --leg N           with --job, the matrix leg to write in, counted from 0 (default: 0)
  --format FORMAT   text (default), markdown or json
  --write           with --doc, rewrite the table in docs/reference/ci.md between its markers
  --check           with --doc, exit 1 when the page's table is out of date
  --json PATH       also write the result as JSON (- for standard output)
  -h, --help        show this help`;

export const REPO = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const lines = Symbol.for("yaml.lines");

// ---------------------------------------------------------------------------------------------
// YAML, the subset the workflows use: block mappings and sequences, flow sequences and mappings on
// one line, quoted and plain scalars, literal (|) and folded (>) blocks, and comments. Anchors,
// tags, multi-document files and multi-line flow collections are refused, not guessed.

class YamlError extends Error {}

function stripComment(text) {
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === quote) {
        if (quote === "'" && text[i + 1] === "'") i++;
        else quote = null;
      } else if (quote === '"' && c === "\\") i++;
    } else if ((c === "'" || c === '"') && (i === 0 || /[\s[{,:]/.test(text[i - 1]))) quote = c;
    else if (c === "#" && (i === 0 || /\s/.test(text[i - 1]))) return text.slice(0, i).trimEnd();
  }
  return text.trimEnd();
}

// Splits on a delimiter outside quotes, brackets and ${{ }} expressions.
function splitTop(text, delimiter) {
  const parts = [];
  let depth = 0;
  let quote = null;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === quote) {
        if (quote === "'" && text[i + 1] === "'") i++;
        else quote = null;
      } else if (quote === '"' && c === "\\") i++;
    } else if (c === "'" || c === '"') quote = c;
    else if (c === "[" || c === "{") depth++;
    else if (c === "]" || c === "}") depth--;
    else if (c === delimiter && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

function scalar(text, line) {
  const t = text.trim();
  if (t === "" || t === "~" || t === "null") return null;
  if (t[0] === "'") {
    if (t.length < 2 || t.at(-1) !== "'") throw new YamlError(`line ${line}: unclosed quote`);
    return t.slice(1, -1).replace(/''/g, "'");
  }
  if (t[0] === '"') {
    try {
      return JSON.parse(t);
    } catch {
      throw new YamlError(`line ${line}: unreadable double-quoted scalar`);
    }
  }
  if (t[0] === "[" || (t[0] === "{" && !t.startsWith("{{"))) return flow(t, line);
  if (t[0] === "&" || t[0] === "*" || t[0] === "!")
    throw new YamlError(`line ${line}: anchors, aliases and tags are not read`);
  if (t === "true") return true;
  if (t === "false") return false;
  if (/^-?\d+$/.test(t)) return Number(t);
  if (/^-?\d+\.\d+$/.test(t)) return Number(t);
  return t;
}

function flow(text, line) {
  const close = text[0] === "[" ? "]" : "}";
  if (text.at(-1) !== close) throw new YamlError(`line ${line}: a flow collection must close on its line`);
  const inner = text.slice(1, -1).trim();
  const items = inner ? splitTop(inner, ",").map((s) => s.trim()) : [];
  if (close === "]") return items.filter((s) => s !== "").map((s) => scalar(s, line));
  const out = {};
  const at = {};
  for (const item of items) {
    if (!item) continue;
    const colon = keyEnd(item);
    if (colon < 0) throw new YamlError(`line ${line}: expected key: value in a flow mapping`);
    const key = String(scalar(item.slice(0, colon), line));
    out[key] = scalar(item.slice(colon + 1), line);
    at[key] = line;
  }
  Object.defineProperty(out, lines, { value: at });
  return out;
}

// The index of the colon that ends a mapping key at the start of `text`, or -1 when the text is
// not `key: value` (the colon must be followed by a space or end the text).
function keyEnd(text) {
  if (text[0] === "'" || text[0] === '"') {
    const close = text.indexOf(text[0], 1);
    if (close < 0 || text[close + 1] !== ":") return -1;
    return close + 2 === text.length || /\s/.test(text[close + 2]) ? close + 1 : -1;
  }
  const m = /^[A-Za-z0-9_$.*/-][^:"'{}[\],#]*?:(?=\s|$)/.exec(text);
  return m ? m[0].length - 1 : -1;
}

// Parses YAML text into plain objects and arrays. Each mapping carries the 1-based line of each of
// its keys, and each sequence the line of each item, readable with lineOf(node, key).
export function parseYaml(text) {
  if (/^(---|\.\.\.)\s*$/m.test(text.replace(/^---\s*\n/, "")))
    throw new YamlError("multi-document files are not read");
  if (/^ *\t/m.test(text)) throw new YamlError("a tab indents a line; YAML indents with spaces");
  const raw = text.split("\n");
  const rows = raw.map((source, index) => {
    const body = source.replace(/\r$/, "");
    const indent = body.search(/\S/);
    return { line: index + 1, indent: indent < 0 ? -1 : indent, text: indent < 0 ? "" : body.slice(indent), body };
  });
  if (rows[0]?.text === "---") rows[0] = { ...rows[0], indent: -1, text: "" };
  let i = 0;
  const skip = () => {
    while (i < rows.length && (rows[i].indent < 0 || rows[i].text.startsWith("#"))) i++;
  };

  function blockScalar(style, parentIndent, line) {
    const collected = [];
    let indent = null;
    while (i < rows.length) {
      const row = rows[i];
      if (row.indent >= 0 && row.indent <= parentIndent) break;
      if (row.indent >= 0 && indent === null) indent = row.indent;
      collected.push(row.indent < 0 ? "" : row.body.slice(Math.min(indent ?? row.indent, row.indent)));
      i++;
    }
    while (collected.length && collected.at(-1) === "") collected.pop();
    if (!/^[|>][+-]?$/.test(style)) throw new YamlError(`line ${line}: unreadable block scalar header ${style}`);
    if (style[0] === "|") return collected.join("\n") + (style.endsWith("-") ? "" : "\n");
    const folded = collected
      .join("\n")
      .replace(/([^\n])\n(?!\n)/g, "$1 ")
      .replace(/\n\n/g, "\n");
    return folded + (style.endsWith("-") ? "" : "\n");
  }

  function value(rest, indent, line) {
    const text = stripComment(rest).trim();
    if (/^[|>][+-]?$/.test(text)) return blockScalar(text, indent, line);
    if (text !== "") return scalar(text, line);
    skip();
    if (i < rows.length && (rows[i].indent > indent || (rows[i].indent === indent && /^-(\s|$)/.test(rows[i].text))))
      return block(rows[i].indent);
    return null;
  }

  function block(indent) {
    skip();
    const first = rows[i];
    if (/^-(\s|$)/.test(first.text)) {
      const out = [];
      const at = [];
      for (;;) {
        skip();
        const row = rows[i];
        if (!row || row.indent !== indent || !/^-(\s|$)/.test(row.text)) break;
        const rest = row.text.slice(1);
        const inner = rest.replace(/^\s+/, "");
        at.push(row.line);
        if (inner && !/^[[{'"]/.test(inner) && keyEnd(stripComment(inner)) >= 0) {
          // "- key: value": a mapping whose first key sits on the dash's line
          const shift = indent + 1 + (rest.length - inner.length);
          rows[i] = { ...row, indent: shift, text: inner };
          out.push(block(shift));
        } else {
          i++;
          out.push(value(inner, indent, row.line));
        }
      }
      Object.defineProperty(out, lines, { value: at });
      if (i < rows.length) {
        skip();
        if (i < rows.length && rows[i].indent > indent)
          throw new YamlError(`line ${rows[i].line}: unexpected indentation`);
      }
      return out;
    }
    const out = {};
    const at = {};
    for (;;) {
      skip();
      const row = rows[i];
      if (!row || row.indent !== indent) {
        if (row && row.indent > indent) throw new YamlError(`line ${row.line}: unexpected indentation`);
        break;
      }
      if (/^-(\s|$)/.test(row.text)) break;
      const colon = keyEnd(row.text);
      if (colon < 0) throw new YamlError(`line ${row.line}: expected "key: value"`);
      const key = String(scalar(row.text.slice(0, colon), row.line));
      if (Object.hasOwn(out, key)) throw new YamlError(`line ${row.line}: the key ${key} is given twice`);
      i++;
      out[key] = value(row.text.slice(colon + 1), indent, row.line);
      at[key] = row.line;
    }
    Object.defineProperty(out, lines, { value: at });
    return out;
  }

  skip();
  if (i >= rows.length) return null;
  const doc = block(rows[i].indent);
  skip();
  if (i < rows.length) throw new YamlError(`line ${rows[i].line}: could not read "${rows[i].text.slice(0, 40)}"`);
  return doc;
}

// The 1-based line of a mapping's key or a sequence's item, or 1 when unknown.
export const lineOf = (node, key) => node?.[lines]?.[key] ?? 1;

// ---------------------------------------------------------------------------------------------
// Workflows

// Every workflow under .github/workflows/ as { file, name, text, doc }, by file name.
export function loadWorkflows(root = REPO) {
  const dir = path.join(root, ".github", "workflows");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /\.ya?ml$/.test(f))
    .sort()
    .map((f) => {
      const file = `.github/workflows/${f}`;
      const text = readFileSync(path.join(dir, f), "utf8");
      let doc;
      try {
        doc = parseYaml(text);
      } catch (error) {
        throw new Error(`${file}: ${error.message}`, { cause: error });
      }
      return { file, name: doc?.name ?? f, text, doc };
    });
}

export const jobsOf = (workflow) => Object.entries(workflow.doc?.jobs ?? {}).map(([id, job]) => ({ id, job }));

// The matrix legs of a job as plain objects (one empty object when it has no matrix). Lists are
// multiplied; `exclude` removes the combinations it matches; an `include` entry that fits existing
// combinations extends them and otherwise adds a leg, as GitHub does.
export function matrixLegs(job) {
  const matrix = job?.strategy?.matrix;
  if (!matrix || typeof matrix !== "object") return [{}];
  const keys = Object.keys(matrix).filter((k) => k !== "include" && k !== "exclude" && Array.isArray(matrix[k]));
  let legs = keys.length ? [{}] : [];
  for (const key of keys) legs = legs.flatMap((leg) => matrix[key].map((v) => ({ ...leg, [key]: v })));
  const fits = (leg, partial) => Object.entries(partial).every(([k, v]) => String(leg[k]) === String(v));
  for (const ex of Array.isArray(matrix.exclude) ? matrix.exclude : []) legs = legs.filter((leg) => !fits(leg, ex));
  for (const inc of Array.isArray(matrix.include) ? matrix.include : []) {
    const shared = Object.fromEntries(Object.entries(inc).filter(([k]) => keys.includes(k)));
    const targets = Object.keys(shared).length || !keys.length ? legs.filter((leg) => fits(leg, shared)) : legs;
    if (targets.length && (Object.keys(shared).length || keys.length)) {
      for (const leg of targets) {
        for (const [k, v] of Object.entries(inc)) {
          if (!keys.includes(k)) leg[k] = v;
        }
      }
    } else legs.push({ ...inc });
  }
  return legs.length ? legs : [{}];
}

// `${{ matrix.name }}` replaced from a leg; other expressions are left as written.
export function expandMatrix(text, leg) {
  return String(text).replace(/\$\{\{\s*matrix\.([\w-]+)\s*\}\}/g, (all, key) =>
    Object.hasOwn(leg, key) ? String(leg[key]) : all,
  );
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

// A five-field cron expression as { minute, hour, days, text }, days being weekday numbers (0 is
// Sunday) or null for every day. Only plain numbers, lists and `*` are read; anything else is null.
export function readCron(expression) {
  const fields = String(expression).trim().split(/\s+/);
  if (fields.length !== 5) return null;
  const [minute, hour, dom, month, dow] = fields;
  if (!/^\d+$/.test(minute) || !/^\d+$/.test(hour) || Number(minute) > 59 || Number(hour) > 23) return null;
  if (dom !== "*" || month !== "*") return { minute: Number(minute), hour: Number(hour), days: null, text: expression };
  let days = null;
  if (dow !== "*") {
    if (!/^\d(,\d)*$/.test(dow)) return null;
    days = [...new Set(dow.split(",").map((d) => Number(d) % 7))].sort();
  }
  const time = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")} UTC`;
  return {
    minute: Number(minute),
    hour: Number(hour),
    days,
    text: `${days ? days.map((d) => DAYS[d]).join(" and ") : "every day"} at ${time}`,
  };
}

// The triggers of a workflow in words, in a fixed order.
export function triggers(workflow) {
  const on = workflow.doc?.on;
  const out = [];
  if (!on) return out;
  const has = (name) =>
    typeof on === "string" ? on === name : Array.isArray(on) ? on.includes(name) : Object.hasOwn(on, name);
  if (has("push")) {
    const branches = on.push?.branches;
    out.push(`push to ${Array.isArray(branches) ? branches.join(", ") : "any branch"}`);
  }
  if (has("pull_request")) out.push("pull request");
  for (const entry of Array.isArray(on.schedule) ? on.schedule : [])
    out.push(readCron(entry.cron)?.text ?? `cron ${entry.cron}`);
  if (has("workflow_dispatch")) out.push("manual run");
  return out;
}

// Every scheduled run as { file, name, cron, day, hour, minute, text }, in week order from Monday.
export function schedule(workflows) {
  const out = [];
  for (const w of workflows)
    for (const entry of Array.isArray(w.doc?.on?.schedule) ? w.doc.on.schedule : []) {
      const cron = readCron(entry.cron);
      for (const day of cron?.days ?? [null])
        out.push({
          file: w.file,
          name: w.name,
          cron: entry.cron,
          day,
          hour: cron?.hour ?? null,
          minute: cron?.minute ?? null,
          text: cron
            ? `${day === null ? "every day" : DAYS[day]} at ${cron.text.split(" at ")[1]}`
            : `cron ${entry.cron}`,
        });
    }
  const order = (d) => (d === null ? -1 : (d + 6) % 7);
  return out.sort(
    (a, b) => order(a.day) - order(b.day) || a.hour - b.hour || a.minute - b.minute || a.file.localeCompare(b.file),
  );
}

// Every `uses:` in the workflows as { file, line, job, action, ref, version, pinned }.
export function actionUses(workflows) {
  const out = [];
  for (const w of workflows) {
    const rows = w.text.split("\n");
    for (const { id, job } of jobsOf(w))
      for (const [index, step] of (Array.isArray(job.steps) ? job.steps : []).entries()) {
        if (typeof step?.uses !== "string") continue;
        const line = lineOf(step, "uses");
        const [action, ref = ""] = step.uses.split("@");
        const comment = /#\s*(\S+)\s*$/.exec(rows[line - 1] ?? "")?.[1] ?? null;
        out.push({
          file: w.file,
          line,
          job: id,
          step: index,
          action,
          ref,
          version: comment,
          pinned: /^[0-9a-f]{40}$/.test(ref),
        });
      }
  }
  return out;
}

// The gate jobs of a workflow: jobs that run `if: always()` and read `toJSON(needs)`, which the
// main ruleset requires. Each is { id, name, needs, missing }, `missing` being the jobs the gate
// does not wait for (deploy jobs that wait for the gate itself are not missing).
export function gates(workflow) {
  const all = jobsOf(workflow);
  const out = [];
  for (const { id, job } of all) {
    const text = JSON.stringify(job);
    if (!/always\(\)/.test(String(job.if ?? "")) || !/toJSON\(needs\)/.test(text)) continue;
    const needs = [].concat(job.needs ?? []);
    const after = (other) => [].concat(other.needs ?? []).includes(id);
    out.push({
      id,
      name: job.name ?? id,
      needs,
      missing: all.filter((o) => o.id !== id && !needs.includes(o.id) && !after(o.job)).map((o) => o.id),
    });
  }
  return out;
}

// One row per job for the workflow map.
export function workflowMap(workflows) {
  return workflows.map((w) => ({
    file: w.file,
    name: w.name,
    triggers: triggers(w),
    gates: gates(w).map((g) => g.name),
    jobs: jobsOf(w).map(({ id, job }) => ({
      id,
      name: typeof job.name === "string" ? job.name : id,
      legs: matrixLegs(job).length,
      timeout_minutes: job["timeout-minutes"] ?? null,
      needs: [].concat(job.needs ?? []),
      report_only: job["continue-on-error"] === true,
    })),
  }));
}

// The legs of every job that names its leg (`LEG` in the job's env): { job, leg, env, command },
// `command` being the benchmark or soak command the leg runs with its env values written in.
export function namedLegs(workflow) {
  const out = [];
  for (const { id, job } of jobsOf(workflow)) {
    if (typeof job.env?.LEG !== "string") continue;
    for (const leg of matrixLegs(job)) {
      const env = Object.fromEntries(Object.entries(job.env).map(([k, v]) => [k, expandMatrix(v, leg)]));
      const step = (job.steps ?? []).find((s) => /scripts\/(soak|bench_node)\.mjs/.test(String(s?.run ?? "")));
      out.push({ job: id, leg: env.LEG, matrix: leg, env, command: step ? legCommand(step.run, env) : null });
    }
  }
  return out;
}

// A step's `node ... scripts/x.mjs ...` command with the job's env values in place of "$NAME", the
// array a `read -r -a` filled in place of "${name[@]}", and the CI-only --summary option removed.
export function legCommand(run, env) {
  let text = String(run).replace(/\\\n/g, " ");
  const arrays = {};
  for (const m of text.matchAll(/read -r -a (\w+) <<< "\$(\w+)"/g)) arrays[m[1]] = env[m[2]] ?? "";
  const start = text.search(/\bnode\b[^\n]*scripts\/(soak|bench_node)\.mjs/);
  if (start < 0) return null;
  text = text.slice(start).replace(/\n/g, " ");
  text = text.replace(/"\$\{(\w+)\[@\]\}"/g, (all, name) => (Object.hasOwn(arrays, name) ? arrays[name] : all));
  text = text.replace(/\s--summary\s+"\$GITHUB_STEP_SUMMARY"/g, "");
  text = text.replace(/"\$(\w+)"|\$(\w+)\b/g, (all, quoted, bare) => {
    const name = quoted ?? bare;
    if (!Object.hasOwn(env, name)) return all;
    return /^[\w./,:=-]*$/.test(env[name]) ? env[name] : `'${env[name]}'`;
  });
  return text.replace(/\s+/g, " ").trim();
}

// A job's steps as they run on one matrix leg: { name, uses } for an action, { name, run, env } for a
// script, `env` being the workflow's, the job's and the step's values with the leg written in.
export function jobSteps(workflow, job, leg = {}) {
  const values = (env) =>
    Object.fromEntries(Object.entries(env ?? {}).map(([name, value]) => [name, expandMatrix(String(value), leg)]));
  return (Array.isArray(job?.steps) ? job.steps : []).map((step) => {
    const name = expandMatrix(String(step.name ?? step.uses ?? "Run"), leg);
    if (step.run === undefined) return { name, uses: step.uses };
    return {
      name,
      run: String(step.run).trimEnd(),
      env: { ...values(workflow.doc?.env), ...values(job.env), ...values(step.env) },
      ...(step["working-directory"] ? { directory: step["working-directory"] } : {}),
    };
  });
}

// Those steps as a script to read or paste. A value only GitHub has (a secret, a run id) is left as a
// comment, and each step runs in its own subshell, so its values end with it.
export function jobScript(steps) {
  const quote = (value) => (/^[\w./,:=@-]+$/.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`);
  return steps
    .map((step) => {
      if (step.run === undefined) return `# ${step.name} (${step.uses ?? "no script"}): GitHub runs this action`;
      const env = Object.entries(step.env).map(([name, value]) =>
        value.includes("${{") ? `# ${name} comes from GitHub: ${value}` : `export ${name}=${quote(value)}`,
      );
      const cd = step.directory ? [`cd ${quote(step.directory)}`] : [];
      return [`# ${step.name}`, "(", ...env, ...cd, step.run, ")"].join("\n");
    })
    .join("\n\n");
}

// ---------------------------------------------------------------------------------------------
// Reports

const cell = (text) => String(text).replace(/[\\|]/g, "\\$&");
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// The generated table of docs/reference/ci.md: one row per job.
export function workflowTable(workflows) {
  const out = ["| Workflow | Runs on | Job | Legs | Limit | Waits for |", "|---|---|---|---|---|---|"];
  for (const w of workflowMap(workflows))
    for (const [index, job] of w.jobs.entries()) {
      const name = /\$\{\{/.test(job.name) ? `\`${job.id}\`` : job.name;
      out.push(
        `| ${index ? "" : `[${cell(w.name)}](../../${w.file})`} | ${index ? "" : cell(w.triggers.join("; "))} | ${cell(name)}${
          w.gates.includes(job.name) ? " (required)" : ""
        }${job.report_only ? " (report-only)" : ""} | ${job.legs} | ${
          typeof job.timeout_minutes === "number"
            ? `${job.timeout_minutes} min`
            : job.timeout_minutes
              ? "varies"
              : "none"
        } | ${cell(job.needs.join(", ")) || "—"} |`,
      );
    }
  return out.join("\n");
}

export const DOC = "docs/reference/ci.md";
const START = "<!-- workflows:start -->";
const END = "<!-- workflows:end -->";

// The page with its generated table replaced, or null when the page has no markers.
export function refreshDoc(page, workflows) {
  const from = page.indexOf(START);
  const to = page.indexOf(END);
  if (from < 0 || to < from) return null;
  return `${page.slice(0, from + START.length)}\n${workflowTable(workflows)}\n${page.slice(to)}`;
}

function main(argv) {
  const flags = ["map", "schedule", "actions", "required", "doc"];
  const { help, args } = parseOptions(
    argv,
    ["legs", "job", "leg", "root", "format", "json"],
    [...flags, "write", "check"],
  );
  if (help) {
    console.log(USAGE);
    return 0;
  }
  const modes = [...flags, "legs", "job"];
  const chosen = modes.filter((name) => args[name] !== undefined);
  if (chosen.length !== 1) throw new Error(`Choose one mode: ${modes.map((m) => `--${m}`).join(", ")}.`);
  if (args.leg !== undefined && !args.job) throw new Error("--leg goes with --job.");
  const mode = chosen[0];
  const format = args.format ?? "text";
  if (!["text", "markdown", "json"].includes(format)) throw new Error("--format must be text, markdown or json.");
  if ((args.write || args.check) && mode !== "doc") throw new Error("--write and --check go with --doc.");
  const root = args.root ? path.resolve(args.root) : REPO;
  const workflows = loadWorkflows(root);
  if (!workflows.length) throw new Error(`There are no workflows under ${path.join(root, ".github/workflows")}.`);
  const named = (file) => {
    const wanted = path.basename(file);
    const workflow = workflows.find((w) => path.basename(w.file) === wanted);
    if (workflow) return workflow;
    throw new Error(
      `There is no workflow ${wanted}; there are ${workflows.map((w) => path.basename(w.file)).join(", ")}.`,
    );
  };
  let result;
  let code = 0;
  const out = [];
  if (mode === "map") {
    result = workflowMap(workflows);
    if (format === "markdown") out.push(workflowTable(workflows));
    else
      for (const w of result) {
        out.push(`${w.file}: ${w.name}`);
        out.push(`  runs on: ${w.triggers.join("; ") || "nothing"}`);
        for (const job of w.jobs)
          out.push(
            `  ${job.id}: ${plural(job.legs, "leg")}, ${job.timeout_minutes ?? "no"}${typeof job.timeout_minutes === "number" ? " min" : ""} limit${
              job.needs.length ? `, after ${job.needs.join(", ")}` : ""
            }${w.gates.includes(job.name) ? ", required" : ""}${job.report_only ? ", report-only" : ""}`,
          );
      }
  } else if (mode === "schedule") {
    result = schedule(workflows);
    if (format === "markdown") {
      out.push("| When (UTC) | Workflow | Cron |", "|---|---|---|");
      for (const s of result) out.push(`| ${s.text} | ${cell(s.name)} | \`${s.cron}\` |`);
    } else for (const s of result) out.push(`${s.text.padEnd(26)} ${s.name} (${s.file}, cron ${s.cron})`);
    if (!result.length) out.push("No workflow runs on a schedule.");
  } else if (mode === "actions") {
    const uses = actionUses(workflows);
    const byAction = new Map();
    for (const u of uses) {
      if (!byAction.has(u.action)) byAction.set(u.action, []);
      byAction.get(u.action).push(u);
    }
    result = [...byAction.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([action, list]) => ({
        action,
        refs: [...new Set(list.map((u) => u.ref))],
        versions: [...new Set(list.map((u) => u.version).filter(Boolean))],
        pinned: list.every((u) => u.pinned),
        uses: list.length,
        files: [...new Set(list.map((u) => path.basename(u.file)))],
      }));
    if (format === "markdown") {
      out.push("| Action | Version | Commit | Used in |", "|---|---|---|---|");
      for (const a of result)
        out.push(
          `| ${a.action} | ${a.versions.join(", ") || "?"} | \`${a.refs.map((r) => r.slice(0, 12)).join("`, `")}\` | ${a.files.join(", ")} |`,
        );
    } else
      for (const a of result)
        out.push(
          `${a.action.padEnd(34)} ${(a.versions.join(", ") || "?").padEnd(8)} ${a.refs.map((r) => r.slice(0, 12)).join(", ")}  ${plural(a.uses, "use")} in ${a.files.join(", ")}${
            a.refs.length > 1 ? "  (more than one commit)" : ""
          }${a.pinned ? "" : "  (not pinned to a commit)"}`,
        );
  } else if (mode === "required") {
    result = workflows.flatMap((w) => gates(w).map((g) => ({ file: w.file, ...g })));
    for (const g of result) {
      out.push(`${g.name} (${g.file}, job ${g.id}) waits for: ${g.needs.join(", ") || "nothing"}`);
      if (g.missing.length) out.push(`  not waited for: ${g.missing.join(", ")}`);
    }
    if (!result.length) out.push("No workflow has a gate job.");
  } else if (mode === "job") {
    const [file, id] = args.job.split(":");
    const workflow = named(file);
    const jobs = jobsOf(workflow);
    const job = id === undefined && jobs.length === 1 ? jobs[0] : jobs.find((j) => j.id === id);
    if (!job) throw new Error(`Name one of the jobs of ${file}: ${jobs.map((j) => `${file}:${j.id}`).join(", ")}.`);
    const legs = matrixLegs(job.job);
    const at = args.leg === undefined ? 0 : Number(args.leg);
    if (!Number.isInteger(at) || at < 0 || at >= Math.max(1, legs.length))
      throw new Error(`--leg is a whole number from 0 to ${Math.max(1, legs.length) - 1}.`);
    result = { file: workflow.file, job: job.id, leg: legs[at] ?? {}, steps: jobSteps(workflow, job.job, legs[at]) };
    out.push(jobScript(result.steps));
  } else if (mode === "legs") {
    const workflow = named(args.legs);
    const commands = namedLegs(workflow);
    result = jobsOf(workflow).map(({ id, job }) => ({
      job: id,
      legs: matrixLegs(job).map((leg) => {
        const known = commands.find((n) => n.job === id && JSON.stringify(n.matrix) === JSON.stringify(leg));
        return { matrix: leg, ...(known ? { leg: known.leg, command: known.command } : {}) };
      }),
    }));
    for (const job of result) {
      out.push(`${job.job}: ${plural(job.legs.length, "leg")}`);
      for (const leg of job.legs) {
        const values = Object.entries(leg.matrix).map(([k, v]) => `${k}=${v}`);
        out.push(`  ${leg.leg ?? (values.join(" ") || "(no matrix)")}`);
        if (leg.command) out.push(`    ${leg.command}`);
      }
    }
  } else if (mode === "doc") {
    const file = path.join(root, DOC);
    const table = workflowTable(workflows);
    result = { table };
    if (args.write || args.check) {
      if (!existsSync(file)) throw new Error(`There is no ${DOC}.`);
      const page = readFileSync(file, "utf8");
      const fresh = refreshDoc(page, workflows);
      if (fresh === null) throw new Error(`${DOC} has no ${START} and ${END} markers.`);
      if (fresh === page) console.error(`workflow_tools: ${DOC} is up to date`);
      else if (args.write) {
        writeArtifact(file, fresh);
        console.error(`workflow_tools: rewrote the workflow table in ${DOC}`);
      } else {
        console.error(
          `workflow_tools: the workflow table in ${DOC} is out of date; run node scripts/workflow_tools.mjs --doc --write`,
        );
        code = 1;
      }
    } else out.push(table);
  }
  if (format === "json") console.log(JSON.stringify(result, null, 2));
  else if (out.length) console.log(out.join("\n"));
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
    console.error(`workflow_tools: ${error.message}`);
    process.exitCode = 2;
  }
}
