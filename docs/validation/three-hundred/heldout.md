# Held-out model study

Roadmap [7.6](../../../ROADMAP.md#phase-7-results-that-hold-up) calls for Jev and Claude Haiku on the held-out Kitsilano city routes. The [study command](../../../scripts/heldout_study.mjs) prepares both runs offline and compares their original recordings without replaying a drive. The initial study uses dry weather, the guarded track and one run per model. Each model gets the same twelve drives. The live evaluation and its budget are still open.

## Prepare and collect

From the clean revision and exact Node 22 release the two collection sandboxes will use, supply the Jev model version expected in returned answers and the approved per-drive reserve. Use a fresh directory outside the checkout.

```sh
study_dir=$(mktemp -d)
node --experimental-default-type=module scripts/heldout_study.mjs prepare \
  --dir "$study_dir" --jev-model "$jev_model" --reserve "$reserve_usd" --dry-run
node --experimental-default-type=module scripts/heldout_study.mjs prepare \
  --dir "$study_dir" --jev-model "$jev_model" --reserve "$reserve_usd"
```

The second command creates `heldout-plan.json`. Both print the plan and two recording commands as argument arrays. Use `--port` to change the loopback server port from 8331. For an approved collection, use each driver's command on the pinned checkout, with its output paths free, in its own live Boat sandbox. Configure Claude Haiku 5.5 on the Claude Platform at low effort. Set the server's spend limit within the approved budget and check recorded spend against the provider's bill. A reserve is the minimum server balance for starting the next drive.

Collect the reports and recordings beside the plan using the printed names. Keep original failed drives and stopped runs. An interruption between drives can leave only the recording. Per-drive details stay in the original artifacts.

## Read the aggregate evidence

```sh
node --experimental-default-type=module scripts/heldout_study.mjs report --dir "$study_dir"
node --experimental-default-type=module scripts/heldout_study.mjs report --dir "$study_dir" --markdown --check
```

The JSON includes accounting and audit counts. The Markdown table is a short publication summary. The runner saves a recording after each completed drive. If it stops before writing the report, the study verifies the recording and shows how many drives were completed and how many remain. Measurements appear once the full panel and its report are available, since the outcome of a one-drive prefix would reveal that route's result. The observed model comes from the provider's saved response. The study also checks the Claude request URL and effort when the provider omits its model ID. The shared benchmark score appears when the panel contains its required measurements. Exit code 1 with `--check` means collection is incomplete. Invalid inputs or incompatible evidence give exit code 2. A fully collected pair passes the check even when drives failed.

## Inventory

| Item | Supported task |
| --- | --- |
| 249 | Pin the held-out route and map fingerprints from the numbered suite and check its seed plan against the runner. |
| 250 | Declare one twelve-drive attempt per model with the same city preset, weather, traffic count, clock and track. |
| 251 | Pin the recording checkout and reject a dirty source tree. |
| 252 | Pin the exact Node 22 release and V8 build used for collection. |
| 253 | Declare the resolved Jev model version and the Claude Haiku model, provider and effort before collecting responses. |
| 254 | Preview the two collection commands and output paths without writing the plan. |
| 255 | Create a new plan outside the checkout while protecting pre-existing reports, recordings and plans. |
| 256 | Generate per-driver benchmark commands that request the whole held-out panel and suppress ordinary route-level output. |
| 257 | Set a loopback server port and a positive per-drive reserve on both recording commands. |
| 258 | Inventory the two driver slots and distinguish an unstarted slot from a report or recording awaiting its partner. |
| 259 | Report a stop before the first drive as zero observations, without assigning a pass rate or a model share. |
| 260 | Count completed and outstanding drives in a stopped prefix of the planned panel. |
| 261 | Exclude tuned routes, filtered selections, other simulation conditions and out-of-order or duplicate results. |
| 262 | Check full and partial suite labels, recording source, runtime, map components and manifest metadata. |
| 263 | Reconcile the recording's queues, call counts and saved results against the original report. |
| 264 | Recompute the full route fingerprint from the completed recording's scenarios. |
| 265 | Distinguish a configured model alias from the model version observed in responses and verify the planned provider settings. |
| 266 | Preserve a fully collected run with zero model decisions and identify a missing observed model identity. |
| 267 | Show the versioned benchmark score alongside arrivals, passes and failures, including audited failures after arrival. |
| 268 | Pool model, local and fallback decisions before computing their shares and report partial model decisions separately. |
| 269 | Distinguish recorded fallback events from decisions attributed to fallback. |
| 270 | Report safety-brake interventions separately from collisions, at-fault collisions and traffic-rule counts. |
| 271 | Count drives that ended with a simulation error in the aggregate. |
| 272 | Reconcile model call and token totals and recorded USD with the saved measurements and manifest spend. |
| 273 | Compare both-passed, Jev-only, Haiku-only and neither-passed counts after both drivers finish on matching conditions. |
| 274 | Export an aggregate JSON report or publication-ready Markdown, with a completeness check independent of pass rate. |

The [focused check](../../../scripts/test_heldout_study.mjs) prepares the study in an isolated clean repository. Its substitute frozen suite uses invented route geometry and answers, covering complete, stopped, missing and mismatched collections. It also checks that the real published tuned Jev city report is ineligible for this study. No held-out routes are run or replayed by the check.
