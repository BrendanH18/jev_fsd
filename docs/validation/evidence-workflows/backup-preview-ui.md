# Preview a progress backup in Drive Lab

Open **Drive Lab → Challenges → Progress backup → Import JSON** and choose a native progress backup. The preview counts challenge and road-test records separately. It lists how many the restore would add, replace, remove or keep unchanged. Selecting a file leaves both saved collections untouched.

Open **Inspect changes to challenges** or **Inspect changes to road tests** to review individual drives. A replacement shows the saved and incoming values for each changed field. You can see whether a challenge would lose attempts or a clean score, or whether a road test's best attempt, pass count or demerits would change. A record missing from the backup is shown under **Remove**. A drive from an older library can still appear by its saved ID.

**Cancel import** returns focus to the file chooser. **Restore this backup** proceeds through the existing replacement confirmation when it would overwrite nonempty saved progress. The importer strips unrecognized metadata, validates both collections before writing and restores the original values if a write fails. Identical stored collections need no write. A preview calls out locally unreadable data that the restore would clear.

If saved progress changes while the preview is open, selecting **Restore this backup** refreshes the comparison. Review the new counts before restoring. The model also checks for changes while the replacement confirmation is open. A backup stays in the browser throughout the preview and restore.

On browsers with Web Locks, challenge saves, road-test saves, imports, resets and JSON exports take turns under one lock shared by tabs on the same origin. Confirmation happens before the restore requests the lock. Once it acquires the lock, the restore checks both collections against the preview again. Cancelling a queued restore leaves progress untouched. The finish report waits for the saved outcome, and an export reads both collections together.

On browsers without Web Locks, Drive Lab keeps its existing local-storage operations, snapshot checks and rollback. Simultaneous operations in different tabs can still overlap there. If a browser offers Web Locks but refuses the request, Drive Lab reports the operation as unavailable.

If a finish is waiting on another tab, switching cities, applying world settings or starting another authored drive in the same tab waits for progress and drive history to be saved. Explorer shows the destination city while it waits. Closing the tab or using the browser's reload control can interrupt a pending save.

The Node checks cover validation, unchanged values, excluded private fields, changed local progress and rollback. The Chromium check opens a file through the challenge library, expands both collections with the keyboard, cancels, refreshes a stale preview and restores with consent. [Practice library checks](../../../scripts/test_practice_library.mjs) · [Drive Lab browser check](../../../scripts/test_500_lab_arena_browser.py)

The two-tab Chromium check holds the origin lock in a second page and observes pending lock requests. It checks that a finish publishes once, that intervening challenge and road-test saves invalidate a previously approved restore, that an export sees both saves, and that cancel and reset work while queued. The fallback check exercises a missing Web Locks API and a refused lock request. [Two-tab check](../../../scripts/test_500_lab_arena_browser.py) · [Fallback check](../../../scripts/test_5k_lab_practice.mjs)
