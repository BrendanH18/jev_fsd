# Third-thousand batch: area brief

You are one of ten agents building a batch of exactly 1000 improvements to OpenStreetDrive, 100 per
area. You build ONE area, in your own git worktree, alone. Read `AGENTS.md` first and follow it; the
rules below add to it. Do the work yourself: start no subagents or delegates.

## What you deliver

Exactly 100 improvements in your area, committed on your worktree's branch. Do not push, do not open
a pull request, do not merge. The parent agent merges the ten branches.

An improvement is an independently delivered capability or behaviour change that a user, a driver
author or a developer of this project can see or use: a new function with a real caller or a
documented use, a UI control, a report, a fix, a clearer error, a faster path, an accessibility gain.
It must be real code in the tree, and a check must prove it. Not improvements: one entry per row of
a generated catalog, a rename, a comment, the same change counted for each of N items, a test alone
for something that already worked (a regression check for a real gap you closed is fine when the
entry is the fix). If you fix a bug you find, that counts. Prefer what `ROADMAP.md` asks for in your
area over invention; read the sections your area names. Quality over ease: 100 small real things,
not 100 variants of one.

Write your inventory at `docs/validation/third-thousand/<NN>-<area>.md`, in the format of
`docs/validation/second-thousand/07-sim-brain.md`: a title, one paragraph, then entries numbered 1
to 100, each one or two plain sentences naming what changed and where, ending
`Validated by: <check>`. The check must exist and pass. End the file with a `## Check times`
section listing each new Node check file and its measured seconds on Boat (one at a time), and a
`## Shared files touched` section listing any file outside your area's ownership that you edited
and why. Write in plain English: no marketing words, no em dashes.

## Rules that keep ten branches mergeable

- Stay inside the files your area owns (below). New files are best. When you must touch a shared
  file (`server.py` `PAGES`, `static/index.html`, a docs index), make the smallest additive edit and
  list it under "Shared files touched".
- Never edit: `ROADMAP.md`, `AGENTS.md`, `CLAUDE.md`, `CHANGELOG.md`, `README.md`,
  `scripts/ci_test_times.json`, `.github/workflows/` (unless you are the tooling area),
  `docs/validation/third-thousand/README.md`, `docs/validation/third-thousand/BRIEF.md`,
  `data/results.json`, `data/maps/`, `data/recordings/`, `data/suites/`, `tests/fixtures/` Jev
  fixtures, `uv.lock`, `package.json`, `package-lock.json`.
- New checks: Node checks are named `scripts/test_k3_<area>_<topic>.mjs`, at most five files per
  area, each under 30 seconds; Python tests `tests/test_k3_<area>_<topic>.py`; browser checks go in
  the existing browser test scripts' structure (read `docs/reference/development.md` and
  `.github/workflows/demo.yml` for how they run). Use `scripts/safe_assert.mjs` and never pass sim
  objects to assert. End Node tests that build an `Autopilot` or import `bench/runner.js` with
  `process.exit(0)`.
- No new dependency, tool or service. No live or paid model run. No `PACK_VERSION` change and no
  change to a pack's or layer's bytes. No change to Jev question wording, the LLM prompt, sensing
  output, candidates, physics, traffic, planner or router results: every seeded result, the stub
  recording (`scripts/test_model_recording.mjs`), the Jev fixtures
  (`scripts/build_jev_fixtures.mjs --check`), suites `v1` and `v2`, saved-run compatibility and
  published results must stay exactly as they are. Never touch held-out routes. If a real bug fix
  would change a seeded result, leave it out and describe it in your final report instead.
- The registered-feature rule holds: no feature names in core files, `main.js`, the adapter or the
  shared renderers.

## Checking

