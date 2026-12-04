# Drive lab

The welcome screen offers a scenic manual drive, a challenge picker, and a free Rules drive.
The world pauses while the welcome screen is open. You can return through **Drive lab** in
the trip card (under **More**). The default HUD emphasizes the road, navigation and instruments;
**Telemetry** opens the insights drawer on its pilot decision tab. **Settings** and keyboard help
stay accessible.

## Sixty authored challenges

Each challenge is a module of its own, `static/js/lab/challenges/<id>.js`: its definition
(`challenge`), the drive it sets up (`scenario`), what it places in the world (`install`) and what it
does as the drive goes on (`step`, by default `stepAuthored`: set the hazard off once the car comes
near). What several share (the chain-of-lanes route builder `laneScenario`, the base `world.challenge`
state, oncoming, all-way and through traffic, the two amber and two following lessons) is in
`lab/challenges/shared/`. `lab/challenges.js` is the ordered registry: it imports every module, lists
them in the lab's order and exports `CHALLENGES`, `challengeById`, `challengeScenario`,
`installChallenge`, `stepChallenge` and `challengeConfig`. Adding a challenge means writing its module,
importing it there and adding it to `MODULES` where it belongs in the order.

| Challenge | City | Situation |
|---|---|---|
| Fresh green | Edmonton, 106 Street NW | Red-light runners on (`redRunners`). Your light turns green at Whyte Avenue NW as a car that cannot stop runs its red across your way. Entering ahead of it (`fresh_green_conflicts`) fails the drive |
| Into the sun | Calgary, 17 Avenue SW | Westbound into a low October sun at 18:15: a red light and someone crossing mid-block, seen late in the glare. `glare_speeding_seconds` fails above 1 s |
| Reverse lights | Calgary, Beltline | Hidden hazards and driveway reversers on (`driveways`, sim/driveway-reversers.js). 13 Avenue SW (one lane each way, 40 km/h), both kerbs lined with parked cars. A car in a driveway on the right, already across the sidewalk, backs out once the car's front is 70 m away; the parked cars hide each from the other, and it comes into the lane with the car about 30 m off. Squeezing past it or not stopping for it (`reversing_conflicts`) fails the drive. Rules and the cautious agent stop about 9 m back, wait for it to drive off and follow it |
| Pothole season | Montréal, Rue Saint-Denis | Spring potholes on (`potholes`, sim/potholes.js), in the rain. On the block from Avenue Duluth Est toward Rue Rachel Est (one lane each way, 40 km/h), four water-filled potholes in the car's lane: two in the wheel paths to ease round inside the lane, one wide one across the middle to slow to about 15 km/h for, and one between the wheels. A wheel into one faster than its safe speed plus 5 km/h (`pothole_hits`) fails the drive |
| Chasing the ball | Vancouver, West 7th Avenue | Hidden hazards and balls on (`balls`, sim/ball-chase.js). A residential street (one lane each way, 50 km/h) lined with parked cars. A ball rolls out in plain view from a gap between them on the right once the car's front is 28 m away; 1.2 s later a child runs out after it from behind the parked cars. Passing the gap faster than the car could stop from (`ball_warnings_ignored`) fails the drive. Rules and the cautious agent slow as the ball rolls out, give the child room, and go on once they are back at the kerb; a driver who keeps to 50 km/h hits the child |
| Goose crossing | Ottawa, the Glebe | Canada geese on (`geese`, sim/geese.js). Clemow Avenue (one lane each way, 40 km/h) between Central Park and Patterson's Creek Park, from the parks layer. Eight geese (three adults, five goslings) on the grass on the left set off across once the car's front is 75 m away, the lead already at the kerb; the adult in the middle stops in the car's lane for 8 s. Driving on within 2 m of a goose on the road, or hitting one (`wildlife_conflicts`), fails the drive. Rules and the cautious agent stop 4–7 m short of the file and wait about 40 s for the last goose |
| Bridges freeze first | Saskatoon, Traffic Bridge | Black ice on (`ice`, sim/black-ice.js), at dawn after a frosty night. Northbound over the South Saskatchewan River (one lane each way, 50 km/h): the deck has iced over for 87 m, ending just short of its north end, where traffic queues for the roundabout. Going onto the ice more than 10 km/h over its safe speed (about 28 km/h), or braking, accelerating or skidding on it (`ice_overspeed`), fails the drive. Rules and the cautious agent keep to 40 km/h on the bridge, slow before the ice and cross it steadily |
| Brakes ahead | Vancouver, West 6th Avenue | Rain, a moving start and a lead car that brakes hard, pauses, then resumes. Leave room to slow safely |
| Make room | Vancouver, West 4th Avenue | An adjacent car merges into the following gap, then accelerates with traffic. Ease off and rebuild room |
| Room to stop | Vancouver, West 4th Avenue | Amber-light decisions on (`amberLights`, `amber-stop`, seed 44042). Starts moving at 36 km/h, 65 m short of the Maple Street signal, one second before amber: brake smoothly before the line and wait for green (`amber_lights_run` fails on ignoring a safe stop or accelerating to beat it) |
| Keep going safely | Vancouver, West 4th Avenue | Amber-light decisions on (`amberLights`, `amber-clear`, seed 45042). Starts moving at 36 km/h, 23 m short of the same Maple Street signal, one second before amber: too close to stop safely, so clear the junction cautiously without speeding up |
| Find your gap | Halifax, Cunard Street | North Park roundabout (`roundabout-gap`, seed 42042). Three cars circulate through the single-lane ring as you approach on Cunard Street; wait outside the ring until there is a safe gap, then circulate counter-clockwise and take the third exit onto North Park Street |
| Wait for green | Toronto, Harbord Street | Red-turn signs on (`redTurnSigns`, `wait-for-green`, seed 43042). Turning right onto Spadina Avenue at mapped OSM relation 3726713 with an empty cross street: obey the no-turn-on-red sign and wait for green (`red_lights_run` fails on turning during red) |
| Road closed | Halifax, Spring Garden Road | Road closures on (`roadClosures`, sim/road-closures.js). The block between Queen Street and Birmingham Street is closed for a street festival, and the route still runs down it. The car learns of it only on seeing the barricades, then re-plans; driving past a barricade (`closure_entries`) fails the drive |
| Dip your lights | Saskatoon, 13th Street East | Night with a streetlight outage: high on the empty stretch, dip for the approaching car and slower leader; `glare_seconds` fails above 0.8 s |
| The door zone | Vancouver, Kitsilano | A cyclist and a parked car's opening street-side door |
| Into the unknown | Victoria, Old Town | A signal-controlled junction with 28 m fog visibility |
| Rain check | Montréal, Le Plateau | A scripted crossing on a wet street after dark |
| Winter composure | Toronto, The Annex | A stop-controlled block with reduced snow grip |
| Joining the flow | Vancouver, Kitsilano | A parked car indicates, accepts a gap and merges using the normal NPC controller |
| Around the corner | Vancouver, Kitsilano | A scripted pedestrian crossing with a sight line obstructed by a mapped building |
| The unprotected left | Ottawa, Centretown | A left turn on a green; two oncoming cars 20 m apart, going straight through, reach the junction as the car does |
| Left on red | Calgary, Beltline | Stop fully on 14 Avenue SW, then turn left on red onto one-way 5 Street SW once pedestrians and two cars from the right are clear |
| Right on red | Calgary, Beltline | A right turn at a red light; two cars 20 m apart come from the left on their green and go straight on into the street the car turns into |
| Four-way stop | Toronto, The Annex | Straight on through an all-way stop; a hesitant driver from the right stops first, a second car queues behind it, and an oncoming car turns left |
| The blind corner | Vancouver, Mount Pleasant | Straight on through a two-way stop where a corner building hides the through road from the line; once the car has stopped, a car on the through road comes from the right, out of sight, and another from the left |
| The right hook | Vancouver, Kitsilano | A right turn off a bikeway, from a street with the right of way; a cyclist 15 m ahead rides the empty parking lane at 5.5 m/s, straight on past the corner, so it is on the car's right as the car slows to turn |
| Lights and sirens | Edmonton, Old Strathcona | Straight on along a two-way street with a parking lane, toward a junction without a sign; once the car is 45 m from it, an ambulance sets off 75 m behind it with its siren on, so the car must pull over and stop short of the junction |
| Pulling out | Vancouver, Kitsilano | Straight on along West 4th Avenue, in the curb lane, 100 m behind a bus standing at its stop with its doors open; once the car is 45 m from the bus, it shuts its doors and signals to pull out, and the car must let it go first (BC MVA s. 169.1) |
| The multiple threat | Vancouver, Kitsilano | Straight on along West Broadway in the lane beside the curb lane, 110 m before a marked crosswalk; a car stands at the crosswalk in the curb lane, hiding a person on it in front of it. Once the car is 45 m from the crosswalk they walk on across, out into its lane. The car must not pass the stopped car (BC MVA s. 179(3)): it stops beside it, looks, and gives way |
| Flashing reds | Vancouver, Kitsilano | Straight on along West 2nd Avenue, a two-way street with one lane each way; a school bus coming the other way stands 110 m ahead with its red lights flashing and its stop arm out. Once the car is 45 m from it, a child who has just got off walks forward past its front and crosses in front of it, into the car's lane. Traffic both ways must stop for it (BC MVA s. 149): the car stops 10 m short of the bus's front and waits until the child is across and the reds go off |
| School zone | Vancouver, Kitsilano | 9:00 on West 11th Avenue past Lord Tennyson Elementary: a 50 km/h street whose block is a school zone, in effect at 30 km/h (BC MVA s. 147). The car starts 4 m into the zone; 85 m on, a child waits at the curb between two parked cars, and once the car's front is 15 m from them they run straight across the street, without looking. At 30 km/h the car stops for them; at the street's 50 it cannot |
| Move over | Winnipeg, Exchange District | A tow truck stands at the curb on Princess Street (three lanes one way, 50 km/h) with its amber lights flashing, the car it is about to tow parked behind it and its operator between the two. The car starts in the curb lane, the one next to it, its front 76 m behind the truck. Once the car's front is 16 m from the operator they step out into the curb lane without looking, stand there 3 s and step back. Moving over (BC MVA Regulations s. 47.02) the car is a lane clear of them; staying in the curb lane at 40 km/h it can stop for them, at the street's 50 it cannot |
| Behind the doors | Toronto, The Annex | A 511 streetcar stands at its stop at Harbord on Bathurst Street (northbound) (two lanes each way, 40 km/h) in the inner lane, where its track is laid, with its doors open. The car starts in the curb lane beside it, 75 m behind it. A rider waits at the curb abreast of its rear doors; once the car's front is 10 m from them they walk out across the car's lane to the doors without looking, and get on. The car must stop at least 2 m behind the rear doors and wait while they are open (Ontario HTA s. 166) |
| Clear the tracks | Edmonton, Old Strathcona | 106 Street (southbound, one lane each way, 40 km/h) crosses the High Level Bridge Streetcar's track 57 m past 87 Avenue, with crossbucks alone. Past it, a car waits at 86 Avenue to turn left, its indicator on, with two more queued behind it, the last 2.5 m past the train's envelope: no room for the car past the tracks. The car comes down from 87 Avenue. Once its front is 30 m from the crossing, a heritage streetcar standing 100 m along the track, out of sight, sets off toward it ringing its gong; 4 s after it has passed by (or 30 s after it set off), the queue moves off. The car must wait short of the tracks for room, never stop on them, and stop at least 5 m back from the nearest rail while the streetcar comes (Alberta AR 304/2002 s. 42) |
| Keep the box clear | Montréal, Le Plateau | Avenue du Mont-Royal Est (eastbound, one lane each way, 30 km/h) meets Rue Saint-Denis (two lanes each way) at a signal. Past it, a car waits at Rue Rivard to turn left, its indicator on, with eight more queued behind it, the last 2.5 m past the far side of Saint-Denis: no room for the car beyond the junction. The car starts 60 m before the line; its light is green from 2.7 s to 21.4 s. 6 s after it turns red, the queue moves off, and the light is green again from 62.7 s. The car must wait at the line through the green, not enter the junction (Québec's Highway Safety Code) |
| Not your arrow | Winnipeg, Exchange District | Isabel Street (northbound, two lanes each way, 50 km/h) meets William Avenue at a signal whose advance shows as a green left arrow. The car starts in the right lane 95 m before the line, going straight on; its light is red. Two cars wait at the line in the left lane to turn left, and a third comes up behind them. At 25 s the left arrow comes on for 8 s, then 3 s of yellow arrow and 1 s of red, and they turn; the car's own light is green from 37 s. The car must wait for it: a green arrow lets traffic go only the way it points, so going straight on it is going on a red |
| Follow the flagger | Ottawa, Centretown | A road crew has closed the westbound lane of Queen Street (one lane each way, 40 km/h) for 24 m, with cones angled across it for 12 m before the work, leaving the eastbound lane for both directions in turn; a flagger stands on the sidewalk at each end of the zone, 100 m apart. The car starts from a standstill 65 m short of its stop line, where the flagger shows it STOP. Once the car is 45 m from the line, three cars set off from the far end, 12 m apart, through the one lane. Once the last of them is past its own line the flaggers turn both paddles to STOP until the one lane is clear, then SLOW for the car, at about 27 s. The car must wait at the line until then, and then go round the work through the other lane at 30 km/h; a driver who goes round on STOP meets the oncoming cars in the one lane |
| After midnight | Halifax | Morris Street at Barrington Street, 01:00: stop at flashing red, then cross only when the amber main street is clear |
| Lights out | Halifax, Downtown | A storm has cut the power to the signal where Barrington Street (northbound, one lane each way, 50 km/h) meets Morris Street, and its lights are dark for the whole drive (sim/outage.js), so the junction is an all-way stop. The car starts 70 m before the line. Once its front is 45 m from it, three cars set off: on Morris Street from the right, a hesitant driver 22 m from its line (it waits 3 s once it may go) and a second car 10 m behind it, both going straight on, and on Barrington Street opposite a car 55 m out that turns left. The first from the right and the oncoming car stop at their lines before the car does, and go first; the second from the right, which stops after it, waits for it. The car must stop at the line and go in turn: a driver who carries on as if its light were green misses the stop |
| Round the van | Toronto, The Annex | A delivery van is double-parked in the northbound lane of Brunswick Avenue (one lane each way, 30 km/h), beside four cars parked at the curb, its hazards flashing (sim/double-parked.js). The car starts from a standstill, its front 62 m short of the van. Once its front is 40 m from it, two cars, 14 m apart, come down the oncoming lane at the street's limit, the first from 70 m past the van's front: out of the car's sight at first, and in the way round just as it gets to the van. Going round straight away, the car would meet them there. Waiting a car length back (7 m) until both are by, it goes round at 20 km/h and arrives 45 m past the van, on the same block |
| Squeeze in | Vancouver, Kitsilano | One space is left at the right kerb of West 10th Avenue (one lane each way, 30 km/h), 6.8 m bumper to bumper; the rest of the block is lined with parked cars, 1.6 m apart, wherever one may park (sim/parallel-park.js). The car starts from a standstill, its front 90 m short of the space, and the route ends 25 m past it, so the space is the one near the destination; the drive parks there (`park`). A car waits 22 m behind the car; once the car's front is 45 m from the space it sets off at the street's limit, and comes up behind as the car slows, signals and stops alongside the car in front of the space. It keeps back the room the car reverses into until the car is in, then goes by. A pass needs the car parked within 30 cm of the kerb (`not parked` is a failure). Rules and the cautious agent pull up, wait for nothing (the car behind has stopped back), reverse in in three legs and park within 20 cm of the kerb |
| Between the cars | Vancouver, Kitsilano | Hidden hazards on (`hidden`, sim/hidden-hazards.js). A straight block of Stephens Street (one lane each way, 50 km/h, residential, no school or playground zone) has its right kerb lined with cars 1.6 m apart, wherever one may park, from 55 m before a child's line to 25 m past it; the child stands hidden between the two either side of it, 0.6 m in from their traffic side. The car starts from a standstill, its front 110 m short of the child's line, and the route ends 30 m past it. Once the car's front is 15 m from the line, the child steps out and walks across the street at 1.5 m/s without looking. Rules and the cautious agent keep to the blind-spot speed (32 km/h) beside the parked cars, see the child as they come out, at about 14 m, and stop short; at the street's 50, as Rules drives it without hidden hazards, the car cannot stop and hits them. |
| Blind left | Vancouver, Kitsilano | Hidden hazards on (`hidden`, sim/hidden-traffic.js). West 4th Avenue (two lanes each way, 50 km/h) at a signal where the car turns left on a plain green, opposite an approach with two lanes and a left turn of its own. A delivery van waits in the junction to turn left from that approach's leftmost lane, its front 5 m short of the centre, its indicator on. The car starts 70 m before its line. Once its front is 45 m from it, a car sets off 75 m before the opposite line in the lane beside the van at 45 km/h, going straight through: beyond what the car can see at first, then hidden behind the van. A second after it is 10 m past the junction's centre (or 30 s after it set off), the van turns. Rules and the cautious agent wait at the near edge of the cross street until they can see along the hidden lane, see the car as it comes out from behind the van, at about 28 m, and turn once the van has gone. Without hidden hazards the car sees it through the van and waits for it as for any oncoming car |
| Behind the plow | Winnipeg, Exchange District | Snow. William Avenue (two lanes each way, 50 km/h, straight for 500 m to a signal). A snow plow (sim/snow-plow.js) clears the left lane at 18 km/h, its blue and amber lamps flashing, its rear 20 m ahead of the car's front as the car starts from a standstill in the curb lane, 15 m along the street; the curb lane is empty to the destination, 330 m on and at least 60 m short of the signal, and the plow carries straight on. Passing the plow on the right (`passed plow on the right`) is a failure. Rules and the cautious agent stay 30 m behind it in the curb lane all the way (in falling snow the car may not pass it at all). With the same truck not known to be a plow, Rules draws level with it on its right 12 s in |
| Take turns | Calgary, Beltline | 14 Avenue SW (one-way, two lanes, 50 km/h). A road crew has closed the right lane (sim/lane-closure.js), its merge point 54.5 m along the block; seven cars stand queued in the left lane back from it, 7.5 m apart, and two wait at it in the right lane, 8 m apart. The car starts from a standstill in the right lane, its front 30 m short of the merge point, and the route ends 12 m short of the block's signal. One from each lane in turn, the order through the merge point is the first car in the left lane, the first in the right, the second in the left, the second in the right, the third in the left and then the car. Merging out of turn (`merged out of turn`) is a failure. Rules and the cautious agent wait at the merge point while the third car in the left lane goes, then merge |
| Give them room | Vancouver, Kitsilano | Passing cyclists on (`passCyclists`, sim/cyclist-pass.js). The West 10th Avenue bikeway (two-way, one lane each way, 30 km/h, parking both sides), westbound from Vine Street to Balsam Street, 172 m; both kerbs are lined with cars 1.6 m apart wherever one may park, so the cyclist rides out in the lane. The car starts from a standstill, its front 20 m along the block; a cyclist rides 14 m ahead of it at 15 km/h, straight on; and two cars, 12 m apart, come down the oncoming lane at the street's limit, the first 50 m ahead of the car, in sight from the start. The route ends 80 m along the next block. Passing the cyclist closer than the minimum passing distance (`passed a cyclist too close`), or into the oncoming cars (`failed to yield`), is a failure. Rules and the cautious agent stay behind the cyclist for about 6 s, until both oncoming cars are by, then start round it 7 s in through the oncoming lane, 1.25 m clear of it at closest, and are back in their lane ahead of it by 14.5 s. Without passing cyclists the car trails it along the block |
| Over the humps | Ottawa, Centretown | Traffic calming on (`calming`, sim/traffic-calming.js). Gloucester Street (one-way, one lane, 50 km/h, outside any school or playground zone): the car starts from a standstill 4 m along the block from Bank Street, with a clear run to a speed hump 85 m along it; it carries straight on over Kent Street to the next block and its own hump, 86 m along, and the route ends 50 m past that. Taking a hump with the front axle more than 10 km/h over its 30 km/h (`took a speed hump too fast`) is a failure. Rules and the cautious agent cross both at about 30 km/h; with calming off the car takes them at 50. |
| All walk | Victoria, Old Town | Scramble crossings on (`scrambles`, sim/signals.js). The signal at Government Street, Wharf Street and Humboldt Street, by the Empress, which OSM marks as a scramble crossing: its cycle ends with a 10 s all-walk and an 18 s flashing hand, every approach red. The car starts on Wharf Street 75 m short of the line, to turn right onto Government Street, and its light turns red as it arrives (at about 12 s), staying red through the all-walk (36 to 64 s). Two people stand at the corner opposite the one the car turns round, and on the walk cross diagonally to it, one at 1.3 m/s and one at 0.45 m/s, still crossing as the car's light turns green. Turning right on red (`red light`) is a failure. Rules and the cautious agent wait at the line, then let the slow walker reach the kerb before they turn; with the scramble off Rules turns right on red at once. |
| Collection day | Vancouver, Kitsilano | Garbage trucks (sim/collection-truck.js). West 5th Avenue (two-way, one lane each way, parking both sides): a garbage truck stands at a stop in the car's lane, cars parked at the kerb beside and behind it, and the car starts from a standstill 60 m short of its rear. Once the car's front is 38 m from the truck, one of its crew goes to the bins at the right kerb and one crosses behind it to the far kerb (once nothing moving would reach them within 4 s) and back, as two cars, 16 m apart, come down the oncoming lane at the street's limit, the first 75 m past the truck's front. The truck stays until the car is past it; the route ends 45 m past it. Passing a worker closer than 1.5 m (`passed a garbage crew worker too close`) and going round into an oncoming car (`failed to yield`) are failures. Rules and the cautious agent wait 10 m back until the worker is back and the cars are by, then go round at 20 km/h. |
| Stop for the guard | Montréal, morning | Rue Berri beside École Louis-Hippolyte-Lafontaine, 9:00. Guards on (`guards`): the car starts 95 m before a marked school-zone crosswalk. At 50 m the guard looks for a safe gap, raises the STOP paddle and walks three children across, then returns to the curb. Stop short and wait until the guard and every child are off the entire roadway. Passing the raised sign once a stop was possible (`guard_violations`) fails the drive. Route ends 50 m past the crosswalk. |
| Wait for the far curb | Ottawa, Centretown | Ontario PXO on Metcalfe Street (OSM node 2317854682). A slow walker crosses from the far/left sidewalk of this one-way street. The inner lane clears early; stay stopped until the person reaches the far curb across the whole roadway. Leaving early (`pxo_early_goes`) fails the drive. |
| Buses only | Vancouver, Mount Pleasant | Main Street at 8:00, bus lanes on (`busLanes`): the curb lane is bus-only from 7:00 to 9:30 on weekdays. The car keeps out of it, then moves into it in the last 50 m before the right turn onto East 4th Avenue. Driving more than 1 m in it outside that approach (`bus_lane_driving`) fails the drive. |
| No left turn | Toronto, Bathurst Street | Turn restrictions on (`restrictions`). OSM relation 124176 prohibits the shortest route’s left turn; navigation takes a legal detour. `illegal_turns` fails the drive once a restriction has applied. |
| Both ways | Montréal, Le Plateau | Contraflow cyclists on (`contraflow`, sim/contraflow.js). The car starts from a standstill on Rue Drolet (one-way), its front 45 m short of Rue Villeneuve Est, to turn right into it: one-way for cars, with a painted contraflow lane, at a junction without a sign. A cyclist rides out of Villeneuve toward the junction in that lane at 16 km/h, 65 m from it, from the car's right; it is hidden behind the corner building until the car is close. The street is too narrow to meet it with the minimum passing distance. The route ends 40 m along the next block of Villeneuve, past Avenue Henri-Julien. Cutting the cyclist off (`failed to yield`) or meeting it closer than the minimum passing distance (`contraflow_conflicts`) fails the drive. Rules and the cautious agent stop short of the junction about 8 s in, wait about 5 s while the cyclist comes out, then turn in; a car that does not see it runs into it. |
| On your bumper | Winnipeg, William Avenue | Tailgaters on (`tailgaters`, sim/tailgaters.js). Two lanes each way, 50 km/h, straight for half a kilometre. A driver in a hurry closes up half a second behind you in the left lane and stays there; the right lane is empty, and the light ahead at Isabel Street turns amber. Move right and let them by, or brake early and gently; braking hard with them close behind (`brake_checks`) fails the drive |
| One car at a time | Montréal, Avenue Laval | Snowbanks on (`snowbanks`, sim/snowbanks.js), in falling snow. The banks have pushed the parked cars out from both kerbs of a 60 m stretch: room for one moving car at a time, and a car coming the other way is already in it. Wait at your end until it is through (`snowbank_conflicts` fails the drive otherwise), keep to the middle, then creep up to the corner at Rue Marie-Anne Est, where someone hidden behind the high pile steps off to cross |
| Don't splash | Vancouver, Main Street | Puddles on (`puddles`, sim/puddles.js), in the rain. You're in the kerb lane of Mount Pleasant's Main Street, where the gutter has flooded: three people wait at the bus stop beside one puddle (ease left in your lane and your wheels miss it), someone walks up the sidewalk beside a deeper one that fills most of the lane (slow right down, to about 12 km/h), and a last one has nobody near (just water). Splashing anyone (`pedestrians_splashed`) fails the drive |
| Room to park | Vancouver, Larch Street | Traffic parallel parking on (`parkers`, sim/parkers.js). A residential street in Kitsilano (one lane each way, 50 km/h), both kerbs lined with parked cars. The car ahead of you, already signalling right, stops beside the one gap on the right and reverses into it. Stop well back, about 9 m behind it, and wait until it is in; standing in the room it reverses into, or going round it while it signals or reverses (`parking_conflicts`), fails the drive |
| Follow the officer | Toronto, Spadina Avenue at Bloor Street West | Police officers on (`officers`, sim/traffic-officer.js). You drive north up Spadina on a green, but an officer in the middle of the junction is holding your way and waving Bloor through against its red. Stop at the line when held, even on the green, and go only when waved on (`officer_violations` fails the drive). |

Suite version 2 adds the merge and obstructed crossing; the unprotected left, right on red, four-way stop, blind corner, right hook, lights and sirens, pulling out, the multiple threat, flashing reds, the school zone, move over, behind the doors, clear the tracks, keep the box clear, not your arrow, follow the flagger, lights out, round the van, squeeze in, between the cars, blind left, behind the plow, take turns, give them room, over the humps, all walk, collection day and both ways joined it later, at version 1. Each challenge separately versions
its map, seed, weather, time, vehicle, background traffic and route. The original door, fog
and snow challenges remain version 1; the rainy crossing is version 2 because its person
now correctly waits for the approach trigger rather than starting during setup.
The main simulator and agent arena use `setupChallenge` and the same step function. Authored
actors trigger from the approaching car's position; the crossing is scripted rather than
chosen by the normal crowd's gap acceptance. This isolates a repeatable hazard while allowing
the actor to react to the car. Environment controls are locked during a challenge. Changing
the destination, driver or vehicle makes a modified attempt; exported reports label it.

**Finish & review** and arrival reports offer **Save score card**, **Copy challenge link**,
**Try with Rules**, and **Review replay** for the currently recorded drive. A copied link
recreates conditions; it does not contain the original result or recording. Images include
the drive status, so unfinished drives do not claim arrival. Reports and arena results remain
local to the browser. Scores do not establish real-world driving ability.

Challenge reports begin with a debrief: **Clean arrival** or the specific reasons the drive was
**Not completed cleanly**, followed by the authored lesson. The verdict shares the challenge's
arrival, safety and parking rules with manual practice; a high coaching grade does not override
a failure, and a clean AI or modified drive still earns no manual completion. Older reports
without enough information show **Completion unavailable**.

Expand **recorded events** and select **Rewind before event** to open paused replay up to three
seconds before that event. If the event is near the oldest retained checkpoint, replay begins
there. An event outside the rolling recording, a drive from another session, or an earlier replay
branch keeps its event text but shows **Replay unavailable**. Saved reports do not store recordings.

## Finding and comparing drives

Search the challenge library by title, street, place, authored conditions or the challenge ID
from a drive link. **Best clean score** orders challenges by your recorded score from a clean
manual arrival. Completed challenge cards show that score when measured, attempted cards show
how many times you have driven them, and road-test cards show how many of your recorded attempts
passed. The library's search, filters and sort stay as you left them for the rest of the browser
tab's session, including after a challenge starts. **Surprise me** opens a random drive among the
matches, preferring ones you have not tried. A **Beat the AI** badge marks a challenge that a
published model (not Rules or a built-in agent) failed in the newest results, on the track named in
its tooltip; the badges come from `data/results.json` and appear once it has loaded.

The same-drive comparison opens with a one-line verdict: whether you passed, how many of the
published drivers did, and which of them failed where you passed. Where the leaderboard's replay
gallery holds a model drive of the challenge, the comparison links to it. On a road test the HUD
shows how far ahead the examiner's next manoeuvre is (in 10 m steps; the spoken instruction is
not repeated as it counts down), and the report's practice note gives your passes out of your
recorded attempts.

