// Benchmark page: build the suite, run every scenario headlessly, show and save the results, and
// compare with an earlier run. window.__bench.run(opts) does the same from a script, and with
// { record: true } or { replay: "<recording name>" } records or replays a model driver's answers
// (brain/recording.js).

import { api, $, h, appUrl, copyText } from "../common.js";
import { downloadBlob, downloadCsv, downloadJson } from "../ui/export.js";
import { MapData } from "../map/mapdata.js";
import { buildSuite } from "./scenarios.js";
import { runScenario, yieldNow, suiteOptions, benchmarkConfig } from "./runner.js";
import { aggregate } from "./metrics.js";
import { driveScores, driverScores, scorePartsText, scoresText } from "./scores.js";
import { meanScoreDelta, meanScoreDeltaText, pacePartsText, scoreDeltaText, scoreLossText } from "./score-display.js";
import { passRateText } from "./stats.js";
import { CARDS, COLUMN_HELP, COLUMN_VIEWS, COLUMNS, csvTable, fmt, routeLabel } from "./columns.js";
import { costEstimateText, earlierRunsText, renderKinds, renderScoreDist, renderStrip } from "./panels.js";
import { failureCounts, savedRunMarkdown } from "./report.js";
import { buildHeldoutSuite, heldoutPlan, isHeldoutRun } from "./heldout.js";
import { CUSTOM_SUITE, suiteVersion } from "./suite-version.js";
import { coveringArray } from "./features.js";
import { WEATHER } from "../sim/weather.js";
import {
  benchmarkDownloadName,
  comparisonIssue,
  matchingRuns,
  onlyOption,
  progressText,
  rerunCommand,
  routeChanges,
  routeMatches,
  runConditionsText,
  settingsFromConfig,
  validateRunInputs,
} from "./view-options.js";
import { agentDefinitions, agentOptionLabel, agentAvailable } from "../brain/registry.js";
import { registerLlmAgents, checkLlmEndpoints } from "../brain/llm.js";
import { registerDecisionAgents, checkDecisionEndpoints } from "../brain/decision.js";
import {
  ModelRecording,
  recordingHeader,
  loadRecording,
  saveRecording,
  sameResult,
  mapFingerprint,
  checkMap,
  driverKind,
} from "../brain/recording.js";

// (the columns, cards and their formats are shared with the offline tools: bench/columns.js)

let map = null,
  status = null,
  stopRequested = false,
  running = false,
  lastRun = null;
// The suite's scores beside its saved summary (bench/scores.js), and the compared runs' scores by name.
const SCORE_KEYS = ["score", "progress", "comfort", "margin", "time_lost_s_per_km"];
const pickScores = (results) => {
  const s = driverScores(results);
  return Object.fromEntries(SCORE_KEYS.map((k) => [k, s[k]]));
};
const compareScores = new Map();
const compareRequests = new Map();
let tableSort = { key: "index", direction: 1 };
const PAGE_TITLE = document.title;
let savedRunRequest = 0;
let runController = null;
let compareError = null;
// The bundled maps, to name the one a copied command should load.
let commandMaps = [];

