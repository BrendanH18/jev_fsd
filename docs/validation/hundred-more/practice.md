# Offline practice catalog

The [practice catalog](../../../scripts/practice_catalog.mjs) reads the Drive Lab registries,
a browser practice backup if supplied, and the bundled map data when asked for routes.
It works offline with Node 22. See the [Drive Lab guide](../../drive-lab.md#offline-practice-catalog)
for commands and [the focused check](../../../scripts/test_practice_catalog.mjs) for coverage.

51. Browse the authored challenges, both road tests and compound drives in one catalog.
52. Search titles, IDs, lessons and locations with the library's accent-insensitive, all-terms search.
53. Select exact drive IDs in your input order to build a shortlist.
54. Narrow the catalog by bundled map or province.
55. Match authored weather and time conditions, with alternatives within each filter.
56. Find drills by difficulty label or hazard ID.
57. Select drives that require parking or drives that finish without it.
58. Read each drive's description and coaching lesson in a detailed report.
59. Compare road-test examiner styles, demerit allowances and time limits.
60. Open the authored manual drive from a generated link to your local app or demo.
61. Export versioned JSON with the authored configuration and seed for each drive.
62. Export a spreadsheet-ready CSV with setup, links, progress and optional route details.
63. Inspect a browser practice backup using the same validator as the Drive Lab.
64. Filter by untried, attempted, completed or passed using current authored versions.
65. Order drives by least practised or by most recently tried.
66. See each attempted drive's attempt count, last try and best challenge score.
67. Review each road test's pass count and best examiner result, including demerits and failures.
68. Count progress over the filtered catalog and break it down by kind, map, province, weather or time.
69. Identify saved progress for unknown drives or records stored in the wrong part of the backup.
70. Identify records made under a different authored version and see the saved and current versions.
71. Get a next-drive suggestion that prioritizes unfinished attempts and can prefer the previous drive's city.
72. Measure each initial route's driven length from its geometry on the bundled map.
73. Read each initial route's ordered streets, lane indices and start and finish offsets.
74. See the planned turns and count the signal- and stop-controlled edges on the initial route.
75. Locate the authored parking gap and measure its available length for parking drives.