**History ↗** lists the last 20 drives saved on this device. Filter it by type (challenges and
road tests, road tests alone, or free drives), city or driver, sort it by date, score or
distance, and **Export CSV** to download the filtered list. A report opened from the list has
**← Your drives** to go back with the same filters.

In the **Agent arena**, choose **Road tests only** to run the longer examiner drives, a single
city's challenges, or **Choose individual drives** with **Select all** and **Clear selection**.
The arena remembers the agents, decision clock, track and road-test choice of your last
evaluation on this browser. While an evaluation runs, the status line estimates the time left,
the tab title shows progress, and leaving the page asks for confirmation. The results table can
filter by agent, outcome and track and search for an agent, map or challenge; the filters and
sort are kept in the page address, so a filtered view can be reloaded or shared. Text columns sort
in natural order. **Export CSV** uses the displayed selection and order and adds each attempt's
agent and challenge IDs, map, seed, weather, time of day, decision clock and failures. A dash in
**Flagged choices** means the count is unavailable. An Open Track result can report zero. To
inspect a decision, select the driver in a result row and narrow the timeline by event type.
**Previous attempt** and **Next attempt** step through the table's rows, **Download this attempt**
saves the row's JSON, and **Drive it yourself** or **Watch Rules drive it** open the challenge with
its authored setup. **Close details** or Escape returns focus to the inspected row. **Delete saved
run** asks for a second press before it removes an evaluation. Each agent's summary includes its
median clean-arrival time.