async function boot() {
  const params = new URLSearchParams(location.search),
    selection = params.get("bbox") || params.get("map");
  const query = selection ? `?bbox=${encodeURIComponent(selection)}` : "";
  status = await api(`/api/status${query}`);
  map = new MapData(await api(`/api/map${query}`));
  const mapSelect = $("#bench-map");
  const { maps } = await api("/api/maps").catch(() => ({ maps: [] }));
  // (a run saved by this page names its map by the pack, which only the loaded map's entry can match)
  commandMaps = maps.map((entry) => (entry.id === status.map.id ? { ...entry, name: map.pack.name } : entry));
  mapSelect.replaceChildren(
    ...(!maps.some((entry) => entry.id === status.map.id)
      ? [h("option", { value: status.map.id }, status.map.label)]
      : []),
    ...maps.map((entry) => h("option", { value: entry.id }, `${entry.name} · ${entry.city}`)),
  );
  mapSelect.value = status.map.id;
  mapSelect.addEventListener("change", () => {
    const next = new URL(location.href);
    next.searchParams.delete("bbox");
    next.searchParams.set("map", mapSelect.value);
    location.assign(next);
  });
  const syncHeldout = () => {
    $("#count").disabled = $("#seed").disabled = $("#heldout").checked;
  };
  syncHeldout();
  $("#heldout").addEventListener("change", syncHeldout);
  const syncCity = () => {
    $("#without").disabled = $("#cover").disabled = $("#features").value !== "city";
  };
  syncCity();
  $("#features").addEventListener("change", syncCity);
  $("#cover").max = String(coveringArray().length - 1);
  $("#bench-search").addEventListener("input", () => lastRun && render(lastRun));
  $("#bench-failures").addEventListener("change", () => lastRun && render(lastRun));
  $("#bench-changed").addEventListener("change", () => lastRun && render(lastRun));
  $("#bench-clear-filters").addEventListener("click", () => {
    $("#bench-search").value = "";
    $("#bench-failures").checked = false;
    $("#bench-changed").checked = false;
    if (lastRun) render(lastRun);
  });
  $("#bench-columns").addEventListener("change", () => lastRun && render(lastRun));
  // (fills the form with the shown run's conditions, so the same suite can be driven again or changed)
  $("#bench-settings").addEventListener("click", () => {
    const { config } = lastRun;
    // (a run saved by the Node runner names the map's id, one saved by this page its pack)
    const here = [map.pack.name, status.map.name, status.map.id];
    if (!here.includes(config.map)) {
      $("#status").textContent = `This run drove ${config.map_label || config.map}: choose that map first.`;
      return;
    }
    for (const [id, value] of Object.entries(settingsFromConfig(config))) {
      const field = $(`#${id}`);
      if (typeof value === "boolean") field.checked = value;
      else field.value = String(value ?? "");
    }
    syncHeldout();
    syncCity();
    $("#status").textContent =
      $("#brain").value === config.brain
        ? "The form has this run's settings."
        : `The form has this run's settings, but the driver ${config.brain} is not available here.`;
    if ($("#brain").value !== config.brain) $("#brain").value = "rules";
    showCostEstimate();
  });
  // (the compared run becomes the shown one and the other way round)
  $("#bench-swap").addEventListener("click", () => {
    const [shown, compared] = [$("#saved-run").value, $("#compare").value];
    chooseRun($("#compare"), shown);
    chooseRun($("#saved-run"), compared);
  });
  // (a report from another machine or from bench_node.mjs --json, read in the page and never uploaded)
  const openFile = async (file) => {
    if (!file || running) return;
    try {
      const data = JSON.parse(await file.text());
      validateSavedRun(data);
      savedRunRequest++;
      $("#saved-run").value = "";
      showRun(data);
      $("#status").textContent = `Viewing ${file.name}`;
    } catch (error) {
      $("#status").textContent = `Could not open ${file.name}: ${error.message}`;
    }
  };
  $("#bench-file").addEventListener("change", (event) => {
    const [file] = event.target.files;
    event.target.value = "";
    return openFile(file);
  });
  // (a report dropped anywhere on the page opens too, instead of replacing the page)
  document.body.addEventListener("dragover", (event) => {
    if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
  });
  document.body.addEventListener("drop", (event) => {
    const file = event.dataTransfer?.files[0];
    if (!file) return;
    event.preventDefault();
    openFile(file);
  });
  for (const id of ["#brain", "#count", "#heldout"]) $(id).addEventListener("change", showCostEstimate);
  // (closing the tab would lose the routes driven so far)
  globalThis.addEventListener?.("beforeunload", (event) => {
    if (running) event.preventDefault();
  });
  $("#bench-match").addEventListener("click", () => {
    const name = newestMatchingRun(lastRun);
    if (!name) {
      $("#status").textContent = "No other saved run has these conditions.";
      return;
    }
    $("#compare").value = name;
    $("#compare").dispatchEvent(new Event("change"));
  });
  // ("/" finds routes, as on most pages with a search; Escape in the search clears it)
  document.body.addEventListener("keydown", (event) => {
    const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(event.target?.tagName ?? "") || event.target?.isContentEditable;
    if (event.key === "/" && !typing && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      $("#bench-search").focus();
    } else if (event.key === "Escape" && event.target === $("#bench-search") && $("#bench-search").value) {
      $("#bench-search").value = "";
      if (lastRun) render(lastRun);
    } else if (/^[np]$/.test(event.key) && !typing && !event.ctrlKey && !event.metaKey && !event.altKey)
      stepFailure(event.key === "n" ? 1 : -1);
  });
  restoreView();
  $("#bench-csv").addEventListener("click", () => {
    const rows = tableRows(lastRun).filter(({ result }) => result);
    // (the route tags and the score's progress and pace go with the page's columns: bench/columns.js)
    const { headers, rows: cells } = csvTable(
      rows.map(({ result }) => result),
      { tagsOf: (result) => rows.find((row) => row.result === result)?.scenario.tags ?? result.tags },
    );
    // (with a matching compared run, each route's verdict there and its score change as well)
    const compared = rows.some(({ change }) => change);
    downloadCsv(
      downloadName(lastRun, "csv"),
      compared ? [...headers, "compared_verdict", "compared_change", "score_delta"] : headers,
      compared
        ? cells.map((cell, i) => [
            ...cell,
            rows[i].change?.was ?? null,
            rows[i].change?.status ?? null,
            rows[i].change?.score_delta ?? null,
          ])
        : cells,
    );
  });
  const buildRunMarkdown = (state, { scoreBreakdown = false } = {}) => {
    const { config, results, suite_version } = state;
    const stopped = state.stopped || config.stopped;
    // (with a matching compared run, the routes whose verdict moved are named too)
    const changes = comparedRoutes(state);
    const moved = changes
      ? [...changes].filter(([, change]) => change.status !== "same" && change.status !== "new")
      : [];
    const notes = changes
      ? [
          `Compared with ${$("#compare").value}: ${moved.length ? moved.map(([id, change]) => `${id} ${change.status}`).join(", ") : "no verdict changed"}`,
        ]
      : [];
    return savedRunMarkdown(
      { config, results, suite_version, ...(stopped ? { stopped: "stopped early" } : {}) },
      { notes, scoreBreakdown },
    );
  };
  $("#bench-markdown").addEventListener("click", () => {
    const text = buildRunMarkdown(lastRun);
    downloadBlob(downloadName(lastRun, "md"), new Blob([text], { type: "text/markdown;charset=utf-8" }));
  });
  const copyOr = async (text, copied, otherwise) => {
    $("#status").textContent = (await copyText(text)) ? copied : otherwise;
  };
  $("#bench-copy-md").addEventListener("click", () =>
    copyOr(
      buildRunMarkdown(lastRun, { scoreBreakdown: true }),
      "Copied the run's summary.",
      "Clipboard unavailable: use Export Markdown instead.",
    ),
  );
  $("#bench-copy-table").addEventListener("click", () => {
    const rows = tableRows(lastRun).filter(({ result }) => result);
    const columns = shownColumns();
    const cell = (value) => (value == null ? "" : String(value).replace(/\s+/g, " "));
    const text = [
      ["route", "result", ...columns.map(([key]) => key)],
      ...rows.map(({ scenario, result, scored }) => [
        scenario.id,
        result.pass ? "PASS" : result.failures?.join(", ") || "FAIL",
        ...columns.map(([key]) => scored[key]),
      ]),
    ]
      .map((row) => row.map(cell).join("\t"))
      .join("\n");
    return copyOr(text, `Copied ${rows.length} routes as a table.`, "Clipboard unavailable: use Export CSV instead.");
  });
  $("#bench-command").addEventListener("click", () => {
    const command = rerunCommand(lastRun.config, [], commandMaps);
    return copyOr(command, `Copied: ${command}`, `Drive this suite with: ${command}`);
  });
  $("#bench-only").addEventListener("click", async () => {
    const ids = tableRows(lastRun)
      .filter(({ result }) => result && !result.pass)
      .map(({ result }) => result.id);
    const command = onlyOption(ids) && rerunCommand(lastRun.config, ids, commandMaps);
    if (!command) return;
    try {
      await navigator.clipboard.writeText(command);
      $("#status").textContent = `Copied: ${command}`;
    } catch {
      $("#status").textContent = `Rerun the failed routes with: ${command}`;
    }
  });
  $("#bench-json").addEventListener("click", () => {
    const { config, summary, results, suite_version } = lastRun;
    const stopped = lastRun.stopped || config.stopped;
    downloadJson(downloadName(lastRun, "json"), {
      config,
      summary,
      results,
      suite_version,
      ...(stopped ? { stopped } : {}),
      ...(lastRun.complete === false ? { stopped: "exported while running" } : {}),
      ...(lastRun.manifest ? { manifest: lastRun.manifest } : {}),
      // (a saved run keeps its name and time, so the file says which run it is)
      ...(lastRun.name ? { name: lastRun.name } : {}),
      ...(lastRun.saved_at ? { saved_at: lastRun.saved_at } : {}),
    });
  });
  $("#saved-run").addEventListener("change", async (ev) => {
    const name = ev.target.value;
    const request = ++savedRunRequest;
    if (!name || running) return;
    try {
      const data = await api(`/api/bench/runs?name=${encodeURIComponent(name)}`);
      if (request !== savedRunRequest || running) return;
      validateSavedRun(data);
      showRun(data);
      $("#status").textContent = `Viewing saved run ${name}`;
    } catch (error) {
      if (request === savedRunRequest && !running) $("#status").textContent = error.message;
    }
  });
  const decisions = registerDecisionAgents(status.decision, { demo: !!status.demo }),
    endpoints = registerLlmAgents(status.llm);
  const count = (n, what) => (n ? ` · ${n} ${what}${n > 1 ? "s" : ""}` : "");
  $("#map-note").textContent =
    `${map.pack.synthetic ? "synthetic grid" : `${status.map.label}, OpenStreetMap`} · ${map.edges.size} segments · ${agentAvailable("jev") ? "Jev available" : "no TypeSafe key: no Jev"}${count(decisions.length, "decision model")}${count(endpoints.length, "LLM endpoint")}`;
  $("#npcs").value = status.npcs;
  $("#brain").querySelector('option[value="jev"]').disabled = !agentAvailable("jev");
  endpointOptions();
  if (decisions.length)
    checkDecisionEndpoints()
      .then(endpointOptions)
      .catch(() => {
        /* keep "configured" */
      });
  if (endpoints.length)
    checkLlmEndpoints()
      .then(endpointOptions)
      .catch(() => {
        /* keep "configured" */
      });
  $("#run").addEventListener("click", () => {
    if (running) {
      stop();
      return;
    }
    runFromForm().catch((err) => {
      $("#status").textContent = `Failed to run: ${err.message}`;
    });
  });
  $("#compare").addEventListener("change", () => {
    compareError = null;
    const name = $("#compare").value;
    loadCompareScores(name).catch((error) => {
      if ($("#compare").value !== name) return;
      compareError = `Could not load comparison ${name}: ${error.message}`;
      if (lastRun) render(lastRun);
    });
    if (lastRun) render(lastRun);
  });
  $("#run").disabled = false;
  try {
    await loadRuns();
    openLinkedRuns();
  } catch (error) {
    if (!running && !lastRun) $("#status").textContent = `Could not list saved runs: ${error.message}`;
  }
}

