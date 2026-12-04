# Driving HUD, input and accessibility: units, a trip computer, voice guidance and driving aids

The driving HUD gains display units, a Trip tab with a trip computer and turn-by-turn directions, saved and recent destinations, tools for the notice log, a settings search and backup, voice guidance through the browser's own speech, three opt-in aids for driving by hand, and a set of display choices. Photo mode gains file types, a border, a caption and a size note. All of it is display and input code under `static/js/ui/`: nothing in `static/js/sim`, `brain`, `bench` or `map` changed, the manual aids only shape what a person's keys, pad or touch controls ask for and are off by default, and the autopilot, the benchmark and the arena never use them. For that reason the seeded benchmark comparison was not required and was not run; seeded results, the stub recording, the Jev fixtures, the suites and the published results are unchanged. Most of the new code is in new modules that `ui/hud-extras.js` ties to the page, so `main.js` takes three small additions.

The checks are five Node files and one browser module. "Browser" below means the `K3 HUD:` checks in `static/tests/k3-hud-input-a11y-tests.js`, which the `/tests` page runs and CI runs through `scripts/test_browser_pages.py --group pages`.

1. Settings > Controls has a Speed units choice, and with mph chosen the cluster's speed reads in miles per hour and names the unit (`ui/units.js`, `ui/hud.js`). Validated by: `scripts/test_k3_hud-input-a11y_trip.mjs` and Browser "the cluster reads in mph when chosen, and names the unit".
2. The limit sign follows the unit, with mph rounded to the nearest 5 as a posted sign is. Validated by: `scripts/test_k3_hud-input-a11y_trip.mjs` and Browser "the limit sign reads in mph, rounded to 5".
3. The autopilot's set speed and the amount over the limit read in the chosen unit. Validated by: `scripts/test_k3_hud-input-a11y_trip.mjs` and Browser "the set speed reads in mph".
4. Guidance distances (the next turn, the distance left, "then turn right 260 ft later") read in feet and miles under mph (`ui/guidance.js` takes a formatter). Validated by: `scripts/test_k3_hud-input-a11y_trip.mjs` and Browser "guidance distances read in feet and miles".
5. A Clock choice shows the arrival time on a 12-hour clock ("3:40 pm"); the 24-hour clock is the default and is unchanged. Validated by: `scripts/test_k3_hud-input-a11y_trip.mjs` and Browser "the arrival time follows the 12-hour clock".
6. A link can ask for a unit for one visit with `?units=mph`, without changing the saved choice. Validated by: Browser "a ?units=mph link sets the unit for the visit without saving it".
7. When the car has a destination but guidance has lost the route, the guidance card says "Off route" with a return arrow and a warning border, and screen readers are told once. Validated by: Browser "losing the route shows Off route on the card".
8. Within 150 m of the destination with no turn left, the guidance card says "Destination ahead". Validated by: Browser "the last stretch says the destination is ahead".
9. A Notice time choice keeps notices for their usual time, 2.5 times as long, or until dismissed, for drivers who need longer to read (`ui/notice-tools.js`). Validated by: `scripts/test_k3_hud-input-a11y_notices.mjs` and Browser "the notice time is remembered, and Hold keeps a notice until dismissed".
10. A notice written in capitals is shown as written and given to screen readers in sentence case, so it is said as words and not spelled out. Validated by: `scripts/test_k3_hud-input-a11y_notices.mjs` and Browser "a notice in capitals is read to screen readers in sentence case".
11. A notice shows "+2" while other notices wait behind it. Validated by: `scripts/test_k3_hud-input-a11y_notices.mjs` and Browser "the notice counts those waiting behind it".
12. The Y key shows the last notice again, for one that went by too fast to read. Validated by: `scripts/test_k3_hud-input-a11y_input.mjs` and Browser "Y shows the last notice again".
13. A Notice place choice puts notices at the top or the bottom of the screen instead of where the layout puts them. Validated by: Browser "the notice place sets where notices show".
14. The notice log has a filter box that keeps the notices holding every typed word. Validated by: `scripts/test_k3_hud-input-a11y_notices.mjs` and Browser "the log filter keeps the matching notices".
15. The notice log's heading counts its notices, alerts and safety notices, repeats included. Validated by: `scripts/test_k3_hud-input-a11y_notices.mjs` and Browser "the log's summary counts notices and alerts".
16. Save writes the notice log, as filtered, to a dated text file, oldest first and stamped in drive time. Validated by: `scripts/test_k3_hud-input-a11y_notices.mjs` and Browser "Save writes the log as a dated text file".
17. The insights drawer has a sixth tab, Trip, whose trip computer shows the distance and the time driven and skips paused frames (`ui/trip-computer.js`). Validated by: `scripts/test_k3_hud-input-a11y_trip.mjs` and Browser "the Trip tab shows the distance and the time driven".
18. The Trip tab shows the average speed and the moving average, which leaves out time stopped. Validated by: `scripts/test_k3_hud-input-a11y_trip.mjs` and Browser "the Trip tab shows the average and the top speed".
19. The Trip tab shows the top speed reached. Validated by: `scripts/test_k3_hud-input-a11y_trip.mjs`.
20. The Trip tab shows the time stopped and counts stops, each once after a second at rest. Validated by: `scripts/test_k3_hud-input-a11y_trip.mjs`.
21. The Trip tab shows the time spent over the limit, past the drive score's grace, and its share of the moving time. Validated by: `scripts/test_k3_hud-input-a11y_trip.mjs`.
22. The Trip tab shows the hardest braking in g and counts hard brakes, once a press. Validated by: `scripts/test_k3_hud-input-a11y_trip.mjs`.
23. The Trip tab shows the hardest cornering in g, from the speed and how fast the heading turns. Validated by: `scripts/test_k3_hud-input-a11y_trip.mjs`.
24. The Trip tab shows the share of the distance the autopilot drove. Validated by: `scripts/test_k3_hud-input-a11y_trip.mjs`.
25. The Trip tab has a live g readout ("0.21 g braking · 0.05 g left"). Validated by: `scripts/test_k3_hud-input-a11y_trip.mjs`.
26. The Trip tab times the sprint from a standstill to 50 km/h and keeps the best time. Validated by: `scripts/test_k3_hud-input-a11y_trip.mjs`.
27. An odometer counts every metre driven on the device and is remembered between visits; it writes storage every 200 m and when the page hides, not every frame. Validated by: `scripts/test_k3_hud-input-a11y_trip.mjs` and Browser "the odometer counts the same road".
28. A notice marks each 100 km (or 100 miles) the odometer passes. Validated by: `scripts/test_k3_hud-input-a11y_trip.mjs`.
29. Reset on the Trip tab starts the trip figures again and leaves the odometer. Validated by: `scripts/test_k3_hud-input-a11y_trip.mjs` and Browser "Reset starts the trip again".
30. Copy on the Trip tab takes every trip row and the odometer as text. Validated by: `scripts/test_k3_hud-input-a11y_trip.mjs` and Browser "Copy takes the trip as text".
31. The Trip tab lists the route's turns as directions, each with its street and the length of its leg, ending at the destination (`ui/directions.js`). Validated by: `scripts/test_k3_hud-input-a11y_trip.mjs` and Browser "the Trip tab lists the route's turns and the arrival".
32. The directions mark the step in hand and strike through the steps already passed as the car goes. Validated by: `scripts/test_k3_hud-input-a11y_trip.mjs` and Browser "a passed step is struck through and the next is in hand".
33. A summary line above the directions gives the route's length, its number of turns and the time it should take. Validated by: `scripts/test_k3_hud-input-a11y_trip.mjs` and Browser "the route summary gives the length, turns and time".
34. Copy takes the directions as numbered lines in the chosen unit. Validated by: `scripts/test_k3_hud-input-a11y_trip.mjs` and Browser "Copy takes the directions as numbered lines".
35. A new route is summed up once for screen readers ("Route set: 1.2 km, 2 turns, about 3 min"). Validated by: Browser "a new route is announced once".
36. The full map lists the last five destinations chosen on that map, remembered between visits; selecting one sets it as the destination (`ui/places.js`). Validated by: `scripts/test_k3_hud-input-a11y_page.mjs` and Browser "choosing a place sets it as the destination and closes the full map".
37. "Save destination" pins the current destination as a saved place (up to eight a map), and saved places are listed first. Validated by: `scripts/test_k3_hud-input-a11y_page.mjs` and Browser "a destination can be saved, and saved places come first".
38. Each listed place is named by its nearest street and shows its distance from the car. Validated by: `scripts/test_k3_hud-input-a11y_page.mjs` and Browser "the full map lists recent destinations with their distance".
39. "Clear recents" forgets the recent destinations and keeps the saved places. Validated by: `scripts/test_k3_hud-input-a11y_page.mjs` and Browser "Clear forgets the recents and keeps saved places".
40. The driving map has + and − buttons that zoom it, for drivers without a scroll wheel, and each switches off at the end of its range (`ui/minimap-tools.js`). Validated by: `scripts/test_k3_hud-input-a11y_page.mjs` and Browser "the zoom buttons zoom the map and switch off at the end".
41. When the destination is outside the driving map's view, a pointer on the map's edge shows its direction and distance. Validated by: `scripts/test_k3_hud-input-a11y_page.mjs` and Browser "a destination outside the map gets a pointer with its distance".
42. Settings has a search box that finds a setting by its name, description or tab, and choosing a result opens its tab and section and moves focus to it (`ui/settings-search.js`). Validated by: `scripts/test_k3_hud-input-a11y_notices.mjs` and Browser "choosing a result opens its tab and marks the setting".
43. The settings search understands everyday words that the labels do not use, such as "mph", "subtitles", "snow" and "dark". Validated by: `scripts/test_k3_hud-input-a11y_notices.mjs` and Browser "the settings search finds a setting by an everyday word".
44. Export in Settings > Controls saves every remembered display and input choice as one JSON file (`ui/prefs-backup.js`). Validated by: `scripts/test_k3_hud-input-a11y_notices.mjs` and Browser "Export saves every choice as one file".
45. Import reads such a file back on another browser, skips names that could not be a setting and refuses a wrong, oversized or newer file with a reason. Validated by: `scripts/test_k3_hud-input-a11y_notices.mjs` and Browser "Import restores a backup and skips what is not a setting".
46. "Reset all settings" forgets every remembered choice after a second press and leaves other site data alone. Validated by: `scripts/test_k3_hud-input-a11y_notices.mjs` and Browser "Reset all settings asks twice, then forgets every choice".
47. The shortcut help has a filter box that keeps the keys matching the typed words and says when none match. Validated by: Browser "the help filter keeps the matching keys".
48. The G key opens and closes Settings. Validated by: `scripts/test_k3_hud-input-a11y_input.mjs` and Browser "G opens and closes Settings".
49. Voice guidance (off by default) speaks each turn ahead of time and again when near, the destination when it is close and the arrival, using the browser's own speech with no download or service (`ui/voice.js`). Validated by: `scripts/test_k3_hud-input-a11y_media.mjs` and Browser "voice guidance says a turn ahead of time and again when near".
50. A Voice speed choice sets the speaking rate to slow, normal or fast. Validated by: `scripts/test_k3_hud-input-a11y_media.mjs` and Browser "the voice's volume and rate follow their settings".
51. A Voice choice lists the browser's voices, those for the page's language first. Validated by: `scripts/test_k3_hud-input-a11y_media.mjs` and Browser "the voice list offers the browser's voices".
52. A Test button speaks a sample line with the chosen voice. Validated by: Browser "Test speaks a sample line".
53. A Voice volume slider sets how loud the voice speaks. Validated by: `scripts/test_k3_hud-input-a11y_media.mjs` and Browser "the voice's volume and rate follow their settings".
54. The engine and road sounds drop to 40% while the voice speaks and come back after (`ui/drive-audio.js`). Validated by: `scripts/test_k3_hud-input-a11y_media.mjs`.
55. A "Voice reads alerts" choice speaks collisions and broken rules as they are logged. Validated by: Browser "the voice reads alerts when chosen".
56. Every line the voice speaks is also shown as a sound caption, so it can be read. Validated by: Browser "what the voice says is captioned".
57. The U key reads out the distance left, the time left and the arrival time, to screen readers and by voice when voice guidance is on. Validated by: `scripts/test_k3_hud-input-a11y_trip.mjs` and Browser "U reads out the distance and time left, by voice too".
58. A Turn chime choice plays two soft notes, with a caption, as each turn comes within reach while driving by hand. Validated by: `scripts/test_k3_hud-input-a11y_media.mjs` and Browser "the turn chime sounds once as a turn comes within reach".
59. A Speed limiter aid eases the accelerator off as the car reaches the posted limit while driving by hand; with every aid off the controls pass through untouched (`ui/manual-assists.js`, `ui/input.js`). Validated by: `scripts/test_k3_hud-input-a11y_input.mjs`.
60. A LIMITER lamp lights in the cluster while the limiter is holding the accelerator back. Validated by: Browser "the speed limiter sets the assist and lights its lamp while it eases the accelerator".
61. A "Gentler steering at speed" aid turns the wheels less for the same input above 8 m/s, down to 45% at 25 m/s. Validated by: `scripts/test_k3_hud-input-a11y_input.mjs` and Browser "at speed the assist turns the wheel less".
62. The N key sets cruise control at the car's speed while driving by hand, shown as "CRUISE 36" in the cluster; the brake, a pause or the autopilot cancels it, and holding a speed does not count as taking over from the autopilot. Validated by: `scripts/test_k3_hud-input-a11y_input.mjs` and Browser "N sets cruise control at the car's speed and shows it in the cluster".
63. The 7 and 9 keys lower and raise the cruise speed by 5 km/h. Validated by: `scripts/test_k3_hud-input-a11y_input.mjs` and Browser "9 raises the set speed by 5 km/h".
64. An "Input bars" choice shows the steering, accelerator and brake amounts in the cluster, with the amounts in its label for screen readers. Validated by: Browser "the input bars show the steering and the pedals".
65. A Clock choice shows the world's time in the cluster. Validated by: Browser "the cluster clock shows the world's time".
66. A Frame rate choice shows frames per second in the cluster. Validated by: `scripts/test_k3_hud-input-a11y_page.mjs` and Browser "the frame rate shows when chosen".
67. A drive by hand that is paused shows a Paused card with a Resume button; a choice switches the card off. Validated by: Browser "a drive by hand that is paused shows the paused card".
68. A "Keep the screen awake" choice asks the browser for a screen wake lock while the page shows and lets it go when switched off. Validated by: Browser "keeping the screen awake is remembered and let go when switched off".
69. A "Pause when the window loses focus" choice pauses a moving drive by hand when the window loses focus, and the Paused card says why. Validated by: Browser "a drive by hand pauses when the window loses focus, when chosen".
70. A "Larger buttons" choice gives the HUD's controls a 44 px minimum size. Validated by: Browser "larger buttons and the stronger focus ring mark the page".
71. A "Stronger focus ring" choice draws a thicker keyboard focus outline. Validated by: Browser "larger buttons and the stronger focus ring mark the page".
72. A HUD opacity slider fades the driving panels down to 40% so more of the road shows; a panel in use returns to full. Validated by: Browser "the HUD opacity fades the driving panels".
73. A Caption place choice moves sound captions to the top of the screen. Validated by: Browser "captions move to the top and grow when chosen".
74. A Caption size choice makes sound captions large or larger. Validated by: Browser "captions move to the top and grow when chosen".
75. Focus mode (the F key or its button) hides everything but guidance, the instruments and notices, and is remembered. Validated by: `scripts/test_k3_hud-input-a11y_input.mjs` and Browser "F turns focus mode on and off".
76. A Full screen button on the trip card enters and leaves full screen where the browser allows it. Validated by: Browser "the full screen button shows where the browser allows it".
77. "Copy report" takes the place, the car's position, heading and speed, the street, the driver, the drive time, the page and the browser as text for a bug report. Validated by: `scripts/test_k3_hud-input-a11y_page.mjs` and Browser "Copy report takes the place, the car and the page".
78. The trip card names the device last driven with (keyboard, gamepad, steering wheel, touch or tilt). Validated by: Browser "the trip card names the device last driven with".
79. A fourth HUD theme, "Follow the world's daylight", is light from 07:00 to 19:00 in the world's time and dark at night (`ui/hud-look.js`). Validated by: `scripts/test_k3_hud-input-a11y_page.mjs` and Browser "the daylight theme is light by day and dark at night".
80. The garage has a "Surprise me" button that picks another paint and another vehicle. Validated by: Browser "Surprise me picks another paint and another vehicle".
81. The garage has a Dimensions section with the chosen vehicle's length, width, wheelbase, mass and turning circle. Validated by: `scripts/test_k3_hud-input-a11y_page.mjs` and Browser "the garage lists the vehicle's dimensions and turning circle".
82. The Pilot tab draws the recent decision latencies as a trend line with their range. Validated by: `scripts/test_k3_hud-input-a11y_page.mjs` and Browser "the Pilot tab draws the latency trend and its totals".
83. The Pilot tab has a totals line with the 95th percentile latency, the share of fallbacks, the decisions made and the tokens used. Validated by: `scripts/test_k3_hud-input-a11y_page.mjs` and Browser "the Pilot tab draws the latency trend and its totals".
84. The Incidents tab names the last incident and how long ago it happened. Validated by: Browser "the Incidents tab names the last incident".
85. The Incidents tab gives the incident rate per kilometre (or mile) once the car has gone 200 m. Validated by: `scripts/test_k3_hud-input-a11y_trip.mjs` and Browser "the incident rate shows once the car has gone 200 m".
86. The Incidents tab gives the distance driven cleanly since the last incident. Validated by: `scripts/test_k3_hud-input-a11y_trip.mjs` and Browser "the clean streak counts the road since the last incident".
87. A Share button beside "Copy drive link" opens the device's share sheet where the browser has one. Validated by: Browser "the Share button shows where the browser can share".
88. Photo mode saves a photo as PNG, JPEG or WebP, with the matching file name (`ui/photo-mode.js`). Validated by: `scripts/test_k3_hud-input-a11y_media.mjs` and Browser "photo mode offers PNG, JPEG and WebP, a border, a stamp corner and a caption".
89. Photo mode reports a saved photo's file size in its save status ("Saved 1440 × 900 photo (1.2 MB) as …"). Validated by: `scripts/test_k3_hud-input-a11y_media.mjs` and `scripts/test_500_input-a11y_browser.py`.
90. Photo mode can add a white or black border, 3.5% of the photo's shorter side. Validated by: `scripts/test_k3_hud-input-a11y_media.mjs`.
91. Photo mode's stamp can carry a caption of up to 60 characters before the place and time. Validated by: `scripts/test_k3_hud-input-a11y_media.mjs`.
92. Photo mode's stamp can sit in any of the four corners, inside the border. Validated by: `scripts/test_k3_hud-input-a11y_media.mjs`.
93. A photo can be removed from the session strip, and "Clear photos" empties it. Validated by: Browser "a photo can be removed from the strip, and Clear photos empties it".
94. Photo mode shows the pixel size and megapixels a photo will save at for the chosen scale, crop and border. Validated by: `scripts/test_k3_hud-input-a11y_media.mjs` and Browser "the size note gives the pixels a photo will save at, border included".
95. The photo stamp's time follows the 12-hour clock when chosen. Validated by: `scripts/test_k3_hud-input-a11y_media.mjs`.
96. When startup fails on a device that reports it is offline, the error says to reconnect instead of blaming the server (`ui/loading.js`). Validated by: `scripts/test_k3_hud-input-a11y_media.mjs`.
97. The slow-start note says how long startup has run ("after 31 s"). Validated by: `scripts/test_k3_hud-input-a11y_media.mjs`.
98. A gamepad button can be given cruise control, focus mode, the last notice or the trip readout in Settings > Controls (`ui/gamepad.js`). Validated by: `scripts/test_k3_hud-input-a11y_input.mjs`.
99. The decision inspector has a Download button that saves the current tab's data as a JSON file (`ui/panel.js`). Validated by: Browser "Download saves the inspector tab's data, and says so when there is none".
100. The Paused card sums up the trip so far ("0.12 km in 0:12 so far"). Validated by: Browser "the paused card sums up the trip so far".

## Check times

Measured on Boat (`default` sandbox, Node 22), one at a time.

| Check | Seconds |
|---|---|
| `scripts/test_k3_hud-input-a11y_trip.mjs` | 0.09 |
| `scripts/test_k3_hud-input-a11y_notices.mjs` | 0.03 |
| `scripts/test_k3_hud-input-a11y_input.mjs` | 0.02 |
| `scripts/test_k3_hud-input-a11y_media.mjs` | 0.03 |
| `scripts/test_k3_hud-input-a11y_page.mjs` | 0.09 |

## Shared files touched

- `static/js/main.js`: imports `HudExtras`, constructs it once after the drive assists connect, calls `extras.frame(...)` once a frame before the inspector renders, and adds `extras` to `window.__jev`.
- `static/tests/tests.js`: imports `runK3HudTests` and adds its results to the `/tests` page.
- `scripts/test_500_hud_layout.mjs`: the expected insights tabs gain "trip".
- `scripts/test_k2_hud-ui_look.mjs`: the expected HUD themes gain "daylight".
