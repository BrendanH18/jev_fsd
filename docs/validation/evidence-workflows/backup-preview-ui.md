# Preview a progress backup in Drive Lab

Open **Drive Lab → Challenges → Progress backup → Import JSON** and choose a native progress backup. The preview counts challenge and road-test records separately. It lists how many the restore would add, replace, remove or keep unchanged. Selecting a file leaves both saved collections untouched.

Open **Inspect changes to challenges** or **Inspect changes to road tests** to review individual drives. A replacement shows the saved and incoming values for each changed field. You can see whether a challenge would lose attempts or a clean score, or whether a road test's best attempt, pass count or demerits would change. A record missing from the backup is shown under **Remove**. A drive from an older library can still appear by its saved ID.

**Cancel import** returns focus to the file chooser. **Restore this backup** proceeds through the existing replacement confirmation when it would overwrite nonempty saved progress. The importer strips unrecognized metadata, validates both collections before writing and restores the original values if a write fails. Identical stored collections need no write. A preview calls out locally unreadable data that the restore would clear.

If saved progress changes while the preview is open, selecting **Restore this backup** refreshes the comparison. Review the new counts before restoring. The model also checks for changes while the replacement confirmation is open. A backup stays in the browser throughout the preview and restore.

The Node checks cover validation, unchanged values, excluded private fields, changed local progress and rollback. The Chromium check opens a file through the challenge library, expands both collections with the keyboard, cancels, refreshes a stale preview and restores with consent. [Practice library checks](../../../scripts/test_practice_library.mjs) · [Drive Lab browser check](../../../scripts/test_500_lab_arena_browser.py)
