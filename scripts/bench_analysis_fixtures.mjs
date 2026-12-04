// Saved runs for the benchmark analysis checks (scripts/test_k3_bench-analysis_*.mjs): the committed
// reports themselves, so that the tools are checked on what they read in use.
import { fileURLToPath } from "node:url";
import { readJson } from "./cli_tools.mjs";
import { describeReport } from "./run_groups.mjs";

// The path of a committed run (`20261203-233248-jev`) or published result (`2026-11-21/rules-arena`).
export const savedPath = (name) =>
  fileURLToPath(new URL(`../data/${name.includes("/") ? "results" : "runs"}/${name}.json`, import.meta.url));
export const savedRun = (name) => readJson(savedPath(name));
export const savedEntry = (name) => describeReport(savedRun(name), name);

// A 12-route Kitsilano run as if it had driven the map's held-out routes, told apart by its seeds alone.
export function asHeldout(report) {
  const id = (i) => `s${101 + Math.floor(i / 4)}-${(i % 4) + 1}`;
  return {
    ...report,
    config: { ...report.config, seed: 101, seeds: [101, 102, 103] },
    results: report.results.map((result, i) => ({ ...result, id: id(i) })),
  };
}

// What a tool's `main` prints, with its exit status.
export function printed(main, argv) {
  let text = "";
  const write = process.stdout.write;
  const out = (part) => {
    text += part;
    return true;
  };
  process.stdout.write = out;
  try {
    const status = main(argv, { out });
    return { status, text };
  } finally {
    process.stdout.write = write;
  }
}