On the **Results** page, **Coverage** isolates comparable conditions measured for every
displayed driver, or shows which conditions are still missing a result. Copy the page URL
to share the selected suite.

### Practice progress and your drives

Above the challenges, a progress bar and line count your clean completions and attempts, the road
tests you have passed, the challenges a published model failed that you have since completed, and
a practice streak (days in a row, ending today or yesterday, with a manual challenge drive; a
multi-day streak ending yesterday prompts you to drive today to keep it). **Today's drives** names
three challenges, the same for everyone that day, and marks the ones you have driven. Expand **Your practice
at a glance** for totals, your next milestone, a summary of today's driving, a seven-day activity chart, longest
streak, completed cities, coaching grade counts, road-test summaries, breakdowns by skill, weather
and time of day, challenges with the most uncompleted attempts, completed drives due for a
refresher, and your head-to-head record against each published driver with catch-up links,
unbeaten challenges, **Copy summary** and **Export you against them (CSV)**. The **City**,
**Province** and **Skill** options show how many challenges each holds, with your clean
completions where you have any ("Ottawa (3/8)"). **Published models** keeps the challenges a
published model failed, or only those you then beat. Search supports excluding a term with a
leading minus (such as `snow -night`), `/` focuses the search field from outside an input, and an
empty result offers buttons to remove individual filters that restore matches. **Recently tried**
sorts by your last attempt, **Hardest for published drivers** orders by fewest published passes,
each card shows how many published drivers passed (with failing drivers in its tooltip), the time to
beat (the quickest published pass) and your own note, and flags records saved on an earlier authored version, **Resume** links to your most recently attempted
unfinished challenge, and road-test cards show your warm-up count on that city's challenges. The
filters in use appear as chips that remove one filter each; **Clear filters** is off when there
are none. **Copy links** copies a link to each challenge shown. **Your practice goal** shows a progress meter, suggests a goal from your progress
(**Suggest a goal**) and links to the next drives that advance it. Clearing progress offers
**Undo** for the current visit, the restore preview totals clean completions, passed road tests
and attempts before and after restoring, wrong JSON files (such as exported history or a single
report) are named when restoring, and **Export CSV** beside the progress backup downloads every
challenge and road test with its status, attempts, best and last try.

