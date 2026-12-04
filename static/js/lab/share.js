import { appUrl, copyText } from "../common.js";
import { downloadBlob } from "../ui/export.js";

export function exportFilename(report, ext = "json", prefix = "jev") {
  const raw = report?.config?.challenge || report?.title || "drive";
  const slug =
    String(raw)
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48)
      .replace(/-+$/, "") || "drive";
  const date =
    report?.started_at && Number.isFinite(Date.parse(report.started_at)) ? new Date(report.started_at) : new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `${prefix}-${slug}-${stamp}.${ext}`;
}

export function driveLink(config, base = appUrl()) {
  const url = new URL(base);
  url.search = "";
  url.hash = "";
  for (const key of ["challenge", "map", "seed", "weather", "time", "traffic", "car", "clock", "quality", "drive"]) {
    if (config?.[key] != null) url.searchParams.set(key, String(config[key]));
  }
  return url.href;
}

export async function copyDriveLink(config) {
  const link = driveLink(config);
  if (!(await copyText(link))) {
    const error = new Error("Clipboard unavailable. Select and copy this link:");
    error.link = link;
    throw error;
  }
  return link;
}

// The score card's line for a challenge drive: the verdict of the challenge's own audit (`verdict`
// is lab/drive-history.js historyVerdict), which the coaching score beside it does not show.
export function cardCaption(report, verdict) {
  if (!report?.config?.challenge || !verdict) return null;
  if (verdict.pass) return report.driver === "manual" ? "CLEAN ARRIVAL · CHALLENGE PASSED" : "CHALLENGE PASSED";
  return `CHALLENGE NOT PASSED · ${verdict.failures.join(", ").toUpperCase()}`.slice(0, 80);
}

export async function exportDriveCard(report, config = {}, verdict = null) {
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 675;
  const ctx = canvas.getContext("2d");
  const bg = ctx.createLinearGradient(0, 0, 1200, 675);
  bg.addColorStop(0, "#101f2a");
  bg.addColorStop(1, "#070c14");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1200, 675);
  ctx.strokeStyle = "#263d4a";
  ctx.lineWidth = 1;
  for (let i = 0; i < 19; i++) {
    ctx.beginPath();
    ctx.moveTo(600 + i * 45, 0);
    ctx.lineTo(170 + i * 85, 675);
    ctx.stroke();
  }
  ctx.fillStyle = "#83d9c4";
  ctx.font = "bold 22px system-ui";
  ctx.fillText("JEV / DRIVE LAB", 70, 75);
  ctx.fillStyle = "#f3f6f9";
  ctx.font = "bold 48px system-ui";
  let title = report.title;
  const glyphs = Array.from(title);
  if (ctx.measureText(title).width > 1040) {
    do {
      glyphs.pop();
      title = `${glyphs.join("")}…`;
    } while (glyphs.length && ctx.measureText(title).width > 1040);
  }
  ctx.fillText(title, 70, 157);
  ctx.fillStyle = "#a2b6c6";
  ctx.font = "24px system-ui";
  ctx.fillText(report.map, 72, 204);
  ctx.fillStyle = report.qualified ? "#83d9c4" : "#a2b6c6";
  ctx.font = "bold 166px system-ui";
  ctx.fillText(report.qualified ? String(report.score) : "—", 60, 393);
  ctx.font = "24px system-ui";
  ctx.fillText(report.qualified ? `GRADE ${report.grade} / 100` : "PRACTICE DRIVE", 74, 437);
  const labels = { safety: "Safety", legality: "Road rules", comfort: "Smoothness", control: "Control" };
  Object.entries(report.categories).forEach(([key, score], i) => {
    const y = 282 + i * 54;
    ctx.fillStyle = "#b6c6d0";
    ctx.font = "19px system-ui";
    ctx.fillText(labels[key], 525, y);
    ctx.fillStyle = "#233845";
    ctx.fillRect(680, y - 17, 320, 10);
    ctx.fillStyle = "#83d9c4";
    ctx.fillRect(680, y - 17, score * 3.2, 10);
    ctx.fillStyle = "#ecf5f9";
    ctx.fillText(String(score), 1026, y);
  });
  ctx.fillStyle = "#a2b6c6";
  ctx.font = "21px system-ui";
  ctx.fillText(
    `${report.driver.toUpperCase()}  ·  ${(report.distance_m / 1000).toFixed(2)} km  ·  ${Math.round(report.elapsed_s)} s  ·  ${config.weather || "dry"}  ·  ${report.status}${report.branched ? " · replay branch" : report.modified ? " · modified" : ""}`,
    74,
    511,
  );
  const caption = cardCaption(report, verdict);
  if (caption) {
    ctx.fillStyle = verdict.pass ? "#83d9c4" : "#e8a0a0";
    ctx.font = "bold 20px system-ui";
    ctx.fillText(caption, 74, 551);
  }
  ctx.fillStyle = "#83d9c4";
  ctx.font = "bold 24px system-ui";
  ctx.fillText("Can you beat this drive?", 74, 596);
  ctx.fillStyle = "#8da3b1";
  ctx.font = "17px system-ui";
  ctx.fillText("github.com/BrendanH18/OpenStreetDrive · Simulation coaching model v1", 74, 630);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Could not create the image.");
  downloadBlob(exportFilename(report, "png", "jev-card"), blob);
}
