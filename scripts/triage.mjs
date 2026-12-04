// The weekly triage (ROADMAP "Every week"): turns the Thursday city soak's summary and the Monday
// benchmark matrix's reports into a list of items to act on. Each item is one failed route, one
// harness failure or one leg without a result, with the command that reproduces it on Boat, a
// first step, and whether it is new this week, has been failing for weeks, or comes and goes.
// A failed leg becomes a fix with a Node check, or a line in ROADMAP 1.8; this prints both forms.
//
//   node scripts/triage.mjs --soak soak-summary.json                       # the soak's items
//   node scripts/triage.mjs --bench benchmark.json,run.json                # benchmark reports' items
//   node scripts/triage.mjs --soak this.json --previous last-triage.json   # new, recurring, fixed
//   node scripts/triage.mjs --soak this.json --format issue                # a weekly issue body
//   node scripts/triage.mjs --soak this.json --format roadmap              # lines for ROADMAP 1.8
//   node scripts/triage.mjs --soak this.json --json triage.json            # next week's --previous
import { createHash } from "node:crypto";
import path from "node:path";
import { isMain, parseOptions, readJson, wholeNumber, writeArtifact } from "./cli_tools.mjs";
import { loadWorkflows, namedLegs, REPO } from "./workflow_tools.mjs";

const USAGE = `Usage: node scripts/triage.mjs (--soak SUMMARY.json | --bench REPORT[,REPORT...] | --hard REPORT) [options]
  --soak FILE        a soak summary (scripts/soak_summary.py --json; the soak-summary artifact)
  --bench LIST       benchmark reports (scripts/bench_node.mjs --json; the benchmark-* and leg artifacts)
  --hard FILE        the hard city slice's report (scripts/soak.mjs --mode hard --json; the hard-city artifact)
  --previous FILE    last week's triage (--json output): marks items new, recurring or flaky, lists the fixed
  --week DATE        this triage's date, YYYY-MM-DD (default: today), recorded for next week
  --run URL          the workflow run's address, linked from the issue body
  --format FORMAT    text (default), markdown, issue, roadmap or json
  --only KIND        keep drive, harness or coverage items
  --overdue N        mark an item overdue after failing N weeks in a row (default: 3)
  --check MODE       exit 1 on: any (any item), new (an item not in --previous) or overdue
  --root DIR         read the workflows of another checkout
  --json PATH        also write the triage as JSON (- for standard output)
  -h, --help         show this help`;

export const FORMAT = "jev-triage/1";
const SOAK_FORMAT = "jev-soak-summary/1";
const KINDS = ["drive", "harness", "coverage"];

// What to do first, by the kind of failure.
const FIRST_STEPS = [
  [
    /simulation error/,
    "A step threw: read the stack in the leg's server.log and the route's simulation_error, then reproduce it with a Node check that steps the same World (scripts/test_simulation_errors.mjs shows the shape).",
  ],
  [
    /collision/,
    "A collision: rerun the route with --diagnostics 1 and read the incident, then replay it in the app with the route's seed.",
  ],
  [
    /timeout|stuck/,
    "The car stopped making progress: rerun the route with --diagnostics 1 and --trace, and look for the hold or the blocked candidate in the last decisions.",
  ],
  [
    /harness|stopped|no result|unreadable|skipped/,
    "The harness, not a drive: read the leg's log for a setup failure or a time limit, and rerun the leg before anything else.",
  ],
];
const AUDIT_STEP =
  "A road-rule audit failed: rerun the route, read the event list for the audit's event, and check the feature's reference page for the shared test that decides it.";

export function firstStep(reasons) {
  const text = reasons.join(", ").toLowerCase();
  for (const [pattern, step] of FIRST_STEPS) if (pattern.test(text)) return step;
  return AUDIT_STEP;
}

// A short stable id from an item's leg, configuration, route and kind, so the same failure keeps
// its id from week to week whatever order the legs come in. Reasons are left out: a route that
// fails for a different reason next week is the same item with new reasons.
export function itemId(item) {
  const key = [
    item.kind,
    item.leg,
    item.config ?? "",
    item.route ?? "",
    item.kind === "drive" ? "" : item.reasons.join("|"),
  ];
  return createHash("sha256").update(key.join("\n")).digest("hex").slice(0, 10);
}

