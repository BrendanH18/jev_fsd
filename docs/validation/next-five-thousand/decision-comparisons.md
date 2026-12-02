# Compare recorded model answers

The [offline command](../../../scripts/compare_recorded_decisions.mjs) compares Jev and Claude
Haiku across the 62 drives with [published decision summaries](../three-hundred/README.md).
It offers 1,240 JSON views from four comparisons, five profiles and 62 drive IDs. The first
recording is the left side of the comparison. Deltas are right minus left.

```sh
node scripts/compare_recorded_decisions.mjs --list
node scripts/compare_recorded_decisions.mjs --view models-open/flagger/candidate
node scripts/compare_recorded_decisions.mjs --view models-open/dip-your-lights/answer-coverage
node scripts/compare_recorded_decisions.mjs --view jev-tracks/road-test-kitsilano/requests
```

| Comparison ID | Left | Right |
| --- | --- | --- |
| `models-guarded` | Jev guarded | Haiku guarded |
| `models-open` | Jev open | Haiku open |
| `jev-tracks` | Jev guarded | Jev open |
| `haiku-tracks` | Haiku guarded | Haiku open |

| Profile ID | What it reports |
| --- | --- |
| `requests` | Replies, timeouts, cancellations and errors per recorded call, together with driving decision and fallback totals |
| `candidate` | Each recognized manoeuvre's count and share of replies with a recognized manoeuvre |
| `motion` | Each recognized motion answer's count and share of replies with a recognized motion answer |
| `answer-coverage` | Counts and percentages of recorded replies with each recognized answer family, along with the answer counts themselves, including headlights and route |
| `candidate-diversity` | Observed and most frequent manoeuvres, effective choice count, and the distance between distributions |

Effective choice count is the reciprocal of the sum of squared candidate shares and measures
how dispersed the answers are. Two equally frequent choices give 2. The mix distance is total
variation expressed as a percentage, from 0 for identical shares to 100 for distributions with
no shared choices. A zero share means a choice was absent in a measured distribution. A `null`
share means there were no observations in its denominator. In the coverage profile, a reply
can contribute to several answer families. A missing recognized answer can also occur when a
question was never asked. These counts describe the replies and their recorded dispositions.

The Ottawa `flagger` comparison shows 73 `keep_lane_stop` answers for Jev and 656 for Haiku on the
open track. Their totals were 213 and 691 recognized manoeuvre replies, respectively. Each view
lists its source reports, recordings and simulation revisions, with differences in the dates,
engines, suite versions and revisions called out. The guarded Jev recording uses an earlier
revision than the other three. These are historical observations, and differences measure the
recorded combination of driver, conditions and track.

The [decision comparison check](../../../scripts/test_compare_recorded_decisions.mjs) resolves
every ID using the committed public summaries and verifies distribution arithmetic, coverage and
source provenance. It runs offline without opening any model tape.