function showRun(data) {
  lastRun = { ...data, suite: data.results.map((r) => ({ id: r.id, tags: r.tags || {} })) };
  render(lastRun);
}

const downloadName = (state, extension) =>
  benchmarkDownloadName(state.config, extension, {
    stopped: Boolean(state.stopped || state.config.stopped || state.complete === false),
    driven: state.results.length,
  });

// The columns the table shows: all of them, or a named set from the column menu.
const shownColumns = () => {
  const view = COLUMN_VIEWS[$("#bench-columns").value];
  return view ? COLUMNS.filter(([key]) => view.includes(key)) : COLUMNS;
};

// Configured decision models and LLM endpoints (agents decision:<name>, llm:<name>) join the brain
// list, labelled with their status. Decision models sit with Jev, LLMs at the end.
function endpointOptions() {
  const select = $("#brain");
  for (const d of agentDefinitions().filter((a) => a.decision || a.llm)) {
    let option = select.querySelector(`option[value="${d.id}"]`);
    if (!option) {
      option = h("option", { value: d.id });
      const anchor =
        [...select.querySelectorAll('option[value^="decision:"]')].at(-1) ||
        select.querySelector('option[value="jev"]');
      if (d.decision) anchor.after(option);
      else select.appendChild(option);
    }
    option.textContent = `${agentOptionLabel(d)} (${(d.decision || d.llm).model})`;
    option.disabled = d.available === false;
  }
}

async function loadRuns() {
  const { runs } = await api("/api/bench/runs?summary=1");
  const sel = $("#compare");
  const keep = sel.value;
  sel.replaceChildren(
    h("option", { value: "" }, "none"),
    ...runs.map((r) =>
      h(
        "option",
        { value: r.name },
        `${r.name} · ${suiteVersion(r)} · ${r.config?.brain} · ${r.config?.heldout ? `held-out ${r.config.count} routes` : `${r.config?.count} × seed ${r.config?.seed}`}${r.config?.features ? ` · ${r.config.features}` : ""}${r.config?.park ? " · park" : ""}${r.config?.hour !== undefined ? ` · hour ${r.config.hour}` : ""}${r.config?.cover !== undefined ? ` · cover ${r.config.cover}` : ""}${r.config?.without?.length ? ` · without ${r.config.without.join(",")}` : ""}${r.config?.track ? ` · ${r.config.track} track` : ""}${r.config?.weather && r.config.weather !== "dry" ? ` · ${r.config.weather}` : ""} · ${Math.round((r.summary?.pass_rate || 0) * 100)}%`,
      ),
    ),
  );
  if (keep) sel.value = keep;
  sel._runs = runs;
  const saved = $("#saved-run");
  const previous = saved.value;
  saved.replaceChildren(
    h("option", { value: "" }, "choose a run"),
    ...[...sel.options].slice(1).map((o) => o.cloneNode(true)),
  );
  if (runs.some((run) => run.name === previous)) saved.value = previous;
  showCostEstimate();
}

