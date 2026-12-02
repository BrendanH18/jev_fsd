# Review exported practice drives offline

Use **Export JSON** in a finished Drive Report or in Drive History to save individual attempts or
the history's current selection. [Practice review](../../../scripts/practice_review.mjs) reads
those files in a checkout with Node 22. It uses the committed leaderboard for guarded Arena
references. You can also compare your own attempts across different history exports.

```sh
node --experimental-default-type=module scripts/practice_review.mjs \
  --reports jev-drive-history-2026-12-02.json,jev-report-door-zone.json \
  --drive door-zone --driver rules,jev,llm:claude-haiku-5-5 \
  --output door-zone-review.json
```

Omit `--drive` to review every exported attempt and `--driver` for Rules, Cautious, Jev and
Claude Haiku 5.5. The driver option takes IDs from the committed results index. Files ending in
`.gz` are compressed JSON. Without `--output`, the report goes to standard output.

## Read the review

- **Coverage** counts received reports, duplicates, selected and unmatched attempts, comparable
  setup groups and published pairs. Each retained attempt points to the file and entry in every
  export that contained it. Conflicting copies of one recording are reported with both locations.
- **Unmatched** lists attempts that lack a comparable setup. The eligibility field identifies
  changed authored settings, a replay branch, a reset and other disqualifications. Where settings
  differ, the report includes both saved and authored values. An eligible attempt lacking its map
  pack or fingerprint can still show a benchmark verdict.
- **Cohorts** group unchanged manual attempts by authored settings, map pack and fingerprint. The
  benchmark verdict comes from the same audit as Drive Lab. Road tests also show their separate
  examiner verdict, demerits and failure remarks. The coaching score is present when the attempt
  qualified for a grade.
- **Progress** shows the first benchmark pass and, for road tests, the first examiner pass. Each
  attempt compares with its latest strictly earlier attempt in the same cohort. The change lists
  resolved and newly observed benchmark failures. The cohort also counts the number of attempts
  affected by each benchmark failure and each retained coaching event type.
- **Incidents** retain the exported event type, elapsed seconds and distance into the attempt where
  recorded. The exports can contain a capped incident log. The review keeps this evidence separate
  from the comparisons of aggregate collision, hard braking and safety braking counts.
- **Publications** show the latest compatible guarded result for each selected driver, with date,
  suite, source revision, recording and evidence paths where available. Matching uses the drive ID,
  map, authored version, pack and map fingerprint. A recorded authored seed must agree. A missing
  match stays visible so readers can see which drivers have evidence for their setup.
- **Deltas** report the newer or manual value minus its reference. Elapsed time notes whether the
  two attempts reached the same arrival state. Benchmark score components are comparable only when
  both attempts supply complete driven-corridor measurements. Missing measurements remain null.

The [focused check](../../../scripts/test_practice_review.mjs) exercises the browser export shapes,
joins every archived guarded Rules drive to a compatible attempt, and verifies legacy and missing
coverage, road-test scoring, repeated attempts and the CLI.
