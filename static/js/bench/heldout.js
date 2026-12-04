// Held-out seeds (ROADMAP 4.4): suite seeds no fix was tuned against, reported apart from the tuned
// suites. Kitsilano holds out twelve routes from three seeds, as many as its tuned suite; every other map
// holds out two routes from one seed, as many as its tuned smoke suite. The policy is in
// docs/rules-baseline.md: never debug against a held-out result; when a held-out route fails, record it
// and reproduce the failure on a fresh tuned seed instead.
//
// The routes come from the same seeded `buildSuite` as every other suite (ids `s101-1` and so on, so
// they never collide with the tuned seeds' `s1-*`). Changing these seeds or counts starts a new
// held-out set; do it only when the old one has been looked at too closely to count as held out.

const planFor = (seeds, count) => Object.freeze({ seeds: Object.freeze(seeds), count });
export const HELDOUT = Object.freeze({ kitsilano: planFor([101, 102, 103], 4) });
export const HELDOUT_DEFAULT = planFor([101], 2);

// The held-out seeds and routes per seed for a map preset id (a box or an unknown name gets the default).
export const heldoutPlan = (mapId) => (Object.hasOwn(HELDOUT, mapId) ? HELDOUT[mapId] : HELDOUT_DEFAULT);

// Seeds that must never be used to tune: every held-out seed of every map.
export const HELDOUT_SEEDS = Object.freeze(
  [...new Set([...Object.values(HELDOUT), HELDOUT_DEFAULT].flatMap((p) => p.seeds))].sort((a, b) => a - b),
);

// Whether a route ID (`s101-2`) is one of a held-out seed's routes.
export const isHeldoutRoute = (id) => HELDOUT_SEEDS.some((seed) => String(id).startsWith(`s${seed}-`));

// Whether a run holds held-out routes, however it was asked for: the held-out option, a held-out
// suite seed or a held-out route. `run` is a saved report, a saved-run list row or the page's state.
export function isHeldoutRun(run) {
  const config = run?.config ?? run?.summary ?? {};
  return Boolean(
    config.heldout ||
      [config.seed, ...(Array.isArray(config.seeds) ? config.seeds : [])].some((seed) =>
        HELDOUT_SEEDS.includes(seed),
      ) ||
      (run?.results || []).some((result) => result.heldout === true || isHeldoutRoute(result.id ?? result.challenge)),
  );
}

// Whether a report holds exactly its map's whole held-out set: the only way held-out results are read.
export function isWholeHeldoutSet(results, mapId) {
  const plan = heldoutPlan(mapId);
  const ids = new Set(results.map((result) => result.id));
  return (
    results.length === plan.seeds.length * plan.count &&
    plan.seeds.every((seed) =>
      Array.from({ length: plan.count }, (_, i) => `s${seed}-${i + 1}`).every((id) => ids.has(id)),
    )
  );
}

// The held-out suite for a map: each held-out seed's routes, in seed order.
export async function buildHeldoutSuite(map, mapId, options = {}) {
  // (loaded here, so that telling a held-out run apart needs neither the page nor a server)
  const { buildSuite } = await import("./scenarios.js");
  const plan = heldoutPlan(mapId),
    suite = [];
  for (const seed of plan.seeds) {
    if (options.signal?.aborted) break;
    suite.push(...(await buildSuite(map, { ...options, count: plan.count, seed })));
  }
  return suite;
}
