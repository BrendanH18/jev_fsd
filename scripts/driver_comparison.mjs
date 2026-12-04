// Keep published benchmarks comparable to the version and street pack used for the driver check.
export function publishedDrives(leaderboard, track, selected, authored = []) {
  const conditions = new Map(authored.map((drive) => [`${drive.map}/${drive.id}`, drive]));
  if (!Array.isArray(leaderboard?.rows)) throw new Error("The published leaderboard needs a rows array.");
  const rows = leaderboard.rows
    .filter(
      (row) =>
        row?.recording &&
        !row.map &&
        (row.track ?? "guarded") === track &&
        typeof row.date === "string" &&
        typeof row.driver === "string" &&
        Array.isArray(row.drives) &&
        (row.mode === undefined || row.mode === "lockstep"),
    )
    .sort((a, b) => b.date.localeCompare(a.date));
  const drivers = new Map();
  for (const row of rows) {
    if (!drivers.has(row.driver)) drivers.set(row.driver, new Map());
    const drives = drivers.get(row.driver);
    for (const drive of row.drives) {
      if (typeof drive?.map !== "string" || typeof drive.id !== "string") continue;
      const key = `${drive.map}/${drive.id}`;
      const current = selected.get(key);
      if (!current || drives.has(key) || drive.version !== current.version || drive.pack !== current.pack) continue;
      if (drive.seed !== undefined && current.seed !== undefined && drive.seed !== current.seed) continue;
      const { weather, time } = conditions.get(key) ?? current;
      if (drive.weather !== undefined && weather !== undefined && drive.weather !== weather) continue;
      if (drive.time !== undefined && time !== undefined && drive.time !== time) continue;
      drives.set(key, { ...drive, date: row.date });
    }
  }
  return drivers;
}

// ---------------------------------------------------------------------------------------------
// A saved comparison (check_driver.mjs --out comparison.json.gz), read again without driving

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

// Check the shape check_driver.mjs writes, so a wrong file fails with what is missing.
export function readComparison(value) {
  if (!isObject(value) || !isObject(value.tracks) || typeof value.set !== "string")
    throw new Error("Expected a comparison saved by check_driver.mjs --out (an agent, a set and tracks).");
  const tracks = Object.entries(value.tracks);
  if (!tracks.length) throw new Error("The comparison has no tracks.");
  for (const [track, entry] of tracks) {
    if (track !== "guarded" && track !== "open") throw new Error(`Unknown track "${track}" in the comparison.`);
    if (!isObject(entry) || !Array.isArray(entry.drives)) throw new Error(`The ${track} track has no drives.`);
    for (const [i, drive] of entry.drives.entries())
      if (!isObject(drive) || typeof drive.id !== "string" || typeof drive.pass !== "boolean")
        throw new Error(`The ${track} track drive ${i + 1} needs an id and a boolean verdict.`);
  }
  return value;
}

const versus = (drives, other) => {
  const counts = { ahead: [], behind: [], both_pass: 0, both_fail: 0, unmatched: 0 };
  for (const drive of drives) {
    const theirs = other(drive);
    if (!theirs || typeof theirs.pass !== "boolean") counts.unmatched++;
    else if (drive.pass && !theirs.pass) counts.ahead.push(drive.id);
    else if (!drive.pass && theirs.pass) counts.behind.push(drive.id);
    else if (drive.pass) counts.both_pass++;
    else counts.both_fail++;
  }
  return counts;
};

// For one track: your pass count, and against Rules, the cautious starter and each published driver
// the drives you pass and they fail (ahead), the reverse (behind) and the ties.
export function comparisonStanding(entry) {
  const { drives } = entry;
  const published = new Set(drives.flatMap((drive) => Object.keys(drive.published ?? {})));
  return {
    drives: drives.length,
    passed: drives.filter((drive) => drive.pass).length,
    failed: drives.filter((drive) => !drive.pass).map((drive) => ({ id: drive.id, failures: drive.failures ?? [] })),
    ...(drives.some((drive) => drive.rules) ? { rules: versus(drives, (drive) => drive.rules) } : {}),
    ...(drives.some((drive) => drive.cautious) ? { cautious: versus(drives, (drive) => drive.cautious) } : {}),
    published: Object.fromEntries(
      [...published].sort().map((driver) => [driver, versus(drives, (drive) => drive.published?.[driver])]),
    ),
  };
}

const standingLine = (name, counts) =>
  `${name}: ahead on ${counts.ahead.length}, behind on ${counts.behind.length}, both pass ${counts.both_pass}, both fail ${counts.both_fail}${
    counts.unmatched ? `, ${counts.unmatched} without a matching result` : ""
  }`;

