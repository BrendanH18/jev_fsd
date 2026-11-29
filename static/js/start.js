// Catch module-download failures as well as map/WebGL startup errors.
const retry = document.querySelector("#retry-start");
const freeDrive = document.querySelector("#start-free-drive");
const loading = document.querySelector("#loading");
const mark = document.querySelector(".loading-mark");
const message = document.querySelector("#loading-text");
retry.addEventListener("click", () => location.reload());
// (the remembered HUD theme and size before anything draws, so a light HUD does not start dark)
import("./ui/hud-look.js").then(({ applyStoredLook }) => applyStoredLook()).catch(() => {});
// (a step meter and a note if startup runs slow; ui/loading.js)
let stopFollowing = () => {};
const loadingHelpers = import("./ui/loading.js")
  .then((helpers) => {
    stopFollowing = helpers.followLoading({
      text: message,
      meter: document.querySelector("#loading-meter"),
      step: document.querySelector("#loading-step"),
      slow: document.querySelector("#loading-slow"),
    });
    return helpers;
  })
  .catch(() => null);

import("./main.js")
  .then(({ boot }) => boot())
  .then(() => stopFollowing())
  .catch(async (error) => {
    console.error(error);
    stopFollowing();
    document.querySelector("#loading-meter").hidden = true;
    document.querySelector("#loading-step").hidden = true;
    loading.hidden = false;
    mark.hidden = true;
    document.querySelector("#hud").hidden = true;
    document.querySelector("#view").inert = true;
    message.setAttribute("role", "alert");
    message.textContent = `Could not start the simulator: ${error?.message || "loading failed"}`;
    // (the underlying cause, such as the WebGL error behind "3D graphics could not start", for bug reports)
    const causes = [];
    for (let cause = error?.cause; cause && causes.length < 4; cause = cause.cause)
      causes.push(String(cause?.message || cause));
    const details = document.querySelector("#loading-details");
    if (details && causes.length) {
      document.querySelector("#loading-details-text").textContent = causes.join("\n");
      details.hidden = false;
    }
    retry.hidden = false;
    const url = new URL(location.href);
    if (url.search) {
      for (const key of ["challenge", "replay", "explore", "bbox", "map"]) url.searchParams.delete(key);
      url.searchParams.set("drive", "manual");
      freeDrive.href = url;
      freeDrive.hidden = false;
    }
    retry.focus({ preventScroll: true });
    // (what to try for the likely cause, and the whole report for a bug)
    const helpers = await loadingHelpers;
    if (!helpers) return;
    const hint = helpers.startupHint(error);
    if (hint) {
      document.querySelector("#loading-hint-text").textContent = hint.text;
      const link = document.querySelector("#loading-hint-link");
      if (hint.href) {
        link.href = hint.href;
        link.textContent = hint.label;
        link.hidden = false;
      }
      document.querySelector("#loading-hint").hidden = false;
    }
    const copy = document.querySelector("#copy-startup-details");
    copy.hidden = false;
    copy.addEventListener("click", async () => {
      let copied = false;
      try {
        await navigator.clipboard.writeText(helpers.startupReport(error));
        copied = true;
      } catch {
        copied = false;
      }
      copy.textContent = copied ? "Details copied" : "Copying is blocked; select the details instead";
    });
  });
