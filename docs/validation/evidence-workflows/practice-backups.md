# Combine private Drive Lab progress backups

Export a progress backup from each browser profile. Pass the files in the order you want them
numbered in the report.

```sh
node --experimental-default-type=module scripts/merge_practice_backups.mjs \
  --backups laptop.json,desktop.json
```

The command validates both files using the app's import rules. It keeps records that belong to
one backup and keeps one copy of identical records. A progress backup stores totals for each
drive. It cannot tell which individual attempts were included in two different totals. A
conflict therefore lists the source numbers and each distinct record for you to choose from.

When there is a conflict, select the record to keep by its section and authored drive ID.

```sh
node --experimental-default-type=module scripts/merge_practice_backups.mjs \
  --backups laptop.json,desktop.json --choose practice/door-zone=2 --output combined.json
```

Use `road_tests/ID=N` for a road test. Multiple choices are comma-separated. The command exits 1
while any conflict remains and leaves an existing output file alone. When all records resolve,
`--output` writes a separate native JSON backup. Import it in Drive Lab to replace that profile's
progress. The merge report and output backup contain private progress data and timestamps.