async function runFromForm() {
  const options = {
    brain: $("#brain").value,
    count: $("#count").valueAsNumber,
    npcs: $("#npcs").valueAsNumber,
    seed: $("#seed").valueAsNumber,
    mode: $("#mode").value,
    weather: $("#weather").value,
    features: $("#features").value,
    park: $("#park").checked,
    hour: $("#hour").value === "" ? undefined : +$("#hour").value,
    without: $("#without").disabled ? [] : $("#without").value,
    cover: $("#cover").disabled || $("#cover").value === "" ? undefined : $("#cover").valueAsNumber,
    diagnostics: $("#bench-diagnostics").checked,
    save: $("#bench-save").checked,
    heldout: $("#heldout").checked,
    track: $("#track").value,
  };
  validateRunInputs(options, Object.keys(WEATHER), { form: true });
  return run({ ...options, confirmReplace: replaceOldestRuns });
}

// Asked only for a run started from the form, when the demo's browser storage is full.
function replaceOldestRuns() {
  return window.confirm(
    "Browser storage is full. Remove the oldest saved runs to make room for this benchmark? Cancel keeps them, and this run's results stay available to download.",
  );
}

// heldout: the map's held-out routes (bench/heldout.js) instead of count and seed; never debug against
// them (docs/rules-baseline.md).
function stop() {
  if (!running) return false;
  stopRequested = true;
  runController?.abort();
  $("#run").textContent = "Stopping…";
  $("#run").disabled = true;
  return true;
}

export async function run(options) {
  if (!map) throw new Error("Wait for the benchmark map to load.");
  if (running) throw new Error("A benchmark is already running.");
  running = true;
  savedRunRequest++;
  stopRequested = false;
  runController = new AbortController();
  const controls = [$("#bench-map"), $("#saved-run")];
  for (const control of controls) control.disabled = true;
  $("#run").textContent = "Stop";
  try {
    return await runBenchmark(options);
  } finally {
    running = false;
    runController = null;
    for (const control of controls) control.disabled = false;
    $("#run").textContent = "Run";
    $("#run").disabled = false;
    document.title = PAGE_TITLE;
    // (a run that ended in a background tab says so in the tab bar until the tab is looked at)
    if (document.visibilityState === "hidden" && lastRun?.results.length) {
      document.title = `${lastRun.results.filter((r) => r.pass).length}/${lastRun.results.length} passed · ${PAGE_TITLE}`;
      document.addEventListener("visibilitychange", () => running || (document.title = PAGE_TITLE), { once: true });
    }
  }
}