export function comparisonText(comparison, { track } = {}) {
  const lines = [`${comparison.agent ?? "driver"} on ${comparison.set}`];
  for (const [name, entry] of Object.entries(comparison.tracks)) {
    if (track && track !== name) continue;
    const standing = comparisonStanding(entry);
    lines.push(`${name} track: passed ${standing.passed} of ${standing.drives}`);
    if (standing.rules) lines.push(`  ${standingLine("against Rules", standing.rules)}`);
    if (standing.cautious) lines.push(`  ${standingLine("against the cautious starter", standing.cautious)}`);
    for (const [driver, counts] of Object.entries(standing.published))
      lines.push(`  ${standingLine(`against ${driver}`, counts)}`);
    for (const failed of standing.failed)
      lines.push(`  FAIL ${failed.id}${failed.failures.length ? `: ${failed.failures.join(", ")}` : ""}`);
    if (standing.rules?.behind.length)
      lines.push(`  Rules passes, this driver fails: ${standing.rules.behind.join(", ")}`);
  }
  return lines.join("\n");
}

const verdictCell = (drive) =>
  !drive || typeof drive.pass !== "boolean"
    ? "—"
    : drive.pass
      ? "pass"
      : `FAIL${drive.failures?.length ? ` (${drive.failures.join(", ")})` : ""}`;

// One Markdown table per track: each drive with your verdict beside Rules, the cautious starter and
// the published drivers.
export function comparisonMarkdown(comparison, { track } = {}) {
  const cell = (value) => String(value).replaceAll("|", "\\|");
  const out = [`## Driver check: ${cell(comparison.agent ?? "driver")} on ${cell(comparison.set)}`, ""];
  for (const [name, entry] of Object.entries(comparison.tracks)) {
    if (track && track !== name) continue;
    const standing = comparisonStanding(entry);
    const others = Object.keys(standing.published);
    const columns = [
      "Drive",
      "This driver",
      ...(standing.rules ? ["Rules"] : []),
      ...(standing.cautious ? ["Cautious"] : []),
      ...others,
    ];
    out.push(`### ${name} track: ${standing.passed} of ${standing.drives} passed`, "");
    out.push(`| ${columns.map(cell).join(" | ")} |`, `|${columns.map(() => "---").join("|")}|`);
    for (const drive of entry.drives)
      out.push(
        `| ${[
          drive.id,
          verdictCell(drive),
          ...(standing.rules ? [verdictCell(drive.rules)] : []),
          ...(standing.cautious ? [verdictCell(drive.cautious)] : []),
          ...others.map((driver) => verdictCell(drive.published?.[driver])),
        ]
          .map(cell)
          .join(" | ")} |`,
      );
    out.push("");
  }
  return out.join("\n");
}

// What moved between two saved comparisons of one driver (before and after a change to it): per
// track, the drives now passing (fixed), now failing (broken), and those only one run has.
export function comparisonDelta(before, after) {
  if (before.set !== after.set) throw new Error(`The comparisons cover different sets (${before.set}, ${after.set}).`);
  const tracks = {};
  for (const [name, entry] of Object.entries(after.tracks)) {
    const earlier = before.tracks[name];
    if (!earlier) continue;
    const old = new Map(earlier.drives.map((drive) => [`${drive.map}/${drive.id}`, drive]));
    const now = new Map(entry.drives.map((drive) => [`${drive.map}/${drive.id}`, drive]));
    tracks[name] = {
      fixed: [...now].filter(([key, drive]) => drive.pass && old.get(key)?.pass === false).map(([, drive]) => drive.id),
      broken: [...now]
        .filter(([key, drive]) => !drive.pass && old.get(key)?.pass === true)
        .map(([, drive]) => drive.id),
      added: [...now].filter(([key]) => !old.has(key)).map(([, drive]) => drive.id),
      removed: [...old].filter(([key]) => !now.has(key)).map(([, drive]) => drive.id),
      passed: {
        before: earlier.drives.filter((drive) => drive.pass).length,
        after: entry.drives.filter((drive) => drive.pass).length,
      },
    };
  }
  if (!Object.keys(tracks).length) throw new Error("The comparisons share no track.");
  return tracks;
}

export function deltaText(delta) {
  return Object.entries(delta)
    .flatMap(([track, d]) => [
      `${track} track: passed ${d.passed.before} before, ${d.passed.after} after`,
      ...(d.fixed.length ? [`  fixed: ${d.fixed.join(", ")}`] : []),
      ...(d.broken.length ? [`  broken: ${d.broken.join(", ")}`] : []),
      ...(d.added.length ? [`  only after: ${d.added.join(", ")}`] : []),
      ...(d.removed.length ? [`  only before: ${d.removed.join(", ")}`] : []),
    ])
    .join("\n");
}
