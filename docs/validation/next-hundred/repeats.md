# Arena repeat preparation and collection

These changes support the [open-track repeat plan](../arena-repeat-plan.md). Both commands
work offline.

| Item | Implemented behavior |
| --- | --- |
| 076 | Preview preflight with `--dry-run` before creating a plan. |
| 077 | Export preflight commands as JSON argument arrays for use without a shell. |
| 078 | Print an individual replay-check command for each complete tape. |
| 079 | Assemble the comparison command from the exact planned filenames. |
| 080 | Choose the loopback server port for the generated recording commands. |
| 081 | Reject reserves written as hexadecimal or scientific notation in the USD field. |
| 082 | Show the number of drives per repeat and across the full plan in preflight JSON. |
| 083 | Sum collected spend across distinct attempts and flag duplicate tapes. |
| 084 | Inventory every expected tape and report without reading recording payloads. |
| 085 | Export the inventory as JSON with file paths, sizes, and statuses. |
| 086 | Return a failing exit status if any selected pair is incomplete under `--check`. |
| 087 | Report whether the consolidated comparison file already exists. |
| 088 | Identify partial tapes and show the number of finished drives. |
| 089 | Flag a missing summary independently of a complete tape and still expose the replay command. |
| 090 | Recognize a valid standalone summary while its tape is missing. |
| 091 | Flag symlinks and other non-regular files occupying artifact paths. |
| 092 | Flag zero-byte artifact placeholders. |
| 093 | Flag an artifact assigned to the wrong driver slot or recorded with a different model or provider configuration. |
| 094 | Flag an artifact recorded on the wrong track. |
| 095 | Reject verified collection from a dirty source or a different commit. |
| 096 | Check Node and V8 provenance against the pin. |
| 097 | Check the tape's map fingerprints and authored drives against the frozen suite. |
| 098 | Diagnose which drive's verdict disagrees between tape and summary. |
| 099 | Check pass, cost and flagged-choice totals against the drive rows and tape. |
| 100 | Limit inventory and completeness checks to a planned driver. |

The implementation is in [preflight](../../../scripts/preflight_repeats.mjs) and the
[workspace inventory](../../../scripts/repeat_workspace.mjs). The
[repeat preflight test](../../../scripts/test_repeat_preflight.mjs) uses synthetic tapes and
summaries to exercise preparation, collection, and comparison on Boat.
