# Review an outside-driver submission offline

Use [submission preflight](../../../scripts/driver_submission.mjs) to inspect a bundle before
starting the simulator. Preflight checks that the manifest, report and decision tape agree.
It explains the declared suite classification and compares the required source commit, Node
release and V8 build with the selected checkout and the Node process running the command.

```sh
node --experimental-default-type=module scripts/driver_submission.mjs preflight \
  --bundle /tmp/drive-submission.json.gz --checkout /tmp/jev-replay-checkout --json
```

A published submission report can be supplied in the same way. Its adjacent tape must
match the stored SHA-256. Use `--expect-sha256 HASH` to compare the supplied file itself
with a separately obtained digest. Use `--check` to make a checkout or runtime mismatch
fail the command. Without it, an internally consistent artifact can still be inspected on
a different checkout or runtime. A mismatch within the artifact fails either way.

Before packing, pass the recording and report as separate files:

```sh
node --experimental-default-type=module scripts/driver_submission.mjs preflight \
  --recording /tmp/drive-tape.json.gz --report /tmp/drive-report.json
node --experimental-default-type=module scripts/driver_submission.mjs pack --check \
  --recording /tmp/drive-tape.json.gz --report /tmp/drive-report.json \
  --out /tmp/drive-submission.json.gz
```

Checked packing validates the artifacts and requires a clean recorded source commit before
it writes the bundle. Finished drive observations remain inspectable even when a drive failed.
To examine a specific verdict and its tape outcomes, select it by drive ID:

```sh
node --experimental-default-type=module scripts/driver_submission.mjs inspect \
  --bundle /tmp/drive-submission.json.gz --drive door-zone --json
```

The selected drive output includes its saved result and counts of recorded answers, timeouts,
cancellations, errors and local driver failures where present. To finish verification, start
the simulator from the matching checkout and run the
[documented verification workflow](../../agents.md#submit-a-verifiable-drive). Verification
checks the selected checkout before it contacts the server. A passing preflight does not
supply replay evidence.
