import { h } from "../common.js";

function csvCell(value) {
  let s = value == null ? "" : String(value);
  // Keep imported labels as text if a spreadsheet interprets the CSV.
  if (typeof value === "string" && /^\s*[=+@-]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

// One download path for every lab export: the link is attached before it is clicked, which some
// browsers require, and its object URL is released after the download starts.
export function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = h("a", { href: url, download: filename, hidden: true });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadFile(filename, content, type) {
  downloadBlob(filename, new Blob([content], { type }));
}

// The CSV text a download contains (a byte-order mark so spreadsheets read UTF-8, CRLF line ends).
export function csvText(headers, rows) {
  const lines = [headers.map(csvCell).join(","), ...rows.map((r) => r.map(csvCell).join(","))];
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

export function downloadCsv(filename, headers, rows) {
  downloadFile(filename, csvText(headers, rows), "text/csv;charset=utf-8");
}

export function downloadJson(filename, payload) {
  downloadFile(filename, `${JSON.stringify(payload, null, 2)}\n`, "application/json;charset=utf-8");
}