async function runBenchmark({
  brain = "rules",
  count = 12,
  npcs = 40,
  seed = 1,
  mode = "lockstep",
  weather = "dry",
  features = "bare",
  park = false,
  hour = undefined,
  without = [],
  cover = undefined,
  heldout = false,
  track = "guarded",
  diagnostics = false,
  save = true,
  record = false,
  replay = null,
  confirmReplace = null,
} = {}) {
  for (const [name, value] of Object.entries({ heldout, diagnostics, save, record }))
    if (typeof value !== "boolean") throw new Error(`${name} must be true or false.`);
  if (record && replay) throw new Error("Choose recording or replay for this benchmark.");
  // A replay takes its driver and suite from the recording (a saved name, its JSON, or a ModelRecording).
  const replaying = replay ? await loadRecording(replay) : null;
  if (replaying) {
    const b = replaying.header.bench;
    if (!b) throw new Error("Choose a benchmark recording for replay.");
    if (b.bbox && b.bbox.join(",") !== map.routingBbox.join(","))
      throw new Error(
        `The recording was made on ${b.map || b.bbox.join(",")}; open /bench?map=${b.map || b.bbox.join(",")} to replay it.`,
      );
    checkMap(replaying, map);
    ({ count, npcs, seed, weather } = b);
    ({ features = "bare", park = false, hour, without = [], cover, heldout = false, track = "guarded" } = b);
    brain = replaying.header.driver;
  }
  validateRunInputs({ count, npcs, seed, mode, weather, heldout }, Object.keys(WEATHER));
  if (!replaying && !agentAvailable(brain)) throw new Error(`Benchmark driver "${brain}" is unavailable.`);
  if ((record || replaying) && mode !== "lockstep")
    throw new Error("Model recordings record and replay only on the lockstep clock.");
  if (record && !replaying && !driverKind(brain))
    throw new Error(`Only model drivers (jev, decision:<name>, llm:<name>) can be recorded, not "${brain}".`);
  const options = benchmarkConfig({ features, park, hour, without, cover, track });
  const plan = heldout ? heldoutPlan(status.map.id) : null;
  if (plan) {
    count = plan.seeds.length * plan.count;
    seed = plan.seeds[0];
  }
  const definition = agentDefinitions().find((a) => a.id === brain),
    endpoint = definition?.decision || definition?.llm;
  const config = {
    brain,
    ...(endpoint ? { model: endpoint.model, endpoint: endpoint.endpoint } : {}),
    count,
    npcs,
    seed,
    mode,
    weather,
    ...options,
    ...(plan ? { heldout: true, seeds: plan.seeds } : {}),
    map: map.pack.name ?? status.map.name,
    map_label: status.map.label,
    bbox: map.routingBbox,
    pack: map.pack.pack_version,
    started_at: new Date().toISOString(),
  };
  const setStatus = (t) => {
    $("#status").textContent = t;
  };
  const recording =
    replaying ||
    (record
      ? new ModelRecording({
          header: recordingHeader({
            driver: brain,
            brain: { endpoint },
            model: brain === "jev" ? status.decision?.jev?.model : null,
            map: map.pack.name ?? status.map.name,
            map_sha: mapFingerprint(map),
            seed,
            preset: features,
            weather,
            bench: config,
            suite_version: CUSTOM_SUITE,
          }),
        })
      : null);
  setStatus("Building the scenario suite…");
  const signal = runController.signal;
  const routing = {
    ...suiteOptions(features, options),
    signal,
    onRoute: ({ id, ready, count: total, attempt }) =>
      setStatus(`Planning suite · ${ready}/${total} · ${id} found after ${attempt} attempts`),
  };
  const suite =
    replaying?.suite() ||
    (plan ? await buildHeldoutSuite(map, status.map.id, routing) : await buildSuite(map, { count, seed, ...routing }));
  if (!suite.length && !stopRequested) throw new Error("No routable scenarios were found on this map.");
  const state = {
    suite_version: CUSTOM_SUITE,
    config,
    suite,
    results: [],
    summary: null,
    complete: false,
  };
  lastRun = state;
  $("#saved-run").value = "";
  render(state);
  // (wall time, for the status line's estimate only: nothing timed here enters a result)
  const drivingSince = performance.now();
  for (let i = 0; i < suite.length && !stopRequested; i++) {
    state.current = i;
    // (so a run in a background tab can be followed from the tab bar)
    document.title = `${i + 1}/${suite.length} ${PAGE_TITLE}`;
    setStatus(
      `running ${i + 1} / ${suite.length}: ${suite[i].tags.length_m} m, ${suite[i].tags.signals} signals, ${suite[i].tags.stops} stops · ${progressText(i, suite.length, performance.now() - drivingSince)}`,
    );
    render(state);
    await yieldNow();
    if (stopRequested) break;
    const tape = recording ? recording.tape(suite[i].id, replaying ? "replay" : "record") : null;
    const r = await runScenario(map, suite[i], {
      brain,
      npcs,
      mode,
      weather,
      ...options,
      signal,
      diagnostics,
      tape,
    });
    if (r.stopped) break;
    if (record && !replaying) recording.keepResult(suite[i].id, r, suite[i]);
    if (replaying)
      r.model_recording.same_result = replaying.results[suite[i].id]
        ? sameResult(r, replaying.results[suite[i].id])
        : null;
    state.results.push(r);
    state.summary = aggregate(state.results);
    render(state);
  }
  state.current = null;
  state.summary = aggregate(state.results);
  state.stopped = stopRequested && (!suite.length || state.results.length !== suite.length);
  state.complete = true;
  const replayed = replaying
    ? state.results.length === suite.length &&
      state.results.every((r) => r.model_recording.exact && r.model_recording.same_result === true)
    : null;
  for (const result of state.results) result.suite_version = state.suite_version;
  const counts = `${state.results.length}/${suite.length} planned · ${state.results.filter((r) => r.pass).length} passed`;
  const planningNote = !state.stopped && suite.length < config.count ? ` · ${config.count} requested` : "";
  let saved = null,
    savedRecording = null,
    recordingError = null;
  if (record && !replaying && save && state.results.length) {
    try {
      savedRecording = await saveRecording(recording);
    } catch (err) {
      recordingError = err.message;
      setStatus(`could not save the recording: ${err.message}`);
    }
  }
  if (save && state.results.length) {
    try {
      const body = {
        suite_version: state.suite_version,
        config: { ...config, completed: state.results.length, ...(state.stopped ? { stopped: true } : {}) },
        summary: state.summary,
        results: state.results,
      };
      try {
        saved = await api("/api/bench/save", body);
      } catch (err) {
        // (the demo keeps its saved runs when browser storage is full unless the user agrees to remove them)
        if (err?.code !== "storage_full" || (await confirmReplace?.()) !== true) throw err;
        saved = await api("/api/bench/save", { ...body, replace_oldest: true });
      }
      const removed = saved.removed?.length ? `. Removed older runs to make room: ${saved.removed.join(", ")}` : "";
      setStatus(
        `${state.stopped ? "Stopped. " : ""}Saved ${saved.saved}${savedRecording ? ` and ${savedRecording.saved}` : ""}${removed}${recordingError ? `. Could not save the recording: ${recordingError}` : ""}`,
      );
    } catch (err) {
      setStatus(
        `Could not save benchmark: ${err.message}${savedRecording ? `. Saved recording ${savedRecording.saved}` : ""}${recordingError ? `. Could not save recording: ${recordingError}` : ""}. Results are available to download.`,
      );
    }
    if (saved) {
      try {
        await loadRuns();
      } catch (error) {
        setStatus(`Saved ${saved.saved}. Could not refresh saved runs: ${error.message}`);
      }
    }
  } else setStatus(`${state.stopped ? "Stopped" : "Done"} · ${counts}${planningNote}`);
  render(state);
  return {
    suite_version: state.suite_version,
    config,
    summary: state.summary,
    results: state.results,
    saved,
    ...(state.stopped ? { stopped: true } : {}),
    ...(recording
      ? {
          recording:
            savedRecording ||
            (record && state.results.length
              ? {
                  ...(recordingError ? { error: recordingError } : {}),
                  data: recording.toJSON(),
                }
              : null),
          replayed,
        }
      : {}),
  };
}

// The run list carries summaries only, so a compared run's scores come from its results, once.
function validateSavedRun(saved) {
  if (!saved?.config || !Array.isArray(saved.results)) throw new Error("Saved run needs a config and drive results.");
  const ids = new Set();
  for (const result of saved.results) {
    if (typeof result?.id !== "string" || !result.id || ids.has(result.id))
      throw new Error("Saved run contains a missing or repeated route ID.");
    ids.add(result.id);
  }
}

