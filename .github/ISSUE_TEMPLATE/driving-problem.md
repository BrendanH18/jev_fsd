---
name: Driving problem
about: Report a driving decision, traffic interaction or incorrect verdict
title: ""
labels: ""
assignees: ""
---

**Drive details**

Name the map, driver, seed, and route or challenge ID. For a free drive, include the start and destination. Include weather, time and track if you changed them.

**What happened**

Describe the manoeuvre or verdict, where it happened, and what you expected. Include the time within the drive if you know it.

**Reproduce**

A challenge or road test replays the same drive under Node, with no browser:
`node --experimental-default-type=module scripts/arena_node.mjs --only CHALLENGE_ID --brain rules`
(start the server first with `uv run server.py`). For a benchmark route, give the map, seed and
route ID, and the `bench_node.mjs` command you ran. Say whether it happens every time.

**Saved run**

Attach the benchmark JSON or arena export if available. Remove API keys or any other private information before attaching files.

**Version**

Share the demo URL or commit, and the browser or Node version you used. For a saved Node run, include
its `suite_version` and the output of
`node --experimental-default-type=module scripts/run_manifest.mjs REPORT.json`, which names the commit
and Node release the run replays on.