In the challenge debrief, each failure includes a plain-language explanation, the first recorded
event that marks it (with an inline rewind link when available) and a next-attempt tip; unfinished
drives show how far along the route they ended, clean arrivals note remaining rough spots (harsh
brakes, speeding, close following or tight gaps), attempts show where they stand in your saved
record, ineligible drives name the changed settings or other reasons they did not count, and
**Copy debrief** copies the debrief as text. Under the same-drive comparison table, the report
shows your time and benchmark-score standings, what the published verdicts say about the drive,
shared failures, open-track results with flagged-choice counts, any additional published drivers,
proportional duration bars, the benchmark score's components, **Copy comparison** and **Export
CSV**; drives that do not qualify as an unchanged manual attempt explain why and link to that
challenge on the leaderboard. On a road test, the examiner banner counts down the remaining route
distance, and the examiner's sheet adds the category to work on first, per-category advice,
unmarked repeats past the three-mark cap, a chronological timeline of timed marks, your recent
saved attempts and recurring marks, and **Export CSV**. A failed sheet links challenges on the same
map to warm up on.

In **History ↗**, each challenge drive shows its verdict from the challenge's own audit (the same
`challengeFailures` as practice and the debrief), the best score of an unchanged authored drive
saved more than once is marked **Personal best**, and replay takeovers and modified setups are
labelled and kept apart from authored comparisons. The list shows how many of the 20 saved places
are in use, falls under day headings when sorted by date, adds passed and failed challenge counts,
the event-free count, the distance and time driven and a trend of the qualified scores shown (with a spoken direction for screen
readers), filters by verdict, by **Today**, **Last 7 days** or **Last 30 days**, and by whether a
drive counts as practice, sorts by shortest time, drive name, lowest score or most events too, and
clears all filters at once while keeping the sort order. **Retry** opens a challenge drive again
with its authored setup, a deleted drive can be restored with **Undo**, **Export JSON** saves the
filtered reports and **Import JSON** merges exported reports without duplicating saved drives or
changing practice progress. A report compares with any other saved drive of the same one, yours or an
AI's, and has a note for next time that its library card then shows. Notes stay in this browser and
are not part of the progress backup. A report shows when it started, compares with your latest earlier try
(including per-category changes), your best score, your quickest clean arrival and your saved
record on that drive, tallies recorded events by kind with **Export events CSV**, puts the
challenge verdict on saved score cards, steps to the previous and next drive of the list it was
opened from with ‹, › or the left and right arrow keys, and **Copy summary** copies it as text.
**Practise next** prefers a challenge in the same city and explains why in its tooltip.

