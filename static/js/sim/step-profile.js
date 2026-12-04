// Where a physics step and a decision spend their time. Hand a StepProfiler to stepWorld as the `profiler`
// part (and to `autopilot.setProfiler` for the decision cycle's own phases), drive, then read `report()`.
// It reads a clock and nothing else: a profiled drive plays out exactly as one that is not
// (scripts/test_k2_sim-brain_profile.mjs checks this).
//
//   const url = new URL("js/sim/step-profile.js", document.baseURI);
//   const { StepProfiler } = await import(url);
//   const p = new StepProfiler(); window.__jev.profiler = p;  // the app passes it to every step while set
//   ... drive a while ...;  console.table(p.report().stages)

const defaultClock = () => globalThis.performance.now();

export class StepProfiler {
  #now;
  #steps = 0;
  #stepMs = 0;
  #maxStepMs = 0;
  #entries = new Map(); // "stage|feature" -> { stage, feature, calls, ms, maxMs }

  constructor({ now = defaultClock } = {}) {
    if (typeof now !== "function") throw new TypeError("StepProfiler clock must be a function returning milliseconds");
    this.#now = now;
  }

  now() {
    const t = this.#now();
    if (!Number.isFinite(t)) throw new RangeError("StepProfiler clock returned a time that is not finite");
    return t;
  }

  // Count `ms` against a stage (and the registered feature whose hook it was, or null).
  add(stage, feature, ms) {
    if (typeof stage !== "string" || !stage) throw new TypeError("StepProfiler stage must be a name");
    const key = `${stage}|${feature ?? ""}`;
    let entry = this.#entries.get(key);
    if (!entry) this.#entries.set(key, (entry = { stage, feature: feature ?? null, calls: 0, ms: 0, maxMs: 0 }));
    entry.calls++;
    entry.ms += ms;
    if (ms > entry.maxMs) entry.maxMs = ms;
  }

  // Count the time since `since` against a stage and return the time now, to time the next part from.
  lap(stage, feature, since) {
    const t = this.now();
    this.add(stage, feature, t - since);
    return t;
  }

  // A whole step took `ms`.
  endStep(ms) {
    this.#steps++;
    this.#stepMs += ms;
    if (ms > this.#maxStepMs) this.#maxStepMs = ms;
  }

  get steps() {
    return this.#steps;
  }

  reset() {
    this.#steps = 0;
    this.#stepMs = 0;
    this.#maxStepMs = 0;
    this.#entries.clear();
  }

  // Each stage's time over the profiled steps, the costliest first: its share of the step time, the mean per
  // step and per call, and the slowest call. `features` lists the registered features' hooks alone, `top`
  // keeps that many of each.
  report({ top = Infinity } = {}) {
    // (a NaN or a negative count would return empty lists, which read as "nothing was profiled")
    if (!(top === Infinity || (Number.isInteger(top) && top >= 1)))
      throw new RangeError("StepProfiler.report top must be a whole number of rows from 1, or Infinity");
    const steps = this.#steps;
    const total = this.#stepMs;
    const row = ({ stage, feature, calls, ms, maxMs }) => ({
      stage,
      feature,
      calls,
      ms: round(ms),
      share: total > 0 ? round(ms / total) : null,
      perStepMs: steps ? round(ms / steps) : null,
      perCallMs: round(ms / calls),
      maxMs: round(maxMs),
    });
    const byStage = new Map();
    for (const entry of this.#entries.values()) {
      let s = byStage.get(entry.stage);
      if (!s) byStage.set(entry.stage, (s = { stage: entry.stage, feature: null, calls: 0, ms: 0, maxMs: 0 }));
      // (a stage's calls are counted once per step it ran in, from its core part or its first hook)
      s.calls = Math.max(s.calls, entry.calls);
      s.ms += entry.ms;
      s.maxMs = Math.max(s.maxMs, entry.maxMs);
    }
    const sorted = (list) => [...list].sort((a, b) => b.ms - a.ms).slice(0, top);
    return {
      steps,
      totalMs: round(total),
      meanStepMs: steps ? round(total / steps) : null,
      maxStepMs: round(this.#maxStepMs),
      stages: sorted(byStage.values()).map(row),
      features: sorted([...this.#entries.values()].filter((e) => e.feature)).map(row),
    };
  }
}

const round = (x) => Math.round(x * 1000) / 1000;