// One soak failure line (scripts/soak_summary.py: leg_failures) as { kind, config, route, reasons }.
export function readFailureLine(line) {
  let m = /^(?:(\S+) )?(harness error|stopped): (.*)$/.exec(line);
  if (m) return { kind: "harness", config: m[1] ?? null, route: null, reasons: [`${m[2]}: ${m[3]}`] };
  m = /^skipped configurations \((\d+)\): (.*)$/.exec(line);
  if (m) return { kind: "coverage", config: null, route: null, reasons: [`skipped configurations: ${m[2]}`] };
  if (/^harness marked the leg failed/.test(line))
    return { kind: "harness", config: null, route: null, reasons: [line] };
  m = /^(?:(\S+) )?([^\s:]+): (.*)$/.exec(line);
  if (m)
    return {
      kind: "drive",
      config: m[1] ?? null,
      route: m[2],
      reasons: m[3]
        .split(", ")
        .map((r) => r.trim())
        .filter(Boolean),
    };
  return { kind: "harness", config: null, route: null, reasons: [line] };
}

const quote = (text) => (/^[\w./,:=@-]+$/.test(text) ? text : `'${text.replace(/'/g, "'\\''")}'`);

// A leg's command narrowed to one configuration or route, wrapped to run on Boat with the server.
export function boatCommand(command, { only } = {}) {
  if (!command) return null;
  let text = command.replace(/\s--json\s+\S+/, "").replace(/\s--baseline\s+\S+/, "");
  if (only) text += ` --only ${quote(only)}`;
  const port = /--port (\d+)/.exec(text)?.[1] ?? "8331";
  return `scripts/boat-check.sh -- "PORT=${port} uv run --locked server.py > server.log 2>&1 & bash .github/workflows/wait-for-local-server.sh ${port} /bench \\$! && ${text.replace(/[\\"]/g, "\\$&")}"`;
}

// The soak's legs by name, each with the command its workflow job runs.
export function soakLegs(root = REPO) {
  const workflow = loadWorkflows(root).find((w) => path.basename(w.file) === "soak.yml");
  const legs = new Map();
  if (workflow) for (const leg of namedLegs(workflow)) legs.set(leg.leg, leg);
  return legs;
}

// The items of a soak summary. `legs` maps a leg's name to its workflow command (soakLegs()).
export function soakItems(summary, legs = new Map()) {
  if (summary?.format !== SOAK_FORMAT || !Array.isArray(summary.legs))
    throw new Error(`expected a ${SOAK_FORMAT} file (scripts/soak_summary.py --json)`);
  const items = [];
  for (const leg of summary.legs) {
    const command = legs.get(leg.leg)?.command ?? null;
    if (leg.status === "missing" || leg.status === "unreadable") {
      items.push({
        kind: "coverage",
        leg: leg.leg,
        config: null,
        route: null,
        reasons: [leg.status === "missing" ? "no result" : String(leg.detail ?? "unreadable result")],
        reproduce: boatCommand(command),
      });
      continue;
    }
    for (const line of leg.failures ?? []) {
      const item = { leg: leg.leg, ...readFailureLine(line) };
      // A soak leg narrows by configuration (soak.mjs --only); a benchmark leg by route (bench_node.mjs --only).
      const soak = /scripts\/soak\.mjs/.test(command ?? "");
      item.reproduce = boatCommand(command, { only: soak ? item.config : item.route });
      items.push(item);
    }
  }
  return items;
}

// The items of one benchmark report (bench_node.mjs --json): its failed routes, or the reason it
// stopped. The leg is named by the report's conditions.
export function benchItems(report, source = "report") {
  const config = report?.config;
  if (!config || !Array.isArray(report.results))
    throw new Error(`${source}: expected a benchmark report with config and results`);
  const leg = [
    config.map ?? "kitsilano",
    `${config.features ?? "bare"} world`,
    config.weather ?? "dry",
    ...(config.park ? ["parking"] : []),
    ...(config.hour !== undefined ? [`hour ${config.hour}`] : []),
    ...(config.seed !== undefined && config.seed !== 1 ? [`seed ${config.seed}`] : []),
  ].join(", ");
  const command = [
    "node --experimental-default-type=module scripts/bench_node.mjs --port 8331",
    `--map ${quote(String(config.map ?? "kitsilano"))}`,
    `--features ${config.features ?? "bare"} --weather ${config.weather ?? "dry"}`,
    `--seed ${config.seed ?? 1} --count ${config.count ?? 12}`,
    ...(config.park ? ["--park 1"] : []),
    ...(config.hour !== undefined ? [`--hour ${config.hour}`] : []),
    ...(config.brain && config.brain !== "rules" ? [`--brain ${quote(String(config.brain))}`] : []),
    "--check 1",
  ].join(" ");
  const live = config.brain && config.brain !== "rules";
  const items = [];
  for (const route of report.results) {
    if (route?.pass !== false) continue;
    const reasons =
      Array.isArray(route.failures) && route.failures.length ? [...new Set(route.failures.map(String))] : ["failed"];
    if (route.simulation_error && !reasons.includes("simulation error")) reasons.unshift("simulation error");
    items.push({
      kind: "drive",
      leg,
      config: null,
      route: String(route.id),
      reasons,
      // (a model's drive costs credits to rerun, so only Rules drives carry a command)
      reproduce: live ? null : boatCommand(command, { only: String(route.id) }),
    });
  }
  if (report.stopped)
    items.push({
      kind: "harness",
      leg,
      config: null,
      route: null,
      reasons: [`stopped: ${report.stopped}`],
      reproduce: live ? null : boatCommand(command),
    });
  return items;
}

