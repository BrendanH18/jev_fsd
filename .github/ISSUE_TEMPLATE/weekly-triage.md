---
name: Weekly triage
about: The week's failed soak and benchmark drives, each with its first step and the command that reruns it
title: "Weekly triage: week of "
labels: ""
assignees: ""
---

<!--
Replace everything below with the body the soak run wrote. The `Soak summary` job of the Thursday
run uploads it as `triage-issue.md` in the `soak-summary` artifact. To write it from a downloaded
summary instead:

  node scripts/triage.mjs --soak soak-summary.json --previous last-week/triage.json --run RUN_URL --format issue

Add the Monday benchmark's failed routes with `--bench benchmark.json` and the hard city slice's
with `--hard hard-city.json`.
-->

**The run**

A link to the soak run (and to the Monday benchmark run, if a leg of it failed).

**Items**

- [ ] One line per failed route, harness failure or leg without a result, with its first step and
      its Boat command.

**Closing this issue**

Every item is ticked when it is fixed with a check that would have caught it, or recorded in
ROADMAP.md as a failure that is known and not fixed (`node scripts/triage.mjs ... --format roadmap`
prints those lines). Never debug a held-out route: reproduce the failure on a fresh tuned seed.