async function loadCompareScores(name) {
  if (!name || compareScores.has(name)) return;
  if (compareRequests.has(name)) return compareRequests.get(name);
  const request = (async () => {
    const saved = await api(`/api/bench/runs?name=${encodeURIComponent(name)}`);
    validateSavedRun(saved);
    const { config, suite_version, manifest, summary, results, stopped } = saved;
    compareScores.set(name, {
      config,
      suite_version,
      manifest,
      summary,
      stopped,
      // (each route's full result and display score, for the table's comparison and score-delta tooltips)
      results: results.map((result) => ({
        ...result,
        score: driveScores(result).score,
      })),
      scores: pickScores(results),
    });
    if (lastRun && $("#compare").value === name) render(lastRun);
  })();
  compareRequests.set(name, request);
  try {
    await request;
  } finally {
    compareRequests.delete(name);
  }
}

function delta(cur, prev, better, f) {
  if (!better || prev === null || prev === undefined || cur === null || cur === undefined) return null;
  const d = cur - prev;
  const cls = Math.abs(d) < 1e-9 ? "same" : d < 0 === (better === "low") ? "better" : "worse";
  const text = f === "pct" ? `${d >= 0 ? "+" : ""}${Math.round(d * 100)} pts` : `${d >= 0 ? "+" : ""}${fmt(d, f)}`;
  // (the compared run's own value, on hover: a delta alone does not say where it started)
  return h("span", { class: `delta ${cls}`, title: `compared run: ${fmt(prev, f)}` }, text);
}

// The newest saved run (other than the one shown) made under the shown run's conditions.
function newestMatchingRun(state) {
  const shown = $("#saved-run").value;
  return matchingRuns(state, $("#compare")._runs || []).find((run) => run.name !== shown)?.name ?? null;
}

// The table's view (search, filters and sort) lives in the address's hash, so a reload or a shared link
// shows the same rows: #find=collision&failures=1&sort=score:desc&columns=safety. The shown and the
// compared saved run are named there too (run, compare).
function viewHash() {
  const params = new URLSearchParams();
  const find = $("#bench-search").value.trim();
  if (find) params.set("find", find);
  if ($("#bench-failures").checked) params.set("failures", "1");
  if ($("#bench-changed").checked) params.set("changed", "1");
  if (tableSort.key !== "index" || tableSort.direction !== 1)
    params.set("sort", `${tableSort.key}:${tableSort.direction === 1 ? "asc" : "desc"}`);
  if (Object.hasOwn(COLUMN_VIEWS, $("#bench-columns").value)) params.set("columns", $("#bench-columns").value);
  for (const [name, select] of [
    ["run", "#saved-run"],
    ["compare", "#compare"],
  ])
    if ($(select).value) params.set(name, $(select).value);
  const text = params.toString();
  return text ? `#${text}` : "";
}

function restoreView() {
  const params = new URLSearchParams((location.hash || "").slice(1));
  if (params.has("find")) $("#bench-search").value = params.get("find");
  $("#bench-failures").checked = params.get("failures") === "1";
  $("#bench-changed").checked = params.get("changed") === "1";
  if (Object.hasOwn(COLUMN_VIEWS, params.get("columns") ?? "")) $("#bench-columns").value = params.get("columns");
  linkedRuns = { run: params.get("run"), compare: params.get("compare") };
  const [key, order] = (params.get("sort") || "").split(":");
  const sortable = ["index", "route", "pass", "compared", ...COLUMNS.map(([name]) => name)];
  if (sortable.includes(key)) tableSort = { key, direction: order === "desc" ? -1 : 1 };
}

// The saved runs named in the address, opened once the run list has loaded.
let linkedRuns = {};
function openLinkedRuns() {
  for (const [name, select] of [
    [linkedRuns.compare, $("#compare")],
    [linkedRuns.run, $("#saved-run")],
  ]) {
    if (!name || running || lastRun) continue;
    chooseRun(select, name);
  }
}

// Choose a saved run in one of the page's two lists. They hold the newest runs: an older one, opened by
// its name, joins the list it is chosen in.
function chooseRun(select, name) {
  if (![...select.options].some((option) => option.value === name)) select.append(h("option", { value: name }, name));
  select.value = name;
  select.dispatchEvent(new Event("change"));
}

// The compared run's per-route verdicts and scores against the shown run, when the two compare
// (same conditions and routes, both finished), else null.
function comparedRoutes(state) {
  const baseline = compareScores.get($("#compare").value);
  if (!baseline || compareError || state.complete === false || comparisonIssue(state, baseline)) return null;
  return routeChanges(state.results, baseline.results);
}

function tableRows(state, changes = comparedRoutes(state)) {
  const byId = new Map(state.results.map((result) => [result.id, result]));
  const rows = state.suite.map((scenario, index) => {
    const result = byId.get(scenario.id);
    return {
      scenario,
      index,
      result,
      scored: result && { ...result, ...driveScores(result) },
      change: result && changes?.get(result.id),
    };
  });
  const { key, direction } = tableSort;
  const value = ({ index, scenario, result, scored, change }) => {
    if (key === "index") return index;
    if (key === "route") return scenario.tags?.length_m;
    if (key === "pass") return result ? Number(result.pass) : null;
    if (key === "compared") return change?.score_delta ?? null;
    return scored?.[key];
  };
  const query = $("#bench-search").value;
  const failuresOnly = $("#bench-failures").checked;
  // ("changed" keeps the routes whose verdict moved or whose score changed against the compared run)
  const changedOnly = Boolean(changes) && $("#bench-changed").checked;
  return rows
    .filter(
      ({ scenario, result, change }) =>
        (!failuresOnly || result?.pass === false) &&
        (!changedOnly || (change && (change.status !== "same" || change.score_delta))) &&
        routeMatches(query, scenario, result),
    )
    .sort((a, b) => {
      const x = value(a),
        y = value(b);
      if (x == null || y == null) return Number(x == null) - Number(y == null);
      return direction * (x - y) || a.index - b.index;
    });
}

// The shown run's conditions, and the held-out warning when it is a held-out suite.
function renderConditions(state) {
  $("#bench-conditions").textContent = runConditionsText(state);
  $("#bench-heldout").hidden = !isHeldoutRun(state);
}