// The items of a soak report (scripts/soak.mjs --json), the form the hard city slice uploads: one
// per failed route of each configuration, and one per configuration the harness could not run.
// `leg` names the slice; each item's command reruns its configuration alone.
export function soakRunItems(report, { leg = "hard city slice", mode = "hard" } = {}) {
  const runs = report?.runs;
  if (!Array.isArray(runs)) throw new Error("expected a soak report with a runs array (scripts/soak.mjs --json)");
  const command = `node --experimental-default-type=module scripts/soak.mjs --port 8331 --mode ${mode}`;
  const items = [];
  for (const run of runs) {
    const config = typeof run?.id === "string" ? run.id : null;
    const reproduce = boatCommand(command, { only: config });
    for (const key of ["harness_error", "stopped"])
      if (run?.[key])
        items.push({
          kind: "harness",
          leg,
          config,
          route: null,
          reasons: [`${key === "stopped" ? "stopped" : "harness error"}: ${run[key]}`],
          reproduce,
        });
    for (const route of Array.isArray(run?.results) ? run.results : []) {
      const reasons = Array.isArray(route.failures) ? [...new Set(route.failures.map(String))] : [];
      if (route.simulation_error && !reasons.includes("simulation error")) reasons.unshift("simulation error");
      if (route.pass !== false && !reasons.length) continue;
      items.push({
        kind: "drive",
        leg,
        config,
        route: String(route.id),
        reasons: reasons.length ? reasons : ["failed"],
        reproduce,
      });
    }
  }
  return items;
}

// Items with ids, first steps and history. `previous` is an earlier triage (or null): an item it
// held is recurring (its weeks count up), one it held as fixed is flaky, and its open items that
// are gone now are listed as fixed.
export function triage(items, { previous = null, week = null, overdue = 3 } = {}) {
  const before = new Map((previous?.items ?? []).map((item) => [item.id, item]));
  const wasFixed = new Map((previous?.fixed ?? []).map((item) => [item.id, item]));
  const seen = new Set();
  const out = [];
  for (const raw of items) {
    const item = { id: itemId(raw), ...raw, first_step: firstStep(raw.reasons) };
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    const old = before.get(item.id);
    const back = wasFixed.get(item.id);
    if (old) {
      item.status = "recurring";
      item.weeks = (old.weeks ?? 1) + 1;
      item.first_seen = old.first_seen ?? previous.week ?? null;
      if (old.status === "flaky" || old.flaky) item.flaky = true;
    } else if (back) {
      item.status = "flaky";
      item.flaky = true;
      item.weeks = 1;
      item.first_seen = back.first_seen ?? null;
    } else {
      item.status = previous ? "new" : "open";
      item.weeks = 1;
      item.first_seen = week;
    }
    item.overdue = item.weeks >= overdue;
    out.push(item);
  }
  const rank = (item) => (item.overdue ? 0 : item.status === "new" ? 1 : item.status === "flaky" ? 2 : 3);
  out.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) ||
      a.leg.localeCompare(b.leg) ||
      a.id.localeCompare(b.id),
  );
  const fixed = [...before.values()]
    .filter((item) => !seen.has(item.id))
    .map(({ id, kind, leg, config, route, reasons, first_seen, weeks }) => ({
      id,
      kind,
      leg,
      config,
      route,
      reasons,
      first_seen,
      weeks,
    }));
  // Routes that fail for the same reason in several legs usually share one cause.
  const byReason = new Map();
  for (const item of out)
    if (item.kind === "drive")
      for (const reason of item.reasons) {
        if (!byReason.has(reason)) byReason.set(reason, []);
        byReason.get(reason).push(item.id);
      }
  const groups = [...byReason.entries()]
    .map(([reason, ids]) => ({
      reason,
      items: ids,
      legs: new Set(ids.map((id) => out.find((i) => i.id === id).leg)).size,
    }))
    .sort((a, b) => b.items.length - a.items.length || a.reason.localeCompare(b.reason));
  const count = (test) => out.filter(test).length;
  return {
    format: FORMAT,
    week,
    previous_week: previous?.week ?? null,
    counts: {
      items: out.length,
      drive: count((i) => i.kind === "drive"),
      harness: count((i) => i.kind === "harness"),
      coverage: count((i) => i.kind === "coverage"),
      new: count((i) => i.status === "new"),
      recurring: count((i) => i.status === "recurring"),
      flaky: count((i) => i.flaky === true),
      overdue: count((i) => i.overdue),
      fixed: fixed.length,
    },
    items: out,
    groups,
    fixed,
  };
}