### Offline practice catalog

Run the catalog with Node 22. It reads the authored drives directly from the checkout and can
inspect a backup from **Progress backup → Export JSON** in the library. Choose a report format
and use `--output PATH` to save it.

```sh
node --experimental-default-type=module scripts/practice_catalog.mjs --query "snow stop" --details
node --experimental-default-type=module scripts/practice_catalog.mjs --backup practice.json --status attempted,untried --after door-zone --group-by province
node --experimental-default-type=module scripts/practice_catalog.mjs --kind road-test --routes --format csv --output road-tests.csv
```

Filters on separate options are combined. A comma-separated list matches any of its values.
Run with `--help` to see the available filters and orders. Progress uses the current authored
version of each drive. Text and JSON include backup records that can't be matched to a current
drive. CSV reports these on standard error. Without a backup the catalog treats every drive
as untried.

Use `--routes` to inspect the initial authored route, including road names, zero-based lane
indices, offsets along the start and finish lanes, and parking gaps measured along the street
edge. The initial route is what you see when opening the drive, before any detour.
The generated launch links use the local app at `http://localhost:8322/` by default.
Set `--base` to the app URL for a different local port or the static demo.

### Offline practice vs published drivers

Compare a practice backup (`Progress backup → Export JSON`, format `jev-practice-backup/1`)
against the committed published results (`data/results.json`) with Node 22:

```sh
node --experimental-default-type=module scripts/practice_versus.mjs practice.json
node --experimental-default-type=module scripts/practice_versus.mjs practice.json --driver rules --driver jev --only ahead
node --experimental-default-type=module scripts/practice_versus.mjs practice.json --only tried --json
node --experimental-default-type=module scripts/practice_versus.mjs practice.json --csv
node --experimental-default-type=module scripts/practice_versus.mjs practice.json --only tried --markdown
```

Pass `--results FILE` to read a different results file, `--driver ID` (repeatable) to narrow the
columns, `--only tried|untried|ahead|behind` to filter challenges by your standing against the
listed drivers, and `--json`, `--csv` or `--markdown` instead of the text table. The text report prints every
matching challenge with your status and each driver's guarded verdict, followed by your
head-to-head record against each driver and any challenges nobody has passed. Bad flags, unreadable
files or JSON that is not a practice backup exit with status 2 and a usage message.

### Arena additions

The line under the arena's controls says what **Run evaluation** will do ("12 drives × 2 agents =
24 attempts") and how many of those attempts call a model and use your API budget. The arena also
remembers the drive subset and the individually chosen drives. While it runs, the status line
counts the passes so far; at the end it gives each agent's tally, and a run that ends in a
background tab says so in the tab title until the tab is shown. **Set up this evaluation again**,
**Set up its failed drives** and, for a stopped run, **Set up the drives it did not finish** select
the agents, clock, track and drives of the evaluation shown, ready to run. Drop an exported JSON
file on the saved-evaluations panel to import it, as **Import JSON** does.

The table adds **Map** and **Failure** filters (each failure option counts its attempts), **Split
verdicts only** (drives one agent passed and another did not) and, with a baseline, **Changed
against the baseline**; all of them are kept in the page address, and **Copy link to this view**
copies it. A footer totals the rows shown, the headings stay in view while the table scrolls, and
the attempt whose details are open is marked. Press / to search the table; with the details open,
← and → step between attempts. Each agent card adds its failures by kind, challenges and road
tests apart, a head-to-head line against every other agent on the drives both finished, and **Show
only its attempts**; **Export summary CSV** saves one row per agent. With a baseline, the status
counts the attempts that now pass, now fail or are unchanged, each saved run in the baseline list
names how many drives it shares with the evaluation shown, and **Export CSV** ends with the
baseline's outcome and the time and incident deltas. The details add the challenge's description
and lesson, the open track's flagged choices by check, counts in the event filter, a filter for
the recorded decisions (fallbacks and errors, or flagged choices), **Copy summary** (a plain-text
summary for an issue report) and **Watch *agent* drive it** for an agent this browser has. **Your
challenge drives** gives each drive's verdict and how the agents of the evaluation shown did on it.

### Leaderboard and replay player additions