// One button per failure reason with its count; a click finds the routes that failed for it.
function renderReasons(state) {
  const reasons = failureCounts(state.results);
  $("#bench-reasons").hidden = !reasons.length;
  $("#bench-reasons").replaceChildren(
    ...(reasons.length ? [h("span", { class: "muted" }, "Failures:")] : []),
    ...reasons.map(([reason, n]) =>
      h(
        "button",
        {
          type: "button",
          class: "toggle reason",
          title: `Show the routes that failed with ${reason}`,
          onclick: () => {
            $("#bench-search").value = reason;
            render(state);
          },
        },
        `${reason} (${n})`,
      ),
    ),
  );
}

// Move to the next (1) or previous (-1) failed route among the rows shown, round the ends.
function stepFailure(step) {
  const failed = [...document.querySelectorAll("#results tbody tr.fail")];
  if (!failed.length || isHeldoutRun(lastRun)) return;
  const at = failed.indexOf(document.activeElement);
  const row = failed[at < 0 ? (step > 0 ? 0 : failed.length - 1) : (at + step + failed.length) % failed.length];
  row.scrollIntoView({ block: "center" });
  row.focus({ preventScroll: true });
}

// What the form's run would cost with a paid driver. Held-out routes supply their own count.
function showCostEstimate() {
  const text = $("#heldout").checked
    ? ""
    : costEstimateText($("#compare")._runs || [], $("#brain").value, $("#count").valueAsNumber);
  $("#bench-cost").textContent = text;
  $("#bench-cost").hidden = !text;
}

// Show a route's row, clearing the filters when they hide it.
function goToRoute(id) {
  const find = () => document.getElementById(`route-${id}`);
  if (!find()) $("#bench-clear-filters").click();
  find()?.scrollIntoView({ block: "center" });
  find()?.focus({ preventScroll: true });
}

// "was FAIL · +3.2": the route's verdict in the compared run when it moved, and its score change.
function comparedCell(change, beforeResult, afterResult) {
  if (!change) return h("td", {}, "");
  if (change.status === "new") return h("td", { class: "left muted" }, "not in compared run");
  const moved = change.status !== "same";
  const d = change.score_delta;
  const cls = moved
    ? change.status === "newly passing"
      ? "better"
      : "worse"
    : d > 0
      ? "better"
      : d < 0
        ? "worse"
        : "same";
  const text = [moved ? `was ${change.was}` : null, d === null ? null : `${d > 0 ? "+" : ""}${d.toFixed(1)}`]
    .filter(Boolean)
    .join(" · ");
  const detail =
    beforeResult && afterResult ? `${change.status}: ${scoreDeltaText(beforeResult, afterResult)}` : change.status;
  return h("td", { class: "left" }, h("span", { class: `delta ${cls}`, title: detail }, text || "same"));
}

