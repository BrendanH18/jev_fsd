# Bring your own driving agent

The app has three kinds of driver, one button each in the HUD: **Rules** (deterministic code,
free), **Decision** (decision models: Jev, or any other model that answers typed questions with
probabilities) and **LLM** (OpenAI-compatible chat models or Claude through Anthropic's Messages
API). Keys 1, 2 and 3 select Decision, Rules and LLM.

Open `/arena` to evaluate Rules, Jev (when configured), the free cautious starter, your own
decision models and LLM endpoints, or your own agent on all 60 challenges (and the two road tests, if you tick the box). The public demo uses `arena.html` and supports browser agents.
Select **Realtime** when comparing model latency or manual attempts; **Lockstep** waits for a
decision and measures the resulting choices. Changing clocks changes the experiment.

Saved evaluations stay in this browser's IndexedDB (`lab/history.js`): the newest 20 runs, within
200 MiB, dropping the oldest first (never the chosen baseline while another can go) and more if the
browser's quota refuses a save. History saved in localStorage by earlier versions moves there the
first time the arena opens. Where IndexedDB is unavailable (some private windows, blocked storage)
the arena keeps up to 10 runs in localStorage within 9 MiB. Export a run to keep a permanent copy.

Generate a standalone starting module and check its factory without a server.

```sh
node --experimental-default-type=module scripts/check_driver.mjs --scaffold /tmp/my-agent.mjs \
  --id my-driver --label "My driver"
node --experimental-default-type=module scripts/check_driver.mjs --agent /tmp/my-agent.mjs --validate
```

The scaffold prefers clear candidates with forward progress and can fall back to the harness when
no choice is available. For in-browser loading, copy the module to `static/js/agents/my-agent.js`,
then open **Settings → Local agent module** and load
`/js/agents/my-agent.js`. On a project-hosted Pages site use `./js/agents/my-agent.js` instead.
The arena has the same loader. A loaded definition is scoped to that page; load it again in
another tab. Modules are trusted JavaScript, not sandboxed plugins.

### From a scaffold to a verified bundle

One path takes a new driver from an empty file to a bundle a maintainer can replay. Every step but
the two that drive runs without a server, and no step calls a model or needs a key. Use Node 22.

```sh
node=(node --experimental-default-type=module)
"${node[@]}" scripts/driver_submission.mjs doctor                         # Node 22, a clean checkout, the runner
"${node[@]}" scripts/check_driver.mjs --scaffold /tmp/my-agent.mjs --id my-driver --template scored
"${node[@]}" scripts/check_driver.mjs --agent /tmp/my-agent.mjs --validate
"${node[@]}" scripts/driver_conformance.mjs --agent /tmp/my-agent.mjs     # the contract, offline
uv run server.py &                                                         # the two steps below drive
"${node[@]}" scripts/check_driver.mjs --port 8322 --agent /tmp/my-agent.mjs --out /tmp/comparison.json.gz
"${node[@]}" scripts/arena_node.mjs --port 8322 --set all --track open --agent /tmp/my-agent.mjs \
  --record /tmp/drive-tape.json.gz --json /tmp/drive-report.json
"${node[@]}" scripts/driver_submission.mjs pack --check \
  --recording /tmp/drive-tape.json.gz --report /tmp/drive-report.json --out /tmp/drive-submission.json.gz
"${node[@]}" scripts/driver_submission.mjs checklist --bundle /tmp/drive-submission.json.gz --check
"${node[@]}" scripts/driver_submission.mjs verify --port 8322 --bundle /tmp/drive-submission.json.gz
"${node[@]}" scripts/driver_submission.mjs summary --bundle /tmp/drive-submission.json.gz --out /tmp/card.md
```