const where = (item) => [item.leg, item.config, item.route].filter(Boolean).join(" / ");
const label = (item) =>
  `${item.overdue ? `overdue, week ${item.weeks}` : item.status === "recurring" ? `week ${item.weeks}` : item.status}${
    item.flaky && item.status !== "flaky" ? ", flaky" : ""
  }`;
const cell = (text) => String(text).replace(/[\\|]/g, "\\$&").replace(/\n/g, " ");

export function triageText(report) {
  const c = report.counts;
  const out = [
    `Weekly triage${report.week ? ` for ${report.week}` : ""}: ${c.items} item${c.items === 1 ? "" : "s"} (${c.drive} drive, ${c.harness} harness, ${c.coverage} coverage)` +
      (report.previous_week
        ? `; ${c.new} new, ${c.recurring} recurring, ${c.fixed} fixed since ${report.previous_week}`
        : ""),
  ];
  for (const item of report.items) {
    out.push(
      "",
      `${item.id}  [${label(item)}] ${item.kind}: ${where(item)}`,
      `  why: ${item.reasons.join(", ")}`,
      `  first: ${item.first_step}`,
    );
    if (item.reproduce) out.push(`  run: ${item.reproduce}`);
  }
  if (report.groups.some((g) => g.items.length > 1)) {
    out.push("", "Shared reasons (one cause is likely):");
    for (const g of report.groups.filter((g) => g.items.length > 1))
      out.push(`  ${g.reason}: ${g.items.length} routes in ${g.legs} leg${g.legs === 1 ? "" : "s"}`);
  }
  if (report.fixed.length) {
    out.push("", "No longer failing:");
    for (const item of report.fixed) out.push(`  ${item.id}  ${where(item)} (${item.reasons.join(", ")})`);
  }
  return out.join("\n");
}

export function triageMarkdown(report) {
  const c = report.counts;
  const out = ["## Weekly triage", ""];
  if (!c.items) out.push("Nothing to triage: every leg passed.");
  else {
    out.push(
      `${c.items} item${c.items === 1 ? "" : "s"}: ${c.drive} drive, ${c.harness} harness, ${c.coverage} coverage.` +
        (report.previous_week
          ? ` Since ${report.previous_week}: ${c.new} new, ${c.recurring} recurring, ${c.flaky} flaky, ${c.overdue} overdue, ${c.fixed} fixed.`
          : ""),
      "",
      "| Item | Status | Where | Why |",
      "|---|---|---|---|",
    );
    for (const item of report.items)
      out.push(`| \`${item.id}\` | ${label(item)} | ${cell(where(item))} | ${cell(item.reasons.join(", "))} |`);
  }
  if (report.fixed.length) out.push("", `No longer failing: ${report.fixed.map((i) => cell(where(i))).join("; ")}.`);
  return `${out.join("\n")}\n`;
}