function render(state) {
  const compare = $("#compare");
  const note = $("#comparison-note");
  const baseline = compareScores.get(compare.value);
  const issue = compareError || (baseline && state.complete !== false && comparisonIssue(state, baseline));
  const prev = baseline && !issue && state.complete !== false ? { ...baseline.summary, ...baseline.scores } : null;
  const changes = prev ? comparedRoutes(state) : null;
  const baselineById = prev && baseline ? new Map(baseline.results.map((result) => [result.id, result])) : null;
  // (a comparable run says at once how many verdicts moved and what moved scores, before any row is read)
  const moved = changes
    ? [...changes.values()].filter((c) => c.status === "newly failing" || c.status === "newly passing")
    : [];
  const scoreDelta =
    baselineById && !isHeldoutRun(state)
      ? meanScoreDelta(
          state.results.filter((result) => !result.stopped).map((result) => [baselineById.get(result.id), result]),
        )
      : null;
  const scoreNote = scoreDelta ? ` · ${meanScoreDeltaText(scoreDelta)}` : "";
  const summaryNote = changes
    ? `Compared with ${compare.value}: ${moved.length ? `${moved.filter((c) => c.status === "newly failing").length} routes newly failing, ${moved.filter((c) => c.status === "newly passing").length} newly passing` : "no verdict changed"}${scoreNote}.`
    : "";
  note.hidden = !issue && !summaryNote;
  note.textContent = issue || summaryNote;
  $("#bench-changed").disabled = !changes;
  $("#bench-clear-filters").disabled =
    !$("#bench-search").value.trim() && !$("#bench-failures").checked && !$("#bench-changed").checked;
  $("#bench-match").disabled = !state.config || running;
  const hash = viewHash();
  if (hash !== (location.hash || "") && globalThis.history?.replaceState)
    history.replaceState(null, "", `${location.pathname}${location.search}${hash}`);
  renderConditions(state);
  renderReasons(state);
  // (a held-out run is read in aggregate: its routes are not looked at one by one, docs/rules-baseline.md)
  const heldout = isHeldoutRun(state);
  const explained = heldout ? [] : state.results;
  renderStrip($("#bench-strip"), heldout ? { suite: [], results: [] } : state, goToRoute);
  renderScoreDist($("#bench-score-dist"), explained);
  renderKinds($("#bench-kinds"), explained, (search) => {
    $("#bench-search").value = search;
    render(state);
  });
  const earlier = earlierRunsText(
    matchingRuns(state, compare._runs || []).filter((run) => run.config.brain === state.config.brain),
    state.config?.brain,
  );
  $("#bench-earlier").textContent = earlier;
  $("#bench-earlier").hidden = !earlier;
  const columns = shownColumns();
  const s = state.summary && { ...state.summary, ...pickScores(state.results) };
  const finishedCount = state.results.filter((r) => !r.stopped).length;
  const passedCount = state.results.filter((r) => !r.stopped && r.pass).length;
  $("#summary").replaceChildren(
    ...(s
      ? CARDS.filter(([k]) => s[k] !== undefined).map(([k, label, f, better]) =>
          h(
            "div",
            {
              class: "card",
              title: k === "pass_rate" && finishedCount ? passRateText(passedCount, finishedCount) : null,
            },
            h("span", { class: "label" }, label),
            h("span", { class: "value" }, fmt(s[k], f)),
            prev ? delta(s[k], prev[k], better, f) : null,
          ),
        )
      : []),
  );

  const sortHeader = (key, label, cls = "") =>
    h(
      "th",
      {
        class: cls,
        "aria-sort": tableSort.key === key ? (tableSort.direction === 1 ? "ascending" : "descending") : null,
      },
      h(
        "button",
        {
          type: "button",
          class: "table-sort",
          onclick: () => {
            tableSort = { key, direction: tableSort.key === key ? -tableSort.direction : 1 };
            render(state);
            $(`#results button[data-sort="${key}"]`).focus();
          },
          "data-sort": key,
          title: COLUMN_HELP[key] ?? null,
        },
        label,
      ),
    );
  const head = h(
    "tr",
    {},
    sortHeader("index", "#", "left"),
    sortHeader("route", "route", "left"),
    sortHeader("pass", "result", "left"),
    ...(changes ? [sortHeader("compared", "vs compared", "left")] : []),
    ...columns.map(([key, label]) => sortHeader(key, label)),
    h("th", {}, ""),
  );
  $("#results thead").replaceChildren(head);
  const visible = tableRows(state, changes);
  const width = columns.length + 4 + (changes ? 1 : 0);
  const rows = visible.map(({ scenario: sc, index: i, result: r, scored, change }) => {
    const route = routeLabel(sc.id, sc.tags);
    if (!r) {
      return h(
        "tr",
        { class: state.current === i ? "running" : "", id: `route-${sc.id}`, tabindex: "-1" },
        h("td", {}, i + 1),
        h("td", { class: "left" }, route),
        h("td", { class: "left muted" }, state.current === i ? "running…" : state.stopped ? "skipped" : "queued"),
        ...(changes ? [h("td", {}, "")] : []),
        ...columns.map(() => h("td", {}, "")),
        h("td", {}, ""),
      );
    }
    const cells = columns.map(([k, , f]) => {
      const v = scored[k];
      const warn =
        (k === "min_ttc_s" && v !== null && v < 2) ||
        (k === "hard_brakes" && v > 0) ||
        (k === "speeding_s" && v > 3) ||
        (k === "safety_brakes" && v > 0);
      const bad = ["collisions", "at_fault", "red_lights", "stop_signs"].includes(k) && v > 0;
      // (the score's cell explains it: progress, pace, comfort, margin, point losses and pace split)
      const why = k === "score" && !heldout ? [scoreLossText(r), pacePartsText(r)] : [];
      const title = k === "score" ? [scoresText(scored), scorePartsText(r), ...why].filter(Boolean).join("\n") : null;
      return h("td", { class: bad ? "failed" : warn ? "warn" : "", title }, fmt(v, f));
    });
    return h(
      "tr",
      { class: r.pass ? "" : "fail", id: `route-${sc.id}`, tabindex: "-1" },
      h("td", {}, i + 1),
      h("td", { class: "left" }, route),
      h(
        "td",
        {
          class: `left ${r.pass ? "pass" : "failed"}`,
          title: [r.failures?.join(", "), r.simulation_error].filter(Boolean).join(" · "),
        },
        r.pass ? "PASS" : r.failures?.join(", ") || "FAIL",
      ),
      ...(changes ? [comparedCell(change, heldout ? null : baselineById?.get(r.id), r)] : []),
      ...cells,
      h(
        "td",
        {},
        sc.route &&
          h(
            "button",
            {
              class: "toggle watch",
              title: "Replay this scenario in the 3D sim",
              onclick: () => watch(sc, state.config),
            },
            "watch",
          ),
      ),
    );
  });
  $("#results tbody").replaceChildren(
    ...(rows.length ? rows : [h("tr", {}, h("td", { colspan: width }, "No matching drives."))]),
  );
  const driven = visible.filter(({ result }) => result).length;
  $("#bench-count").textContent = state.suite.length
    ? `Showing ${visible.length} of ${state.suite.length} routes${driven !== visible.length ? ` (${driven} driven)` : ""}`
    : "";
  $("#bench-csv").disabled = !driven;
  $("#bench-json").disabled = !state.results.length;
  $("#bench-markdown").disabled = !state.results.length;
  $("#bench-copy-md").disabled = !state.results.length;
  $("#bench-copy-table").disabled = !driven;
  $("#bench-settings").disabled = !state.config || running || heldout;
  $("#bench-swap").disabled = running || !$("#saved-run").value || !compare.value;
  // (none for a held-out run or an unknown map, and the Node runner has only the lockstep clock)
  const command = state.config && rerunCommand(state.config, [], commandMaps);
  $("#bench-command").disabled = !command || state.config.mode === "realtime";
  // (never for a held-out run: its routes are not rerun to debug them)
  $("#bench-only").disabled = !command || !visible.some(({ result }) => result && !result.pass);
  const foot = s
    ? h(
        "tr",
        {},
        h("td", {}, ""),
        h("td", { class: "left" }, `${s.km} km`),
        h("td", { class: "left" }, `${Math.round(s.pass_rate * 100)}% pass`),
        ...(changes ? [h("td", {}, "")] : []),
        ...columns.map(([k, , f]) => h("td", {}, s[k] !== undefined ? fmt(s[k], f) : "")),
        h("td", {}, ""),
      )
    : null;
  const table = $("#results");
  table.querySelector("tfoot")?.remove();
  if (foot) table.append(h("tfoot", {}, foot));
}

function watch(sc, config) {
  try {
    localStorage.setItem(
      "jev-fsd-replay",
      JSON.stringify({
        scenario: sc,
        brain: config.brain,
        npcs: config.npcs,
        weather: config.weather,
        ...benchmarkConfig(config),
        bbox: config.bbox || map.routingBbox,
      }),
    );
  } catch (error) {
    $("#status").textContent = `Could not prepare the scenario to watch: ${error.message}`;
    return;
  }
  window.open(appUrl("", { replay: 1, bbox: (config.bbox || map.routingBbox).join(",") }), "_blank", "noopener");
}

window.__bench = {
  run,
  stop,
  get last() {
    return lastRun;
  },
};
boot().catch((err) => {
  $("#status").textContent = `Failed to start: ${err.message}`;
  console.error(err);
});
