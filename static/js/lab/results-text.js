// Text forms of the leaderboard's tables: Markdown to paste into an issue or a pull request, a shell
// script of replay commands, and the envelope every exported JSON file carries. Pure functions,
// checked in Node (scripts/test_k3_leaderboard-demo_text.mjs).

const cell = (value) =>
  String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .replaceAll("\\", "\\\\")
    .replaceAll("|", "\\|");

// A GitHub-flavoured Markdown table. `align` is "l" or "r" per column (left by default).
export function markdownTable(headers, rows, align = []) {
  const line = (values) => `| ${values.map(cell).join(" | ")} |`;
  const rule = headers.map((_, i) => (align[i] === "r" ? "---:" : "---"));
  return [line(headers), `| ${rule.join(" | ")} |`, ...rows.map((row) => line(headers.map((_, i) => row[i])))].join(
    "\n",
  );
}

// A table with the caption and the address of the view it was copied from.
export function markdownExport(title, headers, rows, { url = null, align = [], note = null } = {}) {
  const parts = [`**${cell(title)}**`, "", markdownTable(headers, rows, align)];
  if (note) parts.push("", cell(note));
  if (url) parts.push("", `Source: ${url}`);
  return `${parts.join("\n")}\n`;
}

// The fields every exported JSON file starts with, so a file found later says what it is.
export const EXPORT_FORMAT = "jev-results-export/1";
export function exportEnvelope(kind, { version, url = null, now = new Date(), shown = null, of = null } = {}) {
  return {
    format: EXPORT_FORMAT,
    kind,
    version,
    exported_at: now.toISOString(),
    source: "data/results.json",
    ...(url ? { page: url } : {}),
    ...(shown !== null ? { rows_shown: shown, rows_available: of } : {}),
  };
}

// A bash script that replays each recording in turn against a running local server and stops at the
// first that does not play out as recorded.
export function replayScript(rows, { title = "Published replays" } = {}) {
  const lines = [
    "#!/usr/bin/env bash",
    `# ${title}: ${rows.length} recording${rows.length === 1 ? "" : "s"}, replayed from the saved answers with no model call.`,
    "# Start the server first (uv run server.py) and run this from the repository root.",
    "set -euo pipefail",
    "",
  ];
  for (const row of rows) {
    const comment = [row.driverName ?? row.driver, row.label, row.track === "open" ? "open track" : "guarded track"]
      .filter(Boolean)
      .join(", ")
      .replace(/[\r\n]+/g, " ");
    lines.push(`# ${comment}`);
    if (row.sourceCommit) lines.push(`# recorded at ${row.sourceCommit}${row.engine ? ` on ${row.engine}` : ""}`);
    lines.push(row.command, "");
  }
  lines.push(`echo "Replayed ${rows.length} recording${rows.length === 1 ? "" : "s"}."`);
  return `${lines.join("\n")}\n`;
}

// The port a replay command should name: the page's own on the local app, 8322 in the demo or when
// the address carries none.
export function replayPort(locationPort, demo) {
  const port = Number(locationPort);
  return !demo && Number.isInteger(port) && port > 0 && port < 65536 ? port : 8322;
}
