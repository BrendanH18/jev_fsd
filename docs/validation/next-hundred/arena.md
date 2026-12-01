# Arena and Drive Lab

| Item | Implemented behavior |
| --- | --- |
| 001 | Save the ordered agent and drive pairs, decision clock, and track in each browser evaluation. |
| 002 | Retain and export a stopped or errored evaluation whose first attempt never started. |
| 003 | Set up a whole evaluation again from its recorded schedule, including attempts it never reached. |
| 004 | Retry each failed agent and drive pair without replaying another agent's success on that drive. |
| 005 | Resume only pairs that stopped or never ran. |
| 006 | Recover from legacy imports using the pairs they actually contain. |
| 007 | Disable repeat setup for legacy imports that mix decision clocks or tracks. |
| 008 | Inspect the exact scheduled pairs and switch back to normal selection to edit them. |
| 009 | Show finished attempts out of planned attempts on partial evaluations. |
| 010 | Evaluate the authored compound drive in its own Arena subset or within a custom selection. |
| 011 | Group individual-drive options by challenge, road test, and compound drive. |
| 012 | Remember setup changes made before starting an evaluation. |
| 013 | Preserve an intentionally empty agent selection across a reload. |
| 014 | Disable Include road tests where the explicit subset already determines which drives are selected. |
| 015 | Load a trusted local agent by pressing Enter in the module path field. |
| 016 | Disable Stop after a stop request while the current work winds down. |
| 017 | Find Arena results by city or neighbourhood name. |
| 018 | Find the same Arena results with straight or typographic apostrophes and hyphens. |
| 019 | Block configurations over the saved evaluation's 300-attempt limit before running. |
| 020 | Keep local agents available when the server status request fails. |
| 021 | Search authored drive metadata with the Arena CLI's `--query`. |
| 022 | Print one selected drive ID per line with `--list-format ids`. |
| 023 | Assert an intentionally empty offline list with `--expect-drives 0`. |
| 024 | Diagnose invalid selections for built-in and model drivers before contacting the server. |
| 025 | Show the ordered IDs a partial Arena tape still needs in `--tape-info`. |

The implementation lives in [the Arena page](../../../static/arena.html),
[browser controls](../../../static/js/lab/arena.js),
[attempt planning](../../../static/js/lab/arena-plan.js),
[history validation](../../../static/js/lab/history.js),
[table views](../../../static/js/lab/arena-view.js), and
[the Arena CLI](../../../scripts/arena_node.mjs).

Regression coverage exercises [history and validated plans](../../../scripts/test_arena_history.mjs),
[pair selection](../../../scripts/test_k2_lab-arena_arena.mjs),
[offline CLI behavior](../../../scripts/test_5k_submissions_cli.mjs), and
[browser setup and recovery](../../../scripts/test_500_lab_arena_browser.py).