// A GitHub issue for the week: a checklist with each item's reproduce command and first step.
export function triageIssue(report, { run = null } = {}) {
  const c = report.counts;
  const out = [
    `# Weekly triage${report.week ? `, ${report.week}` : ""}: ${c.items} item${c.items === 1 ? "" : "s"}`,
    "",
    run ? `From [this run](${run}).` : "From the weekly city soak and benchmark matrix.",
    "Each item becomes a fix with a Node check, or a line in ROADMAP 1.8. Tick an item when one of the two has merged.",
  ];
  for (const item of report.items) {
    out.push(
      "",
      `- [ ] \`${item.id}\` **${where(item)}** (${label(item)}): ${item.reasons.join(", ")}`,
      `  - First step: ${item.first_step}`,
    );
    if (item.reproduce) out.push("  - Reproduce on Boat:", "    ```sh", `    ${item.reproduce}`, "    ```");
  }
  const shared = report.groups.filter((g) => g.items.length > 1);
  if (shared.length) {
    out.push("", "## Shared reasons", "");
    for (const g of shared) out.push(`- ${g.reason}: ${g.items.map((id) => `\`${id}\``).join(", ")}`);
  }
  if (report.fixed.length) {
    out.push("", "## No longer failing", "");
    for (const item of report.fixed) out.push(`- \`${item.id}\` ${where(item)}`);
  }
  return `${out.join("\n")}\n`;
}

// One line per item for ROADMAP 1.8, the form a failure takes when it is recorded and not fixed.
export function triageRoadmap(report) {
  return report.items
    .filter((item) => item.kind === "drive")
    .map(
      (item) =>
        `- [ ] ${where(item)}: ${item.reasons.join(", ")}${report.week ? ` (weekly triage, ${report.week}` : " (weekly triage"}, item ${item.id}).`,
    )
    .join("\n");
}

function main(argv) {
  const { help, args } = parseOptions(argv, [
    "soak",
    "bench",
    "hard",
    "previous",
    "week",
    "run",
    "format",
    "only",
    "overdue",
    "check",
    "root",
    "json",
  ]);
  if (help) {
    console.log(USAGE);
    return 0;
  }
  if (!args.soak && !args.bench && !args.hard)
    throw new Error(
      "Name a soak summary (--soak), benchmark reports (--bench) or the hard city slice's report (--hard).",
    );
  const format = args.format ?? "text";
  if (!["text", "markdown", "issue", "roadmap", "json"].includes(format))
    throw new Error("--format must be text, markdown, issue, roadmap or json.");
  if (args.only && !KINDS.includes(args.only)) throw new Error(`--only must be one of ${KINDS.join(", ")}.`);
  if (args.check && !["any", "new", "overdue"].includes(args.check))
    throw new Error("--check must be any, new or overdue.");
  if (args.check === "new" && !args.previous) throw new Error("--check new needs --previous.");
  if (args.week && !/^\d{4}-\d{2}-\d{2}$/.test(args.week)) throw new Error("--week is a date written YYYY-MM-DD.");
  if (args.run && !/^https:\/\//.test(args.run)) throw new Error("--run is an https address.");
  const week = args.week ?? new Date().toISOString().slice(0, 10);
  let items = [];
  if (args.soak) {
    try {
      items.push(...soakItems(readJson(args.soak), soakLegs(args.root ? path.resolve(args.root) : REPO)));
    } catch (error) {
      throw new Error(`${args.soak}: ${error.message}`);
    }
  }
  for (const file of args.bench ? args.bench.split(",").filter(Boolean) : [])
    items.push(...benchItems(readJson(file), file));
  if (args.hard) {
    try {
      items.push(...soakRunItems(readJson(args.hard)));
    } catch (error) {
      throw new Error(`${args.hard}: ${error.message}`);
    }
  }
  if (args.only) items = items.filter((item) => item.kind === args.only);
  let previous = null;
  if (args.previous) {
    previous = readJson(args.previous);
    if (previous?.format !== FORMAT)
      throw new Error(`${args.previous} is not a ${FORMAT} file (the --json output of an earlier triage).`);
  }
  const report = triage(items, {
    previous,
    week,
    overdue: wholeNumber("overdue", args.overdue, 3, { min: 1, max: 520 }),
  });
  if (args.run) report.run = args.run;
  const text =
    format === "json"
      ? JSON.stringify(report, null, 2)
      : format === "markdown"
        ? triageMarkdown(report).trimEnd()
        : format === "issue"
          ? triageIssue(report, { run: args.run }).trimEnd()
          : format === "roadmap"
            ? triageRoadmap(report)
            : triageText(report);
  if (text) console.log(text);
  if (args.json) {
    const saved = `${JSON.stringify(report, null, 2)}\n`;
    if (args.json === "-") process.stdout.write(saved);
    else writeArtifact(args.json, saved);
  }
  const c = report.counts;
  if (args.check === "any" && c.items) return 1;
  if (args.check === "new" && c.new) return 1;
  if (args.check === "overdue" && c.overdue) return 1;
  return 0;
}

if (isMain(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(`triage: ${error.message}`);
    process.exitCode = 2;
  }
}