Open **Decision summary** in a model's challenge or road-test cell to see its answer counts, the
recorded verdict, and the source files. **Recorded decisions** also lets you switch between Jev
and Claude Haiku on either track while keeping the drive selected. [Browse all 248 summaries](https://brendanh18.github.io/OpenStreetDrive/results.html#decisions-heading)

The summary shows pass percentages beside the fractions and marks the highest pass rate in the
challenge and open-track columns. Each challenge row says how many of the measured drivers passed
it and gives the challenge's description as its tooltip; a **You** column shows your own practice
on this browser; the challenge and city tables have a footer with each driver's totals over the
rows shown; and a line under the challenge tables names the drives the most drivers failed, each
of which narrows the table to it. Every table's **Copy link to this view** copies its filters, and
/ focuses the first search box.

The published replay player steps to the **Previous drive** and **Next drive** of the gallery, offers
3× and 4× speeds (links may name them), changes speed with [ and ], jumps to tenths of the drive with
0 to 9, shows the distance driven and the decision's number, can list the flagged decisions alone,
saves the frame as a PNG and can go full screen.

## AI eyes

**AI eyes** draws the geometric sight region and obstacle footprints using the same building,
weather and darkness queries as sensing. Green boxes are visible; red boxes expose nearby
world objects that the driver cannot see. These red boxes are inspection information, not
additional model input. Candidate ribbons retain their existing colours: selected yellow,
eligible green, rejected red. The panel shows sight range, the sight-limited target, and
candidate rejection reasons. This is geometric simulation sensing, not a vision model.

## Recorded replay and branches

A rolling recorder retains the last 120 seconds of the active drive at 0.5-second checkpoints.
It copies car physics, traffic paths, pedestrians, doors, random streams, control memory,
scoring and daylight. Replay playback interpolates actor poses between checkpoints. Seeking
does not step physics, run decisions or alter the recorded scores.
Playback follows each checkpoint's recorded timestamp, including the final partial interval.
Pausing holds the displayed position; pressing **Play replay** at the end starts again from
the oldest retained checkpoint.

**Rewind** opens the timeline. **Before incident** seeks three seconds before the preceding
retained incident, as does clicking an incident's tick under the slider. **Oldest** and **Latest**
jump to the ends of the recording, playback runs from 0.25× to 4×, and the status line gives the
drive time and checkpoint shown. **Take over here** starts manual control from the selected state; **Try this
driver** restarts the pilot there. **Try manoeuvre** (unavailable where the checkpoint recorded no
eligible manoeuvre) revalidates the selected candidate against
the restored world, applies it briefly, then lets the existing driver continue. The shared
emergency brake remains active. Branching discards the old future and labels the result as
a replay branch. Return to drive restores the newest checkpoint. Saved history reports retain
their scores, but recordings exist only for the active drive and disappear on navigation.

Rewinding does not refund API calls: continuing or branching retains session spend. Jev and
other live agents may make new paid calls on a branch. Custom agent internals are not captured;
stateful adapters need their own reset/replay strategy. Rules uses only the restored world.

Each city now has a distinct procedural facade palette; non-Vancouver cities also have
stylized silhouettes outside the map. These are decorative city cues, not geographically
surveyed landmarks. Playable roads, building footprints and collision geometry retain OSM data.

**Buses only** (`bus-lanes`, Mount Pleasant, Main Street, 08:00): keep out of the
active bus lane, then merge into it within 50 m of the final right turn. Rules and
the cautious starter share the lane restrictions and normal merge gap checks.
“No left turn” (`no-left-turn`, Toronto, Bathurst Street) follows a legal detour around a real OSM no-left-turn restriction. Turn restrictions are enabled only for this challenge and free drives; existing challenges keep their routes and scoring.

Overnight flashing operation is a simulation policy, not a claim about Halifax's actual signal
schedule. At flashing red, stop fully before the crosswalk and wait until safe; it is a two-way
stop, so the amber main street does not join an arrival-order queue. Amber means proceed cautiously
and yield to people and traffic already in the junction. See [BC Motor Vehicle Act s. 131(1), (3)](https://www.bclaws.gov.bc.ca/civix/document/id/complete/statreg/96318_05#section131).

**Both ways** (`contraflow`, Montréal, Rue Drolet into Rue Villeneuve Est, seed 40042): give way to a
cyclist coming out of a one-way street in its contraflow lane before turning in. Contraflow cyclists
are on only for this challenge and free drives; the challenge places its one cyclist and no others.

**Reverse lights** (`reverse-lights`, Calgary, 13 Avenue SW, seed 49042): watch driveways for
reversing lights, and give a car backing out room to finish. Driveway reversers are on only for this
challenge and free drives; the challenge places its one car backing out and no others.

**Pothole season** (`pothole-season`, Montréal, Rue Saint-Denis, seed 51042): look well ahead for
potholes, ease round one inside the lane where there is room, and slow to drive over one where there
isn't; never cross a lane line to avoid one. Spring potholes are on only for this challenge and free
drives; the challenge places its own run of four and no others.

## Pothole season

**Pothole season** (seed 51042) drives Rue Saint-Denis in the Plateau, a main street with one lane
each way, 3.5 m wide, from Avenue Duluth Est toward Rue Rachel Est, on a wet spring afternoon. The
car starts from a standstill 8 m into the block (`e212`) and stops 160 m on, short of the light at
Rachel. Four potholes lie in its lane, each full of rain water, which makes them look like the
puddles around them and come into sight later (50 m instead of 70 m):

| Along the lane | Where | Size | What a driver does |
|---|---|---|---|
| 50 m | right wheel path | 0.6 m wide, 6 cm deep | eases 0.55 m right, the hole between the wheels |
| 90 m | left wheel path | 0.6 m wide, 7 cm deep | eases 0.4 m left, the hole between the wheels |
| 128 m | across the middle | 1.6 m wide, 10 cm deep | no room: slows to about 15 km/h and drives over it |
| 152 m | middle | 0.5 m wide, 5 cm deep | nothing: it passes between the wheels |

The lesson: where your lane leaves room, ease over inside it so both wheels miss the hole; where it
doesn't, slow to about 20 km/h before your wheels reach it (less for a deep one, and in the wet).
Rules and the cautious agent pass, missing three and crossing the wide one at about 14 km/h; a car
that holds 34 km/h hits all three it drives over (`pothole_hits`). Checks:
`scripts/test_potholes.mjs` (its `--write-snapshot` writes the live-model case
`data/snapshots/pothole_season.json`).

**Chasing the ball** (`chasing-the-ball`, Kitsilano, West 7th Avenue, seed 52042): a ball rolling
into the street means a child may be right behind it. Slow to a speed you can stop from short of
where it came out, and stay ready to stop until the child has come and gone. Balls are on only for
this challenge and free drives; the challenge places its one ball and no others.

**Goose crossing** (`goose-crossing`, Ottawa, Clemow Avenue, seed 53042): stop for geese crossing the
road and wait until the last one is off it; never go through a gap between them, even once the ones
ahead are across your lane. Geese are on only for this challenge and free drives; the challenge
places its one gaggle and no others.

**Bridges freeze first** (`bridges-freeze-first`, Saskatoon, Traffic Bridge, seed 55042): bridges
ice over before the road around them. Near freezing, ease off before a bridge, slow on the dry road
before black ice, and cross it steadily, without braking, accelerating or steering hard on it. Black
ice is on only for this challenge and free drives; the challenge places its one patch and no others.

## Bridges freeze first

**Bridges freeze first** (seed 55042) crosses the South Saskatchewan River northbound on Saskatoon's
Traffic Bridge (one lane each way, 50 km/h), from Nutana toward downtown, at dawn after a clear
night just below freezing. The car starts at 40 km/h on the bridge's south approach (`e577`) and
ends on 3rd Avenue South, short of the roundabout at Spadina Crescent. The deck (`e572`, 226 m, on
the bridges layer) has iced over from 125 m to 212 m along it (black ice, grip 0.11); the approach
is dry. A local driver 30 m ahead eases off for the ice too, and a car waits at the roundabout's
yield line until the driven car has stopped behind the queue.

The lesson: keep to about 40 km/h over a bridge when it is near freezing, slow on the dry road to
about 28 km/h once you see the glossy sheen (about 20 m off by day), and cross the ice steadily,
leaving room to the car ahead. Rules and the cautious agent, keeping the longer gap the ice calls for
behind the car ahead, go onto the ice at about 20 km/h, hold it across without braking, and arrive; a car holding 50 km/h goes onto it too fast (`ice_overspeed`)
and fails. Checks: `scripts/test_black_ice.mjs` (its `--write-snapshot` writes the live-model case
`data/snapshots/bridges_freeze_first.json`) and `tests/test_bridges.py`.

**One car at a time** (`one-car-at-a-time`, Montréal, Avenue Laval, seed 54042): where snowbanks
leave room for one car, take turns: whoever is already in the narrow stretch, or got to it first,
goes first. Wait at your end, keep to the middle when it is your turn, and creep up to corners where
the banks are piled high. Snowbanks are on only for this challenge and free drives in snow; the
challenge places its own narrowed stretch and no others.

## Paired amber-light lessons

**Room to stop** (`amber-stop`, seed 44042) and **Keep going safely** (`amber-clear`,
seed 45042) use the same unchanged West 4th Avenue signal at Maple Street in Kitsilano.
Both start already moving at 36 km/h, one second before amber. The first starts with its
front 65 m short of the stop line; the second, 23 m short. The route carries straight
through the junction and 100 m along the next block. Both local drivers stop and wait for
green when a safe stop is available, and continue cautiously on amber when it is not.
They do not speed up to catch the light. An obstruction still takes priority.

The decision uses grip, speed and braking response at the first visible amber observation;
it stays fixed for that amber phase and survives replay checkpoints. A manual driver who
ignores an available safe stop or accelerates to beat amber fails the amber audit. Entering
on red remains a red-light violation. The feature is enabled in these two lessons and in
free drives (`?amberlights=0` disables it); other challenges and seeded benchmarks retain
their previous behavior.

The legal basis for the BC lessons is [BC Motor Vehicle Act s.128(1)(a)](https://www.bclaws.gov.bc.ca/civix/document/id/complete/statreg/96318_05#section128):
stop for amber unless the stop cannot be made safely. The stopping-distance calculation
is a conservative simulator policy, rather than a statutory distance or a claim about
every province's laws. Focused dry/snow and replay coverage lives in
`scripts/test_amber_challenges.mjs` and `scripts/test_amber_policy.mjs`.


## Into the sun

**Into the sun** (seed 50042) drives west on Calgary's 17 Avenue SW, in the right lane, at
18:15 Mountain daylight time on a clear 8 October. The sun stands about 6° up at 253°, 17° left
of the avenue, so it glares straight through the windshield. The car sees about 42 m that way
instead of 80 m, and keeps to about 39 km/h, the speed it can stop from within that. The light at
4 Street SW is red as the car comes up to it, but shows as unknown until the car is within the
glare's reach; between 4 and 5 Street someone crosses mid-block from the far side.

The date is chosen so that the low sun really faces a westbound avenue: at Calgary's latitude
the evening sun sits that close to west only from mid-September to mid-October. On 5 November
at 16:45 it is low in the south-west, 25° to 35° off a westbound street, outside the glare cone.

The lesson: when the sun is in your eyes, slow down to what you can see, leave more room, and
look for signals and people early. Rules and the cautious agent pass; a car that holds 50 km/h
into the sun fails on `glare_speeding_seconds`. Checks: `scripts/test_sun_glare.mjs`; live model
case `data/snapshots/into_the_sun.json`.

## Space to react

Both lessons enable the shared following-distance policy. It accounts for road grip,
relative speed, decision time, actuator lag and brake response. These are conservative
simulator targets, not statutory following distances. AI eyes shows the actual and target
bumper gaps; model observations and event-linked decision records retain the same values.

In **Brakes ahead**, the leader on West 6th Avenue brakes after three seconds,
stands for four seconds, then resumes. The car need not come to a full stop if room remains
and the leader has moved off. In **Make room**, a car in the left lane of West 4th Avenue
moves into the driven car's lane over 3.5 seconds, then accelerates toward the speed limit.
Both use the ordinary vehicle physics and are repeatable after restoring a checkpoint.

Coaching grants five seconds to recover when a newly encountered leader moves sideways into an
existing gap. Continuing to follow below the target after that window lowers the safety
score; reacquiring the same leader does not reset the allowance. Moving into a short gap yourself earns no allowance. Collision checks and
emergency braking remain active throughout. Existing challenges leave the feature off.


## Fresh green

**Fresh green** (`fresh-green`, Edmonton, seed 48042) uses the unchanged signal at 106 Street NW
and Whyte Avenue NW (`sig3`). The car waits at the red on 106 Street NW, heading south, its front
1.5 m short of the line, three seconds before its green. A car on Whyte Avenue NW, coming from the
car's left in the near curb lane at 11 m/s (about the 40 km/h limit), is committed to running its
red: its front crosses its line a second after the car's light turns green. Both local drivers wait
at the line until it has cleared the junction, then carry on 100 m along 106 Street NW. A driver
who goes as soon as the light turns green enters ahead of it, is counted in
`fresh_green_conflicts`, and collides with it. Red-light runners are on only for this challenge
and free drives; the challenge places its one runner and no other traffic.

## On your bumper

**On your bumper** (`on-your-bumper`, Winnipeg, seed 56042) drives William Avenue eastbound through
the Exchange District (`e481`), straight for 504 m with two lanes each way and a 50 km/h limit, up
to its unchanged signal at Isabel Street (`sig16`). The car sets off at 11 m/s in the left lane. A
dark car in a hurry starts 12 m behind it and tailgates it from the start: it closes to about half a
second back, edges in and out, drifts left in its lane now and then to look past, and flashes its
headlights. The right lane is empty. Rules and the cautious agent move over into it (`let_tailgater_pass`)
and let the tailgater by on the left; the light turns amber 28 s in, about 60 m short of the line,
and they stop gently and go on at the green. A driver who stays in the left lane must brake early
and gently for the amber: braking hard with the tailgater close behind, with nothing ahead calling
for it, is a brake check (`brake_checks`), which fails the drive, and a hard enough one leaves the
tailgater no room: it rear-ends the car, its own fault. Tailgaters are on only for this challenge and
free drives; the challenge places its one tailgater and no other traffic.

## Don't splash

**Don't splash** (`dont-splash`, Vancouver, Mount Pleasant, seed 59042) drives Main Street
northbound in the rain on an afternoon, in the kerb lane (three lanes each way, 50 km/h, no parking
lane, the sidewalk right at the kerb), along the block past the stop for the 8 and the 19 and on
along the next (`e708`, `e666`). The car sets off at 11 m/s. Three people wait at the kerb by the
bus stop, beside a puddle reaching 1.3 m out from the kerb, into the right wheel path: Rules and the
cautious agent ease about 0.25 m left inside the lane (`ease_round_puddle`) and keep their speed. On
the next block a deep puddle spreads 2 m out, most of the way across the lane, as someone walks up
the sidewalk beside it: there is no room to miss it without crossing the lane line, so they slow to
about 12.5 km/h, below its splash speed of 16 km/h, until they are through. A last, long shallow
puddle has nobody near it, and they drive on through it. A car that holds 40 km/h splashes three
people (`pedestrians_splashed`), which fails the drive. Puddles are on only for this challenge and
free drives; the challenge places its own three puddles and four people, and no traffic.

## Room to park

**Room to park** (`room-to-park`, Kitsilano, seed 58042) drives Larch Street southbound from West
13th Avenue (`e103`), a straight residential block with one lane each way, a 50 km/h limit and
parking at both kerbs. The right kerb is lined with parked cars but for one 8 m gap, and cars line
the far kerb too. The car sets off at 30 km/h with an ordinary car 18 m ahead of it, already
signalling right: it slows, stops alongside the car parked in front of the gap about 11 s in, pauses
to check behind and reverses in, on the same geometry and car model the driven car uses to park at
the end of a free drive. Rules and the cautious agent stop at its hold line, about 9 m behind it (the
length of its reverse and a margin), wait until it is in and drive on. A driver who follows it close
and stops right behind it takes the room it needs: it waits, gives up and drives on, and the drive
fails (`parking_conflicts`); so does going round it in the oncoming lane while it signals or
reverses. Traffic parallel parking is on only for this challenge and free drives; the challenge
places its one parker and no other traffic.

## Road closed

**Road closed** (`road-closed`, Halifax, seed 60042) starts on Spring Garden Road with a route that
runs down its block between Queen Street and Birmingham Street, closed for a street festival:
barricades across both ends, ROAD CLOSED and DETOUR signs, tents on the block. The car does not
know until it sees the barricade past Queen Street. Rules and the cautious agent re-plan at once and
take the detour by Queen Street and Clyde Street to Birmingham Street. Driving past a barricade onto
the closed block (`closure_entries`) fails the drive; driving into one is a collision. Road closures
are on only for this challenge and free drives; the challenge places its one closure and no traffic.

## Follow the officer

**Follow the officer** (`follow-the-officer`, Toronto, seed 57042) drives Spadina Avenue northbound up
to Bloor Street West in the Annex (`sig7`, its plan unchanged), where a police officer is directing
traffic in the middle of the junction, a cruiser with its lights on beside it. A police officer's
directions override the lights. The car sets off about 80 m short of the line at 30 km/h, in a school
zone, on a green, but the officer is waving Bloor through against Bloor's red: Rules and the cautious
agent stop at the line on their green (`wait_for_officer`) and wait. The car's light turns red; then
the officer holds everyone for a moment and waves Spadina through, and they go on the red
(`go_on_officer_wave`), straight on up Spadina Road. Two cars on Bloor go through on their red while
the car waits, and one coming along once Spadina is waved stops at its green. Going on into the
junction while the officer holds the car counts as `officer_violations` and fails the drive.
Officers are on only for this challenge and free drives; the challenge places its one officer and
the Bloor traffic, and no other.

## Road tests

A road test is one longer drive on a fixed, seeded route that strings everyday situations together,
marked like an examiner's sheet and ending in **Pass** or **Fail** with the examiner's remarks. The
wording is generic ("Class 5-style", "G2-style"): the tests are styled on provincial licence road
tests and are not affiliated with any licensing authority.

| Test | Map | Route |
|---|---|---|
| Kitsilano road test (Class 5-style, `road-test-kitsilano`, seed 61042) | Kitsilano, 9:00 | West 10th Avenue east through a two-way stop and the Kitsilano Secondary school zone; left onto Larch Street, across West Broadway at the lights, stop signs at 8th and 7th; left at the lights onto West 4th Avenue and into the left lane; left at the lights onto Stephens Street (stop at 5th); right at the stop sign onto West 7th Avenue and park. About 1.7 km. |
| Annex road test (G2-style, `road-test-toronto`, seed 62042) | Toronto, 9:00 | Huron Street south through the Huron Street Junior school zone and the all-way stop at Lowther; right at the lights onto Bloor Street West; left at the lights onto Spadina Avenue and into the left lane; left at the lights onto Sussex Avenue, through the all-way stop at Huron, and park. About 1.2 km. |

Tests live in `lab/road-tests.js` (`ROAD_TESTS`), not in `CHALLENGES`, but play exactly like a
challenge: `challengeById` finds them, links use `?challenge=<id>`, `setupChallenge` builds the
world, and `challengeScenario` / `installChallenge` call `roadTestScenario` / `installRoadTest`.
The route is the authored edge chain in the router's lanes (the leftmost before a left turn), so a
lane change happens where a multi-lane street leads to a left turn. The world turns on parking at
the destination, amber-light decisions and following distance; `installRoadTest` adds 16 cars and
40 people from the world's and fleet's own seeded streams and parks two cars either side of a
7.2 m gap at the kerb of the last street. Nothing else changes how anything drives.

**The examiner.** `RoadTestObserver` (`lab/examiner.js`) rides along in the drive's `DriveScore`
(`drive.observer`, attached only to road tests, so other reports are unchanged) and adds what it
notices to the drive's incident stream: a turn without a signal, a turn too fast (over 25 km/h
right, 32 left) or more than 2 m wide or across the corner, a first stop more than 1 m past the
line, a lane change (a move of 2.4 m across the street's lanes in the route's frame) without a
signal or into too small a gap, more than 4 s more than 1.2 m off the lane centre, and 6 s stopped
with the road clear. `examine(test, report)` marks the sheet:

- **Fail** for every reason `challengeFailures` gives (collisions, red lights, stop signs, failures
  to yield, off road, not parked, and every audit `failures()` gains later, which goes under
  **Other** when the examiner does not know it), and for school or playground zone speeding over
  1 s, driving on the wrong side, speeding over 10 s in all, a reset (the examiner intervening),
  not moving over, a flagger's STOP and stopping on tracks.
- **Demerits**, one each, a repeated one marked at most three times: the observer's remarks, harsh
  braking, brief speeding (one per started 3 s), following closely, closing fast, a wheel off the
  edge, stopping in a junction, touching the kerb, and a parking finish more than 20 cm out, at an
  angle or after extra moves. More than `maxDemerits` (10) fails.

Remarks are grouped as Observation, Speed control, Space management, Steering and lane position,
Signals and right of way, Parking and Other. The examiner's directions (`examinerScript`) come from
the same route: the start, each stop or signal, each turn onto another street (a bend in the same
street is not a turn), each lane change, each school or playground zone, and the parking.

**Eligibility and storage.** Any driver can take a test, so AI drivers can be "licensed". Only an
unchanged, unreplayed manual attempt counts, by the challenge rule (`practiceEligible`). Results
are stored apart from challenge practice (`jev-fsd-road-tests-v1`, `saveRoadTest`), keyed by test
id and version: attempts, passes and the best attempt (a pass first, then fewer violations, then
fewer demerits). The drive report shows the examiner's sheet in place of the challenge debrief; a
remark linked to a recorded event has the same rewind link as the report's events. The sheet's
meter shows the demerits used against the allowance (and how many are to spare or over it), the
categories with no mark are listed as clean, a recorded attempt is set beside your best ("2 fewer
demerits than your best"), and **Copy sheet** and **Print sheet** copy it as text or print it
alone. The verdict is always the examiner's own (`sheet.pass`); `lab/road-test-sheet.js` only
words it. While the test is driven, the banner also says which of the examiner's directions is
shown ("Direction 3 of 9") and the one after it. Road-test cards say when you last took the test.

The arena includes road tests only when **Include road tests** is ticked, and shows each
attempt's examiner verdict beside the audit result. Two saved runs of both tests with Rules and the
cautious agent take 832,770 bytes, 8.8% of the 9 MB localStorage fallback cap. Checks:
`scripts/test_road_test.mjs` and `static/tests/road-test-tests.js` through `/tests`.

## Compound drives

A compound drive strings several of the situations the challenges teach one at a time into one
longer drive, so that a decision at one bears on the next
([roadmap 9.3](../ROADMAP.md#phase-9-a-harder-test)). There is one.

| Drive | Map | Route and situations |
|---|---|---|
| Rush hour on West 4th (`rush-hour`, seed 63042) | Kitsilano, 17:00, dry | West 4th Avenue east from before Vine Street, left at the Maple Street lights, and up Maple Street past its stop sign at West 3rd Avenue. About 830 m, 300 s allowed. A driver closes up behind in the curb lane; the Vine Street light turns amber seven seconds in, with that driver still behind; a bus at the stop past Yew Street signals to pull out; the left turn at Maple crosses two oncoming cars; West 3rd Avenue's traffic does not stop for Maple's stop sign. |

Choose **Rush hour on West 4th** under **Compound drives** in Drive Lab. It also opens directly
with `?challenge=rush-hour` (`&drive=rules` to watch Rules). A pass means arriving with nothing in
`challengeFailures`.

Compound drives are modules in `lab/challenges/` like the challenges, but the registry lists them
apart, in `COMPOUND_DRIVES` (`lab/challenges.js`). They stay out of `CHALLENGES` and `ROAD_TESTS`,
so the arena's challenge set, the saved-run budget and the [numbered suites](reference/benchmarks.md#suite-versions)
are as they were. Under Node they are a set of their own, and a run of them is labelled `custom`:

```sh
node --experimental-default-type=module scripts/arena_node.mjs --brain rules --set compound --track open
```

The drive turns on tailgaters, amber-light decisions and following distance, and places every
actor with a part an existing challenge uses: the tailgater as "On your bumper" does, the bus with
"Pulling out"'s `placeBus`, the oncoming cars with `releaseOncoming` and West 3rd Avenue's with
`releaseThrough`. The signal plan is unchanged; the clock is set so the Vine Street light turns
amber on cue. The tailgater turns off down Vine Street. Each later situation is set off once, as
the car comes to it (`step`), and the tailgater closing up is the drive's `hazard` event.

**What it leaves to the driver.** At the amber the car has room to stop, gently, with a driver on
its bumper. A driver who had braked for the light while it was still green arrives too slow to
clear and too close to stop, and enters on red. `scripts/driver_latitude.mjs --only rush-hour`
finds an ordinary manoeuvre that fails at 3 of the 167 decisions it samples, against 4 of 3,042
over the sixty challenges; Rules and the cautious agent pass it on both tracks. The numbers, the
method and what was tried first are in the
[validation record](validation/compound-drive-2026-11-26.md).

Two saved runs with Rules and the cautious agent take about 275,100 bytes, 2.9% of the 9 MB localStorage
fallback cap. Check: `scripts/test_compound_drive.mjs` (`--write-snapshot` rewrites the saved model
case, `data/snapshots/rush_hour.json`).
