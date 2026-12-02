# Contributing

OpenStreetDrive is a 3D driving simulator and benchmark built on OpenStreetMap. This page is the way in for
a change to the code or the docs: what to install, which checks cover what, and where each kind of
contribution is described in full. The project's rules for every contributor, people and agents
alike, are in [AGENTS.md](AGENTS.md); read it before a change that touches the simulation, the
driving brain or the benchmark.

## Set up

The app needs no build. Python runs through [uv](https://docs.astral.sh/uv/) with one runtime
dependency, and the browser loads ES modules with Three.js vendored under `static/vendor/three/`.
Biome, pinned in `package.json`, is the only npm package.

```sh
uv run openstreetdrive   # http://localhost:8322 (set PORT to change it); same as uv run server.py
npm ci                # the pinned Biome, once
```

A TypeSafe or model API key is needed only for live model drives; copy `.env.example` to `.env`
for those. Every check below runs offline.

## Check a change

CI runs the whole suite on every pushed commit, so run the checks that cover your change; the
[development guide](docs/reference/development.md) has the table.

```sh
uv run --locked ruff check && uv run --locked ruff format --check && npm run lint
node scripts/node_checks.mjs --since main     # the Node checks your change reaches
uv run python -m unittest discover -s tests   # the offline Python tests
node scripts/import_graph.mjs --check         # imports resolve, the headless layer is clean
node scripts/check_repo.mjs                   # the repository rules the docs state
```

A change to physics, traffic, the planner or the router also needs the seeded benchmark compared
with the committed baseline ([before-and-after runs](docs/reference/benchmarks.md#before-and-after-runs)).

## Kinds of contribution

| You want to | Read |
|---|---|
| Add a challenge or a situation | [Adding a challenge](docs/adding-a-challenge.md) and the [admission rule](ROADMAP.md#admission-rule-for-new-scenarios) |
| Add an opt-in feature | [The feature interface](docs/feature-interface.md) and [opt-in features](AGENTS.md#opt-in-features) |
| Bring a driver (an agent, a decision model or an LLM) | [Bring your own driver](docs/agents.md) |
| Add or fix a map | [Maps](docs/maps.md) and [custom maps](docs/reference/custom-maps.md) |
| Fix or extend the docs | [The documentation index](docs/reference/README.md) |
| Change the tooling or CI | [Development](docs/reference/development.md) |
| Decide what to build next | [The roadmap](ROADMAP.md) |

## Report a problem

The [issue templates](.github/ISSUE_TEMPLATE/) ask for what a report needs: a driving problem, a
map problem, a tooling or CI problem, or a scenario proposal.
