# Set a practice goal in Drive Lab

From the driving screen, open **More → Challenges → Practice goal**. Choose an objective, a drive scope and a target, then select **Save goal**. Your current progress counts immediately. You can close the editor and still see how much remains. A goal for one drive includes a link to practise it manually with its authored settings.

| Objective | What counts |
| --- | --- |
| Manual attempts | Every recorded manual attempt on the selected drive or across all challenges, compound drives and road tests, including attempts that ended early. |
| Different drives finished cleanly | Each challenge or compound drive with a saved clean finish counts once. Choose one drive to aim for its first clean finish, or set a target across the collection. |
| Examiner passes | Each recorded road-test pass, including repeat passes. Choose a specific test or both tests together. |
| Practice days in the latest 20 reports | Each UTC start date with an eligible manual drive in the browser’s most recent 20 saved Drive Reports. Multiple drives on one date count once. Older days can disappear when reports are deleted or displaced by newer drives. |

Only unchanged manual drives on the current authored version count. Challenge library filters leave the goal scope in effect. Restoring or resetting compact practice progress recalculates attempts, clean finishes and passes. Day goals use the separate Drive History. An unreadable collection shows **Progress unavailable** for goals that depend on it.

**Replace goal** saves a different target, objective or scope. **Remove goal** clears the preference and preserves your drives. A goal pinned to a retired or updated drive stays available to replace or remove. In another tab, a saved goal or counted record changing updates the open goal panel. A stale save asks you to review the current selection. Browsers with Web Locks serialize goal replacement and removal across tabs.

The browser stores one preference containing the objective, scope, target and scoped drive version. The goal uses existing progress and report storage. Practice backups contain the compact progress records. To share selected practice history or count repeated clean finishes from an export, use the [offline practice portfolio](practice-portfolio.md).

The [goal checks](../../../scripts/test_practice_goals.mjs) cover authored scope, evidence, limits, storage and version changes. The [Chromium check](../../../scripts/practice_goals_browser.py) uses a report produced by finishing a drive, keyboard controls, a narrow viewport and two same-origin tabs.

Verified on Boat against 60 challenges, one compound drive and two road tests. Chromium passed the goal workflow at 1440 × 900 and checked the editor and practice link at 390 × 844. The same run passed all 29 existing browser practice-library assertions.
