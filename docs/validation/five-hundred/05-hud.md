# HUD, settings and garage

The driving HUD moves to docked regions (ROADMAP R3): one semantic token layer now styles the app and the drive lab, the default view keeps only a compact trip card, the minimap and a bottom instrument cluster (84% of a 1440 × 900 viewport stays road, up from 78%; the browser pages group now fails below 75%), and the pilot decision, incidents, drive coach and AI eyes share one collapsible insights drawer. Settings became a tabbed sheet whose garage repaints or swaps the car in the live scene without a reload, the replay deck docks under the cluster through a small reactive layout store instead of `:has()` offsets, and the minimap gained HiDPI drawing, zoom levels and a scale bar. Screenshots before and after (1440 × 900, 860 × 900 and 390 × 844, downscaled) are in `shots/05-hud/`.

1. Add one semantic token layer at the top of `app.css` (surfaces, fills, text, the driving accent, status, the drive lab's teal, gold and rose, radii, shadows and stacking) that the driving app and the drive lab share. Validated by: `scripts/test_500_hud_tokens.mjs`.
2. Draw `lab.css` entirely with tokens, replacing its 40 raw teal, gold, rose and neutral colour literals. Validated by: `scripts/test_500_hud_tokens.mjs`.
3. Replace the accent and status tints repeated through `app.css` with the token layer's tint, soft, strong and line tokens. Validated by: `scripts/test_500_hud_tokens.mjs`.
4. Lift secondary text, lab text and line tokens under higher contrast, so the drive lab's teal and gold controls follow the system setting too. Validated by: `scripts/test_500_hud_tokens.mjs`.
5. Give HUD layers one z-index scale; the full map now opens above the inspector drawer and the settings sheet instead of tying with them at 12. Validated by: `scripts/test_500_hud_tokens.mjs`.
6. Declare a dark colour scheme and theme colour, so native selects, number spinners, scrollbars and the mobile browser toolbar match the HUD. Validated by: `scripts/test_500_hud_tokens.mjs` and `shots/05-hud/after-garage.png`.
7. Let the transparent HUD columns pass pointer events through, so dragging the road beside or below the cards orbits the camera. Validated by: `scripts/test_browser_pages.py --group pages` (HUD road share).
8. Fold the trip card's world conditions and the drive lab's shortcuts behind a remembered More toggle. Validated by: `static/tests/ui-tests.js` (browser tests, `--group pages`).
9. Keep Pause beside 360° view and Photo mode, so it stays one click away with More folded. Validated by: `scripts/test_browser_pages.py --group ui` (driving app controls) and `shots/05-hud/after-default.png`.
10. Gather the pilot decision, incident counters, drive coach and AI eyes into one collapsible, tabbed insights drawer under the minimap. Validated by: `static/tests/ui-tests.js` and `shots/05-hud/after-phone-insights.png`.
11. Move the drive coach card off the road into the drawer's Coach tab, freeing the lower left of the view. Validated by: `scripts/test_browser_pages.py --group pages` (HUD road share), `shots/05-hud/before-default.png` and `shots/05-hud/after-default.png`.
12. Open AI eyes on its own drawer tab, with a hint and a Turn on AI eyes button while it is off. Validated by: `scripts/test_browser_pages.py --group pages` (live garage).
13. Make `T` and the drive lab's Telemetry button open the drawer on its Pilot tab, keeping the lab button's pressed state in step. Validated by: `scripts/test_browser_pages.py --group pages` (live garage) and `static/tests/ui-tests.js`.
14. Remember the drawer and its open tab between visits. Validated by: `static/tests/ui-tests.js`.
15. Summarise incidents and the qualified drive score in the collapsed drawer's header, in amber once something went wrong. Validated by: `scripts/test_500_hud_layout.mjs` and `static/tests/ui-tests.js`.
16. Offer Finish in the collapsed drawer's header whenever the drive coach would, so a manual drive can still be reviewed in one click. Validated by: `scripts/test_browser_pages.py --group pages` (live garage).
17. Add an Insights button with its `T` hint to the trip card's toolbar. Validated by: `tests/test_5k_input-a11y_markup.py` (run by path).
18. Fail the browser pages group if the default HUD covers more than a quarter of a 1440 × 900 viewport. Validated by: `scripts/test_browser_pages.py --group pages` (HUD road share).
19. Show route progress as a hairline progress bar along the instrument cluster, with its percentage for assistive technology. Validated by: `scripts/test_500_hud_layout.mjs` and `static/tests/ui-tests.js`.
20. Say how many km/h over the limit the car is in the speeding warning. Validated by: `static/tests/ui-tests.js`.
21. Announce each new guidance instruction once through a polite live region, instead of not at all. Validated by: `static/tests/ui-tests.js`.
22. Move Settings out of the 300 px column into a sheet beside the trip card, with its own heading and close button. Validated by: `static/tests/ui-tests.js` and `shots/05-hud/after-garage.png`.
23. Split Settings into World, Garage, Controls, Agents and Features tabs with arrow, Home and End keys, remembering the last tab. Validated by: `static/tests/ui-tests.js`.
24. Bring a hidden settings tab forward when a control inside it changes, so focus and the result stay visible. Validated by: `static/tests/ui-tests.js` and `scripts/test_browser_pages.py --group ui` (touch setting focus).
25. Put the drive lab's agent controls on the Agents tab, and explain on the Features tab when a challenge or replay sets its own features. Validated by: `static/tests/ui-tests.js`.
26. Repaint the car in the live scene when a paint swatch is chosen, without a reload. Validated by: `scripts/test_browser_pages.py --group pages` (live garage) and `shots/05-hud/after-garage.png`.
27. Swap the vehicle body, hood camera and physics spec in place once the car stands still in a free drive, saving a drive in progress as "vehicle changed" first; challenges and watched benchmarks keep their car, with a note. Validated by: `scripts/test_browser_pages.py --group pages` (live garage) and `shots/05-hud/after-garage.png`.
28. Refuse a vehicle swap while the car moves or a replay is reviewed, with a notice saying what to do. Validated by: `scripts/test_browser_pages.py --group pages` (live garage).
29. Keep the garage choice in the URL, so a reload or a shared link keeps the car. Validated by: `scripts/test_browser_pages.py --group pages` (live garage).
30. Name the city or the challenge in the page title, so several open drives can be told apart. Validated by: `scripts/test_browser_pages.py --group pages` (live garage).
31. Light up Start new world, and name the pending change, once traffic or the seed differ from the running world. Validated by: `scripts/test_browser_pages.py --group pages` (live garage).
32. Show slider values at control size and let sliders take the row, fixing the oversized volume and dead-zone readouts. Validated by: `scripts/test_browser_pages.py --group pages` (live garage).
33. Lay settings out in two even columns so the world seed field and the clock select no longer squash or clip. Validated by: `shots/05-hud/before-settings.png` and `shots/05-hud/after-tablet-settings.png`.
34. Keep Start new world in a footer that stays visible instead of scrolling below the panel. Validated by: `shots/05-hud/after-garage.png`.
35. Show Inspect JSON in the Settings header at every width rather than only below 900 px. Validated by: `scripts/test_browser_pages.py --group ui` (inspector focus).
36. Dock the instrument cluster and the drive lab's replay deck in one bottom region, removing the `:has()` offsets from `lab.css`. Validated by: `scripts/test_500_hud_tokens.mjs` and `scripts/test_500_hud_layout.mjs`.
37. Drop the measured `--replay-h` workaround: the docked deck stands above touch controls with the rest of the HUD, and the phone minimap stands on the deck. Validated by: `scripts/test_500_hud_tokens.mjs` and `shots/05-hud/after-phone.png`.
38. Add a small reactive layout store that writes the HUD's open regions on `#hud` (`data-settings`, `data-insights`, `data-replay`, `data-touch`, `data-map`, `data-trip`) for the stylesheet. Validated by: `scripts/test_500_hud_layout.mjs`.
39. Turn an open insights drawer into a bottom sheet on narrow screens. Validated by: `shots/05-hud/after-phone-insights.png`.
40. Keep the cluster docked at the bottom between 761 and 1080 px instead of jumping above the side panels. Validated by: `shots/05-hud/after-tablet-settings.png`.
41. Stack notices in the bottom dock above the cluster on narrow screens, so they no longer cover the replay deck. Validated by: `shots/05-hud/before-phone.png` and `shots/05-hud/after-phone.png`.
42. Draw the minimap at the screen's pixel ratio (up to 3×), keeping every coordinate in CSS pixels. Validated by: `scripts/test_500_hud_layout.mjs` and the renderer tests' minimap checks (`--group pages`).
43. Zoom the heading-up minimap between about 90, 175 and 350 m with `+` and `−` or the wheel, remembering the choice and listing the keys in the shortcut help. Validated by: `scripts/test_browser_pages.py --group pages` (live garage).
44. Show a metric scale bar in the heading-up minimap. Validated by: `scripts/test_500_hud_layout.mjs` and `shots/05-hud/after-default.png`.
45. Skip minimap drawing while the page or the map is hidden. Validated by: `scripts/test_browser_pages.py --group pages` (live garage).
46. Give route lookups and suggested drives a 20 s limit that ends in a message instead of an endless busy state. Validated by: `scripts/test_500_hud_layout.mjs`.
47. Keep notices up long enough to read, at about 250 words a minute, never shorter than asked, and let only alerts interrupt a screen reader. Validated by: `scripts/test_500_hud_layout.mjs` and `static/tests/ui-tests.js`.
48. Let Escape close Settings and then the insights drawer, after the shortcut help and the inspector. Validated by: `scripts/test_browser_pages.py --group pages` (live garage).
49. Add Reset HUD layout to the Controls tab, returning the trip card, drawer, settings tab, inspector tab and minimap zoom to their first views. Validated by: `scripts/test_browser_pages.py --group pages` (live garage).
50. Explain on the loading page when JavaScript is off, and show a startup failure's underlying cause (such as the WebGL error) under Technical details. Validated by: `scripts/test_500_hud_tokens.mjs` and `scripts/test_browser_pages.py --group ui` (startup recovery).
