# Saved run reporting

These 25 improvements apply to the offline [run comparison command](../../../scripts/compare_runs.mjs). The [benchmark reference](../../reference/benchmarks.md#before-and-after-runs) describes how to use it.

| ID | Improvement |
|---|---|
| 026 | Reject blank drive IDs and name the affected report side. |
| 027 | Reject duplicate drive IDs so each recorded row has an unambiguous counterpart. |
| 028 | Reject arrays and other non-object values in report configuration and summary fields. |
| 029 | Reject JSON numbers outside JavaScript's finite range before they can be compared as null. |
| 030 | Read either report from standard input for shell pipelines. |
| 031 | Detect gzip input from standard input by its header. |
| 032 | Stream the comparison as JSON with `--json -`. |
| 033 | Compress the JSON comparison when the destination ends in `.gz`. |
| 034 | Protect both inputs, including unpaired directory reports and files redirected into stdin, from being overwritten through an output path alias. |
| 035 | Reject a JSON export and Markdown append that resolve to the same destination. |
| 036 | Accept literal report paths beginning with `--` after the option terminator. |
| 037 | Select drive IDs by glob with `--match`. |
| 038 | Omit named drives with `--exclude`, including within a positive selection. |
| 039 | Flag exact IDs missing from the compared reports and catch selections that produce no drives. |
| 040 | Pair remaining plain and gzipped reports with the same base name after pairing exact names. |
| 041 | Treat an explicit guarded benchmark track like the default guarded track in historical reports. |
| 042 | Show the before and after values for differing run conditions. |
| 043 | Flag recorded Arena scenario conditions that differ between paired drives. |
| 044 | Report a verdict becoming known or unknown separately from a pass-to-fail or fail-to-pass change. |
| 045 | Gate on lost passes with `--check-regressions`, even when an unrelated new pass offsets the loss. |
| 046 | Give the regression gate an incomplete result when reports, planned drives, counterpart drives or boolean verdicts are missing. |
| 047 | Surface early-stop reasons and catch checkpoints in the regression gate even when their recorded drives match. |
| 048 | Honor `--limit` in Markdown for more than three differences per drive. |
| 049 | Detect legacy held-out reports from reserved seeds and show their aggregate comparison without individual route details. |
| 050 | Keep text and Markdown to the report overview with `--summary-only`. |

## Verification

Boat (Node 22) passed the [comparison CLI cases](../../../scripts/test_saved_run_comparison_cli.mjs),
the [existing comparison tests](../../../scripts/test_k2_bench-results_compare.mjs) and the
[committed saved artifact checks](../../../scripts/test_k2_bench-results_saved.mjs). The focused
suite compares synthetic plain and gzipped reports through the CLI, including paired conditions,
exit statuses, coverage gaps, output safety and redaction.
