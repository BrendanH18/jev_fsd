// Writes a starter agent module for a new driver (the --scaffold option of scripts/check_driver.mjs).
import { statSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { checkLocalDriverId } from "./local_recording.mjs";
import { isId } from "./recording_artifacts.mjs";

const header = (id, label) => `export default {
  id: ${JSON.stringify(id)},
  label: ${JSON.stringify(label)},`;

// Each template is a whole module that imports nothing, so it runs from any folder.
export const TEMPLATES = {
  progress: {
    about: "prefers a clear forward manoeuvre with the most predicted progress (the default)",
    text: (id, label) => `// A starter agent for Jev FSD. Keep only the logic you want to evaluate.
${header(id, label)}
  create: () => ({
    async decide(_snapshot, eligible, _request, _signal) {
      // Prefer a clear forward manoeuvre with the most predicted progress.
      const clear = eligible.filter((candidate) => !candidate.flagged && candidate.id !== "hard_brake");
      const best = clear.reduce((first, candidate) =>
        !first || candidate.sim.progress_m > first.sim.progress_m ? candidate : first, null);
      const choice = best ?? eligible.find((candidate) => candidate.id === "hard_brake");
      if (!choice) return null; // Let the harness fall back to Rules.
      return { motion: choice.id === "hard_brake" ? "stop" : "drive", candidateId: choice.id };
    },
  }),
};
`,
  },
  scored: {
    about: "scores each clear manoeuvre on speed, lane position, clearance and progress, with weights to tune",
    text: (id, label) => `// A scored starter agent for Jev FSD: change the weights, or add a term of your own.
const WEIGHTS = { speed: 2, lane: 3, clearance: 6, progress: 0.3 };
const GAP_M = 5; // a smaller predicted gap than this costs

function cost(candidate, target) {
  const s = candidate.sim;
  return (
    WEIGHTS.speed * Math.abs(s.end_speed - target) +
    WEIGHTS.lane * Math.abs(s.lane_err_end ?? 0) +
    WEIGHTS.clearance * Math.max(0, GAP_M - (s.min_gap_m ?? GAP_M)) -
    WEIGHTS.progress * s.progress_m
  );
}

${header(id, label)}
  create: () => ({
    async decide(snapshot, eligible, _request, _signal) {
      const clear = eligible.filter((candidate) => !candidate.flagged);
      if (!clear.length) return null; // Let the harness fall back to Rules.
      // The sensing target already slows for curves, signals and traffic ahead; never aim above it.
      const target = Math.min(snapshot.target?.v ?? snapshot.limit ?? 0, snapshot.limit ?? Infinity);
      let best = clear[0];
      for (const candidate of clear) if (cost(candidate, target) < cost(best, target)) best = candidate;
      return {
        motion: best.id === "hard_brake" ? "stop" : "drive",
        candidateId: best.id,
        meta: { source: ${JSON.stringify(id)}, model: ${JSON.stringify(id)}, latency_ms: 0, input_tokens: 0, cost_usd: 0 },
      };
    },
  }),
};
`,
  },
  stateful: {
    about: "remembers its last choice and keeps it while it stays close to the best, with fresh memory per run",
    text: (
      id,
      label,
    ) => `// A starter agent with memory. create() runs once per drive, so each drive starts with fresh state:
// never keep state at module level, where one run's memory would reach the next.
const KEEP_WITHIN_M = 2; // keep the previous manoeuvre while it is within this much progress of the best

${header(id, label)}
  create: () => {
    let previous = null;
    return {
      async decide(_snapshot, eligible, _request, _signal) {
        const clear = eligible.filter((candidate) => !candidate.flagged && candidate.id !== "hard_brake");
        if (!clear.length) {
          previous = null;
          const brake = eligible.find((candidate) => candidate.id === "hard_brake");
          return brake ? { motion: "stop", candidateId: brake.id } : null;
        }
        let best = clear[0];
        for (const candidate of clear) if (candidate.sim.progress_m > best.sim.progress_m) best = candidate;
        const kept = clear.find((candidate) => candidate.id === previous);
        const choice = kept && kept.sim.progress_m >= best.sim.progress_m - KEEP_WITHIN_M ? kept : best;
        previous = choice.id;
        return { motion: "drive", candidateId: choice.id };
      },
    };
  },
};
`,
  },
  "question-driven": {
    about: "is asked only when a question needs an answer, as decision models are; other decisions are made locally",
    text: (
      id,
      label,
    ) => `// A question-driven starter agent. With questionDriven set, the harness asks this driver only when
// there is something to decide (request.questions is not empty) and makes the other decisions locally,
// as it does for Jev and LLM drivers.
${header(id, label)}
  create: () => ({
    questionDriven: true,
    async decide(_snapshot, eligible, request, _signal) {
      const asked = Object.keys(request.questions ?? {}); // "motion", "vector", "route", "headlights"
      const clear = eligible.filter((candidate) => !candidate.flagged);
      if (!clear.length) return null; // Let the harness fall back to Rules.
      // Asked whether to drive or stop: stop when the clear manoeuvres all end at a standstill.
      const stopped = clear.every((candidate) => candidate.sim.end_speed < 0.3);
      let best = clear[0];
      for (const candidate of clear) if (candidate.sim.progress_m > best.sim.progress_m) best = candidate;
      return { motion: asked.includes("motion") && stopped ? "stop" : "drive", candidateId: best.id };
    },
  }),
};
`,
  },
  remote: {
    about: "posts each decision to your own HTTP service and reports the call's latency and cost",
    text: (
      id,
      label,
    ) => `// A starter adapter for a model behind your own HTTP service. Keep provider keys in that service,
// never in this file: a driver module is plain JavaScript that anyone who loads it can read.
const ENDPOINT = "http://localhost:9000/decide"; // your service: it answers {"candidate": "<id>"}
const TIMEOUT_MS = 5000; // the harness gives up, and Rules decides, after this long

${header(id, label)}
  create: () => ({
    timeoutMs: TIMEOUT_MS,
    async decide(_snapshot, eligible, request, signal) {
      const started = performance.now();
      const measured = () => ({
        source: ${JSON.stringify(id)},
        model: ${JSON.stringify(id)},
        live_call: true, // a remote call was made: the harness counts it even when the answer is unusable
        latency_ms: performance.now() - started,
        input_tokens: 0,
        cost_usd: 0,
      });
      try {
        const response = await fetch(ENDPOINT, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ state: request.state, options: eligible.map((candidate) => candidate.id) }),
          signal, // stops the request when the decision is cancelled
        });
        if (!response.ok) throw new Error(\`The service answered HTTP \${response.status}\`);
        const answer = await response.json();
        const choice = eligible.find((candidate) => candidate.id === answer.candidate);
        if (!choice) throw new Error(\`The service chose "\${answer.candidate}", which was not offered\`);
        return { motion: choice.id === "hard_brake" ? "stop" : "drive", candidateId: choice.id, meta: measured() };
      } catch (error) {
        if (error.name === "AbortError") throw error;
        throw Object.assign(error, { meta: measured() }); // Rules decides; the call still counts
      }
    },
  }),
};
`,
  },
};

export const templateNames = () => Object.keys(TEMPLATES);

// A valid driver id made from any name: "My Driver v2.mjs" gives "my-driver-v2".
export function suggestDriverId(name) {
  const id = String(name)
    .replace(/\.m?js$/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[^a-z]+/, "")
    .replace(/-+$/, "")
    .slice(0, 40);
  return id || "my-driver";
}

// "my-driver_v2" reads "My driver v2" in a picker.
export function defaultLabel(id) {
  const words = String(id).replace(/[-_]+/g, " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : String(id);
}

export function scaffoldText(template = "progress", id, label = defaultLabel(id)) {
  if (!Object.hasOwn(TEMPLATES, template))
    throw new Error(`Unknown --template "${template}": use ${templateNames().join(", ")}.`);
  checkLocalDriverId(id);
  if (!isId(label) || /[\r\n]/.test(label)) throw new Error("--label needs a nonempty single line.");
  return TEMPLATES[template].text(id, label);
}

// What to run next, in order, for the module just written.
export function nextSteps(path) {
  const node = "node --experimental-default-type=module";
  return [
    `${node} scripts/check_driver.mjs --agent ${path} --validate`,
    `${node} scripts/driver_conformance.mjs --agent ${path}`,
    `${node} scripts/check_driver.mjs --port 8322 --agent ${path}   # with uv run server.py running`,
  ];
}

export function scaffoldDriver(path, id, label, template = "progress") {
  if (!path.endsWith(".mjs")) throw new Error("--scaffold must end in .mjs.");
  const named = id ?? basename(path, ".mjs");
  try {
    checkLocalDriverId(named);
  } catch (error) {
    // (a file name is rarely a valid id: say which id would work)
    if (id === undefined && suggestDriverId(named) !== named)
      throw new Error(`${error.message} Pass --id ${suggestDriverId(named)} to keep this file name.`, { cause: error });
    throw error;
  }
  const text = scaffoldText(template, named, label ?? defaultLabel(named));
  if (!statSync(dirname(path), { throwIfNoEntry: false })?.isDirectory())
    throw new Error(`The folder ${dirname(path)} does not exist: create it first.`);
  try {
    writeFileSync(path, text, { flag: "wx" });
  } catch (error) {
    if (error.code === "EEXIST")
      throw new Error(`${path} already exists (EEXIST): choose another path, or delete it first.`, { cause: error });
    throw error;
  }
  return text;
}
