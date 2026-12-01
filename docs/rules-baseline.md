# Held-out routes (ROADMAP 4.4)

Every seed above has been driven, debugged and fixed against many times, so passing it says little
about routes nobody has looked at. The held-out routes are suite seeds no fix was tuned against
(`static/js/bench/heldout.js`): on Kitsilano twelve routes, four from each of seeds 101, 102 and 103
(ids `s101-1` to `s103-4`), as many as its tuned suite; on every other map two routes from seed 101,
as many as its tuned smoke suite.

```sh
node --experimental-default-type=module scripts/bench_node.mjs --map kitsilano --heldout 1 --features city
node --experimental-default-type=module scripts/soak.mjs --heldout 1 --maps kitsilano,toronto,calgary,victoria
```

`--heldout 1` (and the **held-out routes** box on `/bench`) replaces `--seed` and `--count`; the saved
config carries `heldout: true` and `seeds`, and the output labels the suite held out. Report
held-out results apart from the tuned suites, in their own table, and never add them to a tuned
pass count.

**Policy.** Never debug against a held-out result: do not replay, diagnose or tune on a held-out
route. When a held-out route fails, record the failure (route, failure, date, commit) and leave it;
reproduce the same kind of failure on a fresh tuned seed (any seed outside `HELDOUT_SEEDS`) and fix
it there. A held-out route that has been looked at closely no longer counts as held out: once that
happens, replace the held-out seeds with new ones and say so here. `scripts/test_scores.mjs` checks
that no committed tuned run and no CI job uses a held-out seed.

| Date | Map | Preset | Weather | Routes | Passed | Record |
|---|---|---|---|---|---|---|
| 2026-11-14 | Kitsilano | bare | dry | 12 | 10 | [heldout-2026-11-14](validation/heldout-2026-11-14.md) |
| 2026-11-14 | Kitsilano | city | dry | 12 | 8 | [heldout-2026-11-14](validation/heldout-2026-11-14.md) |

# Scores beyond pass or fail (ROADMAP 4.3)

Rules passes nearly every route, so pass or fail cannot rank two drivers that both pass. Every
drive is also scored on progress, pace, comfort, margin kept and time lost (`static/js/bench/scores.js`,
`SCORES_VERSION` 1), computed from the fields a result already records whenever results are shown:
the `/bench` table and cards (with deltas against the compared run), the arena's rows and driver
summaries, and the `scores` lines of `bench_node.mjs` and `arena_node.mjs`. Nothing is added to a
saved result, so every earlier run and recording can be scored the same way.

| Measure | Unit | Formula |
|---|---|---|
| progress | 0–1 | 1 if the car arrived, else `progress` (furthest point along the route) |
| time lost | s, and s/km of route | `max(0, time_s − progress × L / 13.89)`: time beyond covering the progress made at 50 km/h, the Canadian urban default limit. L is the route's length (`tags.length_m`; arena results, which do not record it, use `distance_m`). It counts every stop, red lights included |
| pace | 0–100 | `100 × min(1, (progress × L / 13.89) / time_s)` |
| comfort | 0–100 | `100 × (0.4 J + 0.3 B + 0.3 Y)`; J: RMS jerk 1 → 6 m/s³; B: hard brakes per km driven 0 → 10; Y: peak lateral acceleration 2 → 7 m/s² (each 1 at the first value, 0 at the second, linear between) |
| margin kept | 0–100 | 0 after a collision, else `100 × (0.4 T + 0.3 H + 0.3 S)`; T: smallest time to collision 4 → 1 s (none closing: 1); H: smallest time headway 2 → 0.5 s (no leader: 1); S: safety-filter emergency brakes per km driven 0 → 5 |
| score | 0–100 | `progress × (pace + comfort + margin) / 3` |

A driver's scores are the means over its drives (each drive weighs the same), with time lost summed
and divided by the routes' total length. `rankDrivers` ranks drivers on the drives they all have:
more passes first, then the higher mean score. On the 61 challenges both passed in the committed
recordings, DeepSeek V4.1 Flash scores 64.7 and Jev 63.8 (margin 95.6 against 93.3, time lost 113.6
against 119.3 s/km; comfort 59.2 against 60.4); on the ten Kitsilano city routes Rules and the
cautious agent both passed (`20261112-190001-rules`, `20261111-172000-cautious`) the cautious agent
scores 56.5 and Rules 47.1: it keeps more margin and loses more time. The thresholds are a choice,
not a standard; change them only with a new `SCORES_VERSION`.

Two recorded fields would make the scores sharper: the route's length for arena results (time lost
there uses the distance driven, so a longer way round looks like less time lost), and the remaining
route length when a road closure re-plans the route (a drive that does not arrive after a detour
under-reports its progress).

# Contraflow cyclists at blocked junctions — 2026-12-01

Four city smoke routes changed when cyclists began waiting at the line for a crossing car's
rear to clear. All four still pass. The new two-route references were recorded on simulator
commit `a0faae25` with Rules, seed 1, 40 traffic cars, dry weather and Node 22.23.5.

| City and changed route | Previous time | New time | Decisions before → after | New reference |
|---|---:|---:|---:|---|
| Edmonton `s1-2` | 374.7 s | 345.5 s | 1,422 → 1,317 | [Edmonton run](../data/runs/20261201-144911-rules.json) |
| Mount Pleasant `s1-2` | 163.5 s | 160.9 s | 606 → 596 | [Mount Pleasant run](../data/runs/20261201-144812-rules.json) |
| Ottawa `s1-1` | 191.0 s | 191.2 s | 704 → 705 | [Ottawa run](../data/runs/20261201-144628-rules.json) |
| Victoria `s1-1` | 181.0 s | 179.5 s | 664 → 658 | [Victoria run](../data/runs/20261201-144719-rules.json) |

Both Rules and the cautious driver reproduced their results on all 60 authored challenges
and both road tests. The four changed routes belong to custom smoke runs. Suite `v2` stays active.

# References on suite v2, after the lane-join parity fix — 2026-11-27

Rules, lockstep, 40 traffic cars, suite seed 1, Node 22.23.5 through `scripts/bench_node.mjs` in a Boat
sandbox, from a clean checkout of `f58d3ad` (each run's manifest names it; saved without the
`--diagnostics` field). These replace every reference below. Traffic now joins lanes the way the
router does (ROADMAP 3.11), which changes the traffic the car meets at traffic circles, and the car
slows for a traffic circle it cannot yet see round in fog; causes, checks and the full comparison are in
[the validation record](validation/lane-join-parity-2026-11-26.md). The four Kitsilano city weather
runs are complete suite members and are labelled `v2`, the first numbered runs; the others (bare,
parking, two routes on another map) are `custom`, as their kind always is.

| Run | Map | Preset | Weather | Routes | Passed | km | Changed against the earlier reference |
|---|---|---|---|---|---|---|---|
| `20261127-090234-rules` | Kitsilano | bare | dry | 12 | 12 | 10.53 | 10 (all but `s1-3`, `s1-7`), against `20261114-210000-rules` |
| `20261127-090850-rules` | Kitsilano | city | dry | 12 | 12 | 12.8 | 11 (all but `s1-1`), against `20261121-075044-rules` |
| `20261127-090849-rules` | Kitsilano | city | fog | 12 | 12 | 12.6 | 11 (all but `s1-1`), against `20261114-210002-rules` |
| `20261127-090949-rules` | Kitsilano | city | rain | 12 | 12 | 12.6 | 11 (all but `s1-1`), against `20261114-210003-rules` |
| `20261127-091927-rules` | Kitsilano | city | snow | 12 | 12 | 13.99 | 12, against `20261114-210004-rules` (`s1-1` in `min_gap_m` and `min_headway_s` only) |
| `20261127-090902-rules` | Kitsilano | city, parking | dry | 12 | 12 | 12.6 | 11 (all but `s1-1`), against `20261118-081011-rules` |
| `20261127-085949-rules` | Calgary | city | dry | 2 | 2 | 1.4 | 2 |
| `20261127-090232-rules` | Edmonton | city | dry | 2 | 2 | 2.68 | 1 (`s1-2`) |
| `20261127-090324-rules` | Halifax | city | dry | 2 | 2 | 1.83 | 1 (`s1-1`) |
| `20261127-090419-rules` | Montréal | city | dry | 2 | 2 | 1.33 | 0 |
| `20261127-090557-rules` | Mount Pleasant | city | dry | 2 | 2 | 1.83 | 2 |
| `20261127-090650-rules` | Ottawa | city | dry | 2 | 2 | 1.39 | 0 |
| `20261127-090805-rules` | Québec City | city | dry | 2 | 2 | 2.0 | 1 (`s1-1`) |
| `20261127-090941-rules` | Saskatoon | city | dry | 2 | 2 | 1.92 | 2 |
| `20261127-091155-rules` | Toronto | city | dry | 2 | 2 | 2.6 | 0 |
| `20261127-091309-rules` | Victoria | city | dry | 2 | 2 | 2.07 | 0 |
| `20261127-091410-rules` | Winnipeg | city | dry | 2 | 2 | 2.36 | 1 (`s1-1`) |

All 94 drives pass, as all 94 did in the references they replace. "Changed" counts a
drive that differs in any field but timings; the references for the other maps are from 12 to 20
November, and Calgary and Québec City already differed from theirs on the unchanged tree
(18 November, below), so not all of those changes are from this one.

**What changed and why.** No route changed: the route fingerprints of the bare and city suites
(`4c9554f6790d5765`, `1607d4bf5bdaaeec`) are the same. Traffic's paths changed where an outgoing lane
is under 3 m long (entries to traffic circles: 16 on Kitsilano) and where the ring segments of a
traffic circle join (7 on Kitsilano): traffic no longer runs past the corner and backs up, and takes
the ring as the router's own routes do. The car meets that traffic at other times, so its drives
differ from the first circle on. In fog the car also slows as for a stop until it can see round a
traffic circle (five of the twelve fog routes differ for that reason: `s1-3`, `s1-4`, `s1-8`, `s1-9`,
`s1-12`; nothing outside fog does).

**Totals, earlier reference to this one.**

| Suite | Decisions | Average speed (km/h) | Safety brakes | Hard brakes |
|---|---|---|---|---|
| Kitsilano bare, dry | 5,258 → 5,367 | 23.23 → 22.83 | 8 → 9 | 0 → 0 |
| Kitsilano city, dry | 10,588 → 10,306 | 17.15 → 17.62 | 18 → 16 | 0 → 0 |
| Kitsilano city, fog | 11,222 → 11,048 | 14.83 → 15.27 | 13 → 10 | 0 → 0 |
| Kitsilano city, rain | 12,057 → 11,488 | 14.38 → 15.18 | 11 → 12 | 0 → 0 |
| Kitsilano city, snow | 18,683 → 18,385 | 10.21 → 10.43 | 9 → 6 | 0 → 0 |
| Kitsilano city, dry, parking | 10,852 → 10,497 | 16.53 → 17.07 | 17 → 17 | 0 → 0 |

The largest moves on Kitsilano: bare `s1-9` 139.3 → 171.5 s (one safety brake more); city dry `s1-5`
191.8 → 148.7 s and `s1-8` 291.8 → 214.6 s; fog `s1-3` 129.5 → 105.9 s and `s1-8` 279.9 → 219.1 s; rain
`s1-3` 148.6 → 107.5 s, `s1-5` 272.7 → 211.7 s and `s1-9` 393.8 → 333.8 s; snow `s1-4` 801.4 → 743.5 s,
and snow `s1-9` drives 1,834 m where it drove 1,491 m; with parking, `s1-8` now parks (226.7 s)
where it had found no space. The hard city slice passes 5/5, and the 60 challenges and 2 road tests
pass 62/62 with Rules and with the cautious agent; against main, `roundabout-gap` and
`road-test-kitsilano` differ for each driver and the other 60 are identical. The stub model
recording replays unchanged and no Jev fixture is stale.

# Emergency yields on Martha Street and Vine Street — 2026-11-20

Rules, lockstep, suite seed 1, 40 traffic cars, Node 22.23.4. The two failures to yield left open in
ROADMAP 1.8 are fixed; causes and checks are in [the validation record](validation/yields-2026-11-20.md).

| Route | Before | After |
|---|---|---|
| Winnipeg `s1-1`, Martha Street | Failed to yield to `ambulance_1` while holding at a give-way junction's look point | Passes; the drive is unchanged field for field (183.8 s), only the verdict |
| Kitsilano 06:30 `s1-4`, Vine Street | Failed to yield to `ambulance_1`, stopped 0.17 m over | Passes at 320.4 s (was 322.6 s), pulled over 0.29 m |

Every other route is identical field for field, timings aside, against the unchanged tree run the same
day: Kitsilano bare dry, city in four weathers, city dry with parking, city at 06:30 and 23:30, the
two-route city smoke suite on the eleven other maps, and the 60 challenges and 2 road tests with Rules
and with the cautious agent (62/62 each). The stub model recording replays unchanged. The new
reference is [Winnipeg city dry](../data/runs/20261120-120000-rules.json) (2/2), replacing
`20261112-190015-rules`; no other committed reference changes. On the unchanged tree every committed
reference still reproduces except Calgary `s1-1` and Kitsilano parking `s1-12`, which already differed.

# Edmonton and destination parking — 2026-11-18

Rules, lockstep, suite seed 1, 40 traffic cars, Node 22.23.4. The Edmonton city smoke suite and
the Kitsilano dry city suite with destination parking each recover one route.

| Route | Before | After |
|---|---|---|
| Edmonton `s1-2`, 81 Avenue NW | Timed out at 454.0 s while waiting for a contraflow cyclist | Arrived at 346.0 s |
| Kitsilano parking `s1-10`, Stephens Street | Gave up 1.46 m from the kerb at 21.3° | Parked in the same bay at 236.9 s, 0.13 m from the kerb at 0.2° |

The cyclist can use the remaining asphalt beside a stopped car when the bicycle fits and the
approach is clear. The parking car needed two successive straight shuffles to clear the car
in front. Both drives finish within their original deadlines. The new records are
[Edmonton city dry](../data/runs/20261118-081006-rules.json) and
[Kitsilano city dry with parking](../data/runs/20261118-081011-rules.json).

