---
name: Tooling or CI problem
about: Report a failing or misleading check, workflow, script or contributor doc
title: ""
labels: ""
assignees: ""
---

**What failed**

The workflow and job, or the script and command you ran, and its output (the first error is
enough). For a Node check, the file name and whether it failed, timed out or was killed.

**Where**

CI (a link to the run), a Boat sandbox (`scripts/boat-check.sh -- CMD`), or a local checkout, with
the commit and `node --version` or `python3 --version`.

**Reproduce**

The smallest command that shows it. These help narrow it down:

- `node scripts/node_checks.mjs --list --since main`: the Node checks your change reaches
- `node scripts/import_graph.mjs --check`: broken imports and headless-layer breaks
- `node scripts/check_repo.mjs`: the repository rules ([list](https://github.com/BrendanH18/OpenStreetDrive/blob/main/docs/reference/development.md#repository-rules))

**Expected**

What the check, script or doc should have done, and the doc that says so if there is one.