All compute runs on Boat through `scripts/boat-check.sh -- CMD` from your worktree (it makes your
own sandbox; run `boat limits` first). Run targeted checks only: your new checks, the existing
checks that cover files you changed, and lint for the languages you touched
(`npm run lint`; `uv run --locked ruff check && uv run --locked ruff format --check`),
`node scripts/import_graph.mjs --check`, `node scripts/check_repo.mjs`, and
`uv run --locked python -m unittest discover -s tests -p "test_doc_links.py"` for docs. Do not run
the plain or `--full` suite. If your change touches any code that runs during a drive (anything
under `static/js/sim`, `brain`, `bench`, `lab/evaluation.js`, `map`, or the router), also run the
seeded Rules benchmark (Kitsilano, seed 1, dry, `bare` and `city`) before and after and compare
with `scripts/compare_runs.mjs --check`; say so in your inventory paragraph. UI changes are checked
in headless Chromium on Boat with the repository's browser test scripts. Nothing heavy runs on this
machine (a Raspberry Pi): only edits, git and searches. When you finish, run
`scripts/boat-check.sh --done`.

## Working method

Commit early and often on your branch (every ten entries or so), with the inventory updated to
match in the same commit, so that another agent can take over if you stop. Every commit must leave
lint and your checks passing. Before your final report, re-read your inventory against the code:
each of the 100 entries must be true of the final tree and its named check must pass on it.

Your final message is: your branch name, head SHA, the number of entries delivered (say plainly if
fewer than 100), the checks you ran and their results, shared files touched, and anything you left
out and why.

## Areas

| NN | Area | Owns | Roadmap |
|---|---|---|---|
| 01 | `you-vs-models`: practice, debriefs, road tests, a person's drive set beside the models | `static/js/lab/practice*.js`, practice, debrief and road-test UI modules and pages, their docs (`docs/drive-lab.md` practice sections) | Phase 8 |
| 02 | `arena-replay`: the arena, evaluation history, replay player, incident replay | `static/js/lab/evaluation.js` (no result change), `lab/history.js`, replay and arena UI modules and pages, `scripts/arena_node.mjs` | Phase 7 (7.2, 7.3), Phase 8 |
| 03 | `leaderboard-demo`: the results leaderboard and the public static demo | `static/results.html`, `static/js/ui/results.js`, `static/js/lab/results.js`, `static/js/demo/`, `scripts/build_demo.py`, demo gallery | Phase 5, Phase 8 |
| 04 | `bench-analysis`: benchmark runner options, score display, offline analysis of saved runs, repeat-spread and held-out reporting (offline) | `static/js/bench/` (no result change), `static/bench*`, `scripts/bench_node.mjs`, `scripts/inspect_run.py`, `scripts/compare_runs.mjs`, analysis scripts, `docs/reference/benchmarks.md` | Phase 7 (7.5, 7.6 tooling only), Phase 9 |
| 05 | `outside-drivers`: bringing your own driver and a verified submission | driver scaffold and SDK modules, `scripts/driver_*`, submission validation and bundling scripts, `docs/agents.md`, `data/submissions` tooling (no new published rows) | Phase 10 |
| 06 | `python`: server, model backends, Connect a model, security, maps and routing tooling | `server.py`, `jev/` (no routing or pack output change), `scripts/fetch_map.py`, `tests/` for these, the Connect a model dialog modules | Phase 2, 1.8 tooling |
| 07 | `sim-brain`: simulation and driving brain diagnostics, robustness and explainability with no result change | `static/js/sim/`, `static/js/brain/`, `static/js/map/` (additive; drive results bit for bit), `docs/feature-interface.md` | Phase 3, Phase 9 (9.1, 9.2 tooling) |
| 08 | `render`: the 3D scene: pipeline, world looks, actors, cameras, performance | `static/js/render/`, `docs/reference/graphics.md`, `docs/render-performance.md`, `scripts/render_*` | R1, R2 follow-ups |
| 09 | `hud-input-a11y`: driving HUD, settings, garage, minimap, notices, input, audio, accessibility, photo mode | `static/js/ui/` except results, practice, arena and replay modules; `static/css` for these; `static/index.html` | R3 follow-ups |
| 10 | `tooling-docs`: developer tooling, CI, test infrastructure and docs | `scripts/` tooling not owned above (`check_repo.mjs`, `node_checks.mjs`, `ci_shard.mjs`, `import_graph.mjs`, `boat-check.sh`, soak and summary scripts), `.github/workflows/`, `docs/reference/development.md` and other docs not owned above | 5.7, weekly triage |

Where two areas could both claim a file, the area whose row names it owns it; if neither names it,
the lower-numbered area with the closest match does, and the other adds a new file instead.