Across 94 seed-1 drives, 93 pass. Winnipeg `s1-1` still fails to yield. The other 92 drives match
their comparison results, excluding timings and floating-point roundoff. The suite covers Kitsilano
bare dry, city in four weathers and city dry with parking, plus two city dry routes on each other
map. Calgary, Québec City and Winnipeg already differed from their November 12 records on the
unchanged base. See the [base replay](https://github.com/BrendanH18/jev_fsd/actions/runs/44256473041)
and [per-route artifacts](https://github.com/BrendanH18/jev_fsd/actions/runs/44260942935).

# Weekly city matrix fixed — 2026-11-14

Rules, lockstep, 40 traffic cars, suite seed 1, Node 22.23.4 through `scripts/bench_node.mjs`. These
replace the Kitsilano and Toronto rows of the 2026-11-12 table below; the other maps' runs reproduce
their references field for field, timings aside (Edmonton `s1-2` and Winnipeg `s1-1` still fail).

| Run | Map | Preset | Weather | Routes | Passed | km | Notes |
|---|---|---|---|---|---|---|---|
| `20261114-210000-rules` | Kitsilano | bare | dry | 12 | 12 | 10.53 | the bare reference; `s1-7` 187.6 → 190.6 s |
| `20261114-210001-rules` | Kitsilano | city | dry | 12 | 12 | 12.81 | unchanged |
| `20261114-210002-rules` | Kitsilano | city | fog | 12 | 12 | 12.6 | unchanged |
| `20261114-210003-rules` | Kitsilano | city | rain | 12 | 12 | 12.61 | `s1-12` passes (was a brake check) |
| `20261114-210004-rules` | Kitsilano | city | snow | 12 | 12 | 13.65 | `s1-4` passes (was a failure to yield) |
| `20261114-210005-rules` | Toronto | city | dry | 2 | 2 | 2.6 | `s1-2` 331.4 → 335.4 s |

Three fixes:

- **Rain `s1-12`.** A car following in the car's lane, just outside the tailgater test, was predicted
  to keep its speed, so it ran into every stop for the Vine Street stop sign in the forward sims; with
  nothing eligible the car fell back to a hard brake. A follower's predicted contact no longer makes a
  stop the car must make, or a slowing short of a line it must stop at, unsafe
  (`simulateAll`, `brain/candidates.js`; `scripts/test_follower_stop.mjs`). Braking in front of a
  follower with nothing to stop for still counts.
- **Snow `s1-4`.** The car waited at the Balsam Street stop sign 0.3 m short of West Broadway's
  asphalt while a through car steered toward the kerb round a pothole. The give-way audit counted it
  as in that car's way. While every corner of the car is short of that car's street's asphalt, the
  audit now treats it as having given way, at a skew too (`auditGiveWay`, `clearOf`, `sim/world.js`;
  `scripts/test_give_way.mjs`).
- **Rain `s1-12`, uncovered by the first fix.** An emergency pull-over whose stop the queue ahead cut
  shorter than planned kept the normal steering distance and stopped 0.14 m right, short of the 0.2 m
  the audit needs. It now finishes its move within the stop (`steerAtStop`, `pull_over` in
  `brain/candidates.js`; `scripts/test_emergency_short_stop.mjs`). Snow `s1-4` takes 746.4 → 801.4 s
  through the traffic this changes.

The 60 challenges and 2 road tests with Rules are identical, every field but timings, and the stub
model recording replays unchanged.

# References after the second 1.8 round — 2026-11-12

Rules, lockstep, 40 traffic cars, suite seed 1, Node 22.23.4 through `scripts/bench_node.mjs`, final
tree (`f5ffd31` and the review fixes; saved without the `--diagnostics` field). These replace every reference below. Fixes,
causes and the full 41-job matrix are in [the validation record](validation/other-maps-round2-2026-11-12.md).

| Run | Map | Preset | Weather | Routes | Passed | km | Notes |
|---|---|---|---|---|---|---|---|
| `20261112-190000-rules` | Kitsilano | bare | dry | 12 | 12 | 10.53 | the bare reference; ten routes change (below) |
| `20261112-190001-rules` | Kitsilano | city | dry | 12 | 12 | 12.81 | |
| `20261112-190002-rules` | Kitsilano | city | fog | 12 | 12 | 12.6 | |
| `20261112-190003-rules` | Kitsilano | city | rain | 12 | 11 | 12.61 | `s1-12` brake check (open, ROADMAP 1.8) |
| `20261112-190004-rules` | Kitsilano | city | snow | 12 | 11 | 13.65 | `s1-4` failed to yield (open) |
| `20261112-190005-rules` | Calgary | city | dry | 2 | 2 | 1.4 | |
| `20261112-190006-rules` | Edmonton | city | dry | 2 | 1 | 1.81 | `s1-2` timeout (open) |
| `20261112-190007-rules` | Halifax | city | dry | 2 | 2 | 1.83 | |
| `20261112-190008-rules` | Montréal | city | dry | 2 | 2 | 1.33 | |
| `20261112-190009-rules` | Mount Pleasant | city | dry | 2 | 2 | 1.84 | |
| `20261112-190010-rules` | Ottawa | city | dry | 2 | 2 | 1.39 | |
| `20261112-190011-rules` | Québec City | city | dry | 2 | 2 | 2.0 | |
| `20261112-190012-rules` | Saskatoon | city | dry | 2 | 2 | 1.92 | |
| `20261112-190013-rules` | Toronto | city | dry | 2 | 2 | 2.6 | |
| `20261112-190014-rules` | Victoria | city | dry | 2 | 2 | 2.07 | |
| `20261112-190015-rules` | Winnipeg | city | dry | 2 | 1 | 2.36 | `s1-1` failed to yield (open) |

**Bare.** Ten of twelve routes change against `20261111-130222-rules`, all still passing: traffic no
longer plans a turn from a lane the streets leave it no room to leave (`NpcPath.extend`), and the car
gives way at a junction past a stop sign set 30 m or more short of it (`MapData.junctionPastStop`).
`s1-2` goes from 89.8 s to 142.8 s (two red lights it used to make on green, and 8 s at a stop sign).
Summary: decisions 5,173 to 5,240, average speed 23.77 to 23.26 km/h, safety brakes 7 and 7, RMS jerk
2.97 to 3.15, maximum lateral acceleration 5.25 to 5.24.

**City dry.** Eleven of twelve routes change, all passing; decisions 10,073 to 10,588, average speed
18.21 to 17.15 km/h, safety brakes 12 to 18.

# City smoke suite on the other maps — 2026-11-11 (ROADMAP 1.8)

Rules, the `city` preset, lockstep, 40 traffic cars, suite seed 1, Node 22.23.4 through
`scripts/bench_node.mjs`, saved through `/api/bench/save`. Every map's two-route dry smoke suite now
passes, and Kitsilano's city suite still passes in all four weathers. Root causes, fixes and checks are
in [the validation record](validation/other-maps-2026-11-11.md).

| Run | Map | Weather | Routes | Passed | km | Notes |
|---|---|---|---|---|---|---|
| `20261111-130206-rules` | Kitsilano | dry | 12 | 12 | 12.8 | |
| `20261111-130207-rules` | Kitsilano | fog | 12 | 12 | 12.94 | |
| `20261111-130208-rules` | Kitsilano | rain | 12 | 12 | 12.61 | |
| `20261111-130209-rules` | Kitsilano | snow | 12 | 12 | 13.68 | |
| `20261111-130210-rules` | Calgary | dry | 2 | 2 | 1.17 | |
| `20261111-130211-rules` | Edmonton | dry | 2 | 2 | 2.68 | was 1/2 |
| `20261111-130213-rules` | Halifax | dry | 2 | 2 | 1.83 | `s1-1` three deadlock recoveries, as before |
| `20261111-130214-rules` | Montréal | dry | 2 | 2 | 1.33 | |
| `20261111-130215-rules` | Mount Pleasant | dry | 2 | 2 | 1.83 | was 1/2 |
| `20261111-130216-rules` | Ottawa | dry | 2 | 2 | 1.4 | |
| `20261111-130217-rules` | Québec City | dry | 2 | 2 | 1.9 | was 1/2 |
| `20261111-130218-rules` | Saskatoon | dry | 2 | 2 | 1.92 | |
| `20261111-130219-rules` | Toronto | dry | 2 | 2 | 2.61 | was 1/2 |
| `20261111-130220-rules` | Victoria | dry | 2 | 2 | 2.07 | was 1/2 |
| `20261111-130221-rules` | Winnipeg | dry | 2 | 2 | 2.36 | was 1/2 |
| `20261111-130222-rules` | Kitsilano (bare) | dry | 12 | 12 | 10.53 | the new bare reference |

Other maps: 22/22, up from 16/22, with no collision, failure to yield, off-road second or bus-lane
metre on any of them. Kitsilano: 48/48 as before, though every city route's details change (traffic
draws from a different set of parked cars, see below).

**After review (#73):** a hard brake during a detour no longer adds the detour's move a second time
(`brakeLine` in `brain/candidates.js`). Re-run against every row above, each is identical field for
field (timings aside) but Kitsilano snow `s1-12`. That route is unchanged except for one safety brake
logged at 260.5 s: its closing speed is 9.141 m/s instead of 9.155, and its gap differs by 0.01 mm.
Reverting only that change reproduces the recorded value, so the snow row stays the reference
with that one exception.

**The bare suite changes on two routes**, so `20261111-130222-rules` replaces `20261110-190326-rules`
as the bare reference; every other route is identical field for field (timings aside):

- `s1-3` (84.3 s to 84.6 s, 262 to 261 decisions): seven parking bays on the insides of tight bends in
  Kitsilano are no longer placed (`sim/parking.js`). One of them, `parked_2602`, stood 0.3 m or more
  into the lane of a curving street (`e422`) ahead of traffic car `car_14`, which slowed for it; without
  it `car_14` reaches the car's route a moment earlier. Restoring only the old `parking.js` restores the
  route exactly; keeping the slots but not the cars does not, so it is the car, not the slot list.
- `s1-9` (139.0 s to 139.3 s, 431 to 438 decisions): its 0.2 s off road was the car's wheels on a
  junction's corner fill, which the renderer draws as asphalt and which now counts as road
  (`map/junctions.js`); candidates through that corner are no longer rejected as off road. Off road
  goes from 0.2 s to 0 for the suite.

# City baseline — 2026-11-10 (ROADMAP 1.4)

Rules, the `city` preset (every free-drive feature but parking at the destination, a 15:30 Monday
clock, restriction-aware routes), lockstep, 40 traffic cars, suite seed 1, Node 22.23.4 through
`scripts/bench_node.mjs`, saved through `/api/bench/save`. A road-closure detour extends a drive's
deadline by the distance it adds; city snow deadlines are divided by the weather's speed.

| Run | Map | Weather | Routes | Passed | km | Notes |
|---|---|---|---|---|---|---|
| `20261110-190259-rules` | Kitsilano | dry | 12 | 12 | 12.8 | |
| `20261110-190300-rules` | Kitsilano | fog | 12 | 12 | 12.94 | |
| `20261110-190301-rules` | Kitsilano | rain | 12 | 12 | 12.61 | |
| `20261110-190302-rules` | Kitsilano | snow | 12 | 12 | 13.33 | |
| `20261110-190303-rules` | Calgary | dry | 2 | 2 | 1.17 | |
| `20261110-190304-rules` | Edmonton | dry | 2 | 1 | 2.68 | `s1-1` failed to yield |
| `20261110-190305-rules` | Halifax | dry | 2 | 2 | 1.83 | three deadlock recoveries |
| `20261110-190306-rules` | Montréal | dry | 2 | 2 | 1.33 | |
| `20261110-190308-rules` | Mount Pleasant | dry | 2 | 1 | 1.84 | `s1-2` in a reserved bus lane |
| `20261110-190309-rules` | Ottawa | dry | 2 | 2 | 1.4 | |
| `20261110-190310-rules` | Québec City | dry | 2 | 1 | 1.9 | `s1-1` failed to yield |
| `20261110-190311-rules` | Saskatoon | dry | 2 | 2 | 1.92 | |
| `20261110-190312-rules` | Toronto | dry | 2 | 1 | 2.61 | `s1-2` off road, four deadlock recoveries |
| `20261110-190313-rules` | Victoria | dry | 2 | 1 | 2.07 | `s1-2` hit a pothole too fast |
| `20261110-190314-rules` | Winnipeg | dry | 2 | 1 | 2.53 | `s1-1` two collisions with parked cars (one at fault), a failure to yield, off road (1.1 s), 45 deadlock recoveries |

Kitsilano passes 48/48 with no collision, rule failure or deadlock in any weather; the other
eleven maps pass 16/22 (ROADMAP 1.8). The bare suite on the same code is
`20261110-190326-rules` (12/12, the reference below). Compare a run with the newest committed run
of the same map, preset and weather.

# Rules benchmark check — 2026-11-10 (city suite, traffic swept bodies)

The 12-route Kitsilano dry suite (Rules, seed 1, 40 traffic cars, lockstep, Node 22.23.4) still
passes 12/12 with zero collisions, red lights, stop-sign violations, failures to yield or
deadlocks, 0.2 seconds off road and seven safety brakes. It is no longer field-for-field identical
to the 2026-11-09 record: ordinary traffic now forecasts its swept body through a turn near the
driven car with every feature setting (`sim/npc.js`, `test_traffic_turn_clearance.mjs`), a general
collision fix. Two routes change: `s1-8` takes 175.5 s instead of 171.2 s and `s1-10` 147.9 s
instead of 148.2 s; the aggregate changes only in average speed (23.82 to 23.78 km/h), RMS jerk
(3.02 to 3.04) and decisions (5,154 to 5,167). Every other change on the branch leaves bare as it
was, which was checked after each. Compare bare runs with this record from now on; both are in
[the validation record](validation/city-detours-2026-11-10.json), beside the city suite in all
four weathers (dry, fog and rain 12/12, snow 11/12; ROADMAP.md 1.3).

## Earlier record: 2026-11-09 (free-drive freezes)

The 12-route Kitsilano dry suite (Rules, seed 1, 40 traffic cars, lockstep, Node 22.23.4,
macOS arm64) passes 12/12 on untouched base `a9977b6` and this change. Every per-route field
except `wall_ms` is identical; the aggregate summaries are identical, including seven safety
brakes, 0.2 seconds off road, and zero collisions, red lights, stop-sign violations, failures
to yield or deadlocks. The base was verified file for file against `git archive a9977b6` and
served separately. Both runs used `scripts/bench_node.mjs`; the
[machine-readable record](validation/free-drive-freezes-2026-11-09.json) contains both results.

The newest committed historical run, `data/runs/20261022-092538-rules.json`, also passes 12/12
with the same zero violation counts and off-road time. Its eight safety brakes and detailed
values already differ on the untouched base, so it is not an exact current-engine baseline.
This check covers the existing feature-off dry suite; it does not establish the Phase 1 city
baseline. Real driveway reservations with traffic parking are covered by the focused regression.

## Earlier record: 2026-11-09 (puddles, traffic parking, road closures, officers)

The 12-route Kitsilano dry suite (Rules, seed 1, 40 traffic cars, lockstep, Node 22.23.4)
passes 12/12 on base `0e72961` and this change, every per-route field matching except
wall-clock time. Both have zero collisions, red lights, stop-sign violations, failures to yield
or deadlocks, 0.2 seconds off road and seven safety brakes. The base is a fresh
`git archive 0e72961` with its own server; both ran through `bench_node.mjs` on a Raspberry Pi
(Linux 6.18, arm64). All four new features are off in the seeded benchmark.

All 56 existing challenges, each run with Rules and the cautious agent through
`evaluateChallenge` in Node, give byte-identical results on the base and this change (112 runs,
all passing).

## Earlier record: 2026-11-05 (following distance)

The 12-route Kitsilano dry suite (Rules, seed 1, 40 traffic cars, lockstep, Node 22.23.4)
passes on base `8672135` and this change. Every per-route field matches except `wall_ms`.
Both have zero collisions, red lights, stop-sign violations, failures to yield or deadlocks,
0.2 seconds off road and seven safety brakes. The base is a fresh `git archive 8672135`,
verified file for file against the archive, served separately and run through `bench_node.mjs`.
The new following policy is off in the seeded benchmark.

WebKit also passes all 12 routes on the fresh base and current build, with every field
matching except the start timestamp and wall time. Both record ten safety brakes and
0.2 seconds off road. WebKit and V8 differ from each other, as before; each comparison
uses the same engine on both sides. Both new challenges also arrived without collisions
or rule violations in the rendered WebKit app, and `/tests` passed 153/153 checks.

The newest committed historical run, `data/runs/20261022-092538-rules.json`, also passes
12/12, with the same zero collision/rule counts and 0.2 seconds off road. Its eight safety
brakes and detailed timings already differ on unchanged base `8672135`; it is not an exact
current-engine baseline. No dependencies were installed for these checks.

## Earlier record: 2026-11-05 (roundabout priority and red-turn signs)

The 12-route Kitsilano dry suite (Rules, seed 1, 40 traffic cars, lockstep, Node 22.23.4)
passes on both base `e5b95ac` and this change. Every result field matches except timing
measurements. Both have zero collisions, red lights, stop-sign violations, failures to yield
or deadlocks, 0.2 seconds off road and seven safety brakes. The base was an untouched
`git archive e5b95ac` under `data/runs/`, with its own server; both ran through
`scripts/bench_node.mjs`. No extra dependencies were installed.

The newest committed historical run, `data/runs/20261022-092538-rules.json`, also passes all
12 routes with no collisions or rule violations. Its detailed values predate subsequent
simulation changes and are not used as an exact V8 comparison. This check covers the dry
Kitsilano suite, not the earlier 70-route, all-weather matrix below. New challenge and
replay behavior is covered by the focused scripts and the full Drive Lab checks.

## Earlier record: 2026-10-31 (power cuts, unchanged)

Rules passes **70 of 70 routes in V8**, exactly as on main: all 15 seeded suites match main at
`7749aec` route for route, in every result field but wall-clock time and decision latency, with no
collisions, red-light or stop-sign violations, failures to yield or deadlock overrides, and 23 safety
brakes on both sides. "After" is this branch, which adds power cuts (in free drives only), where a
signal whose lights are out is an all-way stop, and the "Lights out" challenge. The seeded benchmark's
world has no power cuts, and without them traffic, the car and the audit behave as before. Method as
for 2026-10-30c below.

## Earlier record: 2026-10-30c (work zones with a flagger, unchanged)

Rules passes **70 of 70 routes in V8**, exactly as on main: all 15 seeded suites match main at
`58516cf` route for route, in every result field but wall-clock time and decision latency, with no
collisions, red-light or stop-sign violations, failures to yield or deadlock overrides, and 23 safety
brakes on both sides. "After" is this branch, which adds work zones with a flagger (in free drives
only), stopping for the flagger's STOP paddle, going round the work through the other lane, and the
"Follow the flagger" challenge. The seeded benchmark's world has no work zones, and without them
traffic, the car and the audit behave as before.

## Method

As for 2026-10-30b below: all 15 seeded suites, Rules, suite seed 1, 40 traffic cars, lockstep, V8
through `scripts/bench_node.mjs` with Node `v22.23.4` on a Raspberry Pi (Linux 6.18, arm64), main and
the branch side by side, each from its own frozen copy against its own `uv run --locked server.py`,
compared field by field.

## Earlier record: 2026-10-30b (advance greens and left arrows)

Rules passes **70 of 70 routes in V8, as on main** at `9de8480`, with no collisions, red-light or
stop-sign violations, failures to yield or deadlock overrides on either side, and 23 safety brakes
against main's 24. "After" is this branch, which gives 50 junctions on the bundled maps an advance green
or left arrow (each lengthens its cycle by 12 s and holds the approach opposite on red), makes every
light the light for one approach and movement, adds the "Not your arrow" challenge, and offers the car a
full-metre nudge when scenery stands in its lane. The new phasing changes the timing of traffic on
every map with an advance, so the drives around it change too.

- **25 of 70 routes are identical** to main in every result field but wall-clock time and decision
  latency: both of Calgary's, Montréal's and Québec City's, one each of Halifax, Mount Pleasant, Ottawa
  and Winnipeg, and 15 of Kitsilano's 48.
- **45 routes move, all still passing**, most by a few seconds. The largest:
  - Victoria `s1-1`: 258.8 → 139.2 s. On main the car stands for over two minutes on Belleville Street,
    short of Government Street, where a mapped building's corner stands 0.4 m from the curb lane's
    centre, closer than half the car's width: every way forward but a stop predicts touching it, and
    only half-metre nudges were on offer until traffic passing by unlocked wider ones. With this
    branch's signal timing that happened on a red, the car stopped for the line steering back to the
    lane's centre, and hit the building, failing the route. Now, with scenery in its lane within 40 m,
    the car is offered nudges of a full metre and stops at a line, or brakes hard, where it is; it moves
    over past the corner without stopping. That is the only route the scenery change alters.
  - Toronto `s1-2`: 245.8 → 170.7 s. Ottawa `s1-1`: 175.4 → 145.7 s.
  - Kitsilano rain `s1-8`: 217.6 → 189.6 s, safety brakes 0 → 2. Kitsilano fog `s1-10`: 222.0 →
    207.3 s, safety brakes 2 → 0. Kitsilano snow `s1-6`: 248.4 → 264.8 s, safety brakes 3 → 2.
  - Kitsilano fog `s1-8`: closest gap 0.4 → 2.1 m.

## Method

All 15 seeded suites (Kitsilano 12 routes in each of dry, fog, rain and snow, the eleven other maps two
dry routes each), Rules, suite seed 1, 40 traffic cars, lockstep, V8 through `scripts/bench_node.mjs`
with Node `v22.23.4` on a Raspberry Pi (Linux 6.18, arm64), main and the branch side by side, each from
its own worktree against its own `uv run --locked server.py`, compared field by field. The branch was
run before and after the scenery change; only Victoria `s1-1` differs between the two. WebKit and night
were not run.

## Earlier record: 2026-10-30 (keeping the junction clear)

Rules passes **70 of 70 routes in V8, as on main** at `d69239b`, with no collisions, red-light or
stop-sign violations, failures to yield or deadlock overrides on either side, and 24 safety brakes on
each. "After" is this branch, which adds keeping a signal's junction clear (traffic and the car wait at
the line, even on a green, while traffic past the junction leaves no room), traffic at an all-way stop
waiting for a car coming in on a street without a sign there, and the "Keep the box clear" challenge.
Unlike the last few changes this reaches the seeded benchmark: its 40 traffic cars now wait at signals
for room, so where that changes the traffic around a route, the drive changes too.

- **64 of 70 routes are identical** to main in every result field but wall-clock time and decision
  latency, including all twelve of Kitsilano's in dry, fog and rain.
- **Six routes move a little, all still passing:**
  - Toronto `s1-2`: 250.5 → 245.8 s, safety brakes 3 → 1.
  - Edmonton `s1-2`: 146.6 → 146.9 s.
  - Kitsilano snow `s1-3`: 135.5 → 135.6 s.
  - Kitsilano snow `s1-6`: 244.0 → 248.4 s, safety brakes 1 → 3.
  - Kitsilano snow `s1-11`: 369 → 366 decisions, otherwise identical.
  - Kitsilano snow `s1-12`: 284.8 → 253.7 s, its closest gap 2.6 → 12.8 m.

## Method

All 15 seeded suites (Kitsilano 12 routes in each of dry, fog, rain and snow, the eleven other maps two
dry routes each), Rules, suite seed 1, 40 traffic cars, lockstep, V8 through `scripts/bench_node.mjs`
with Node `v22.23.4` on a Raspberry Pi (Linux 6.18, arm64), one suite at a time on each side, main and
the branch side by side, each from its own worktree against its own `uv run --locked server.py`,
compared field by field. WebKit and night were not run.

## Earlier record: 2026-10-29 (level crossings, unchanged)

Rules passes the Edmonton suite **2 of 2 in V8, exactly as on main** at `6cb513f`: route for route,
every result field but wall-clock time and decision latency is the same, with no collisions,
red-light or stop-sign violations, failures to yield or deadlock overrides. "After" is this branch,
which adds railway level crossings from OpenStreetMap (only Old Strathcona has any, the High Level
Bridge Streetcar's eight), the heritage streetcar that runs over them (in free drives only), stopping
for it and never on the tracks, and the "Clear the tracks" challenge. The branch's server serves
Edmonton with its crossings, so the room rule applies to its traffic and the car; on these routes no
queue backed up across the tracks. The other fourteen suites' maps have no level crossing, and there
everything the change adds is skipped (traffic, sensing and the audit look for crossings only on a map
that has one), so they were not rerun.

## Method

Edmonton dry, Rules, suite seed 1, 2 routes, 40 traffic cars, lockstep, V8 through
`scripts/bench_node.mjs` with Node `v22.23.4` on a Raspberry Pi (Linux 6.18, arm64), main and the
branch each against its own `uv run --locked server.py`, compared field by field.

## Earlier record: 2026-10-29b (slow down, move over, unchanged)

Rules passes **70 of 70 routes in V8**, exactly as on main: all 15 seeded suites match main at
`689121c` route for route, in every result field but wall-clock time and decision latency, with no
collisions, red-light or stop-sign violations, failures to yield or deadlock overrides. "After" is
this branch, which adds vehicles stopped at the roadside with their lights flashing (in free drives
only), slowing down and moving over for them, and the "Move over" challenge. The seeded benchmark's
world has no roadside stops, and without them traffic, the car and the audit behave as before.

## Method

As for 2026-10-28 below: all 15 seeded suites, Rules, suite seed 1, 40 traffic cars, lockstep, V8
through `scripts/bench_node.mjs` with Node `v22.23.4` on a Raspberry Pi (Linux 6.18, arm64), main
and the branch each against its own `uv run --locked server.py`, compared field by field. WebKit and
night were not run.

## Earlier record: 2026-10-28b (school and playground zones, unchanged)

Rules passes **70 of 70 routes in V8**, exactly as on main: all 15 seeded suites match main at
`2697ce1` route for route, in every result field but wall-clock time, with no collisions, red-light
or stop-sign violations, failures to yield or deadlock overrides. "After" is this branch, which adds
school and playground zones, their signs and the "School zone" challenge. The seeded benchmark's
world has no clock, so no zone is in effect there, and the new sign posts stand off the road; these
runs confirm that nothing it drives changes.

## Method

As for 2026-10-28 below: all 15 seeded suites, Rules, suite seed 1, 40 traffic cars, lockstep, V8
through `scripts/bench_node.mjs` with Node `v22.23.4` on a Raspberry Pi (Linux 6.18, arm64), main
and the branch each against its own `uv run --locked server.py`, compared field by field. WebKit and
night were not run.

## Earlier record: 2026-10-28 (school buses, unchanged)

Rules passes **70 of 70 routes in V8**, exactly as on main: all 15 seeded suites match main at
`9bbab56` route for route, in every result field but wall-clock time (arrival, distance, safety
brakes, decisions, accelerations, jerk and the rest), with no collisions, red-light or stop-sign
violations, failures to yield or deadlock overrides. "After" is the working tree on top of
`9bbab56`, which adds school buses (in free drives only), traffic and the car stopping for a school
bus with its reds flashing, the children it lets off, and the "Flashing reds" challenge. The seeded
benchmark runs no school buses, and without them traffic, the crowd, the car and the audit behave
as before.

## Method

All 15 seeded suites, Rules, suite seed 1, 40 traffic cars, lockstep, V8 through
`scripts/bench_node.mjs` with Node `v22.23.4` on a Raspberry Pi (Linux 6.18, arm64), one process
per suite, main and the working tree each against its own `uv run --locked server.py`, compared
field by field. Because the engine and machine differ from the records below, the comparison is
main against the change on this machine, not against those numbers. WebKit and night were not run.

## Earlier record: 2026-10-27b (marked crosswalks)

Rules passes **70 of 70 routes in V8 and 69 of 70 in WebKit**, with no red-light or stop-sign
violations, failures to yield or deadlock overrides in either engine. "After" is the working tree
on top of main at `b68a32b`, which adds the marked crosswalks between junctions from OpenStreetMap:
people cross at them, every driver gives way to them there, a vehicle in traffic hides a person
behind it, and the car does not pass a vehicle stopped at one (BC MVA s. 179(3)). Unlike buses and
emergency vehicles, this reaches the seeded benchmark: its 60 people now cross at the crosswalks
along their way, so where a route passes one the traffic and the drive change.

- **Unchanged where no route meets a crosswalk:** V8 Mount Pleasant, Toronto, Montréal, Calgary,
  Ottawa, Québec City, Halifax, Winnipeg, Edmonton and Saskatoon, and WebKit Mount Pleasant,
  Montréal, Calgary, Ottawa, Québec City, Winnipeg, Edmonton and Saskatoon, match the 2026-10-27
  record route for route (Mount Pleasant, Québec City and Edmonton have no crosswalks).
- **Kitsilano, Victoria and WebKit Halifax:** every route still passes in both engines. Arrival times move by up to
  15 s (V8 Kitsilano fog `s1-10`: 207.1 → 222.0 s) and safety brakes go from 27 to 24 in V8 and from
  35 to 26 in WebKit, all suites together.
- **WebKit Toronto `s1-1` fails on one collision, shared fault, not the car's** (`car_22` at
  194.3 s). A traffic car in the left lane of a two-lane approach (`e305`) goes straight on into a
  one-lane street (`e292`) and merges across the car, which is going straight on beside it from the
  curb lane. Traffic has always merged like this where a lane ends past a junction, without
  yielding to a car beside it; the crosswalks only changed the timing that put the two side by side.
  No pedestrian or crosswalk is involved. V8 passes the route as before. Traffic yielding where its
  lane ends is left as a follow-up.

### Method

As for 2026-10-27: all 15 seeded suites, Rules, suite seed 1, 40 traffic cars, lockstep, on macOS
27.0.1 (26A434), Apple M5, V8 through `scripts/bench_node.mjs` with Node `v24.19.0` and WebKit through
`scripts/shot.swift` (`swiftc -O`, a fresh WKWebView per suite, `save: false`, 15 s settle), both
against `PORT=8331 uv run --locked server.py` serving the working tree. The WebKit collision was
reproduced by replaying Toronto `s1-1` alone in a WKWebView. The
[machine-readable record](validation/rebaseline-2026-10-27b-rules.json) holds both engines' summaries
and per-route results; the before columns are the 2026-10-27 record's after columns. Night was not
run.

## Earlier record: 2026-10-27 (buses, unchanged)

Rules passes **70 of 70 routes in both V8 and WebKit**, exactly as in the 2026-10-26 record below:
every suite matches its after columns route for route (arrival time, pass and safety brakes) and in
its summary, with no collisions, red-light or stop-sign violations, failures to yield or deadlock
overrides. "After" is the working tree on top of main at `9704bfc`, which adds buses on their
OpenStreetMap routes (in free drives only), traffic and the car letting a bus pull out from its
stop, bus zones, and the "Pulling out" challenge. The seeded benchmark runs no buses, and without
them the traffic, parking, car and audit behave as before (the map now carries its `transit`
routes, which nothing reads unless buses run); these runs confirm it.

### Method

As for 2026-10-26: all 15 seeded suites, Rules, suite seed 1, 40 traffic cars, lockstep, on macOS
27.0.1 (26A434), Apple M5, V8 through `scripts/bench_node.mjs` with Node `v24.19.0` and WebKit through
`scripts/shot.swift` (`swiftc -O`, a fresh WKWebView per suite, `save: false`, 15 s settle), both
against `PORT=8331 uv run --locked server.py` serving the working tree. Kitsilano dry, fog and rain
were rerun in both engines once the last review fixes were in, and match. The
[machine-readable record](validation/rebaseline-2026-10-27-rules.json) holds both engines'
summaries and per-route results (WebKit: pass, arrival, time, safety brakes, collisions and
failures to yield per route); the before columns are the 2026-10-26 record's after columns. Night
was not run.

## Earlier record: 2026-10-26 (emergency vehicles, unchanged)

Rules passes **70 of 70 routes in both V8 and WebKit**, exactly as in the 2026-10-25b record below:
every suite matches its after columns route for route (arrival time, pass and safety brakes) and in
its summary, with no collisions, red-light or stop-sign violations, failures to yield or deadlock
overrides. "After" is the working tree on top of main at `c073ca4`, which adds emergency vehicles:
an ambulance or a fire truck now and then in a free drive, everyone pulling over for it, and the
"Lights and sirens" challenge. The seeded benchmark sends none, and with none about the traffic,
the car and the audit behave as before; these runs confirm it.

### Method

As for 2026-10-25b: all 15 seeded suites (Kitsilano 12 routes in each of dry, fog, rain and snow,
the eleven other maps two dry routes each), Rules, suite seed 1, 40 traffic cars, lockstep, on
macOS 27.0.1 (26A434), Apple M5. V8 used `scripts/bench_node.mjs` with Node `v24.19.0` (V8
`13.6.233.17-node.51`); WebKit used `scripts/shot.swift` compiled with
`swiftc -O`, a fresh WKWebView per suite calling `window.__bench.run` with `save: false` after a
15 s settle; both against `PORT=8331 uv run --locked server.py` serving the working tree. The
[machine-readable record](validation/rebaseline-2026-10-26-rules.json) holds both engines'
summaries and per-route results; the before columns are the 2026-10-25b record's after columns.
Each engine ran one suite at a time, the two engines side by side (lockstep runs do not depend on
timing). Night was not run.

## Earlier record: 2026-10-25b (no deadlock overrides)

Rules passes **70 of 70 routes in both V8 and WebKit**, before and after, with no collisions,
red-light or stop-sign violations or failures to yield, and the seven deadlock overrides
(Toronto 4, Ottawa 3) are gone: **0 in either engine**. "Before" is main at `01da9ac`; "after" is
the working tree on top of it, where a car two or more lanes from its route's lane keeps room for
a lane change per lane, a lane change ends once the car is across, and the car turns round with a
three-point turn where its route makes a U-turn at a dead end.

### Method

Both engines ran all 15 seeded suites through the production suite builder, runner and metrics:
Rules, suite seed 1, 40 traffic cars, lockstep. Kitsilano has 12 routes in each of dry, fog, rain
and snow; the other eleven maps have two dry routes each. One benchmark suite ran at a time, on
macOS 27.0.1 (26A434), Apple M5.

V8 used `scripts/bench_node.mjs` with Node `v24.19.0` (V8 `13.6.233.17-node.51`), from the working
tree against `PORT=8333 uv run --locked server.py`. WebKit used the unmodified `scripts/shot.swift`,
compiled with `swiftc -O`, with a fresh WKWebView process per suite calling `window.__bench.run`
with Rules, seed 1, 40 traffic cars, lockstep, the requested count and weather, and `save: false`,
served from the working tree on 8333. The first Kitsilano rain page had not finished loading when
the run was called 8 s in; it was rerun with 15 s.

Main at `01da9ac` differs from `f5d810f`, the previous record's after side, only by one line in
`World.resetToLane`, which the benchmark never calls, so the before columns are that record's
after columns. Kitsilano dry, Toronto and Ottawa were rerun in both engines from a `git archive
01da9ac` tree (checked against a fresh extract; WebKit served it on 8332 with the working tree's
`.venv/bin/python3`) and reproduce them route for route. The [machine-readable
record](validation/rebaseline-2026-10-25b-rules.json) holds both engines' summaries and per-route
metrics and safety, collision, yield and deadlock events. Night was not run.

### Results

Passed / routes; deadlock overrides, safety brakes and mean speeds are before → after.

#### V8

| Map and conditions | Before | After | Deadlock overrides | Safety brakes | Mean km/h |
|---|---:|---:|---|---|---|
| Kitsilano, dry | 12/12 | 12/12 | 0 → 0 | 7 → 7 | 23.47 → 23.55 |
| Kitsilano, fog | 12/12 | 12/12 | 0 → 0 | 2 → 2 | 17.65 → 17.65 |
| Kitsilano, rain | 12/12 | 12/12 | 0 → 0 | 1 → 1 | 19.02 → 19.02 |
| Kitsilano, snow | 12/12 | 12/12 | 0 → 0 | 4 → 4 | 14.93 → 14.93 |
| Mount Pleasant, dry | 2/2 | 2/2 | 0 → 0 | 2 → 2 | 18.5 → 18.5 |
| Victoria, dry | 2/2 | 2/2 | 0 → 0 | 4 → 4 | 14.85 → 14.85 |
| Toronto, dry | 2/2 | 2/2 | 4 → 0 | 1 → 3 | 18 → 15.7 |
| Montréal, dry | 2/2 | 2/2 | 0 → 0 | 1 → 1 | 17.55 → 17.55 |
| Calgary, dry | 2/2 | 2/2 | 0 → 0 | 0 → 0 | 19.5 → 19.45 |
| Ottawa, dry | 2/2 | 2/2 | 3 → 0 | 0 → 0 | 18.4 → 18.35 |
| Québec City, dry | 2/2 | 2/2 | 0 → 0 | 0 → 0 | 26.55 → 26.55 |
| Halifax, dry | 2/2 | 2/2 | 0 → 0 | 1 → 1 | 21.2 → 21.2 |
| Winnipeg, dry | 2/2 | 2/2 | 0 → 0 | 1 → 1 | 32.15 → 34.2 |
| Edmonton, dry | 2/2 | 2/2 | 0 → 0 | 1 → 1 | 28.5 → 28.5 |
| Saskatoon, dry | 2/2 | 2/2 | 0 → 0 | 0 → 0 | 27.35 → 27.35 |

#### WebKit

| Map and conditions | Before | After | Deadlock overrides | Safety brakes | Mean km/h |
|---|---:|---:|---|---|---|
| Kitsilano, dry | 12/12 | 12/12 | 0 → 0 | 7 → 7 | 23.77 → 23.77 |
| Kitsilano, fog | 12/12 | 12/12 | 0 → 0 | 5 → 5 | 17.22 → 17.22 |
| Kitsilano, rain | 12/12 | 12/12 | 0 → 0 | 6 → 6 | 19.3 → 19.3 |
| Kitsilano, snow | 12/12 | 12/12 | 0 → 0 | 5 → 5 | 14.98 → 14.98 |
| Mount Pleasant, dry | 2/2 | 2/2 | 0 → 0 | 2 → 2 | 18.5 → 18.5 |
| Victoria, dry | 2/2 | 2/2 | 0 → 0 | 3 → 3 | 17.35 → 17.35 |
| Toronto, dry | 2/2 | 2/2 | 4 → 0 | 1 → 2 | 18.3 → 18.4 |
| Montréal, dry | 2/2 | 2/2 | 0 → 0 | 1 → 1 | 17.55 → 17.55 |
| Calgary, dry | 2/2 | 2/2 | 0 → 0 | 0 → 0 | 19.5 → 19.45 |
| Ottawa, dry | 2/2 | 2/2 | 3 → 0 | 0 → 0 | 18.4 → 18.35 |
| Québec City, dry | 2/2 | 2/2 | 0 → 0 | 0 → 0 | 26.55 → 26.55 |
| Halifax, dry | 2/2 | 2/2 | 0 → 0 | 2 → 2 | 20.95 → 20.95 |
| Winnipeg, dry | 2/2 | 2/2 | 0 → 0 | 1 → 1 | 34.15 → 34.1 |
| Edmonton, dry | 2/2 | 2/2 | 0 → 0 | 2 → 1 | 24.65 → 28.35 |
| Saskatoon, dry | 2/2 | 2/2 | 0 → 0 | 0 → 0 | 27.35 → 27.35 |

### Why the numbers moved

- **Ottawa `s1-1`: 3 deadlock overrides → 0, 175.3 → 175.4 s** in both engines. The route starts
  on Wellington Street two lanes left of its route's lane, 71 m before a right turn. Before, the
  lane-end rule kept room for one lane change only: the car sped up, moved one lane over, found no
  room left for the second change, went back, and stood still until deadlock recovery crept it
  across at 22.7 s. Now it keeps room for both changes and crosses them in turn.
- **Toronto `s1-2`: 4 deadlock overrides → 0.** The suite starts the car facing away from its
  destination, and the router turns it round in Willcocks Common, a 10 m dead end off Huron
  Street. Before, the car tried to follow the U-turn's line in one sweep, stood still at 34 s, and
  deadlock recovery crept it round from 46.3 s. Now it starts turning round at 33 s, makes one leg
  forward (6.5 m) and one back (5.9 m), drives out and hands back at 54 s. From there the drive
  meets traffic at different times: in V8 it follows `car_p2`, which pulled out ahead of it, waits
  at a red light and takes 175.1 → 250.5 s, with two more safety brakes for following too close
  (209.1 and 244.0 s; the open door at 73.7 s is braked for before and after). In WebKit it takes
  180.1 → 180.9 s with one more following brake (175.4 s).
- **Lane changes that end once across.** A change now counts as over within 0.15 m of the new
  lane's centre rather than 0.5 m before its planned end, so the next manoeuvre is offered a
  little sooner. **V8 Kitsilano dry `s1-4`: 137.1 → 131.7 s**, **V8 Winnipeg `s1-1`: 125.0 →
  107.8 s** and **WebKit Edmonton `s1-2`: 200.2 → 147.0 s** (one safety brake fewer) all make lane
  changes; with that rule switched off, `s1-4` and Winnipeg `s1-1` go back to 137.1 and 125.0 s
  exactly. Calgary's mean speed moves 19.5 → 19.45 km/h in both engines. No other route moved by
  5 s or more.

### Repeat

Start `PORT=8331 uv run --locked server.py`, then run each suite with `bench_node.mjs`
(`--map kitsilano --count 12 --weather dry|fog|rain|snow`, and `--count 2 --weather dry` for the
eleven other maps), one at a time, for example:

```sh
npx --yes --package=node@24.19.0 node scripts/bench_node.mjs --port 8331 --map toronto --count 2 --weather dry --json toronto-dry.json
```

## Earlier record: 2026-10-25 (cyclists keep right, right hooks)

Rules passes **70 of 70 routes in both V8 and WebKit**, before and after, with no collisions,
red-light violations, stop-sign violations or failures to yield, and the same seven deadlock
overrides (Toronto 4, Ottawa 3). "Before" is main at `de3f4ad`; "after" is `f5d810f`, where
cyclists ride an empty parking lane, cars turning right yield to a cyclist on their right, the
audit counts a right hook as a failure to yield, and traffic cars get into the lane for a turn
just past a short link inside a junction.

### Method

Both engines ran all 15 seeded suites through the production suite builder, runner and metrics:
Rules, suite seed 1, 40 traffic cars, lockstep. Kitsilano has 12 routes in each of dry, fog, rain
and snow; the other eleven maps have two dry routes each. One benchmark suite ran at a time, on
macOS 27.0.1 (26A434), Apple M5.

V8 used `scripts/bench_node.mjs` with Node `v24.19.0` (V8 `13.6.233.17-node.51`) against
`PORT=8331 uv run --locked server.py`. "Before" ran the script from a `git archive de3f4ad`
tree, "after" from the working tree at `f5d810f`; the server only supplies maps and routes,
which this change does not touch. For example:

```sh
npx --yes --package=node@24.19.0 node scripts/bench_node.mjs --port 8331 --map toronto --count 2 --weather dry --json toronto-dry.json
```

WebKit used the unmodified `scripts/shot.swift`, compiled with `swiftc`, with a fresh WKWebView
process per suite. Each page waited for its map to load, then called `window.__bench.run` with
Rules, seed 1, 40 traffic cars, lockstep, the requested count and weather, and `save: false`.
"Before" was served from the `de3f4ad` tree on port 8332, "after" from the working tree on 8331;
both servers used the working tree's `.venv/bin/python3`.

Every before suite reproduces the previous baseline below: the V8 and WebKit summaries match
its after columns. The [machine-readable record](validation/rebaseline-2026-10-25-rules.json)
holds both engines' summaries and per-route metrics and safety, collision, yield and deadlock
events. Night was not run.

### Results

Passed / routes; deadlock overrides, safety brakes and mean speeds are before → after.

#### V8

| Map and conditions | Before | After | Deadlock overrides | Safety brakes | Mean km/h |
|---|---:|---:|---|---|---|
| Kitsilano, dry | 12/12 | 12/12 | 0 → 0 | 10 → 7 | 23.24 → 23.47 |
| Kitsilano, fog | 12/12 | 12/12 | 0 → 0 | 5 → 2 | 16.72 → 17.65 |
| Kitsilano, rain | 12/12 | 12/12 | 0 → 0 | 2 → 1 | 19.04 → 19.02 |
| Kitsilano, snow | 12/12 | 12/12 | 0 → 0 | 3 → 4 | 14.76 → 14.93 |
| Mount Pleasant, dry | 2/2 | 2/2 | 0 → 0 | 2 → 2 | 18.5 → 18.5 |
| Victoria, dry | 2/2 | 2/2 | 0 → 0 | 0 → 4 | 15.1 → 14.85 |
| Toronto, dry | 2/2 | 2/2 | 4 → 4 | 1 → 1 | 18.25 → 18 |
| Montréal, dry | 2/2 | 2/2 | 0 → 0 | 1 → 1 | 17.55 → 17.55 |
| Calgary, dry | 2/2 | 2/2 | 0 → 0 | 0 → 0 | 19.5 → 19.5 |
| Ottawa, dry | 2/2 | 2/2 | 3 → 3 | 0 → 0 | 18.4 → 18.4 |
| Québec City, dry | 2/2 | 2/2 | 0 → 0 | 0 → 0 | 26.55 → 26.55 |
| Halifax, dry | 2/2 | 2/2 | 0 → 0 | 2 → 1 | 21.25 → 21.2 |
| Winnipeg, dry | 2/2 | 2/2 | 0 → 0 | 1 → 1 | 33.65 → 32.15 |
| Edmonton, dry | 2/2 | 2/2 | 0 → 0 | 0 → 1 | 28.5 → 28.5 |
| Saskatoon, dry | 2/2 | 2/2 | 0 → 0 | 0 → 0 | 26.15 → 27.35 |

#### WebKit

| Map and conditions | Before | After | Deadlock overrides | Safety brakes | Mean km/h |
|---|---:|---:|---|---|---|
| Kitsilano, dry | 12/12 | 12/12 | 0 → 0 | 8 → 7 | 23.47 → 23.77 |
| Kitsilano, fog | 12/12 | 12/12 | 0 → 0 | 5 → 5 | 17.55 → 17.22 |
| Kitsilano, rain | 12/12 | 12/12 | 0 → 0 | 3 → 6 | 19.13 → 19.3 |
| Kitsilano, snow | 12/12 | 12/12 | 0 → 0 | 1 → 5 | 15.05 → 14.98 |
| Mount Pleasant, dry | 2/2 | 2/2 | 0 → 0 | 3 → 2 | 18.35 → 18.5 |
| Victoria, dry | 2/2 | 2/2 | 0 → 0 | 1 → 3 | 17.4 → 17.35 |
| Toronto, dry | 2/2 | 2/2 | 4 → 4 | 1 → 1 | 19 → 18.3 |
| Montréal, dry | 2/2 | 2/2 | 0 → 0 | 1 → 1 | 17.55 → 17.55 |
| Calgary, dry | 2/2 | 2/2 | 0 → 0 | 0 → 0 | 19.5 → 19.5 |
| Ottawa, dry | 2/2 | 2/2 | 3 → 3 | 0 → 0 | 18.4 → 18.4 |
| Québec City, dry | 2/2 | 2/2 | 0 → 0 | 0 → 0 | 26.55 → 26.55 |
| Halifax, dry | 2/2 | 2/2 | 0 → 0 | 1 → 2 | 21.3 → 20.95 |
| Winnipeg, dry | 2/2 | 2/2 | 0 → 0 | 1 → 1 | 33.8 → 34.15 |
| Edmonton, dry | 2/2 | 2/2 | 0 → 0 | 0 → 2 | 29.2 → 24.65 |
| Saskatoon, dry | 2/2 | 2/2 | 0 → 0 | 0 → 0 | 27.35 → 27.35 |

### Why the numbers moved

Cyclists now ride an empty parking lane instead of the traffic lane, so the car follows them
less and can drive past them; and traffic parks, pulls out and opens doors in different places,
which shifts drives both ways.

- **Right hooks.** On Kitsilano `s1-7` in dry, fog and rain, `bike_6` comes up on the car's right
  at a right turn. The car reports it for 10.5, 9.0 and 9.6 s (V8), stops for 1.3 and 0.7 s in
  dry and fog, and turns behind it: 214.5 → 216.2 s, 254.5 → 256.6 s and 235.4 → 232.9 s. No
  other V8 route meets a cyclist on its right at a right turn.
- **Following cyclists.** Across the 70 V8 routes the car spent 339.1 s within 20 m behind a
  cyclist before, and 179.2 s after. **Kitsilano snow `s1-7`: 351.3 → 281.8 s** (WebKit
  313.9 → 281.6 s): before, it followed a cyclist at walking pace for 164 s in the snow; after,
  for 15.7 s, until the cyclist took the parking lane and the car went by.
- **Traffic.** None of the other routes that moved by 5 s or more meets a cyclist where it
  matters; parked cars, pull-outs, doors and signal phases decide them. In WebKit,
  **Edmonton `s1-2`: 138.1 → 200.2 s**: both drives match to the second for the first 500 m, then
  a street-side door opens ahead of the car (13 s), a car that pulled out leads it, and it reaches
  a signal as it turns red (30 s). **Kitsilano fog `s1-4`: 153.2 → 194.6 s**: 6 s behind a car
  pulling out, then 20.5 s at a red. **Kitsilano snow `s1-12`: 253.8 → 291.7 s**: following
  `car_p5`, which pulled out ahead of it, across two stop signs, then 13.9 s at a red. In V8,
  **Kitsilano dry `s1-6`: 215.3 → 174.2 s**, **fog `s1-5`: 214.7 → 155.0 s** and **fog `s1-12`:
  225.1 → 184.5 s** stop 28, 47 and 25 s less; **rain `s1-8`: 190.2 → 217.6 s** stops 18 s more.
- **Safety brakes.** The added ones checked are traffic: V8 Victoria `s1-2`'s four are for
  `car_p2`, a car that pulled out ahead of it (three), and an open door.

#### Traffic turning left from the wrong lane (V8 Kitsilano fog `s1-4`)

The first V8 after run failed Kitsilano fog `s1-4` with a collision at 133.4 s. Turning left from
West Broadway onto Yew Street from the left lane, the car was hit from its right by `car_23`,
which made the same turn from the right lane. The turn comes just past an 8.6 m link that goes
straight on inside the junction, and a traffic car looked only at the turn at the end of the
street it was on, so it never moved into the left lane. Traffic cars now look through a straight
link shorter than 20 m to the turn at the next junction (`NpcFleet.maybeChangeLane`); Kitsilano
has 14 turns like it from streets with more than one lane. The runs above include that change.

### Repeat

Start `PORT=8331 uv run --locked server.py`, then run each suite with `bench_node.mjs` as above
(`--map kitsilano --count 12 --weather dry|fog|rain|snow`, and `--count 2 --weather dry` for the
eleven other maps), one at a time.

## Earlier record: 2026-10-24 (giving way without a signal)

Rules passes **70 of 70 routes in both V8 and WebKit**, before and after, with no collisions,
red-light violations, stop-sign violations or failures to yield, and the same seven deadlock
overrides (Toronto 4, Ottawa 3). "Before" is main at `9163c27`; "after" adds right of way at
two-way stops and junctions without a sign or signal, creeping forward to look past buildings,
the give-way audit, an emergency brake that keeps steering along the car's path, traffic that
keeps its new lane after a lane change, and unsigned junctions that do not hide a control just
beyond them.

### Method

Both engines ran all 15 seeded suites through the production suite builder, runner and metrics:
Rules, suite seed 1, 40 traffic cars, lockstep. Kitsilano has 12 routes in each of dry, fog, rain
and snow; the other eleven maps have two dry routes each. One benchmark suite ran at a time, on
macOS 27.0.1 (26A434), Apple M5.

V8 used `scripts/bench_node.mjs` with Node `v24.19.0` (V8 `13.6.233.17-node.51`) against
`PORT=8331 uv run --locked server.py`. "Before" ran the script from a `git archive 9163c27`
tree, "after" from the working tree; the server only supplies maps and routes, which this change
does not touch. For example:

```sh
npx --yes --package=node@24.19.0 node scripts/bench_node.mjs --port 8331 --map toronto --count 2 --weather dry --json toronto-dry.json
```

WebKit used the unmodified `scripts/shot.swift`, compiled with `swiftc`, with a fresh WKWebView
process per suite. Each page waited for its map to load, then called `window.__bench.run` with
Rules, seed 1, 40 traffic cars, lockstep, the requested count and weather, and `save: false`.
"Before" was served from the `9163c27` tree on port 8332, "after" from the working tree on 8331;
both servers used the working tree's `.venv/bin/python3`.

Every before suite reproduces the previous baseline below: the V8 summaries match its post-fix
V8 record and the WebKit summaries its WebKit after column. The
[machine-readable record](validation/rebaseline-2026-10-24-rules.json) holds both engines'
summaries and per-route metrics and safety, collision and yield events. Night was not run.

### Results

Passed / routes; deadlock overrides, safety brakes and mean speeds are before → after.

#### V8

| Map and conditions | Before | After | Deadlock overrides | Safety brakes | Mean km/h |
|---|---:|---:|---|---|---|
| Kitsilano, dry | 12/12 | 12/12 | 0 → 0 | 13 → 10 | 23.19 → 23.24 |
| Kitsilano, fog | 12/12 | 12/12 | 0 → 0 | 5 → 5 | 17.09 → 16.72 |
| Kitsilano, rain | 12/12 | 12/12 | 0 → 0 | 3 → 2 | 19.5 → 19.04 |
| Kitsilano, snow | 12/12 | 12/12 | 0 → 0 | 3 → 3 | 14.89 → 14.76 |
| Mount Pleasant, dry | 2/2 | 2/2 | 0 → 0 | 1 → 2 | 19.25 → 18.5 |
| Victoria, dry | 2/2 | 2/2 | 0 → 0 | 2 → 0 | 15.25 → 15.1 |
| Toronto, dry | 2/2 | 2/2 | 4 → 4 | 2 → 1 | 18.45 → 18.25 |
| Montréal, dry | 2/2 | 2/2 | 0 → 0 | 1 → 1 | 25.6 → 17.55 |
| Calgary, dry | 2/2 | 2/2 | 0 → 0 | 1 → 0 | 19.5 → 19.5 |
| Ottawa, dry | 2/2 | 2/2 | 3 → 3 | 0 → 0 | 18.4 → 18.4 |
| Québec City, dry | 2/2 | 2/2 | 0 → 0 | 0 → 0 | 28.2 → 26.55 |
| Halifax, dry | 2/2 | 2/2 | 0 → 0 | 1 → 2 | 20.95 → 21.25 |
| Winnipeg, dry | 2/2 | 2/2 | 0 → 0 | 1 → 1 | 36.65 → 33.65 |
| Edmonton, dry | 2/2 | 2/2 | 0 → 0 | 1 → 0 | 31.15 → 28.5 |
| Saskatoon, dry | 2/2 | 2/2 | 0 → 0 | 0 → 0 | 29.85 → 26.15 |

#### WebKit

| Map and conditions | Before | After | Deadlock overrides | Safety brakes | Mean km/h |
|---|---:|---:|---|---|---|
| Kitsilano, dry | 12/12 | 12/12 | 0 → 0 | 10 → 8 | 23.65 → 23.47 |
| Kitsilano, fog | 12/12 | 12/12 | 0 → 0 | 7 → 5 | 17.39 → 17.55 |
| Kitsilano, rain | 12/12 | 12/12 | 0 → 0 | 4 → 3 | 19.47 → 19.13 |
| Kitsilano, snow | 12/12 | 12/12 | 0 → 0 | 1 → 1 | 15.06 → 15.05 |
| Mount Pleasant, dry | 2/2 | 2/2 | 0 → 0 | 1 → 3 | 19.25 → 18.35 |
| Victoria, dry | 2/2 | 2/2 | 0 → 0 | 1 → 1 | 17.65 → 17.4 |
| Toronto, dry | 2/2 | 2/2 | 4 → 4 | 1 → 1 | 19.05 → 19 |
| Montréal, dry | 2/2 | 2/2 | 0 → 0 | 1 → 1 | 25.6 → 17.55 |
| Calgary, dry | 2/2 | 2/2 | 0 → 0 | 1 → 0 | 19.5 → 19.5 |
| Ottawa, dry | 2/2 | 2/2 | 3 → 3 | 0 → 0 | 18.4 → 18.4 |
| Québec City, dry | 2/2 | 2/2 | 0 → 0 | 0 → 0 | 28.25 → 26.55 |
| Halifax, dry | 2/2 | 2/2 | 0 → 0 | 1 → 1 | 21.35 → 21.3 |
| Winnipeg, dry | 2/2 | 2/2 | 0 → 0 | 1 → 1 | 36.6 → 33.8 |
| Edmonton, dry | 2/2 | 2/2 | 0 → 0 | 1 → 0 | 31.15 → 29.2 |
| Saskatoon, dry | 2/2 | 2/2 | 0 → 0 | 0 → 0 | 29.85 → 27.35 |

### Why the numbers moved

The car now spends time looking at blind junctions, and waiting there for traffic with the
right of way; traffic giving way changes where traffic is and when the car reaches each signal,
which shifts other drives both ways. Junctions without a sign meet most often in Montréal,
Winnipeg, Edmonton, Saskatoon and Québec City. V8 routes whose time moved by at least 5 s, with the time
spent waiting and slowing to look where the car gives way:

- **Montréal `s1-1`: 73.0 → 95.0 s** and **`s1-2`: 57.5 → 93.3 s** (the same in WebKit). `s1-1`
  looks for 9.5, 7.1 and 7.6 s at three junctions without a sign and gives way to `car_39` and
  `car_19` for 7.6 s on a smaller street meeting a larger one; `s1-2` looks for 9.1 s at one,
  which brings it to a signal just as it turns red: it waits 28 s there (Montréal has no right
  on red).
- **Winnipeg `s1-1`: 92.2 → 112.1 s** (WebKit 92.7 → 110.9 s): six junctions without a sign,
  18.5 s looking, and 4.9, 2.2 and 0.5 s giving way to `car_p1` and `car_32`, `car_31` and
  `car_39`.
- **Edmonton `s1-1`: 84.3 → 92.8 s** and **`s1-2`: 133.5 → 145.2 s**: 6.0 s and 5.3 s looking,
  then 6.1 s giving way to `car_p2` (`s1-1`), and 2.4 and 0.6 s to `car_p1` and `car_20` (`s1-2`).
- **Saskatoon `s1-1`: 78.0 → 94.7 s**: 6.7, 2.8 and 1.8 s looking at three junctions without a
  sign and 7.0 s giving way to `car_5`; **`s1-2`: 104.2 → 110.2 s** (both engines): 4.6, 3.0 and
  1.8 s looking, and 2.5 s giving way to `car_40`.
- **Québec City `s1-2`: 66.8 → 74.9 s** (both engines): 7.5 and 1.7 s looking at two junctions
  without a sign in Saint-Roch.
- **Kitsilano fog `s1-12`: 187.7 → 225.1 s.** After its stop at a two-way stop, the car moved off
  and then saw `bike_7` on the through road through the fog; it stopped 1 m past the line and
  waited 7.8 s while the cyclist crossed. Before, it carried on in front of it.
- **Kitsilano rain `s1-12`: 166.0 → 220.0 s** and **snow `s1-12`: 253.7 → 285.0 s**: 3.8 s
  looking at a junction without a sign, then 7.4 and 6.3 s giving way at two two-way stops to
  `car_30` and `car_p6` (rain); 0.7 s looking and 5.5 s giving way to `car_p5` (snow). The rest
  is traffic and the signals that follow.
- **Victoria `s1-1`: 248.5 → 259.9 s**: 7.1 s looking and 5.8 s giving way to `car_36` at a
  two-way stop. **Mount Pleasant `s1-1`: 126.2 → 135.7 s**: 4.1 and 3.2 s looking at two.
- **Kitsilano fog `s1-5`: 154.9 → 214.7 s**: 3.1 s giving way to `car_p3`; the rest is traffic
  ahead of it, with no stop longer than 3 s.
- **Kitsilano dry `s1-2`** (83.9 → 89.8 s) and **`s1-6`** (210.3 → 215.3 s), and **rain `s1-6`**
  (229.7 → 218.3 s): traffic differences.
- **Kitsilano dry `s1-8`: 214.3 → 177.9 s and fog `s1-4`: 194.3 → 153.2 s** (WebKit fog
  197.5 → 153.2 s): sooner, because traffic that now gives way is elsewhere when the car comes
  by; `s1-8` gives way for 9.5 s at two two-way stops, to `car_p2`, `car_p4` and `car_12`, and
  spends 8.1 s looking, and still arrives 36 s sooner.

#### Traffic changing lanes, then swinging back (WebKit Kitsilano dry `s1-6`)

An earlier WebKit after run failed Kitsilano dry `s1-6` with a collision at 139.5 s. The car and
`car_10` moved off side by side from the signal at West Broadway and Larch Street, the car in the
left lane and `car_10` in the right. Past the junction `car_10` swung left into the car's lane,
19° off the street at 7.8 m/s, and the car hit it at 4.4 m/s (counted at fault: `car_10` was
ahead of it and heading within 20° of it). `car_10` had changed into the right lane on the block
before, but the lane it had already planned for the next block was still the left one, so its
path crossed back where the two blocks joined. A traffic car that changes lanes now re-plans the
lanes ahead from its new one (`NpcPath.switchLane`), and the final runs above include that
change: WebKit `s1-6` arrives at 203.3 s (212.6 s before) without contact.

#### The emergency brake and a lane's jog (WebKit Toronto `s1-1`)

The first WebKit after run, before the emergency-brake change, failed Toronto dry `s1-1` with a
collision at 115.5 s. Going straight through the signal at Bloor Street West and Huron Street,
the route moves from the curb lane to the inner lane inside the junction, so the polyline swings
to 40° off the street for about 8 m. `car_1`, waiting in the opposite inner lane to turn left,
stood 1.7 m to the left of the car's path. With the car's nose swung toward it, the emergency
brake fired, and it held the steering wheel where it was, so the car kept turning into
`car_1` (2.5 m/s at contact, at fault). V8 drove the same path at the same time without
`car_1` there. Placing `car_1` there in V8 reproduces the contact at 115.5 s with the brake as it
was. With the brake steering along the car's path, as the `hard_brake` manoeuvre does, it does
not occur at any of five placements between 113.3 and 114.0 s. The final runs above include
that change; Toronto passes 2 of 2 in both engines.

## Earlier record: 2026-10-23b (all-way stop fixes)

Rules passes **70 of 70 routes in both V8 and WebKit**, with no collisions, red-light
violations, stop-sign violations or failures to yield. "Before" is main at `4119e87`; "after"
is PR #27's fixed simulation code at `29ec036`, fixing the Toronto timeout and manual turn
indicators at all-way stops.

### Method

Both engines ran all 15 seeded suites through the production suite builder, runner and metrics:
Rules, suite seed 1, 40 traffic cars, lockstep. Kitsilano has 12 routes in each of dry, fog, rain
and snow; the other eleven maps have two dry routes each. One benchmark suite ran at a time.

The V8 post-fix run used `scripts/bench_node.mjs` on macOS 27.0.1 (26A434), arm64,
with Node `v24.19.0` and V8
`13.6.233.17-node.51`, matching the engine versions of the initial Linux cloud runs. The local
server ran `PORT=8331 uv run --locked server.py`; HTTP readiness was checked. For example:

```sh
npx --yes --package=node@24.19.0 node scripts/bench_node.mjs --port 8331 --map toronto --count 2 --weather dry --json toronto-dry.json
```

WebKit also reran all 15 suites before and after, on the same Mac, using WebKit framework
`22625.1.29.11.28`. The unmodified `scripts/shot.swift` was compiled with `swiftc`, and each suite
used a fresh WKWebView process. A temporary `git archive 4119e87` checkout served the before
code on port 8332; the PR at `a994c50` (the same simulation code as `29ec036`) served after on
8331. Both servers used the current checkout's `.venv/bin/python3`. Each page waited for its
map to load, then called `window.__bench.run` with Rules, seed 1, 40 traffic cars, lockstep,
the requested count/weather, and `save: false`; its returned config, summary and route results
were captured directly. Every before summary exactly reproduces the previous WebKit main
baseline in `rebaseline-2026-10-22b-rules.json`.

The [machine-readable record](validation/rebaseline-2026-10-23-rules.json) retains the original
cloud `v8` before/after results unchanged and adds the rerun under `post_fix.v8`, with the exact
code commit and method. In V8, all rounded route metrics and event types/times match the initial
cloud after results, apart from Toronto dry `s1-2`. Victoria's first safety event has sub-1e-12
differences in its unrounded gap and closing speed; wall times differ. The WebKit rerun is
stored under `webkit_rebaseline.suites` in the same file. Night was not run.

The review follow-up at `ed19adb` restricts the stop-sign oncoming audit to left turns and
U-turns, clears stale context at other routed stop crossings, and judges manual turns from
actual heading rather than the indicator. It changes no driving or physics code. Toronto and
Ottawa dry (two routes each) were rerun in both engines: all four suite summaries and all route
metrics/events reproduce this full rebaseline within 1e-12, excluding wall time. Those results
are recorded under `audit_scope_validation`; the regression checks also cover straight/right
departures and both routed and manual left turns/U-turns with missing or misleading indicators.

### Results

Kitsilano passes 48 of 48 routes; the city smoke suites pass 22 of 22. No route before or after
has a collision or traffic-rule violation. Passed / routes; deadlock overrides and mean speeds
are main → fixed PR.

#### V8

| Map and conditions | Before | After | Deadlock overrides | Mean km/h |
|---|---:|---:|---|---|
| Kitsilano, dry | 12/12 | 12/12 | 0 → 0 | 23.18 → 23.19 |
| Kitsilano, fog | 12/12 | 12/12 | 0 → 0 | 17.09 → 17.09 |
| Kitsilano, rain | 12/12 | 12/12 | 0 → 0 | 19.56 → 19.5 |
| Kitsilano, snow | 12/12 | 12/12 | 0 → 0 | 14.89 → 14.89 |
| Mount Pleasant, dry | 2/2 | 2/2 | 0 → 0 | 19.25 → 19.25 |
| Victoria, dry | 2/2 | 2/2 | 0 → 0 | 15.35 → 15.25 |
| Toronto, dry | 2/2 | 2/2 | 4 → 4 | 19 → 18.45 |
| Montréal, dry | 2/2 | 2/2 | 0 → 0 | 25.6 → 25.6 |
| Calgary, dry | 2/2 | 2/2 | 0 → 0 | 19.5 → 19.5 |
| Ottawa, dry | 2/2 | 2/2 | 3 → 3 | 18.4 → 18.4 |
| Québec City, dry | 2/2 | 2/2 | 0 → 0 | 28.25 → 28.2 |
| Halifax, dry | 2/2 | 2/2 | 0 → 0 | 20.95 → 20.95 |
| Winnipeg, dry | 2/2 | 2/2 | 0 → 0 | 36.65 → 36.65 |
| Edmonton, dry | 2/2 | 2/2 | 0 → 0 | 31.15 → 31.15 |
| Saskatoon, dry | 2/2 | 2/2 | 0 → 0 | 29.85 → 29.85 |

#### WebKit

| Map and conditions | Before | After | Deadlock overrides | Mean km/h |
|---|---:|---:|---|---|
| Kitsilano, dry | 12/12 | 12/12 | 0 → 0 | 23.54 → 23.65 |
| Kitsilano, fog | 12/12 | 12/12 | 0 → 0 | 17.39 → 17.39 |
| Kitsilano, rain | 12/12 | 12/12 | 0 → 0 | 19.53 → 19.47 |
| Kitsilano, snow | 12/12 | 12/12 | 0 → 0 | 15.06 → 15.06 |
| Mount Pleasant, dry | 2/2 | 2/2 | 0 → 0 | 18.9 → 19.25 |
| Victoria, dry | 2/2 | 2/2 | 0 → 0 | 17.7 → 17.65 |
| Toronto, dry | 2/2 | 2/2 | 4 → 4 | 17.55 → 19.05 |
| Montréal, dry | 2/2 | 2/2 | 0 → 0 | 25.6 → 25.6 |
| Calgary, dry | 2/2 | 2/2 | 0 → 0 | 19.5 → 19.5 |
| Ottawa, dry | 2/2 | 2/2 | 3 → 3 | 18.4 → 18.4 |
| Québec City, dry | 2/2 | 2/2 | 0 → 0 | 28.25 → 28.25 |
| Halifax, dry | 2/2 | 2/2 | 0 → 0 | 21.35 → 21.35 |
| Winnipeg, dry | 2/2 | 2/2 | 0 → 0 | 36.65 → 36.6 |
| Edmonton, dry | 2/2 | 2/2 | 0 → 0 | 31.15 → 31.15 |
| Saskatoon, dry | 2/2 | 2/2 | 0 → 0 | 29.85 → 29.85 |

### Failures

#### V8

**No V8 route failures remain.** Toronto dry `s1-2`, which timed out at 310.4 s in the initial
implementation, now arrives at 176.6 s (main: 165.5 s). Its four deadlock overrides return at
46.3, 46.4, 46.7 and 47.0 s, matching main. The stop line retained for left-turn sensing no
longer suppresses deadlock recovery once it is 3 m behind the car. Genuine oncoming conflicts
still hold the deadlock timer, as do incomplete stops at the line and small overshoots.

The recovered route records two safety brakes, at 51.1 s (a vehicle ahead) and 173.4 s (following
gap 1.97 m), with no contact or violation; its closest gap is 1.6 m. The first brake also occurred
on main. Stopped time falls from 277.1 s in the timeout to 21.4 s. All other routes reproduce the
initial cloud after rounded metrics and event types/times.

Toronto's overrides are 4 → 4 versus main; Ottawa's remain 3 → 3, at 22.7, 22.9 and 23.2 s on
`s1-1`, which arrives at 175.3 s. No other suite has a deadlock override. Relative to main,
Kitsilano rain `s1-3` still takes 99.6 → 103.7 s and adds two safety brakes; Victoria `s1-2`
takes 237.6 → 240.6 s and adds two, with closest gap 17.3 → 2.4 m. Both pass without contact.

The manual-turn fix is covered separately by `scripts/test_all_way_stop.mjs`: a manual left
indicator holds an opposing vehicle that arrived later, yields on a tie, and updates priority
when changed at the line. With a route, its planned turn takes precedence. Both new regression
checks failed without their corresponding fixes.

#### WebKit

**No route failures occur before or after.** Toronto dry `s1-1` takes 226.3 → 207.1 s, and
`s1-2` takes 176.4 → 164.5 s. The latter retains four deadlock overrides at 46.3, 46.4, 46.7
and 47.0 s, and one safety brake at 51.1 s, before and after. Ottawa's three overrides remain
at 22.7, 22.9 and 23.2 s on `s1-1`, which arrives at 175.3 s on both sides. These deadlock
events do not record vehicle IDs. Every other suite has zero overrides, and all suites have
zero collisions, red-light violations, stop-sign violations and failures to yield.

Other timing changes of at least 5 s, and all changes in safety-brake counts:

- Kitsilano dry `s1-7` takes 226.6 → 212.3 s. The route passes without contact or violation.
- Kitsilano rain `s1-3` takes 99.6 → 103.7 s; safety brakes change 0 → 2, both for an open door,
  at 94.5 and 95.1 s. Closest gap is 4.5 → 1.9 m. The route passes without contact or violation.
- Mount Pleasant dry `s1-1` takes 130.2 → 125.8 s; safety brakes change 1 → 0, removing the
  following brake at 117.1 s. Closest gap is 2.3 → 3.3 m. The route passes without contact
  or violation.

## Earlier record: 2026-10-23 (initial all-way stops)

This record covers turn order at all-way stops and yielding to oncoming traffic on left turns at
stop signs. "Before" is main at `4119e87`; "after" is PR #27 at `c88f98f`. V8 passes 70 of 70
routes before and 69 of 70 after: Toronto dry `s1-2` now times out. The regression is recorded
below; no simulation code was changed for this baseline.

### Method

Production suite builder, runner and metrics through each checkout's own `scripts/bench_node.mjs`:
Rules, suite seed 1, 40 traffic cars, lockstep. Kitsilano ran 12 routes in each of dry, fog, rain
and snow; Mount Pleasant, Victoria, Toronto, Montréal, Calgary, Ottawa, Québec City, Halifax,
Winnipeg, Edmonton and Saskatoon each ran two dry routes. One suite ran at a time. Both checkouts
used Node `v24.19.0`, V8 `13.6.233.17-node.51`, and their own production audits. The after audit
additionally checks all-way-stop turn order and oncoming traffic on left turns at stop signs.

The PR checkout served port 8331; a separate `git worktree add ../before 4119e87` checkout served
port 8332. Each ran `PORT=<port> python3 server.py`, the stdlib fallback, and HTTP readiness was
checked before running. For example, from the corresponding checkout:

```sh
node scripts/bench_node.mjs --port 8331 --map kitsilano --count 12 --weather dry --json after-kitsilano-dry.json
node scripts/bench_node.mjs --port 8332 --map kitsilano --count 12 --weather dry --json before-kitsilano-dry.json
```

Node 24 uses built-in module detection; `--experimental-default-type=module` was omitted because
this version rejects it. **This record is V8 only. WebKit was not run:** `scripts/shot.swift` is
macOS-only and this environment is Linux. Night was not run. Compare these results with V8 runs.
The [machine-readable record](validation/rebaseline-2026-10-23-rules.json) preserves every suite's
summary and per-route results directly from its `--json` output, before and after.

### Results

V8. Passed / routes; collisions are total / at fault. Deadlock overrides and mean speeds are
before → after.

| Map and conditions | Before | After | Collisions (before → after) | Deadlock overrides | Mean km/h |
|---|---:|---:|---|---|---|
| Kitsilano, dry | 12/12 | 12/12 | 0/0 → 0/0 | 0 → 0 | 23.18 → 23.19 |
| Kitsilano, fog | 12/12 | 12/12 | 0/0 → 0/0 | 0 → 0 | 17.09 → 17.09 |
| Kitsilano, rain | 12/12 | 12/12 | 0/0 → 0/0 | 0 → 0 | 19.56 → 19.5 |
| Kitsilano, snow | 12/12 | 12/12 | 0/0 → 0/0 | 0 → 0 | 14.89 → 14.89 |
| Mount Pleasant, dry | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 19.25 → 19.25 |
| Victoria, dry | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 15.35 → 15.25 |
| Toronto, dry | 2/2 | 1/2 | 0/0 → 0/0 | 4 → 0 | 19 → 11.4 |
| Montréal, dry | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 25.6 → 25.6 |
| Calgary, dry | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 19.5 → 19.5 |
| Ottawa, dry | 2/2 | 2/2 | 0/0 → 0/0 | 3 → 3 | 18.4 → 18.4 |
| Québec City, dry | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 28.25 → 28.2 |
| Halifax, dry | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 20.95 → 20.95 |
| Winnipeg, dry | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 36.65 → 36.65 |
| Edmonton, dry | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 31.15 → 31.15 |
| Saskatoon, dry | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 29.85 → 29.85 |

Kitsilano passes 48 of 48 routes across the four weathers before and after. The city smoke suites
pass 22 of 22 before and 21 of 22 after. No route on either side has a collision, red-light
violation, stop-sign violation or failure to yield. Toronto's four deadlock overrides become zero
alongside a timeout; Ottawa's three remain unchanged. All other suites have zero overrides on
both sides.

Outside Toronto, mean speed changes by at most 0.10 km/h. Kitsilano rain `s1-3` takes
99.6 → 103.7 s and adds two safety brakes (0 → 2); Victoria `s1-2` takes 237.6 → 240.6 s and
also adds two (0 → 2), with closest gap 17.3 → 2.4 m. Both routes still pass without contact.

### Failures

**Toronto dry `s1-2` regresses from a pass at 165.5 s to a timeout at 310.4 s.** After the change,
the car travels 146 m, reaches 18.8% of the route and records 277.1 s stopped. Its event list is empty: there is
no arrival, collision, yield violation or deadlock event. Separate before/after diagnostic
replays reproduced every saved route metric exactly.

Both drives initially slow into the same stall during the first left turn, at the two-way stop
`stop78`, junction `n24959550`. Rules keeps choosing `keep_lane_stop` even though forward
manoeuvres remain eligible and predict no collision. At 46.5 s in the after replay, the car is
stationary at route progress 145.69 m, its front 24.65 m past the stop line. `car_p1` is stationary about
14.7 m away; `car_25` approaches later, visible nearby at 48 s. The snapshot has no oncoming
conflict, moving cross traffic, following vehicle or all-way priority wait.

Before, the deadlock detector recognises the stall and emits four overrides at **46.3, 46.4,
46.7 and 47.0 s**. The car creeps out, records a safety brake at 51.1 s, and arrives at 165.5 s.
After, sensing retains the left-turn stop while the car is still near the junction so it can
check oncoming traffic. At this point stop memory no longer marks the stop complete. The
deadlock detector treats an incomplete stop with `bumper_to_line_m < 12` as a legitimate wait,
with no lower bound to exclude a line already behind the car. It therefore keeps `stuckFor`
at zero even with the line 24.65 m behind, and never triggers the earlier recovery. **Toronto's
override count changes 4 → 0 alongside this timeout.** The regression was unfixed at this initial benchmark commit; see the post-fix record above.

**Ottawa's three overrides are unchanged (3 → 3).** They all occur on `s1-1`, at **22.7, 22.9
and 23.2 s**, before and after, and that route arrives at 175.3 s on both sides. These events do
not record a vehicle ID. All suites besides Toronto and Ottawa retain zero overrides. There are
no other route failures, collisions or failures to yield in this record.

## Earlier record: 2026-10-22b (right on red)

This rerun covers right turns on red and two fixes to left turns at a signal. The driven car and
traffic turn right on red after a full stop wherever the map allows it (every bundled map but
Montréal's), and the audit counts such a turn as legal only after a full stop. Turning left, the
car now waits for an oncoming car pulling away from its own line, allows for oncoming vehicles
speeding up, and no longer takes the left indicator of a car pulling out of a parking spot for a
left turn. "Before" is `b8ce8a8` from a `git archive`; "after" is the same commit with this change.
Both ran on the same day in the same harness, in WebKit and in V8, so the difference between them
is this change alone.

### Method

As on the earlier 2026-10-22 record: production `/bench`, Rules, suite seed 1, 40 traffic cars,
lockstep, in WebKit through `scripts/shot.swift` on macOS 27.0.1. Kitsilano ran 12 routes in dry,
fog, rain and snow; the other eleven maps ran two-route dry smoke suites. The same suites also ran
in V8 (Node 22.23.4) through `scripts/bench_node.mjs`. The WebKit Kitsilano dry run was saved as
`20261022-153156-rules.json` but never committed to `data/runs/`. The
[machine-readable record](validation/rebaseline-2026-10-22b-rules.json) has every summary and
per-route result, before and after, in both engines, and how often the car turned right on red.
Night was not run.

The "before" columns reproduce the earlier 2026-10-22 "after" columns exactly, in both engines.

### Results

WebKit. Passed / routes; collisions are total / at fault. No suite, before or after, ran a red
light or a stop sign or failed to yield.

| Map and conditions | Before | After | Collisions (before → after) | Deadlock overrides | Mean km/h |
|---|---:|---:|---|---|---|
| Kitsilano, dry | 12/12 | 12/12 | 0/0 → 0/0 | 0 → 0 | 23.64 → 23.54 |
| Kitsilano, fog | 12/12 | 12/12 | 0/0 → 0/0 | 0 → 0 | 17.2 → 17.39 |
| Kitsilano, rain | 12/12 | 12/12 | 0/0 → 0/0 | 0 → 0 | 19.23 → 19.53 |
| Kitsilano, snow | 12/12 | 12/12 | 0/0 → 0/0 | 0 → 0 | 14.5 → 15.06 |
| Mount Pleasant, dry | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 19.25 → 18.9 |
| Victoria, dry | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 17.65 → 17.7 |
| Toronto, dry | 2/2 | 2/2 | 0/0 → 0/0 | 4 → 4 | 18.25 → 17.55 |
| Montréal, dry | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 25.6 → 25.6 |
| Calgary, dry | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 19.5 → 19.5 |
| Ottawa, dry | 2/2 | 2/2 | 0/0 → 0/0 | 3 → 3 | 18.4 → 18.4 |
| Québec City, dry | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 28.25 → 28.25 |
| Halifax, dry | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 20.95 → 21.35 |
| Winnipeg, dry | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 36.55 → 36.65 |
| Edmonton, dry | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 30.85 → 31.15 |
| Saskatoon, dry | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 29.85 → 29.85 |

V8:

| Map and conditions | Before | After | Collisions (before → after) | Deadlock overrides | Mean km/h |
|---|---:|---:|---|---|---|
| Kitsilano, dry | 12/12 | 12/12 | 0/0 → 0/0 | 0 → 0 | 22.99 → 23.18 |
| Kitsilano, fog | 12/12 | 12/12 | 0/0 → 0/0 | 0 → 0 | 17.28 → 17.09 |
| Kitsilano, rain | 12/12 | 12/12 | 0/0 → 0/0 | 0 → 0 | 19.35 → 19.56 |
| Kitsilano, snow | 12/12 | 12/12 | 0/0 → 0/0 | 0 → 0 | 14.48 → 14.89 |
| Mount Pleasant, dry | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 19.25 → 19.25 |
| Victoria, dry | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 18.25 → 15.35 |
| Toronto, dry | 2/2 | 2/2 | 0/0 → 0/0 | 4 → 4 | 18.55 → 19 |
| Montréal, dry | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 25.6 → 25.6 |
| Calgary, dry | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 19.5 → 19.5 |
| Ottawa, dry | 2/2 | 2/2 | 0/0 → 0/0 | 3 → 3 | 18.4 → 18.4 |
| Québec City, dry | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 28.25 → 28.25 |
| Halifax, dry | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 21.25 → 20.95 |
| Winnipeg, dry | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 36.65 → 36.65 |
| Edmonton, dry | 1/2 | 2/2 | 1/0 → 0/0 | 0 → 0 | 30.4 → 31.15 |
| Saskatoon, dry | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 29.85 → 29.85 |

In WebKit every suite passes before and after, 70 of 70 routes. In V8, 70 of 70 pass (before: 69):
Edmonton `s1-2` now passes. No suite in either engine, after the change, has a collision, a red
light, a stop sign run or a failure to yield. Most summaries changed a little, because traffic cars
turning right on red change where everyone is: mean speed by up to 0.7 km/h, a safety brake or two
more or fewer. The exception is Victoria `s1-1` in V8, 76 s slower (see below).

In separate V8 runs of the same suites, Rules reached a red light where its route turns right 20
times and turned right on red 3 times (Kitsilano dry, Mount Pleasant, Toronto). After the full
stop it waited for the green 9 times because it could not see far enough along the street to its
left (seven times in Kitsilano's fog, rain and snow, which rule it out, and twice in dry weather
where a building hides that street); at the other 8 it did not turn on red because something else
held it or the light turned green first.

### Failures

Before, Edmonton `s1-2` (V8 only) collided with `car_30` at 100.8 s. It was traced tick by tick.
The car was not hidden, as the earlier record supposed: it stood at its own line for the red, in
view and signalling a right turn into the street the car turned into. When the light turned green
it pulled away slowly; sensing ignored oncoming vehicles under 1 m/s and assumed a steady speed,
so the car judged the gap long enough and turned, and they met in that street. The car now waits
for it, and the route passes.

During this work, with right turns on red and the change above but before the pull-out fix,
Kitsilano dry `s1-8` (V8) collided with `car_p6` at 137.5 s: the car turned left in front of it as
it pulled out of a parking spot on the far side of the junction, facing it, its left indicator on
for the pull-out, which sensing took for an oncoming left turn. That is fixed, and the route
passes.

No failures remain. Two changes are worth knowing about:

- **Victoria `s1-1` (V8): 172.6 s → 248.5 s.** Before and after, the car stops 15 m short of a
  green light at the same spot, behind no one: the outline of `building:320` reaches into its lane,
  so every manoeuvre straight ahead predicts a collision with it, and the ±1 m sideways manoeuvres
  that would get around it are offered only when traffic or a parked car is in view. It waits until
  something comes into view: 42 s before, 121 s after, because traffic cars turning right on red
  changed when that happened. It is not caused by this change and is not fixed here.
- **Victoria `s1-2` (WebKit): closest gap 2.3 m → 0.1 m.** A parked car's door opened just ahead
  of the car at 5.5 m/s (229 s); Rules braked hard and stopped 0.1 m short of it, without contact.
  Doors open at random moments and the change shifted when the car got there.

### Repeat

As below for WebKit. For V8, start a server in one terminal and run the same suites from Node in
another:

```sh
PORT=8331 uv run server.py   # keeps running
```

```sh
node --experimental-default-type=module scripts/bench_node.mjs --map halifax --count 2
```

Add `--weather rain` (or `fog`, `snow`) to change the weather, `--only s1-1` to run only the listed
scenarios (comma-separated), and `--json out.json` to write the run's settings and full results.

Compare V8 runs only with V8 runs.

## Earlier record: 2026-10-22 (left turns)

This rerun covers left turns at a signal: the driven car now yields to oncoming traffic, waiting at
the line or inside the junction until the gap is long enough. The audit gains a failure to yield
for oncoming traffic: the car's front entering the path of an oncoming vehicle due at the
junction within 2 s, seen or not, judged against the lanes that vehicle is following. "Before" is
`b456c70` with only that audit added (`static/js/sim/world.js`, and the route and map helpers it
reads in `static/js/map/route.js` and `static/js/map/mapdata.js`), so both columns are judged by
the same audit and the difference between them is the driving change alone. Both ran on the same day in the same harness, in WebKit and in V8.

### Method

As on 2026-10-20: production `/bench`, Rules, suite seed 1, 40 traffic cars, lockstep, in WebKit
through `scripts/shot.swift` on macOS 27.0.1. Kitsilano ran 12 routes in dry, fog, rain and snow;
the other eleven maps ran two-route dry smoke suites. The same suites also ran in V8 (Node 22.23.4)
through `scripts/bench_node.mjs`. The WebKit Kitsilano dry run is
[`20261022-092538-rules.json`](../data/runs/20261022-092538-rules.json). The
[machine-readable record](validation/rebaseline-2026-10-22-rules.json) has every summary and
per-route result, before and after, in both engines. Night was not run; `/bench` still has no
time-of-day option.

### Results

WebKit. Passed / routes; collisions are total / at fault. No suite, before or after, ran a red
light or a stop sign.

| Map and conditions | Before | After | Arrived (after) | Collisions (before → after) | Failures to yield (before → after) | Deadlock overrides | Mean km/h |
|---|---:|---:|---:|---|---|---|---|
| Kitsilano, dry | 12/12 | 12/12 | 12/12 | 0/0 → 0/0 | 0 → 0 | 0 → 0 | 23.66 → 23.64 |
| Kitsilano, fog | 11/12 | 12/12 | 12/12 | 1/0 → 0/0 | 1 → 0 | 0 → 0 | 17.25 → 17.2 |
| Kitsilano, rain | 12/12 | 12/12 | 12/12 | 0/0 → 0/0 | 0 → 0 | 0 → 0 | 19.23 → 19.23 |
| Kitsilano, snow | 12/12 | 12/12 | 12/12 | 0/0 → 0/0 | 0 → 0 | 4 → 0 | 14.51 → 14.5 |
| Mount Pleasant, dry | 2/2 | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 0 → 0 | 19.25 → 19.25 |
| Victoria, dry | 2/2 | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 0 → 0 | 17.65 → 17.65 |
| Toronto, dry | 2/2 | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 4 → 4 | 18.25 → 18.25 |
| Montréal, dry | 2/2 | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 0 → 0 | 25.6 → 25.6 |
| Calgary, dry | 2/2 | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 0 → 0 | 19.5 → 19.5 |
| Ottawa, dry | 2/2 | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 3 → 3 | 18.4 → 18.4 |
| Québec City, dry | 2/2 | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 0 → 0 | 28.25 → 28.25 |
| Halifax, dry | 2/2 | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 0 → 0 | 20.95 → 20.95 |
| Winnipeg, dry | 2/2 | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 0 → 0 | 36.55 → 36.55 |
| Edmonton, dry | 2/2 | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 0 → 0 | 30.85 → 30.85 |
| Saskatoon, dry | 2/2 | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 0 → 0 | 29.85 → 29.85 |

In WebKit, Kitsilano passes 48 of 48 routes across the four weathers (before: 47) and the city
smoke suites 22 of 22, as before. In V8, Kitsilano passes 48 of 48 and the city smoke suites 21 of
22, before and after; Edmonton `s1-2` fails in both. Seven suite summaries changed in each engine,
the four Kitsilano suites and the Victoria, Calgary and Québec City smoke suites. Apart from the
fog route that now passes and the snow deadlocks, the changes are small: mean speed by at most
0.15 km/h, a safety brake more or fewer, and a few more decisions where the car checks a left
turn; the rest are identical. In V8 Kitsilano rain, the closest gap to another vehicle grew from
0.7 m to 2.1 m.

### Failures

Before, Kitsilano fog `s1-4` (WebKit only) turned left on a green while `car_34`, coming the
other way, turned right into the same street: a shared-fault contact at 174.3 s, which the new
audit also counts as a failure to yield. It now passes. In Kitsilano snow, the four deadlock
overrides are gone in both engines.

Remaining failure:

- **Edmonton `s1-2` (V8 only):** a shared-fault contact with `car_30` at 100.8 s, before and
  after; the audit does not count it as a failure to yield. The car turns left on a green with nothing coming
  in view and is moving through the junction at 5 to 6 m/s when `car_30`, an oncoming car turning
  right into the same street, comes into view. By then the car is 3 m from where it would wait, too
  late to stop short of the oncoming lane, so it carries on and both brake. Slowing for an oncoming
  approach the car cannot see would avoid it; it does not do that yet. WebKit passes this route.


## Earlier record: 2026-10-20

This rerun covers two fixes for the failures the 2026-10-19 record left. A traffic car pulling out
of a parking spot now checks for a gap again on every tick until it is actually moving, instead of
once before it starts. And within 10 m of the destination, a car stopped on its route and in the
route's lane has arrived when every manoeuvre along that lane that would get it closer hits a
parked car or static scenery.
"Before" is `1a8d7b5` from a `git archive`; "after" is the same commit with this change. Both ran
on the same day in the same harness, in WebKit and in V8, so the difference between them is this
change alone.

### Method

As on 2026-10-19: production `/bench`, Rules, suite seed 1, 40 traffic cars, lockstep, in WebKit
through `scripts/shot.swift` on macOS 27.0.1. Kitsilano ran 12 routes in dry, fog, rain and snow;
the other eleven maps ran two-route dry smoke suites. The same suites also ran in V8 (Node 22.23.2)
through `scripts/bench_node.mjs`. The WebKit Kitsilano dry run was saved as
`20261020-093450-rules.json` but never committed to `data/runs/`. The
[machine-readable record](validation/rebaseline-2026-10-20-rules.json) has every summary and
per-route result, before and after, in both engines. Night was not run; `/bench` still has no
time-of-day option.

The WebKit "before" column reproduces the 2026-10-19 "after" column exactly: the same passes,
collisions and mean speeds in every suite.

### Results

WebKit. Passed / routes; collisions are total / at fault. No suite, before or after, ran a red
light or a stop sign or failed to yield.

| Map and conditions | Before | After | Arrived (after) | Collisions (before → after) | Off-road s | Deadlock overrides | Mean km/h |
|---|---:|---:|---:|---|---|---|---|
| Kitsilano, dry | 12/12 | 12/12 | 12/12 | 0/0 → 0/0 | 0.2 → 0.2 | 0 → 0 | 23.08 → 23.66 |
| Kitsilano, fog | 12/12 | 11/12 | 12/12 | 0/0 → 1/0 | 0.4 → 0.4 | 0 → 0 | 16.77 → 17.25 |
| Kitsilano, rain | 10/12 | 12/12 | 12/12 | 2/1 → 0/0 | 0.2 → 0.2 | 4 → 0 | 18.63 → 19.23 |
| Kitsilano, snow | 12/12 | 12/12 | 12/12 | 0/0 → 0/0 | 0.3 → 0.3 | 4 → 4 | 14.61 → 14.51 |
| Mount Pleasant, dry | 2/2 | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 0 → 0 | 18.95 → 19.25 |
| Victoria, dry | 2/2 | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 0 → 0 | 17.65 → 17.65 |
| Toronto, dry | 2/2 | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 4 → 4 | 18.25 → 18.25 |
| Montréal, dry | 2/2 | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 0 → 0 | 25.6 → 25.6 |
| Calgary, dry | 1/2 | 2/2 | 2/2 | 1/0 → 0/0 | 0 → 0 | 4 → 0 | 16.95 → 19.5 |
| Ottawa, dry | 2/2 | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 3 → 3 | 18.4 → 18.4 |
| Québec City, dry | 2/2 | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 0 → 0 | 28.25 → 28.25 |
| Halifax, dry | 1/2 | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 0 → 0 | 14.9 → 20.95 |
| Winnipeg, dry | 2/2 | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 0 → 0 | 36.55 → 36.55 |
| Edmonton, dry | 2/2 | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 0 → 0 | 30.85 → 30.85 |
| Saskatoon, dry | 2/2 | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 0 → 0 | 29.85 → 29.85 |

In WebKit, Kitsilano passes 47 of 48 routes across the four weathers (before: 46), and the city
smoke suites pass 22 of 22 (before: 20). In V8, Kitsilano passes 48 of 48 (before: 47, with rain
`s1-2` failing) and the city smoke suites 21 of 22 (before: 19, with Calgary and Halifax `s1-1`
failing; Edmonton `s1-2` fails in both). Seven suite summaries changed in WebKit and six in V8, all
of them Kitsilano, Calgary, Halifax or (WebKit only) Mount Pleasant; the rest are identical.

### Failures

Before, three routes collided with a car pulling out of a parking spot: Kitsilano rain `s1-2`
(`car_p1`, ego at fault, 19.3 s), Kitsilano rain `s1-5` (`car_p2`, other fault, 131.5 s) and
Calgary `s1-1` (`car_p1`, other fault, 24.4 s). Rain `s1-2` and Calgary `s1-1` were traced tick by
tick in V8, which reproduces them: in both, the pulling-out car was parked about 1.2 m behind
another, which held it still as its leader. Its gap check passed while the ego was still more than
30 m back, but the car could not move, and its merge, timed in seconds rather than by distance,
ran out while it stood there. It moved off 3.4 and 3.6 s after the check, with the ego 9 to 11 m
behind at 10 to 12 m/s. All three routes now pass; the car waits at the curb with its
indicator on until the ego has gone by. Rain `s1-5` passes in V8 before and after, so it was not
traced, but it was a pull-out contact of the same kind.

Halifax `s1-1` stopped 7.7 m short of its destination on Chebucto Landing (7.8 m in WebKit), behind
`parked_672`, and timed out: every manoeuvre along the lane predicted contact with that car, and
the deadlock creep does not fire within 10 m of a destination. It now arrives there, and the
arrival event names the car (`blocked_by: parked_672`). In WebKit an eligible 1 m nudge to the left
would have got 5.4 m closer beside the parked car; Rules never chose it, and it does not count as a
way to a destination the car is standing on.

Remaining failures after the change:

- **Kitsilano fog `s1-4` (WebKit only):** a shared-fault contact with `car_34` at 174.3 s, ego at
  3.4 m/s. New; before, this route passed. The ego turns left on a green while `car_34`, coming the
  other way, turns right into the same street. Rules does not yield to oncoming traffic when it
  turns left at a signal: the junction's `cross_traffic_moving` counts only crossing traffic. The
  street was not changed; the pull-outs earlier in the drive now wait for the ego, which changes
  when it reaches this junction. Not fixed here.
- **Edmonton `s1-2` (V8 only):** a shared-fault contact with `car_30` at 100.8 s, before and after.
  WebKit passes this route. Not traced.

## Earlier record: 2026-10-19

This rerun re-baselines the seeded Rules suites after the street-furniture fix: two-way streets
with more lanes one way than the other get asphalt that matches their lanes (map pack v6, see
[maps](maps.md)), no post or trunk stands in a lane or on the asphalt, and the deadlock creep never
drives into static scenery. It also covers the lane-change PRs #20 and #21, which landed after the
2026-10-14 record without a benchmark run. "Before" is `b7f21ff` (pack v5) from a `git archive`;
"after" is the same commit with this change. Both ran in the same WebKit harness on the same day,
so the difference between them is this change alone.

### Method

As on 2026-10-14: production `/bench`, Rules, suite seed 1, 40 traffic cars, lockstep, in WebKit
through `scripts/shot.swift` on macOS 27.0.1. Kitsilano ran 12 routes in dry, fog, rain and snow;
the other eleven maps ran two-route dry smoke suites. The Kitsilano dry run was saved as
`20261019-195046-rules.json` but not committed; its summary and per-route results are in the
[machine-readable record](validation/rebaseline-2026-10-19-rules.json) has every summary and
per-route result, before and after. Night was not run; `/bench` still has no time-of-day option.

### Results

Passed / routes; collisions are total / at fault. No suite, before or after, ran a red light or a
stop sign or failed to yield.

| Map and conditions | Before | After | Arrived (after) | Collisions (before → after) | Off-road s | Deadlock overrides | Mean km/h |
|---|---:|---:|---:|---|---|---|---|
| Kitsilano, dry | 11/12 | 12/12 | 12/12 | 1/0 → 0/0 | 0.2 → 0.2 | 0 → 0 | 22.83 → 23.08 |
| Kitsilano, fog | 11/12 | 12/12 | 12/12 | 1/0 → 0/0 | 0.4 → 0.4 | 12 → 0 | 17.18 → 16.77 |
| Kitsilano, rain | 11/12 | 10/12 | 12/12 | 1/1 → 2/1 | 0.2 → 0.2 | 0 → 4 | 19.33 → 18.63 |
| Kitsilano, snow | 11/12 | 12/12 | 12/12 | 1/0 → 0/0 | 0.4 → 0.3 | 3 → 4 | 15.04 → 14.61 |
| Mount Pleasant, dry | 2/2 | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 0 → 0 | 19.6 → 18.95 |
| Victoria, dry | 1/2 | 2/2 | 2/2 | 2/1 → 0/0 | 13.5 → 0 | 276 → 0 | 9.5 → 17.65 |
| Toronto, dry | 1/2 | 2/2 | 2/2 | 2/1 → 0/0 | 0 → 0 | 330 → 4 | 10.35 → 18.25 |
| Montréal, dry | 2/2 | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 0 → 0 | 25.6 → 25.6 |
| Calgary, dry | 1/2 | 1/2 | 2/2 | 2/1 → 1/0 | 0 → 0 | 392 → 4 | 13.85 → 16.95 |
| Ottawa, dry | 1/2 | 2/2 | 2/2 | 1/1 → 0/0 | 0 → 0 | 869 → 3 | 12.85 → 18.4 |
| Québec City, dry | 1/2 | 2/2 | 2/2 | 1/1 → 0/0 | 0 → 0 | 999 → 0 | 17.3 → 28.25 |
| Halifax, dry | 1/2 | 1/2 | 1/2 | 1/1 → 0/0 | 1.9 → 0 | 7 → 0 | 19.2 → 14.9 |
| Winnipeg, dry | 2/2 | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 0 → 0 | 36.55 → 36.55 |
| Edmonton, dry | 2/2 | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 0 → 0 | 32.9 → 30.85 |
| Saskatoon, dry | 2/2 | 2/2 | 2/2 | 0/0 → 0/0 | 0 → 0 | 0 → 0 | 29.85 → 29.85 |

Kitsilano passes 46 of 48 routes across the four weathers (before: 44), and the city smoke suites
pass 20 of 22 (before: 16). The before column has the same pass counts as the 2026-10-14 record wherever both exist,
except that Kitsilano fog and snow each pass one more route; #20 and #21 changed driving in
between and were not separately benchmarked.

### Failures

Before, `s1-1` in Calgary, Ottawa, Québec City, Toronto and Victoria hit a lamp post, signal post
or street-sign post, at fault, then stayed blocked until the time limit while the deadlock creep
pushed into the post hundreds of times. Every one of those posts stood within 1 m of the route's
lane centre: four along streets with more lanes one way than the other, whose outer lane ran past
the curb (8 Street SW, Gladstone Avenue, Bloor Street West, Belleville Street), and Québec City's
far-side signal pole at `sig3`, placed by the narrower approach street's width inside the wider
street it continues into. All five now pass except Calgary's, which keeps its other-fault pull-out
contact (`car_p1`, 24.4 s, as on 2026-10-14). Victoria's 13.5 s off-road was the car driving in that
outer lane. Halifax `s1-2`, which failed before with an at-fault contact with `car_18`, passes.

Remaining failures after the change:

- **Kitsilano rain `s1-2`:** ego-fault contact with pull-out `car_p1` at 19.3 s, ego at 10.4 m/s.
  New in this run; before, this route passed.
- **Kitsilano rain `s1-5`:** other-fault contact with pull-out `car_p2` at 131.5 s. Also new.
  Before, rain's one failure was `s1-4` (ego-fault contact with `car_p3`), which now passes.
- **Calgary `s1-1`:** the other-fault pull-out contact above.
- **Halifax `s1-1`:** times out 7.7 m short of the destination on Chebucto Landing, stopped beside
  a car that has just parked in the curb bay there: every forward manoeuvre predicts contact with
  it, and the deadlock creep deliberately does not fire within 10 m of a destination. New; before,
  this route passed. Chebucto Landing itself was not changed by the migration (its lanes were
  symmetric), so this most likely comes from different timing earlier in the drive (21 of Halifax's
  signal lines moved), which put a parking car there. This was not traced further. V8 (Node,
  `scripts/bench_node.mjs`) reproduces it.

The route-level changes in Kitsilano rain and Halifax are on streets the fix did not touch. The
closed-loop simulation is sensitive to small differences: moving stop lines and roadside objects
changes when the car reaches each junction and which traffic it meets there.

## Earlier record: 2026-10-14

This rerun re-baselines the seeded Rules suites on commit `62fe050`. No simulation, brain or
rendering code changed. Since the 2026-09-30 record, `static/js/sim` and `static/js/brain` changed
in PRs #9–#12: an agent registry, reroute epoch handling, challenge hooks and comment cleanup.
Rain and snow had not been run as full suites since the realism work. This is their first record.

### Method

Production `/bench`, Rules, suite seed 1, 40 traffic cars, lockstep. Kitsilano ran 12 routes in
dry, fog, rain and snow. The other bundled maps ran two-route dry smoke suites. Halifax, Winnipeg,
Edmonton and Saskatoon were added after this baseline; their smoke results are in
[world validation](world-validation.md#new-cities--2026-10-14).

Each suite ran in WebKit through `scripts/shot.swift` on macOS 27.0.1. The script calls
`window.__bench.run(...)` on `/bench?map=<preset>`, and the page saves its own result through
`/api/bench/save`. The Kitsilano dry run is committed as
[`20261014-091959-rules.json`](../data/runs/20261014-091959-rules.json). The two older runs in
`data/runs/` remain. [Machine-readable record](validation/rebaseline-2026-10-rules.json) has the
commit, summaries, per-route results and the checks below.

Night was not run. `/bench` has no time-of-day option. Its world never calls
`visibility.setNight`, so every bench drive uses daylight sensing. The 2026-09-30 suites had
the same limitation.

### Results

"Before" is the 2026-09-30 record in [world-validation.md](world-validation.md). The counts are
collisions / at-fault and red / stop / yield. Off-road and safety brakes are suite totals.

| Map and conditions | Before | Now | Arrived | Collisions | Red / stop / yield | Off-road s | Safety brakes | Deadlock overrides | Mean km/h (before → now) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| Kitsilano, dry | 10/12 | 11/12 | 12/12 | 1 / 0 | 0 / 0 / 0 | 0.2 | 10 | 0 | 22.55 → 22.83 |
| Kitsilano, fog | 10/12 | 10/12 | 12/12 | 1 / 0 | 0 / 0 / 0 | 1.4 | 8 | 12 | 17.06 → 17.18 |
| Kitsilano, rain | not run | 11/12 | 12/12 | 1 / 1 | 0 / 0 / 0 | 0.2 | 8 | 0 | — → 19.21 |
| Kitsilano, snow | not run | 10/12 | 12/12 | 2 / 0 | 0 / 0 / 0 | 0.4 | 5 | 7 | — → 15.01 |
| Mount Pleasant, dry | 2/2 | 2/2 | 2/2 | 0 / 0 | 0 / 0 / 0 | 0 | 1 | 0 | 19.3 → 19.6 |
| Calgary, dry | 1/2 | 1/2 | 1/2 | 2 / 1 | 0 / 0 / 0 | 0 | 1 | 392 | 16.4 → 13.85 |
| Ottawa, dry | 2/2 | 1/2 | 1/2 | 1 / 1 | 0 / 0 / 0 | 0 | 1 | 867 | 18.4 → 12.85 |
| Québec City, dry | 2/2 | 1/2 | 1/2 | 1 / 1 | 0 / 0 / 0 | 0 | 0 | 1003 | 28.25 → 17.3 |
| Victoria, dry | not run | 1/2 | 1/2 | 2 / 1 | 0 / 0 / 0 | 13.5 | 0 | 276 | — → 9.5 |
| Toronto, dry | not run | 1/2 | 1/2 | 2 / 1 | 0 / 0 / 0 | 0 | 0 | 330 | — → 10.35 |
| Montréal, dry | not run | 2/2 | 2/2 | 0 / 0 | 0 / 0 / 0 | 0 | 1 | 0 | — → 25.6 |

All results in this table come from WebKit; under V8 the same code scores Kitsilano dry 10/12
(see below). All Kitsilano routes arrived, and Kitsilano had no red-light, stop or yield
violations in any weather.

Deadlock overrides count the times ego had been stuck for 12 s and the brain forced a 2 m/s
creep along its lane (`brain.js`). They are not failures in themselves. In Kitsilano fog all 12 were on `s1-3`, which arrived but failed for its
contact. In snow, 3 were on `s1-1`, which passed, and 4 on `s1-6`, which arrived but failed for
its collision. The 2026-09-30 fog suite also recorded 12. The large counts in the other cities
come from the blocked `s1-1` routes described below. Before this run, Calgary had 0.6 s off-road and every new-map smoke route arrived.

### Failures

The benchmark fails every collision, whatever its fault attribution. Fault is the simulator's
approximate judgement.

- **Kitsilano dry:** `s1-6` hit crossing traffic (`car_9`, shared fault, 62.8 s). `s1-7`
  now passes; on 2026-09-30, other-fault oncoming traffic hit it while stopped.
- **Kitsilano fog:** these failures are unchanged. `s1-3` had a pull-out contact (`car_p2`,
  other fault, 50.5 s). `s1-9` had 1.4 s off-road.
- **Kitsilano rain:** `s1-4` had an ego-fault contact with `car_23` at 118.0 s. Ego was at
  4.1 m/s, the other car at 6.8 m/s, with a 23° heading difference. This is the only at-fault
  car collision in these suites.
- **Kitsilano snow:** `s1-6` was hit by `car_27` (other fault, 141.6 s). `s1-10` had a contact
  with oncoming `car_5` (shared fault, 185.3 s).
- **Calgary, Ottawa, Québec City, Victoria and Toronto, route `s1-1`:** ego hit street furniture
  at 0.9–7.5 m/s, with ego at fault. The objects were a lamp post in Calgary, Ottawa and Toronto,
  a signal post in Québec City and a street-sign post in Victoria. Ego then stayed blocked until
  the time limit and reported repeated deadlocks. Calgary also kept its earlier other-fault
  pull-out contact (`car_p1`, 24.4 s). Victoria had 13.5 s off-road. Victoria and Toronto
  each counted a second collision outside the first 50 events the runner keeps, so its details
  are not recorded. In each city, `s1-2` passed
  and matched the 2026-09-30 timing where a record exists.

### Why the numbers moved

In the suites retested, code changes are not the cause. All eight dry suites ran again from a
`git archive` of `bbc9012`, the commit behind the 2026-09-30 record, in the same WebKit harness.
Every summary and per-route result matched `62fe050` exactly, except wall-clock time. Fog, rain
and snow were not rerun on the old code, so this shows only that the dry results did not move.

Within one engine, the runs are deterministic. A second Kitsilano dry run matched the first
exactly. The old-code runs also matched despite running alongside other suites on a different
server.

The JavaScript engine does change the results. The same `62fe050` code ran Kitsilano dry under
Node 22.23.2 (V8) with the production suite and runner modules. It reproduced the 2026-09-30 result:
10/12, with `s1-6` and `s1-7` failing and 2 collisions, 0 at fault. Eleven of 12 route
times matched the old record exactly. WebKit matched V8 on routes 1–3, then diverged from
route 4. The likeliest explanation is last-bit differences in `Math` functions between engines.
The closed-loop simulation amplifies them. This was not traced to a specific call. V8 route
`s1-8` (154.3 s) also differs from the old record (159.2 s), so that record probably came from
another V8 build, such as a browser.

The street-furniture failures on the new maps therefore exist at `bbc9012` in WebKit. Scenery
collisions entered in the same commit (#8), and the vehicle and scenery validation reran only
Kitsilano. Whether these routes also fail under V8 was not checked. The planner does not avoid
these posts, and the cause is still unknown. This record reports it and does not fix it.

Compare runs only when they use the same browser engine. A difference between Chrome and Safari
does not show a behaviour change. These small seeded suites do not establish driver safety in
general.

### Repeat

```sh
PORT=8331 uv run server.py
```

Open `/bench?map=kitsilano` and run the 12-route suite from the page or the console, changing
`weather` to `fog`, `rain` or `snow` for the other Kitsilano rows:

```js
await window.__bench.run({ brain: "rules", count: 12, npcs: 40, seed: 1, mode: "lockstep", weather: "dry" })
```

The city smoke suites use two routes. Open another preset such as `/bench?map=calgary` and run:

```js
await window.__bench.run({ brain: "rules", count: 2, npcs: 40, seed: 1, mode: "lockstep", weather: "dry" })
```

Headless runs pass the same call as the `pre_js` argument with a long timeout:

```sh
swift scripts/shot.swift "http://127.0.0.1:8331/bench?map=kitsilano" out.png 1 "" \
  "return (await window.__bench.run({ count: 12, weather: 'dry' })).summary" 3 3000
```

Results save to `data/runs/`. Choose this baseline under **compare with** on `/bench`.
