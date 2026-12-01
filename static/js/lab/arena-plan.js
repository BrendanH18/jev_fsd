const attemptKey = (challenge, brain) => JSON.stringify([challenge, brain]);
export const MAX_ARENA_ATTEMPTS = 300;

export function makeArenaPlan(drives, agents, mode, track) {
  return { mode, track, attempts: drives.flatMap((challenge) => agents.map((brain) => [challenge, brain])) };
}

export function validateArenaPlan(plan, results, status, text) {
  if (
    !["lockstep", "realtime"].includes(plan?.mode) ||
    !["guarded", "open"].includes(plan?.track) ||
    !Array.isArray(plan?.attempts) ||
    !plan.attempts.length ||
    plan.attempts.length > MAX_ARENA_ATTEMPTS ||
    !plan.attempts.every((pair) => Array.isArray(pair) && pair.length === 2 && pair.every(text))
  )
    throw new Error("The export contains an invalid attempt plan.");
  const keys = new Set(plan.attempts.map(([challenge, brain]) => attemptKey(challenge, brain)));
  if (
    keys.size !== plan.attempts.length ||
    results.some(
      (r) =>
        r.mode !== plan.mode || (r.track ?? "guarded") !== plan.track || !keys.delete(attemptKey(r.challenge, r.brain)),
    ) ||
    (status === "complete" && (keys.size || results.some((r) => r.stopped)))
  )
    throw new Error("The export's results disagree with its attempt plan.");
  return { mode: plan.mode, track: plan.track, attempts: plan.attempts };
}

// Partial older exports can only prove which pairs actually ran.
export function arenaRetryPlan(run, kind) {
  const results = run?.results ?? [];
  if (!results.length && !run?.plan) return null;
  const first = results[0];
  if (!run.plan && results.some((r) => r.mode !== first.mode || (r.track ?? "guarded") !== (first.track ?? "guarded")))
    return null;
  const recorded = new Map(results.map((r) => [attemptKey(r.challenge, r.brain), r]));
  const { mode, track, attempts } = run.plan ?? {
    mode: first.mode,
    track: first.track ?? "guarded",
    attempts: results.map((r) => [r.challenge, r.brain]),
  };
  const seen = new Set();
  const chosen = attempts.filter(([challenge, brain]) => {
    const key = attemptKey(challenge, brain);
    if (seen.has(key)) return false;
    seen.add(key);
    const row = recorded.get(key);
    if (kind === "unfinished") return !row || row.stopped;
    if (kind === "failed") return row && !row.stopped && !row.pass;
    return true;
  });
  return chosen.length ? { mode, track, attempts: chosen } : null;
}

export function describeArenaPlan(plan) {
  return {
    agents: [...new Set(plan.attempts.map(([, brain]) => brain))],
    drives: [...new Set(plan.attempts.map(([challenge]) => challenge))],
    mode: plan.mode,
    track: plan.track,
  };
}
