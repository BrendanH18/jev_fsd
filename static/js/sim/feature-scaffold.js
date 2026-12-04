// A starting point for a new opt-in feature (docs/feature-interface.md, ROADMAP Phase 3: a feature is its
// own file, its challenge, its test and one registration line). `featureScaffold` writes the text of a
// record that loads, checks it against the registry's own rules and against the names the registered
// features already hold, and lists what else the feature needs. It writes no file: the caller does.
//
//   const { featureScaffold } = await import(new URL("js/sim/feature-scaffold.js", document.baseURI));
//   const s = featureScaffold({ key: "fallenBranches", title: "Fallen branches", metric: "branch_hits",
//     failure: "drove over a fallen branch" });
//   s.files["static/js/sim/features/fallen-branches.js"]   // the record's source
//   s.registration, s.checklist

import { FEATURES, recordProblem, registryProblem } from "./features/index.js";

const kebab = (key) => key.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
const text = (value) => typeof value === "string" && value.trim().length > 0;

// The record a scaffold describes, as an object: what the generated source evaluates to.
function scaffoldRecord({ key, metric, failure, label }) {
  return {
    key,
    seen: `${key}Seen`,
    build: (_world, { enabled }) => ({ enabled: !!enabled, list: [] }),
    metric: { at: "late", name: metric, failure, label },
    stepBeforeTraffic(world) {
      if (!world[key].enabled) return;
    },
    audit: {
      at: "late",
      run(world) {
        if (!world[key].enabled) return;
      },
    },
  };
}

// Why these names cannot make a feature, or null: the record must pass the registry's schema and must not
// take an option, query flag, World field, metric or failure text a registered feature already has.
export function scaffoldProblem(spec) {
  if (!spec || typeof spec !== "object" || Array.isArray(spec))
    return "a scaffold takes { key, title, metric, failure }";
  for (const field of ["key", "title", "metric", "failure"])
    if (!text(spec[field])) return `a scaffold needs a ${field}`;
  if (!/^[a-z][A-Za-z0-9]*$/.test(spec.key)) return "key must be a camelCase option name, such as fallenBranches";
  const record = scaffoldRecord({ ...spec, label: spec.label ?? spec.title });
  return recordProblem(record) ?? registryProblem([...FEATURES, record]) ?? null;
}

// The files, the registration line and the checklist for a new feature. Throws when the names cannot
// make one (`scaffoldProblem` says why).
export function featureScaffold(spec) {
  const problem = scaffoldProblem(spec);
  if (problem) throw new Error(`featureScaffold: ${problem}`);
  const { key, title, metric, failure } = spec;
  const label = spec.label ?? title;
  const file = kebab(key);
  const q = JSON.stringify;
  const source = `// ${title} as a feature record (sim/features/index.js, docs/feature-interface.md).
// Off means untouched: with the option off, place nothing, step nothing and draw no random number.

export default {
  key: ${q(key)},
  // (set true the first time the feature meets the driven car; the metric is reported from then on)
  seen: ${q(`${key}Seen`)},
  // The feature's World state, kept at world.${key}. Give it its own seeded random stream.
  build: (_world, { enabled }) => ({ enabled: !!enabled, list: [] }),
  metric: {
    at: "late",
    name: ${q(metric)},
    failure: ${q(failure)},
    label: ${q(label)},
  },
  // Each physics step, before the traffic moves.
  stepBeforeTraffic(world) {
    if (!world.${key}.enabled) return;
  },
  // The audit: count world.violations.${metric} here, and set world.${key}Seen when the car meets it.
  audit: {
    at: "late",
    run(world) {
      if (!world.${key}.enabled) return;
    },
  },
};
`;
  return {
    key,
    flag: key.toLowerCase(),
    files: { [`static/js/sim/features/${file}.js`]: source },
    // (the line to add beside the other records' in static/js/sim/features/index.js, with `key` in FEATURES)
    registration: ["import", key, "from", `${q(`./${file}.js`)};`].join(" "),
    checklist: [
      `Write the record: static/js/sim/features/${file}.js (generated here), and its simulation in static/js/sim/${file}.js.`,
      `Register it: one import and one entry in FEATURES (static/js/sim/features/index.js).`,
      `Decide the situation with one shared test, used by sensing, candidates, Rules, the wording, traffic and the audit.`,
      `Add its challenge: static/js/lab/challenges/<id>.js, imported in static/js/lab/challenges.js (apply the roadmap's admission rule).`,
      `Add its check: scripts/test_${file.replaceAll("-", "_")}.mjs, with the feature off leaving a seeded drive unchanged.`,
      `Add its row to the feature table in AGENTS.md and a page under docs/reference/.`,
      `If it draws anything, point the record's \`view\` at its own module under static/js/render/.`,
      `Compare the bare and city suites, every challenge and both road tests before and after (they must match with the feature off).`,
    ],
  };
}