Keep the agent and every output file outside the checkout, so the recording names a clean source
commit. `pack` prints the bundle's SHA-256: send it with the bundle and the summary card. The
sections below describe each step: [starter templates](#starter-templates), the
[driver kit](#the-driver-kit), [offline conformance](#check-the-contract-offline), the
[driver check](#check-a-local-driver-on-both-tracks) and the [submission tools](#submission-tools).

### Starter templates

`check_driver.mjs --scaffold FILE.mjs` writes a starter that imports nothing, so it runs from any
folder. `--template NAME` picks one of five, and `--list-templates` prints them:

| Template | What it does |
|---|---|
| `progress` | The default: the clear manoeuvre with the most predicted progress |
| `scored` | Scores each clear manoeuvre on speed, lane position, clearance and progress, with weights to tune |
| `stateful` | Remembers its last choice and keeps it while it stays close to the best; each run starts with fresh memory |
| `question-driven` | Sets `questionDriven`, so it is asked only when a question needs an answer, as decision models are |
| `remote` | Posts each decision to your own HTTP service, passes on the abort signal and reports `live_call`, latency and cost |

The driver id comes from the file name unless you pass `--id`; when the file name is not a valid id
the error names one that is (`--id my-driver-v2`). The label defaults to the id in words
("My driver v2"). `--print` prints the starter instead of writing it. After writing, the command
lists the three commands to run next. It refuses to overwrite a file and says when the folder does
not exist.

```js
export default {
  id: "my-driver",
  label: "My driver",
  create: () => ({
    async decide(snap, eligible, request, signal) {
      // snap: the observed world; eligible: candidates that passed shared safety checks (on the
      // open track also those that failed a road-rule check, with `flagged` true and the check in `reject`).
      // Each candidate includes id, law, steer, speed and sim (3-second prediction).
      const candidate = eligible.reduce((best, c) =>
        c.sim.progress_m > best.sim.progress_m ? c : best);
      return {
        motion: "drive", // "drive", "stop" or "reverse"
        candidateId: candidate.id,
        meta: { source: "my-driver", model: "my-driver",
          latency_ms: 0, input_tokens: 0, cost_usd: 0 }
      };
    }
  })
};
```

The harness rejects an invalid candidate or motion and falls back to Rules. The default decision
timeout is 1.5 seconds. A driver can supply a positive `timeoutMs` on its instance. The harness
enforces the deadline even if an agent ignores the abort signal. Stale results cannot execute.
The emergency brake and safety filtering remain shared. An agent can still choose a poor
eligible manoeuvre, and the simulator still audits collisions and violations. On the
[open track](reference/benchmarks.md#benchmarks-and-validation) `eligible` also holds the manoeuvres that
failed a road-rule check, each with `flagged: true` and the check in `reject`; choosing one is allowed and
judged by the audit. With nothing unflagged left, Rules and the cautious agent brake without being asked,
as on the guarded track with nothing eligible; any other driver, a model or an agent module, is asked to
choose among the flagged manoeuvres (with a single one left, the car brakes).

For a remote model, the easiest route is a [decision model](#decision-models-jev-and-others) or an
[LLM endpoint](#llm-endpoints-test-your-own-model): no code, and the local server keeps the key. To write your own adapter instead, implement
`decide` using `request.state` and `request.questions`, with the supplied abort signal. Keep
provider keys behind a server endpoint, as `JevBrain`, `DecisionBrain` and `LlmBrain` do; GitHub Pages has no
private server or secret store. Return measured latency, token counts and cost in `meta`; set
`live_call: true` for a remote request. An agent factory should return a fresh instance for
each run. Stateful agent internals are not rewound by the simulator's replay recorder.

### The driver kit

`static/js/agents/kit.js` is a set of plain functions over what `decide` receives. It imports
nothing, so copy it beside a driver that lives outside the checkout. Nothing in it changes a
candidate or the snapshot.

```js
import { choice, defineDriver, mostProgress, unflagged } from "./kit.js";
export default defineDriver({
  id: "my-driver",
  label: "My driver",
  decide: (snap, eligible) => choice(mostProgress(unflagged(eligible))),
});
```

| Function | What it gives you |
|---|---|
| `unflagged`, `flaggedChecks` | The manoeuvres that passed every road-rule check, and the open track's flagged ones with the check each failed |
| `byId`, `brakeCandidate` | One candidate by id, and the emergency stop when it is offered |
| `mostProgress`, `widestGap`, `nearestSpeed`, `gentlest` | The best candidate on one measure: progress, smallest gap, end speed against a target, or least braking and cornering. The first of equals wins |
| `safeOnly` | The candidates whose prediction keeps a minimum gap, stays on the road and, if asked, in its lane |
| `rank`, `weightedCost` | Every candidate with its cost, cheapest first, and a cost function from named weights (`speed_error`, `lane_error`, `clearance`, `progress`), the cautious starter's terms |
| `choice`, `stopChoice`, `meta` | A decision the harness accepts for one candidate, a stop, and the measured fields (a negative or non-finite value throws) |
| `checkChoice` | Why the harness would refuse a result, in one sentence, with the nearest offered id for a misspelt one; `null` when it would accept it |
| `fallThrough`, `sticky` | Policies in order (the first that returns a candidate decides), and keeping the previous choice while it is within a margin of the best |
| `timed`, `abortable` | A decide function that reports its own `latency_ms`, and a promise that gives up when the decision is cancelled |
| `describeCandidate`, `offerTable`, `withLog` | A candidate as a line of text, the offer as rows for `console.table`, and the last decisions of a decide function on `decide.log` |
| `situation`, `overTarget`, `questionOptions` | The snapshot's speed, limit and target, a candidate's end speed against the target, and the questions a question-driven driver is asked |
| `seededRandom` | A repeatable random source. `Math.random` makes two runs of one driver differ |
| `defineDriver` | A definition from a decide function: `create()` returns a fresh instance with its own `state` from `setup()` |

### Check the contract offline

`scripts/driver_conformance.mjs` asks a driver made-up decisions and checks the contract the harness
relies on. It needs no server, map or drive, and never sends a request: the network is switched off
while the driver decides. A pass says the driver keeps the contract, not that it drives well.

```sh
node --experimental-default-type=module scripts/driver_conformance.mjs --agent /tmp/my-agent.mjs
node --experimental-default-type=module scripts/driver_conformance.mjs --list
```

| Check | A failure or warning means |
|---|---|
| `definition`, `fresh-instance` | The module does not load as the arena loads it, or `create()` returns the same object twice |
| `valid-choice` | An answer names a manoeuvre that was not offered, or a motion other than drive, stop or reverse |
| `chooses` | Warning: the driver never chose, so every drive would be Rules' driving |
| `errors` | Warning: `decide()` threw; each throw is a Rules fallback in a drive |
| `empty-offer` | The driver invented a manoeuvre when none was offered |
| `flagged` | Warning: on the open track it took a flagged manoeuvre with a clear one on offer |
| `no-mutation` | The driver wrote to the snapshot, the candidates or the request |
| `serialisable` | Part of an answer would be lost in a recording (a function, `undefined`, `NaN` or a BigInt) |
| `deterministic` | Warning: two fresh instances answered the same decisions differently |
| `deadline` | A decision had no answer within the driver's `timeoutMs` (1.5 seconds by default) |
| `abort` | Warning: the driver kept working after the decision was cancelled |
| `meta` | A reported latency, token count or cost is negative or not a number, or `live_call` is not a boolean |
| `randomness` | Warning: `decide()` draws from `Math.random` |
| `network` | `decide()` called `fetch`; it fails when an answer after a call does not set `meta.live_call` |
| `settings` | `timeoutMs` or `questionDriven` has an unusable value |

The command also reads the module's source and reports an import only Node has (`node-import`), a
package a browser cannot find (`bare-import`), an import fetched over the network (`remote-import`),
a relative import that does not exist (`missing-import`) or that leaves the module's folder
(`outside-import`), and anything that looks like a key or token (`secret`, which fails; the report
shows only its first characters). `--no-source` skips this.

`--only` and `--skip` take check names, `--strict` counts a warning as a failure, `--json` prints
the report (`jev-driver-conformance/1`) and `--summary FILE` appends it as Markdown. `--deadline MS`
holds the driver to a different deadline. `--seed` and `--count` change the made-up decisions, and
`--fixtures FILE` asks your own instead: `{"offers": [{"snap": {}, "eligible": [{"id": "...", "sim": {}}], "request": {}}]}`.
`check_driver.mjs --validate` runs the same checks and adds a `conformance` summary to its JSON.

### Check a local driver on both tracks

Start `uv run server.py`, then run the local module over the authored challenges on the guarded and
open tracks. The check runs Rules and the cautious starter on the same drives and reads the dated
published model verdicts from the committed leaderboard. The module and the simulator run locally,
with no model calls from the runner. Use only trusted agent modules because Node runs their code.

```sh
node --experimental-default-type=module scripts/check_driver.mjs --port 8322 --agent static/js/agents/my-agent.js
```

Use `--only right-on-red,flagger` for a subset, `--skip` to leave drives out, `--set all` to
include the two road tests or `--set compound` for the [compound drive](drive-lab.md#compound-drives),
which has no published model rows. Each
published verdict matches the track, map pack version and authored drive. The check also matches
seed, weather and time where the published row provides them. If a driver has multiple matching
results, the check shows the latest one.

Use `--track guarded` or `--track open` to run one track, and `--expect-drives N` to detect a changed
selection. `--check` exits with status 1 when your driver fails a drive, and `--check-regressions`
when it fails a drive that Rules passes on the same track; the text report lists those drives and
the JSON gives them as `regressions` (`map/id` keys). `--summary FILE` appends a Markdown summary
per track (your verdicts, failure reasons, Rules' pass count and the regressions), for example to
`$GITHUB_STEP_SUMMARY` in your own CI. `--json` prints the
comparison as JSON and `--out comparison.json.gz` saves it to a new gzip file. The open-track
comparison includes flagged choices, emergency brake interventions and fallbacks where measured.

`scripts/driver_report.mjs --comparison comparison.json.gz` reads a saved comparison again without a
server: per track, your pass count and where you are ahead of or behind Rules, the cautious starter
and each published driver. `--markdown` prints one table per track and `--summary FILE` appends it;
`--track` shows one track and `--json` prints the standing. `--against earlier.json.gz` lists what
moved since an earlier comparison of the same driver (fixed, broken, added, removed).
`--check-regressions` exits with status 1 when your driver fails a drive Rules passes, and
`--check-broken` when a drive that passed in the earlier comparison fails now.

To work on what failed, save an arena run with `--json` and rerun only its failed drives:
`arena_node.mjs --agent static/js/agents/my-agent.js --set all --only-failed run.json` (the report
must be for the same set and track). `--fail-fast` stops a run at its first failed drive.
`node --experimental-default-type=module scripts/run_summary.mjs run.json` prints a saved report's
Markdown summary, and `scripts/run_table.mjs run.json` its per-drive table, without driving again;
`scripts/compare_runs.mjs before.json after.json` lists the drives a change to your driver moved,
field by field.

### Submit a verifiable drive

Use a clean checkout of the simulator and start its local server. Put the trusted agent and all
output in a directory outside the checkout so the run's manifest names a clean source commit.
The arena records one track per bundle. Use `--set all` for the complete suite, or add
`--only right-on-red` to try the workflow with one drive.

```sh
node --experimental-default-type=module scripts/arena_node.mjs \
  --port 8322 --set all --track open --agent /tmp/my-agent.mjs \
  --record /tmp/drive-tape.json.gz --json /tmp/drive-report.json
node --experimental-default-type=module scripts/driver_submission.mjs pack \
  --recording /tmp/drive-tape.json.gz --report /tmp/drive-report.json --out /tmp/drive-submission.json.gz
node --experimental-default-type=module scripts/driver_submission.mjs verify \
  --port 8322 --bundle /tmp/drive-submission.json.gz
```

An agent module moved outside the checkout needs imports that still point to its dependencies.
The verifier uses the submission's arena tape and the simulator's local server. Check out the
commit and use the Node version in the manifest. Replay requires no model credentials and
does not import the agent's code. The same workflow supports model recordings created with
`--brain`, `--record` and `--json` on a clean checkout.

Use `inspect --bundle /tmp/drive-submission.json.gz --tape-info` to check internal metadata and
count recorded answer outcomes offline. To inspect a tape directly, use
`arena_node.mjs --replay /tmp/drive-tape.json.gz --tape-info`. Both inspection commands work without
a server. Arena can also show the authored suite selection with `--list --details`.

The verifier checks the suite, map layers and prompt hash against the simulator. Every recorded
decision must match a replay request, and every replayed result must agree with the report,
including failures, the driver and fallback shares, and the sum of recorded costs. A verified
bundle attests to the replay of those answers and to the consistency of the recorded charges.
Provider identity and actual billing require independent evidence. `--timeout` sets the replay
process limit in milliseconds (default 360,000). Start the server from the same checkout used by
the verifier.

### Submission tools

These `driver_submission.mjs` commands read a bundle without replaying it, so none needs a server.
`help` lists every command and `help COMMAND` (or `COMMAND --help`) one command's options; a
mistyped command names the nearest one.

| Command | What it does |
|---|---|
| `doctor` | Checks the machine before you record: Node 22, a clean checkout, the arena runner, and with `--port` a reachable server |
| `checklist --bundle FILE` | Every item a maintainer looks at, each ticked, unticked or noted: a clean source commit, no stopped drive, lockstep, the suite and where the leaderboard will list the run, who made the decisions, the size, a privacy scan, and whether this checkout can replay it. `--check` exits with status 1 on an unticked item |
| `size --bundle FILE` | What publishing adds to the repository: the gzipped tape and the report, and the largest drives. `--max-kib N --check` fails over a budget (1,024 KiB by default) |
| `summary --bundle FILE` | A Markdown card for a pull request: driver, track, suite and leaderboard section, drives passed, who decided, cost, source commit, runtime, repository growth, the bundle's SHA-256 and each failed drive. `--out card.md` writes it |
| `diff --bundle A --against B` | The manifest fields and drives that differ between two bundles. `--check` exits with status 1 when a drive that passed in A fails or is missing in B |
| `unpack --bundle FILE --recording TAPE --report REPORT` | Splits a bundle back into its tape and report, as new files |
| `inspect --bundle FILE --failures --shares` | Adds each failed drive with its reasons, a tally of the reasons, and the decision shares over the whole run |
| `publish ... --dry-run` | For maintainers: checks the handle, the output path and the bundle as `publish` does and prints what it would write, without a replay or a file |
| `audit` | For maintainers: checks every published submission in the repository (`--dir` for another folder) without replaying it: dated folders, file names, the format and handle, each tape's SHA-256, tapes without a report, and one driver published twice for a track and suite on one day |

**How much a submission adds.** `size` states it before anything is committed. A verified 62-drive
local-agent submission added about 220 KiB for its report and tape; the default budget of 1,024 KiB
leaves room for a model tape of the same drives.

**What should not be shared.** The checklist's privacy item scans every string in the bundle for an
API key, a bearer or GitHub token, an AWS access key, a home folder path and an e-mail address, and
names where each is. A recording holds what the driver returned, so a driver that copies a path or
a key into its answers publishes it.

### Publish a verified submission

For maintainers, check out the manifest's source commit from the project's trusted history, start
its local server, and use the Node version named by the manifest. From the current project
checkout, run the publication command with the clean replay checkout and the submitter's agreed
public handle. It runs the same offline verifier before writing the report and its matching tape. The publication
command creates the date directory and requires both output files to be new.

```sh
node --experimental-default-type=module scripts/driver_submission.mjs publish \
  --port 8322 --checkout /tmp/jev-replay-checkout --bundle /tmp/drive-submission.json.gz \
  --submitter driving-team --out data/submissions/2026-11-23/my-driver-open.json
uv run scripts/build_results.py
```

Review the contents before committing the generated `.json` and `.json.gz` source files and
the updated leaderboard. `uv run scripts/build_results.py --list` prints one tab-separated line
per generated row (driver, suite version, track, suite, map, weather, passes, date and tape) without
writing anything, and `--list --json` gives the same rows as JSON, so you can confirm the new row
and where it sorts. `--driver ID` and `--suite-version V` (each repeatable) narrow the listing. Publish only recordings that the submitter has agreed to share. The
leaderboard marks the submitting handle and links to the report and recording. A full canonical
suite appears alongside other entries for that suite. Subsets and drives made outside the pinned
suite appear under **Custom runs**.

### Troubleshooting a driver or a submission

| Message | Cause and fix |
|---|---|
| `A local driver id needs` | The id (or the file name it came from) has capitals, spaces or a leading digit. Pass the `--id` the message suggests |
| `is reserved for a built-in driver` | `rules`, `cautious` and `jev` are taken: choose another id |
| `create() must return a fresh driver instance` | `create()` returns one shared object. Build the driver inside `create()` |
| `was not offered` | The driver returned an id that is not in `eligible`. `checkChoice` in the kit names the nearest offered id |
| `wrote to its inputs` | The driver changed the snapshot, a candidate or the request. Copy what you need to change |
| `had no answer after` | A decision took longer than `timeoutMs`. Answer sooner, or set a longer `timeoutMs` on the instance |
| `did not set meta.live_call` | The driver called `fetch` and returned an answer without `meta: { live_call: true }` |
| `must name a clean source commit` | The run was recorded with uncommitted or untracked files in the checkout. Move the agent and outputs outside it and record again |
| `already exists (EEXIST)` | `pack`, `unpack`, `summary --out` and the scaffold only write new files. Name another file or delete the old one |
| `Use a submitter handle` | Handles are 1 to 39 lowercase letters, digits, hyphens or underscores; the message suggests one |
| `differs from the replayed report` | The replay did not reproduce the report. Check out the manifest's commit, use its Node version, and run `preflight` |
| `over the` | `size --check` or the checklist found the bundle above its KiB budget. The message names the largest drive |

## Decision models: Jev and others

A decision model takes a state and typed questions and returns each answer with probabilities.
Jev introduced the protocol (TypeSafe's System One API, `POST /v1/systemone` with
`{model, state, questions}`), and other services now speak it with the same request and answer
shapes. The model picker lists the models available through OpenRouter's Decisions API
(`POST /api/alpha/decisions`), and SubQ's Snap models from Subquadratic's own System One endpoint
(`https://api.subq.ai/v1/systemone`). A local llama.cpp server (0.6.0 or later) serves open models such
as Kev 4B at `/v1/systemone`. Jev is the built-in decision
driver, `jev`; every other decision model you connect becomes its own driver, `decision:<name>`,
in the HUD's **Decision ▾** menu, **Settings → Active agent**, the challenge picker, replay
branches, the arena and the `/bench` brain list.

Every decision model receives exactly the state and questions Jev does (built by
`static/js/brain/state.js`): which manoeuvre to take among those that passed the safety filter,
whether to drive or stop when that is in question, and which route when there are several. So
a comparison between Jev and another decision model measures the model, not the prompt. These
drivers were checked live on 11 November 2026 against TypeSafe (Jev through this endpoint type,
`jev-1.14.0`) and OpenRouter's Decisions API (`liquid/d1`); llama.cpp has not been tried.

### Connect a decision model in the app

Click **Decision** (or press 1) when no decision model is usable, or choose **Decision ▾ →
Connect a decision model…**. The **Connect a model** dialog opens on its **Decision models** tab:

- **TypeSafe** connects the built-in Jev driver. Paste a TypeSafe key, keep the preselected model
  (`jev-latest` unless `TYPESAFE_DEFAULT_MODEL` is set) and click **Save and drive**. The server
  saves the key and Jev is available at once. Choosing another version, such as
  `jev-preview`, saves it as a driver of its own (`decision:jev-preview`) on the same key, so the
  two can be compared.
- **OpenRouter** lists every model OpenRouter offers with the `decisions` output modality
  (`GET /api/v1/models?output_modalities=decisions`, which needs no key), with prices. The key is
  `OPENROUTER_API_KEY`, the same variable the LLM tab uses, so one key serves both pillars; saving
  it in either tab makes it available to both at once. OpenRouter reports each call's cost
  (`usage.cost`), which is counted instead of the listed price.
- **SubQ** connects Snap (`subq-snap-1.2`) at `https://api.subq.ai/v1/systemone`, with
  `SUBQ_API_KEY`, the same key as SubQ's LLM preset. Its model list leaves out SubQ's chat models
  and fills in the price (input $0.04 per million tokens; output is free). Prefer the dated id:
  SubQ's `-latest` alias draws on a smaller shared rate limit. Not yet checked against the live API.
- **Liquid AI**, **Baseten**, **DeepInfra**, **Fireworks** and **Morph** connect each provider's own
  System One endpoint with its own key (`LIQUID_API_KEY`, `BASETEN_API_KEY`, `DEEPINFRA_API_KEY`,
  `FIREWORKS_API_KEY`, `MORPH_API_KEY`), from the providers' docs as of December 2026:

  | Provider | Endpoint | Models (USD per million input tokens; output free) |
  |---|---|---|
  | Liquid AI | `https://api.liquid.ai/decisions/v1/systemone` | `d1.2` $0.02, `d1.2-ultra` $0.042 |
  | Baseten | `https://inference.baseten.co/v1/systemone` | `decision-models/baseten-*-latest`, $0.01 to $0.10 |
  | DeepInfra | `https://api.deepinfra.com/typesafe/v1/systemone` | `Cloudflare/clef-flash` $0.038, `Cloudflare/clef` $0.24, `nace-ai/drex-*` $0.04 to $0.12 |
  | Fireworks | `https://api.fireworks.ai/inference/v1/systemone` | `accounts/fireworks/models/rune` $0.042 |
  | Morph | `https://api.morphllm.com/v1/systemone` | `reflex` $0.042 |

  The model lists leave out each provider's chat models (and Liquid's deprecated `d1`, `d1.1` and
  `d1-ultra`) and fill in these prices. Fireworks
  documents no model list at that endpoint, so the dialog offers Rune directly. DeepInfra accepts
  at most 52 options per question and 64 questions, more than a driving decision uses (at most 15
  manoeuvres). None of the five has been checked against its live API yet.
- **llama.cpp** points at `http://localhost:8080` and needs no key.
- **Other** takes the URL of any server that answers `POST {URL}/v1/systemone`. A key typed here
  is private to that endpoint (`JEV_FSD_DECISION_KEY_<NAME>_<hash>`) and is never sent to a new URL.

The key handling is the same as for LLMs below: `.env` must be gitignored and untracked, it is
written atomically and kept owner-only, and the key never comes back to the browser.

The built-in `jev` driver always calls TypeSafe directly, even when only an OpenRouter key is
saved. Replays, fixtures and saved benchmark runs that say `jev` then keep meaning TypeSafe's
API, its price and its latency. OpenRouter's Jev is one click away as its own driver instead
(`typesafe/jev-1.13` or `~typesafe/jev-latest` in the OpenRouter list).

The **Decision** button drives with the last decision model chosen, else Jev, else the first
usable one. Respan's Span-01 accepts only yes/no questions with plain-string criteria, so expect
it to refuse this app's choice questions; each refusal falls back to Rules.

### Configure decision models by hand

```sh
cp data/decision-endpoints.example.json data/decision-endpoints.json   # gitignored
```

```json
{"endpoints": [
  {"name": "liquid-d1", "label": "Liquid d1 (OpenRouter)", "base_url": "https://openrouter.ai",
   "path": "/api/alpha/decisions", "check_path": "/api/v1/key", "model": "liquid/d1",
   "api_key_env": "OPENROUTER_API_KEY", "price_per_mtok_input": 0.02},
  {"name": "kev-4b", "base_url": "http://localhost:8080", "model": "kev-4b", "timeout_s": 20, "rpm": 0}
]}
```

| Field | Default | Meaning |
|---|---|---|
| `name` | required | Driver id `decision:<name>`; lowercase letters, digits, `-`, `_` |
| `base_url`, `model` | required | The server root (without the path) and the model it expects |
| `path` | `/v1/systemone` | Where decisions are posted; `/api/alpha/decisions` for OpenRouter |
| `check_path` | `/v1/models` | A free GET for the status label; `/api/v1/key` for OpenRouter checks the key |
| `label`, `api_key_env`, `rpm` | | As for LLM endpoints |
| `price_per_mtok_input`, `price_per_mtok_output` | none | USD per million tokens, used when the reply has no `usage.cost` |
| `timeout_s` | `5` | Total server deadline for one decision (1–60); the browser waits 0.75 s more. There are no retries: a late decision is already stale |

`JEV_FSD_DECISION_ENDPOINTS` points at a different file. Restart after editing it by hand.

**Answers.** The server checks every answer against the question it was asked: it must be a
choice, and the choice one of the offered options. Probabilities outside 0–1, for options that
were not offered, or not numbers are dropped. A missing or unusable answer to the route question
is ignored: the car keeps the first route, which it already follows, and the question is not asked
again. Any other unusable answer is an
invalid reply: the browser falls back to Rules for that decision, and the call still counts with
its tokens and cost. HTTP errors are reported as they come: 401 or 403 (key rejected), 402
(OpenRouter: out of credits), 429 or 529 (rate limited or overloaded), 4xx validation errors
with the provider's message. The status label uses the endpoint's `check_path`: *unreachable*,
*key rejected* or *no key*, as for LLMs. Budget, rate limit, redirects, key scrubbing and the
total deadline work exactly as for LLM endpoints below.

## LLM endpoints: test your own model

The driver speaks the OpenAI Chat Completions protocol (`POST {base_url}/chat/completions`),
so it should work with servers that offer it: OpenAI, OpenRouter, Together, Groq, vLLM,
LM Studio, Ollama and others. Claude models go through Anthropic's own Messages API instead
(`"api": "anthropic"`, the **Claude Platform** preset; see [Claude Platform](#claude-platform)). It was checked live on
11 November 2026 against OpenRouter (`openai/gpt-6-luna`, `openai/gpt-6.1-terra`,
`deepseek/deepseek-v4.1-flash-1017`, all with the default `json_schema` format) and a local
Ollama (`granite4.2:3b`); other providers may still need `response_format`, `max_tokens` or
`extra_body` adjusted. For reasoning models, turn the reasoning down: it adds latency and output
tokens to every decision (on OpenRouter, `"extra_body": {"reasoning": {"effort": "minimal"}}` for
OpenAI models or `{"reasoning": {"enabled": false}}`). Each configured endpoint becomes its own driver,
`llm:<name>`, in **Settings → Active agent**, the challenge picker, replay branches, the
[arena](http://localhost:8322/arena) and the [`/bench`](http://localhost:8322/bench) brain list,
so several models can be compared side by side under identical conditions.

### Connect a model in the app

Click **LLM** to connect your first LLM. To add another, choose **LLM ▾ → Connect or manage
models…**. You can also open **Settings → Connect a model** and select the **LLMs** tab.

1. Pick a provider: OpenRouter, Claude Platform, OpenAI, Google Gemini, xAI, Mistral, Groq, SubQ,
   Ollama, LM Studio, or **Other** for any OpenAI-compatible URL. Gemini, xAI, Mistral and SubQ go
   through each lab's own OpenAI-compatible endpoint; Gemini, xAI and SubQ start with
   `reasoning_effort: low` (their newer models always reason), Gemini with `max_tokens` 2048, and
   SubQ with `max_tokens` 16384 (its reasoning counts toward it) and no temperature (its API refuses
   any but 1). SubQ's model list leaves out Snap, which answers only SubQ's Decisions endpoint, and
   fills in prices for current models. None of the four has been checked against its live API yet.
2. Paste your API key the first time you use a provider (local servers need none). **Get a key**
   links to the provider's key page. Once saved, the key serves every model from that provider,
   decision models and LLMs alike, and the dialog says so instead of asking again.
3. Choose a model. The list loads from the provider's `/models` (OpenRouter lists without a key,
   with prices; Claude Platform's list needs the key, and prices fill in for current Claude
   models); type to search, or type any model id.
4. **Save and drive.**

The server saves the key in `.env` under the provider's usual variable (`OPENROUTER_API_KEY`,
`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `XAI_API_KEY`, `MISTRAL_API_KEY`,
`GROQ_API_KEY`, `SUBQ_API_KEY`) and adds the endpoint to `data/llm-endpoints.json`, then reloads
without a restart. It refuses to write the key unless `.env` is gitignored and untracked, and keeps
the file owner-only. The key is never sent back to the browser; the dialog only shows whether one is
saved. A preset always uses its provider's URL, so a saved provider key only goes to that provider.
An **Other** endpoint's key gets a variable of its own (`JEV_FSD_LLM_KEY_<NAME>_<hash>`), and moving it to a
different URL needs the key again. If the variable is also set in the shell that started the
server, the shell value wins; the dialog says so.

The **API keys** tab of the same dialog (also **API keys…** in the ▾ menus) lists every provider's
key once, with the kinds of model it serves and whether it is saved. Paste a key there to add or
replace it, or remove it from `.env`; the models that use it stay saved and work again with a new
key (`POST /api/keys/save`, `POST /api/keys/remove`).

With prices (filled in from OpenRouter's list or the Claude price table, or typed), spend counts toward
`JEV_FSD_BUDGET_USD`. The **LLM** button drives with the last model chosen; the ▾ menu switches
models, and **Connect or manage models…** adds or removes them. Removing an endpoint keeps a
provider key in `.env` (other endpoints may use it) but deletes an **Other** endpoint's own key.
Options the dialog does not show, such as `extra_body`, survive saving the same model again.

Also in the dialog:

- **Browse models** searches and sorts the provider's list, by price too, and can show free models only.
- **Name and driver ID** gives a model its own menu name, or a second driver ID to save it twice with
  different settings. **Copy ID** copies the ID that `--brain` takes.
- The price line estimates the cost of 1,000 decisions. It assumes 3,500 input tokens for a decision
  model, and 6,500 input and 150 output tokens for an LLM.
- **Check models** asks each saved model's server whether it answers, at no cost, and shows the calls,
  errors, time and spend since the server started.
- **Edit** changes a saved model. **Remove** takes a second press.

### Set up models from a terminal

`scripts/models.py` does the same setup without the app. None of its commands asks a model for a
decision, so none costs anything.

```sh
uv run scripts/models.py list                    # models that can drive, and what 1,000 decisions cost
uv run scripts/models.py check                   # missing keys and prices, short timeouts, unused keys
uv run scripts/models.py cost --decisions 5000   # cheapest first, and whether the budget covers the run
uv run scripts/models.py providers               # where a model can come from, and where to get a key
uv run scripts/models.py catalog openrouter mini --sort price --max-price 0.5
uv run scripts/models.py ping                    # does each server answer and take its key?
uv run scripts/models.py add openrouter liquid/d1 --kind decision
uv run scripts/models.py key groq                # save or replace a provider's key, at a hidden prompt
uv run scripts/models.py price llm:haiku 1 5     # the price the budget counts with
uv run scripts/models.py remove decision:d1
```

`add` asks for a key at a hidden prompt when the provider has none saved; a key is never taken from
the command line. Costs use the typical size of a decision in the committed recordings and the
endpoint's prices, without prompt caching.

### Configure by hand

Copy the template and keep the entries you want:

```sh
cp data/llm-endpoints.example.json data/llm-endpoints.json   # gitignored
```

Keys never go in that file. `api_key_env` names a variable in `.env` (or the environment), and
the server refuses an entry that contains an `api_key` field. An endpoint with a key must use
`https://` unless it is on this machine or your local network. Restart the server after editing
either file by hand (the dialog reloads by itself); the startup banner lists each endpoint and any configuration problems.
An entry that loads can still carry a note there: a field the server does not read (a typo such as
`max_token`; fields starting with `_` are comments) or a `timeout_s` outside 1-60 s, which is
clamped. A field written twice in one object makes the whole file unreadable rather than letting the
last copy win.

**OpenAI**

```json
{"endpoints": [
  {"name": "gpt-4o-mini", "label": "GPT-4o mini", "base_url": "https://api.openai.com/v1",
   "model": "gpt-4o-mini", "api_key_env": "OPENAI_API_KEY",
   "price_per_mtok_input": 0.15, "price_per_mtok_output": 0.60}
]}
```

Then add `OPENAI_API_KEY=sk-...` to `.env`. Reasoning models that reject `max_tokens` or
`temperature` can drop them and pass their own options:
`"max_tokens": null, "temperature": null, "extra_body": {"max_completion_tokens": 600, "reasoning_effort": "low"}`.

**OpenRouter**

```json
{"name": "llama-70b", "base_url": "https://openrouter.ai/api/v1",
 "model": "meta-llama/llama-3.3-70b-instruct", "api_key_env": "OPENROUTER_API_KEY",
 "response_format": "json_object"}
```

<a id="claude-platform"></a>**Claude Platform** (Anthropic's Messages API, billed to your Claude
Platform credits; get a key at [platform.claude.com](https://platform.claude.com/settings/keys))

```json
{"name": "claude-haiku-5-5", "api": "anthropic", "base_url": "https://api.anthropic.com/v1",
 "model": "claude-haiku-5-5", "api_key_env": "ANTHROPIC_API_KEY", "timeout_s": 20, "max_tokens": 2048,
 "extra_body": {"output_config": {"effort": "low"}},
 "price_per_mtok_input": 0.1, "price_per_mtok_output": 0.5}
```

With `"api": "anthropic"` the driver posts to `{base_url}/messages` with the key in `x-api-key`
and `anthropic-version: 2026-10-21`. The system message goes in `system`, marked for prompt caching:
the browser keeps it the same on every call (about 5,000 tokens), so after the first call it costs a
tenth of the input price or less, depending on the model. A fixed schema goes in `output_config.format` (one for every decision,
since Anthropic renders it into the cached prompt; the user message names the ids, and the server
still checks them), next to any `output_config` in `extra_body`. The preset sets `effort` to `low`,
which keeps a decision quick, on the Claude models that accept it (not Claude Haiku 4.5). That API takes
no `temperature`, so an entry that sets one is refused, and `max_tokens` cannot be `null`; thinking
tokens count toward it. A refusal (`stop_reason: "refusal"`) is an invalid answer and falls back to
Rules. Cost counts cache writes at 1.25 times and cache reads at 0.1 times the input price (a
conservative estimate on the models whose reads cost less, such as Opus and Sonnet 5.5), and the
decision trace shows `cache_read_tokens` and `cache_write_tokens`. Not yet checked against the live
API.

**Ollama** (`ollama pull llama3.2` first; no key)

```json
{"name": "ollama", "base_url": "http://localhost:11434/v1", "model": "llama3.2", "timeout_s": 20, "rpm": 0}
```

Two things to set for Ollama. The prompt is about 5,500 to 6,500 tokens, more than Ollama's default
4,096-token context, which it rejects with HTTP 400 ("exceeds the available context size"): start
the server with a larger one, `OLLAMA_CONTEXT_LENGTH=16384 ollama serve`. And a model that thinks
first (Granite 4.2, Qwen 3.5) can spend all of `max_tokens` thinking and reply with nothing; add
`"extra_body": {"reasoning_effort": "none"}`. With both, `granite4.2:3b` answered in about 1 s a
decision on an Apple-silicon Mac.

**LM Studio** (start the local server in LM Studio's Developer tab; no key)

```json
{"name": "lmstudio", "base_url": "http://localhost:1234/v1", "model": "qwen2.5-7b-instruct", "timeout_s": 20, "rpm": 0}
```

For a single endpoint you can skip the file and set `JEV_FSD_LLM_BASE_URL`,
`JEV_FSD_LLM_MODEL` and, if needed, `JEV_FSD_LLM_API_KEY` in `.env`; it appears as
`llm:default` (rename it with `JEV_FSD_LLM_NAME`). See `.env.example` for the price and timeout
variables. `JEV_FSD_LLM_ENDPOINTS` points at a different config file.

| Field | Default | Meaning |
|---|---|---|
| `name` | required | Driver id `llm:<name>`; lowercase letters, digits, `-`, `_` |
| `api` | `openai` | `openai` (Chat Completions) or `anthropic` (Anthropic's Messages API) |
| `base_url`, `model` | required | The API root (up to `/v1`) and the model name it expects |
| `label` | `name` | Name shown in pickers and results |
| `api_key_env` | none | Variable holding the key; omit for local servers that need none |
| `price_per_mtok_input`, `price_per_mtok_output` | none | USD per million tokens, used when the reply has no `usage.cost` (OpenRouter sends it, and it can be several times the listed price). Cost is unknown ($0), and the budget cannot stop the endpoint, only when the reply has no `usage.cost` and no prices are set |
| `timeout_s` | `10` | Total server deadline for one decision, covering the TCP connect, any proxy tunnel, the TLS handshake, the whole reply and any plain retry; only DNS lookup is outside it (1–60); the browser waits 0.75 s more |
| `response_format` | `json_schema` | `json_schema`, `json_object` or `none` (`anthropic`: no `json_object`) |
| `max_tokens`, `temperature` | `400`, `0` | Sent when not `null` (`anthropic`: no temperature, and `max_tokens` is required) |
| `rpm` | shared | This endpoint's own calls-per-minute cap instead of the shared `JEV_FSD_RPM`; `0` = no rate limit at all |
| `extra_body` | `{}` | Extra request fields, e.g. `reasoning_effort`; cannot replace model or messages (`anthropic`: or `system`; `output_config` is merged with the schema) |

**Status.** Pickers label each endpoint: unlabelled when the server can reach it, or
*unreachable*, *key rejected* or *no key* (set the named variable). The server checks with
`GET {base_url}/models`, which costs nothing. An endpoint without its key stays listed but
cannot be selected. The public browser demo has no server, so LLM drivers are not offered there.

**What the model sees.** The prompt lives in one place, `static/js/brain/llm-prompt.js`; edit
it and reload the page. The system message explains the input and says *when* each kind of
manoeuvre is correct. The user message is the same decision state Jev receives, as compact JSON:
the driving style, the plain-language situation rules, observed speeds, gaps, signals, traffic
and pedestrians, the lanes on multi-lane streets (which lane the car and its route are in, the gaps
beside it, and how far it has to return or get into the lane for a turn), on a left turn at a signal or a stop sign the oncoming vehicle it must wait for (`intersection.oncoming`; with hidden hazards on, `lane_hidden_by` names a vehicle hiding an oncoming lane, which the car waits to see along even with no oncoming vehicle listed), at an all-way stop its place in the order (`intersection.priority`: whether it has stopped at the line, whether it is its turn, and who goes first), at a signal whose lights are out `intersection.lights_out`, the junction then being an all-way stop (`intersection.control` is `stop`, with `all_way` and `priority`), on a right turn at a red light whether it may turn on red (`intersection.right_on_red`: the full stop made, the way clear, and what it waits for), at a signal with an advance green what its approach shows (`intersection.advance`: a `flashing_green`, a `left_arrow` or a `left_arrow_yellow`, or `held` while the approach opposite has one, and `protected_left` when its left turn goes protected; `intersection.signal` is always the light for the way the car goes, so a green arrow is a red going straight), at a two-way stop or a junction without a sign or signal whether it must give way (`intersection.give_way`: whether the way is clear, whom it waits for, whether buildings, or with hidden hazards on a vehicle, hide the street it gives way to, and where it stops; `intersection.right_of_way` says which rule applies without a sign), on a right turn the cyclist on its right it must let go by first (`cyclist_on_right`: when the cyclist reaches the corner, how long the car needs to turn, and where it waits), an emergency vehicle with its siren on calling on it to give way (`emergency_vehicle`: an ambulance or a fire truck, where it comes from, how far away it is and when it reaches the car, whether the car can see it or only hear it, how far right to pull over and where to stop, `clear_junction_first` when that is past a junction, or `stuck_behind_car` when it should drive on ahead instead; the candidate is `pull_over`) and one it has let go by, which it keeps 150 m behind (`emergency_vehicle_ahead`), a bus ahead at its stop signalling to pull out into the car's lane that the car must let out (`bus_pulling_out`: its route, how far ahead it is, where the car stops 2 m behind it, and whether it is already moving out; the candidate is `yield_to_bus`), a vehicle in the next lane stopped at a marked crosswalk ahead that the car must not pass (`stopped_at_crosswalk`: how far ahead the crosswalk is and where the car stops, 3.5 m short of its centre, to look; the candidate is `stop_at_crosswalk`; once the car has stood still there for 2 s it is no longer held), a school bus ahead on its route, going its way or coming toward it, stopped with its red lights flashing (`school_bus`: whether it is coming toward the car, how far ahead it is and where the car stops, 5 m behind it or 10 m short of its front; the candidate is `stop_for_school_bus`; with its amber lights it is `about_to_stop`, and the car slows down, ready to), a streetcar ahead going its way, in the car's lane or the lane beside it on the side its riders use, stopped with its doors open (`streetcar`: its route, whether the car is beside it, how far ahead it is and where the car stops, 4 m behind its rear doors, short of the law's 2 m, or 4 m behind it in its lane; the candidate is `stop_for_streetcar`; slowing for its stop it is `stopping`, and the car slows down, ready to), a level crossing ahead (`level_crossing`: what the track is, how far the nearest rail is, the train coming and when it is due (`train`, seen or only heard), whether there is no room past the tracks, and where the car waits, 7 m back from the nearest rail (`wait_for`: `train` or `room`); the candidate is `stop_before_tracks`), at a signal ahead that traffic past the junction leaves no room to clear (`junction_box`: the signal's state, the vehicle that leaves no room, how far past the junction its rear is against the room the car needs, and where the car waits, at the line; the candidate is `wait_short_of_junction`), a school or playground zone in effect that the car is in or that starts within 80 m along its route (`speed_zone`: which kind, the school's name, its limit, when it is in effect, and where it starts and ends; `car.limit` is already the zone's inside it, and `car.target_speed` slows the car to it by the sign), with traffic calming on the next speed hump, table, cushion or bump along its route (`traffic_calming`: which kind, the speed to cross it at, and how far ahead it starts, or `over`; `car.target_speed` slows the car to it), at a scramble crossing its all-walk (`intersection.scramble`: whether the all-walk is on and for how long, or when it next comes, and `right_on_red: false`), a work zone with a flagger on its route ahead (`work_zone`: whether the car's lane is the one closed, so that it goes round the work through the other lane, what the flagger shows it, `STOP` or `SLOW`, how far its stop line is, where the one-lane section starts, the speed to keep to, and, on STOP, where the car waits, at the line; the candidate is `stop_for_flagger`, and where the car's lane is closed every candidate already goes round the work), a van double-parked in the car's lane ahead, its hazards flashing, or a garbage truck stopped there while its crew empties the bins (`truck`, with `crew_in_road` naming a worker out in the street, while the way round is not clear), that it can only go round through the oncoming lane (`double_parked`: how far ahead it is, the way round, `clear`, `oncoming traffic` (with the vehicle coming and when it gets there, against the time the car needs to get round) or `cannot see far enough`, or `car is going round`, anyone `waiting_ahead` of the car behind it, the speed to go round at, and either `stop` with where the car waits, a car length back, or `go_round`; the candidate is `wait_behind_van`, and once the way is clear, or the car has started round, every candidate goes round the van), a lane closed ahead by a road crew, where the two lanes zipper merge (`lane_closure`: which lane is closed and which the car is in, how far the merge point is, whose turn it is there, whether the car is at the merge and `your_turn`, and `stop` with `wait_in_m` while it waits its turn, with the vehicle that `goes_first`, or, in the open lane, the one to `let_in`; the candidates are `wait_to_merge` and `let_merge_in`, in the closed lane every candidate already takes the car across at the merge point, and no candidate changes lanes into or out of the closed lane before it), with passing cyclists on, a cyclist riding in the car's lane ahead on a street with one lane each way, that it can pass only through the oncoming lane (`cyclist_pass`: how far ahead it is, its speed, the minimum passing distance, 1 m up to 50 km/h and 1.5 m above, and `pass`: `clear`, `oncoming traffic` (with the vehicle coming and when it gets there, against the time the pass takes), `cannot see far enough`, `wait in turn`, `drop back first`, `not here` and why, or `car is passing`, the speed to pass at, and either `go_round` or `stay_behind` with the gap to keep; the candidates are `pass_cyclist` and `follow_cyclist`, and once the way is clear, or the car has started round, every lane candidate goes round the cyclist), a snow plow at work going the car's way in its lane or one beside it (`snow_plow`: in which lane, how far ahead, its speed, the 30 m to stay back from it (100 m above 80 km/h), whether it is turning left, and `pass`: `do not pass`, `on the left only`, or that the car is passing it on the left and moves back in only 30 m ahead of it; `car.target_speed` keeps the car back, and no candidate passes it on the right or closes in on it inside 30 m), a vehicle stopped at the roadside ahead on the right with its lights flashing (`roadside_vehicle`: a tow truck or a police car, its lights, how far ahead it is, the speed to pass it at, whether the car is in the lane next to it and should `move_over`; `car.limit` is already that speed within 30 m of it, a `change_left_*` candidate moves over, and the car stays out of that lane until past it), with hidden hazards on, cars parked at the kerb beside its way that hide the sidewalk (`blind_spot`: the side, how far ahead they start or `beside_car`, how far ahead they end, the clearance to them, `quiet street` or the kind of zone, how close ahead someone may step out, and the speed to pass them at, which `car.limit` and `car.target_speed` already are), parking at the destination (`parking`: the space's length on the right kerb, how far ahead the car stops alongside the car in front to reverse into it, `wait_for` while something is behind it in the way back or coming, `clear_behind` once it may go, and once it has started the leg it is on; the candidates are `wait_to_park` and `park`) or pulling out of the space it is parked in at the start of a drive (`parking.pulling_out`, with `wait_for` while traffic comes up the lane beside it; the candidate is `pull_out`), where its route makes a U-turn at a dead end how far ahead it stops to turn round (`nav.turn_round_in_m`) and, once it is turning round with a three-point turn, which leg it is on (`turnaround`; the candidates are `stop_to_turn_round` and `turn_around`), the eligible candidates with their 3-second predictions
(`end_speed`, `vs_target`, `progress_m`, comfort, clearance, `outcome`), the definitions of `drive` and `stop`
when that question is asked, and the ids it may answer with. Computed targets such as
`car.target_speed` and each candidate's `vs_target` are handed over, so the model never needs
arithmetic. **Inspect JSON** shows the exact messages under *Questions*, the raw reply under
*Answers*, and **Copy as curl** reproduces the request with `$YOUR_KEY_VARIABLE`.

**What it must answer.** One JSON object, for example
`{"motion": "drive", "candidate": "keep_lane_target"}`. When the endpoint supports it, the
server requests structured output whose schema enumerates exactly the offered ids. An endpoint
that rejects `response_format` is called in plain mode from then on; the rejected decision is
retried without it only when more than 1.5 times the first attempt's duration remains of
`timeout_s`, and otherwise falls back to Rules.
Parsing is lenient about form (code fences, prose around the JSON, `<think>` blocks, key
spelling, case) and strict about content: the motion and candidate must be among the offered
values. The browser then re-checks the choice with `validAgentChoice`.

**Fallbacks.** On the guarded track the model only ever chooses among candidates that already passed
the shared safety filter; on the open track it also sees those that failed a road-rule check, flagged
(see [the benchmark](reference/benchmarks.md#benchmarks-and-validation)), and a fallback keeps to the
unflagged ones. The controller and emergency brake still run underneath it. When the reply is
not usable, the call times out, the endpoint returns an HTTP error (429, 5xx, 401), the key is
missing or the budget is spent, Rules makes that decision instead, exactly as for Jev. The HUD
shows an amber `rules_fallback` tag with the reason, the fallback counter increases, and arena
timelines record a *fallback* event with the reason. A call whose reply was unusable (not JSON
inside, an unoffered id, a completion with no message or one nested too deeply to parse) still
counts as a call with its reported tokens and cost; a completion too deep to parse reports no
tokens. A usage count that is missing or not a finite number is recorded as 0 tokens, and the
answer is still used. Decisions with nothing to ask (one eligible manoeuvre and no stop
question) are made locally without a call.

**Cost and limits.** Every LLM call shares Jev's per-run budget (`JEV_FSD_BUDGET_USD`) and rate
limit (`JEV_FSD_RPM`). The HUD, bench and arena report the cost the provider billed when the reply
carries it (`usage.cost`, which OpenRouter sends), else the returned token usage at the configured
prices. Only with neither do they report tokens and $0, and then `JEV_FSD_BUDGET_USD` cannot stop
that endpoint and only the rate limit applies. A lockstep run makes several calls per simulated second, far
faster than real time, so a fast model can reach the shared 240-per-minute cap within a
minute; every call after that falls back with *Local rate limit* as the reason. Raise
`JEV_FSD_RPM`, or give the endpoint its own `rpm`. `rpm: 0` removes the rate limit for that
endpoint; the budget still applies, but only to spend it can count, so an endpoint with no
`usage.cost` and no prices, and `rpm: 0`, has no limit at all. Use that for free local servers only. Each HTTP attempt,
including a plain retry, passes the budget and rate checks and counts toward the rate limit.
Use **Lockstep** to compare decision quality: the simulation
waits for each answer. **Realtime** includes latency, so a slow model drives on its previous
choice for longer. The decision deadline is the endpoint's `timeout_s`, not Jev's 1.5 s: one
deadline on the server for the TCP connect, any HTTPS proxy tunnel, the TLS handshake, the
headers, the whole body and any plain retry, after which the call fails as a timeout. Only DNS
resolution falls outside it; the system resolver's own timeout bounds that.

**Security.** The browser sends only the endpoint *name*, the prompt and the allowed ids; the
URL, model and key come from server configuration, so a page cannot redirect calls elsewhere.
The browser sees each endpoint's base URL with any credentials, query and fragment stripped;
keys and the choice of destination stay on the server. The routes use the same host, origin,
fetch-metadata and session-token checks as Jev. The configured key value is scrubbed (exact
match) from responses, traces and error messages, and redirects are refused rather than
forwarding the key. Prompts go to whichever provider you configure.

Evaluation exports include every result, per-challenge version, map-pack version, seed, weather,
time, vehicle, decision clock, time limit, simulation version and scoring version. A pass
requires arrival, zero collision/red-light/stop/yield incidents,
and less than one second off-road. Coaching scores are reported separately. Stopped and
timed-out evaluations are labelled and never become passes. These are local results; the app
does not upload them to a public leaderboard. Your browser's saved challenge attempts appear
below the results and label manual, mixed and replay-branch drives.

## Record a model run and replay it without a key

A model recording keeps every answer a model driver (Jev, `decision:<name>` or `llm:<name>`)
got from the server, keyed by what the model saw, so a run can be published and replayed
exactly by anyone, with no key and no model call (`static/js/brain/recording.js`).

Start `uv run server.py` before running either Node script. With the server on its usual port,
pass `--port 8322` as below. For a live run, connect the model in the app and select its driver
with `--brain`. For scripted Jev runs, you can also set `TYPESAFE_API_KEY` in the environment
before starting the server or running `uv run scripts/verify_jev.py` directly.

```sh
# record: the run makes live calls, as any model run does
node --experimental-default-type=module scripts/bench_node.mjs --port 8322 --brain llm:luna --count 4 --record data/recordings/luna-kitsilano.json
# replay: no key, no model call; the driver, map, scenarios and options come from the recording
node --experimental-default-type=module scripts/bench_node.mjs --port 8322 --replay data/recordings/luna-kitsilano.json --check 1
```

On `/bench`, `await window.__bench.run({ brain: "llm:luna", record: true })` saves the
recording under `data/recordings/` next to the run (`POST /api/recordings/save`, with the
session token, as runs are saved), and `await window.__bench.run({ replay: "<name>" })` replays
one listed by `GET /api/recordings` (`?name=` for one; a name that matches no recording, like a
run name `GET /api/bench/runs?name=` does not find, answers HTTP 404, and a file that cannot be read
answers 400). Arena evaluations take the same tape:
`evaluateChallenge(map, challenge, { brain, tape })` (`lab/evaluation.js`). Recording and replay
run only on the lockstep clock: in realtime a late answer lands at a different moment each run.

**What is recorded.** The recorder wraps the brain's one server call (`brain.transport`), not its
`decide()`, so the brain's own answer handling and the autopilot's fallback accounting run
unchanged on replay. A call's key is a 64-bit hash of the canonical JSON (sorted keys) of the
driver id, the model, the API path and the request body without `tick` and `epoch`: for Jev and
decision models, the state and questions; for LLMs, the endpoint name, messages and expected
fields. Each outcome is kept as it came: the server's JSON with its meta (model, tokens, cost,
latency), including answers rejected as invalid; an HTTP error with its status; a timeout; or a
call cancelled because a new epoch (a fresh route) made it stale. A timeout replays at once as the
same timeout fallback, not re-timed. The same request asked twice in a drive keeps both answers,
in order. A recording marks trace fields that echo the browser request and rebuilds them from
that request on replay. This also covers Anthropic's separated chat messages and cached system
prompt when they exactly match the provider's transformation. Provider settings, raw replies,
usage and any trace field that differs from the browser request stay in the recording. A trace
with the same metadata as the stored response reuses that metadata on replay. Older tapes still
replay with their stored trace fields.

On copies of the published Claude Haiku tapes, this reduced gzip size from 4,332,721 to
721,771 bytes for the guarded arena, 4,623,949 to 738,540 bytes for the open arena, and
6,967,608 to 1,107,473 bytes for Kitsilano dry city. The 12-drive city copy takes 29,002,569
bytes as plain JSON, within the browser's 32 MiB recording save limit.

**Drift is visible.** A request the recording has no answer for fails with `not in recording:
<key>`, which counts as a Rules fallback in the drive's results. Each result carries
`model_recording` (`calls`, `served`, `missing`, `drift`, `exact`), and a replay compares the
drive's result with the recorded one (`same_result`), ignoring only wall-clock fields
(`wall_ms`, an arena report's `started_at`). `--check 1` requires an exact replay and a passing
verdict on every drive. `--check replay` requires an exact replay and accepts a faithfully
reproduced failure. The weekly published recording replay workflow reports fidelity for each tape
on its published tree and on main, using the recorded Node version.

**Challenges and road tests under Node.** `scripts/arena_node.mjs` runs them with any driver, as
the arena does, and takes the same `--record` and `--replay`:

```sh
node --experimental-default-type=module scripts/arena_node.mjs --port 8322 --brain jev --set all --record data/recordings/jev-arena.json.gz
node --experimental-default-type=module scripts/arena_node.mjs --port 8322 --replay data/recordings/jev-arena-2026-11-11.json.gz --check replay
```

Its recordings span several maps, so the header keeps a fingerprint per map (`maps`) and the drives
asked for (`arena`), and each recorded result leaves out the decision trace, timeline and report,
keeping `result_sha`, a hash of the whole comparable result, so a replay is still checked field for
field. A recording whose name ends in `.gz` is gzipped (both scripts), and both save it after every
drive, so a run stopped part way keeps what it finished. `arena_node.mjs --reserve 0.5` starts no
further drive once less than $0.50 of the server's budget (`JEV_FSD_BUDGET_USD`) is left, so a run
that would outspend it stops between drives rather than spoiling one with budget fallbacks. The
published runs are listed in
[model results](model-results.md).

**Format** (`jev-model-recording/1`, one line per header, result, scenario and request):

```json
{
 "format": "jev-model-recording/1",
 "header": {"driver": "llm:luna", "kind": "llm", "model": "openai/gpt-6-luna", "endpoint": {...},
   "recorded_at": "...", "engine": "node v22.23.4", "versions": {"format": "...", "llm_prompt": "<hash>"},
   "map": "kitsilano", "map_sha": "<hash of the map data>", "seed": 1, "preset": "bare", "weather": "dry", "bench": {...}},
 "results": {"s1-1": {...the drive's result, timings removed...}},
 "scenarios": {"s1-1": {...start, route, traffic seed...}},
 "drives": {"s1-1": {"<request key>": [{"response": {...}} | {"error": {"message", "status"}} | {"timeout": true} | {"cancelled": true}]}}
}
```

A replay drives the recorded scenarios, so a later change to the router cannot move them, and
refuses map data whose fingerprint differs from `map_sha` (a rebuilt pack or layer). Anything
else that changes what the model is asked (physics, traffic, sensing, candidates, the decision
state, the LLM prompt) shows as drift. A recording replays exactly only on the JavaScript engine
it was made on, as benchmark baselines compare only within one engine: a recording made with
`bench_node.mjs` (V8) drifts when replayed in Safari's WebKit.

`data/recordings/stub-llm-kitsilano-s1.json` is a fixture from a deterministic **stub** model,
not a real one: `scripts/test_model_recording.mjs` (run in CI) records a drive with that stub,
including an invalid answer, a timeout and an HTTP error, replays it, and checks that the
committed recording still replays to its saved result. When a change to the simulation is
intended, rewrite the fixture with `node --experimental-default-type=module
scripts/test_model_recording.mjs --write`.

## Saved evaluations and comparisons

Evaluations save automatically to this browser, including completed attempts from a stopped
or failed suite. **View** reopens a saved run; **Export results** downloads the selected run
with its original timestamp. **Import JSON** validates a v1, v2 or v3 export up to 32 MiB and saves
it locally without executing any agent. The browser history limits above apply to imports.
Storage failures leave the current run available for export. **Delete saved run** removes the
selected evaluation and preserves the comparison baseline if it points to another run.

Choose **Compare against**, then a **Baseline driver**. Each current driver is compared with
that driver on matching challenges only. Versions, map, seed, weather, time, vehicle, clock
and time limit must match. Stopped attempts, duplicate matching baseline rows and missing
conditions do not produce deltas. Summary deltas use only matched pairs, so a partial suite
is never compared with a whole suite. Pass-rate changes are percentage points; latency in
summaries is the mean of individual runs' p50 values, not a pooled percentile. These imported
results are self-reported, with no server verification. Legacy v1 exports can be viewed,
but their missing simulation version and time limit prevent comparisons with v2 runs.

Click an agent's name in a result row to inspect its timeline. Audited collisions, red lights,
missed stops, failed yields, hard brakes, the off-road failure threshold, hazard triggers,
emergency brakes, fallbacks and termination events retain their simulation timestamps.
Each result row, its details and each driver's summary also say who made the decisions: the share
the driver answered itself, the share answered locally because nothing needed asking, and the share
that fell back to Rules (`model_share`, `local_share`, `fallback_share`, with the counts beside
them; see "Who made the decisions" in [the benchmark reference](reference/benchmarks.md)). Only the
first is the driver's own work, so read a pass alongside it. Rules results report none of these.
Arena hard-brake counts use the coaching model's events so the totals match the timeline.
Expand an event to see the most recent executed decision, its age, selected candidate,
eligible and rejected options, hazard flags and observed state. Other decisions retain a
compact choice record; full snapshots are kept around timeline events to bound storage use.
This temporal association does not establish causation. Recorded observation state does not
expose unseen hazards.
Older exports retain their scoring incidents but have no recorded decision context.
Traces retain at most 600 decisions and 1,000 events per attempt; truncation is labelled.
This is a decision log, not a saved 3D replay or a capture of custom-agent internals.

Run `node scripts/test_drive_lab.mjs` after changing an
agent or scenario, and `node scripts/test_llm_agent.mjs` plus `uv run python -m unittest
discover tests -p 'test_llm*.py'` after changing the LLM prompt, adapter, server proxy or setup dialog.
For decision models, run `node scripts/test_decision_agent.mjs` and `uv run python -m unittest
discover tests -p 'test_decision.py'`. For broader driving changes, also run the existing seeded city benchmark.
Run `node scripts/test_arena_history.mjs` after changing history, comparisons or trace formats.
These commands require Node 22, as CI uses: Node 24 rejects the `--experimental-default-type` flag the
runners and some checks pass. With a running app, run
`uv run --with playwright==1.65.2 python scripts/test_arena_browser.py` (the Playwright release CI pins) for the complete arena workflow (CI runs it on every pull request); use `--url` for a
static demo and `--chromium` for an existing browser executable.
