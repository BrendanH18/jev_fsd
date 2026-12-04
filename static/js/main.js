// Bootstrap: load the map, build the scene, wire the UI, run the loop.

import { api, $, h } from "./common.js";
import { MapData } from "./map/mapdata.js";
import { Route } from "./map/route.js";
import { World } from "./sim/world.js";
import { actorTime } from "./render/actor-motion.js";
import { retireActor } from "./render/actor-resources.js";
import { SceneView, presetName } from "./render/scene.js";
import { tallRoofs } from "./render/camera-lens.js";
import { mountActorViews, mountFeatureScenery, mountFeatureViews, replayActorPose } from "./render/feature-views.js";
import {
  FEATURE_SOUNDS,
  announceFeatureNotices,
  crosswalkVehicleName,
  featureEventBadge,
  featureManualArrival,
  featureSignalLamp,
  featureNeedsDay,
  featureNeedsWeekday,
  featureRouteOptions,
} from "./sim/features/index.js";
import { buildRoads } from "./render/roads.js";
import { buildBuildings } from "./render/buildings.js";
import { buildTreeGround, buildTrees } from "./render/trees.js";
import { buildParks } from "./render/parks.js";
import { buildStreetFurniture } from "./render/furniture.js";
import { buildBridges } from "./render/bridges.js";
import { batchStaticMeshes, mergeInstancedChunks } from "./render/batching.js";
import { FrameStats } from "./render/frame-stats.js";
import { AdaptiveResolution } from "./render/adaptive-resolution.js";
import { boxNotice } from "./sim/junction-box.js";
import { ZONE_NAMES, mapClock } from "./sim/speed-zones.js";
import { frontTo, looked, stoppedAt } from "./sim/crosswalk.js";
import { addHeadlights, createCarMesh, syncCarLights } from "./render/cars.js";
import { FOLLOW_SPANS_M, Minimap } from "./render/minimap.js";
import { Overlays } from "./render/overlays.js";
import { Hud } from "./ui/hud.js";
import { HUD_DEFAULTS, bindLayout, createStore, watchReplayDeck } from "./ui/hud-layout.js";
import { HudExtras } from "./ui/hud-extras.js";
import { Insights } from "./ui/insights.js";
import { Input } from "./ui/input.js";
import { GamepadInput, connectMessage } from "./ui/gamepad.js";
import { DriveAssists } from "./ui/drive-assists.js";
import { navigate as navigateFocus } from "./ui/focus-nav.js";
import { TouchControls, touchWanted } from "./ui/touch.js";
import { Panel } from "./ui/panel.js";
import { Autopilot } from "./brain/brain.js";
import { agentDefinitions, agentAvailable, pillarOf } from "./brain/registry.js";
import { registerLlmAgents, checkLlmEndpoints, llmSummary, defaultLlmId, llmBrainFor } from "./brain/llm.js";
import {
  registerDecisionAgents,
  checkDecisionEndpoints,
  decisionSummary,
  defaultDecisionId,
  decisionBrainFor,
} from "./brain/decision.js";
import { ModelSetup, ModelMenu, KINDS } from "./ui/model-setup.js";
import { NpcFleet } from "./sim/npc.js";
import { stepWorld } from "./sim/step.js";
import { setupScenario } from "./bench/runner.js";
import { DriveMetrics, decidedByCounts } from "./bench/metrics.js";
import { challengeScoreInputs } from "./lab/score-inputs.js";
import { WeatherView } from "./render/weather.js";
import { HeadlightBeams, syncBeamCones } from "./render/night-lights.js";
import { setWeather } from "./sim/weather.js";
import { advanceNotice, approachPhase, pedPhase } from "./sim/signals.js";
import { atmosphereFor, parseHour, TIME_PRESETS, lighting } from "./render/atmosphere.js";
import { buildSurroundings, tintSurroundings, inVancouver } from "./render/surroundings.js";
import { DriveScore, saveDrive } from "./sim/drive-score.js";
import { DriveReport } from "./ui/drive-report.js";
import { Explorer } from "./ui/explorer.js";
import { ExplorerRoutePlan } from "./ui/explorer-route-plan.js";
import { buildStreetSigns } from "./render/signs.js";
import { DriveAudio } from "./ui/drive-audio.js";
import { Cockpit } from "./ui/cockpit.js";
import { capturePose, interpolatePose } from "./sim/interpolate.js";
import { WorldClock, formatClock, worldOptions } from "./sim/world-clock.js";
import { freeDriveOptions } from "./sim/free-drive.js";
import { getVehicleModel, vehicleOptions, PAINT_COLORS } from "./sim/vehicle-models.js";
import { OrbitControls } from "./ui/orbit-controls.js";
import { bindMapPicker } from "./ui/map-picker.js";
import { bindGaragePreview } from "./ui/garage.js";
import { preference } from "./ui/preferences.js";
import { describeClock } from "./ui/readouts.js";
import { readWatchReplay } from "./ui/replay-link.js";
import { ROUTE_TIMEOUT_MS, RouteRequest } from "./ui/route-request.js";
import { PHOTO_KEYS, PhotoMode } from "./ui/photo-mode.js";
import { challengeById, challengeConfig } from "./lab/challenges.js";
import { practiceEligible, savePractice } from "./lab/practice.js";
import { saveRoadTest } from "./lab/practice.js";
import { RoadTestObserver, examine } from "./lab/examiner.js";
import { ExaminerPrompt } from "./ui/road-test.js";
import { DriveRecorder } from "./lab/recorder.js";
import { reportIncidentTarget } from "./lab/playback.js";
import { DriveLab } from "./ui/lab.js";
import { PerceptionView } from "./render/perception.js";
import { setupChallenge } from "./lab/evaluation.js";
import { buildBirds } from "./render/birds.js";
import { buildFlags } from "./render/flags.js";
import { buildChimneySmoke, tintChimneySmoke } from "./render/chimney-smoke.js";
import { CITY_STYLES, buildCityIdentity } from "./render/city-identity.js";
import { buildSnapshot, drivenMetricSnapshot } from "./brain/sensors.js";
import { sampleCandidates, simulateAll } from "./brain/candidates.js";
import { mapFingerprint } from "./brain/recording.js";

const FIXED_DT = 1 / 60;
const loadingText = $("#loading-text");

export async function boot() {
  loadingText.textContent = "Checking simulator status…";
  let simulationError = null;
  let graphicsLost = false;
  const params = new URLSearchParams(location.search);
  const challenge = challengeById(params.get("challenge"));
  if (params.has("challenge") && !challenge)
    throw new Error("Unknown challenge. Open the drive lab to choose an available challenge.");
  if (challenge) for (const [key, value] of Object.entries(challengeConfig(challenge))) params.set(key, String(value));
  const replay = challenge ? null : readWatchReplay(params);
  const garage = vehicleOptions(replay ? new URLSearchParams() : params);
  const mapQuery = challenge?.map || params.get("bbox") || params.get("map") || replay?.bbox?.join(",") || "";
  const query = mapQuery ? `?bbox=${encodeURIComponent(mapQuery)}` : "";
  const status = await api(`/api/status${query}`);
  if (!Array.isArray(status?.map?.bbox)) throw new Error("The simulator returned incomplete map settings.");
  // (the loading page names the city it is fetching)
  loadingText.textContent = status.map.label
    ? `Loading streets and traffic controls for ${status.map.label}…`
    : "Loading streets and traffic controls…";
  // The three pillars: Rules, decision models (Jev plus decision:<name>) and LLMs (llm:<name>).
  registerDecisionAgents(status.decision, { demo: !!status.demo });
  registerLlmAgents(status.llm);
  const options = worldOptions(params, status.npcs);
  const pack = await api(`/api/map${query}`);
  if (!Array.isArray(pack?.edges) || !pack.edges.length) throw new Error("The map contains no drivable streets.");
  loadingText.textContent = `Building ${pack.edges.length} road segments…`;
  const map = new MapData(pack);
  // One layout store for the HUD's docked regions (ui/hud-layout.js); #hud carries its state for app.css.
  const layout = createStore(HUD_DEFAULTS);
  // A replacement route can start while the previous drive is still saving.
  // Keep each finish until both its practice result and history entry have been written.
  const finishing = new Map();
  async function navigateAfterFinish(url, linkClick) {
    if (linkClick) {
      if (!finishing.size) return; // A native link can navigate normally.
      linkClick.preventDefault();
    }
    while (finishing.size) await Promise.allSettled(finishing.values());
    location.assign(url);
  }
  const hud = new Hud(document, { layout, navigate: navigateAfterFinish });
  bindLayout(hud.el.root, layout);
  const insights = new Insights(document, layout);
  $("#current-city").textContent = pack.synthetic ? "Practice grid" : status.map.label;
  // (a tab says which drive it holds: the challenge, or the city)
  document.title = `Jev FSD · ${challenge?.title || (pack.synthetic ? "Practice grid" : status.map.label)}`;
  const qualitySetting = preference("quality", "high", undefined, {
    legacy: true,
    valid: (value) => [...hud.el.quality.options].some((o) => o.value === value),
  });
  const quality = presetName(params.get("quality")) ?? qualitySetting.read();
  let hour = replay?.hour ?? parseHour(params.get("time"));
  const clock = new WorldClock(hour, options.clockRate, challenge ? 0 : Number(params.get("weekday") || 0));
  loadingText.textContent = "Starting 3D graphics…";
  const canvas = $("#view");
  let view;
  try {
    view = new SceneView(canvas, map.extent, { quality });
  } catch (error) {
    throw new Error("3D graphics could not start. Check that WebGL is enabled in your browser.", { cause: error });
  }
  // `?stats=1`: live frame rate, draw calls and triangles (render/frame-stats.js)
  const frameStats = params.get("stats") === "1" ? new FrameStats(view.renderer, { view }) : null;
  // `?adaptive=1`: the pixel ratio steps down while frames run long (render/adaptive-resolution.js)
  const adaptive = params.get("adaptive") === "1" ? new AdaptiveResolution(view) : null;
  loadingText.textContent = "Building the neighbourhood…";
  const graphicsNotice = h(
    "div",
    { class: "simulation-error", role: "alert", hidden: true },
    h("strong", {}, "3D graphics disconnected"),
    h("p", {}, "The drive is paused. Reload the page to reconnect to the graphics device."),
    h("button", { class: "chip-button", onclick: () => location.reload() }, "Reload graphics"),
  );
  document.body.append(graphicsNotice);
  hud.setQuality(view.quality);
  view.roofAt = tallRoofs(pack.buildings); // (the overhead view climbs over towers)
  const cityStyle = Object.hasOwn(CITY_STYLES, status.map.id) ? CITY_STYLES[status.map.id] : undefined;
  const roads = buildRoads(map, { stopText: cityStyle?.stopText });
  // (one multi-draw per road surface and building material where the browser has multi-draw)
  view.scene.add(batchStaticMeshes(roads.group));
  // (the plates and posts of every chunk share a draw per atlas page: they are a few triangles each)
  const signs = mergeInstancedChunks(
    buildStreetSigns(map, { anisotropy: view.renderer.capabilities.getMaxAnisotropy() }),
  );
  view.addScenery(signs);
  const buildings = buildBuildings(map, { houseColors: cityStyle?.houses });
  view.scene.add(batchStaticMeshes(buildings));
  view.addScenery(buildTrees(map));
  view.scene.add(buildTreeGround(map));
  mountFeatureScenery(view, map);
  view.scene.add(buildParks(map));
  view.scene.add(batchStaticMeshes(buildStreetFurniture(map)), buildBridges(map));
  view.scene.add(buildSurroundings(map));
  view.scene.add(buildCityIdentity(map, status.map.id));
  const chimneySmoke = buildChimneySmoke(buildings.userData.chimneys);
  view.scene.add(buildBirds(map, { gulls: !!cityStyle?.coast }), buildFlags(map), chimneySmoke);
  view.backdrop.visible = inVancouver(pack.origin); // the North Shore mountains
  let egoMesh = createCarMesh(parseInt(garage.paint, 16), "ego", garage.vehicle.id);
  view.vehicleCamera = egoMesh.userData.hoodCamera;
  view.vehicleHeight = garage.vehicle.height;
  addHeadlights(egoMesh);
  view.scene.add(egoMesh);
  const overlays = new Overlays(view.scene);
  const perception = new PerceptionView(view.scene);
  const recorder = new DriveRecorder();
  let lab;
  let challengeModified = false;
  let examinerPrompt = null;
  let drive = null,
    arrivalPending = false,
    driveReport;
  let decidedAtStart = null; // the autopilot's decision counts when the drive started (bench/metrics.js)
  const callbacks = {
    onDecision: (d) => {
      hud.recordDecision(d.meta);
      panel.set(d);
      overlays.setCandidates(d.candidates, d.chosenId);
    },
    onEvent: (ev) => {
      recorder.mark(world.t, ev.type);
      if (ev.type === "arrived") {
        arrivalPending = true;
        drive?.noteArrival(ev);
        hud.badge(
          ev.parked
            ? "PARKED"
            : ev.parked === false
              ? ev.stuck
                ? "ARRIVED · STUCK PARTWAY IN"
                : "ARRIVED · STOPPED IN LANE"
              : "ARRIVED",
          "stop",
          1500,
        );
        hud.setAutopilot(false);
        overlays.setRoute(null);
        overlays.setCandidates(null);
      } else if (ev.type === "safety") hud.badge("SAFETY BRAKE", "safety", 700);
      else if (ev.type === "fallback") hud.badge(`fallback: ${ev.error}`, "safety", 1800);
      else if (ev.type === "reroute") {
        hud.badge(`re-routed (${ev.count} options)`, "", 1000);
        overlays.setRoute(world.route);
      } else if (ev.type === "deadlock") hud.badge("DEADLOCK: creeping", "safety", 1200);
      else if (ev.type === "error") hud.badge(ev.error, "safety", 1500);
    },
  };
  // A benchmark scenario opened with "watch" replays with the same start, route, and traffic seed.
  let world, fleet, autopilot;
  if (challenge) {
    ({ world, fleet, autopilot } = setupChallenge(map, challenge, callbacks));
    autopilot.setEnabled(false);
  } else if (replay) {
    ({ world, fleet, autopilot } = setupScenario(map, replay.scenario, {
      brain: agentAvailable(replay.brain) ? replay.brain : "rules",
      npcs: replay.npcs,
      weather: replay.weather || "dry",
      features: replay.features || "bare",
      park: replay.park || false,
      hour: replay.hour,
      without: replay.without || [],
      cover: replay.cover,
      // (an open-track benchmark run watched on its own track, brain/tracks.js)
      track: replay.track === "open" ? "open" : "guarded",
      ...callbacks,
    }));
  } else {
    // every opt-in feature of a free drive, each on unless its query parameter is "0" (sim/free-drive.js)
    const free = freeDriveOptions(params, { hour });
    world = new World(map, {
      seed: options.seed,
      weather: params.get("weather") || "dry",
      vehicleSpec: garage.vehicle.spec,
      ...free.world,
    });
    fleet = new NpcFleet(world, { count: options.traffic, seed: options.seed + 6, ...free.fleet });
    autopilot = new Autopilot(world, callbacks);
  }
  const featureViews = mountFeatureViews(view, world);
  const actors = mountActorViews(view, world, fleet);
  const previousEgo = {};
  loadingText.textContent = "Preparing the drive…";
  // (the scene's shaders compile together now rather than one by one in the first frames)
  await view.precompile();
  world._road = world.roadInfo();
  if (!agentAvailable(autopilot.brainName)) autopilot.setBrain("rules");
  hud.setBrain(autopilot.brainName);
  const panel = new Panel(autopilot, hud);
  overlays.showCandidates = panel.candidateToggle.checked;
  panel.onShowCandidates = (on) => {
    overlays.showCandidates = on || perception.group.visible;
    const decision = autopilot.lastDecision;
    overlays.setCandidates(overlays.showCandidates ? decision?.candidates : null, decision?.chosenId);
  };
  const weatherView = new WeatherView(view);
  // (the car's and nearby road vehicles' headlights light the road per pixel; spray flies off
  // other vehicles' tyres in rain)
  const beams = new HeadlightBeams();
  const visitRoadVehicle = (pose) => {
    weatherView.spray?.add(pose);
    beams.add(pose);
  };
  const applySky = (skyHour = hour, skyWeather = world.weather, preview = false) => {
    // (a sun glare challenge's clock has its date and time zone, and the sky draws that day's sun:
    // sim/sun-glare.js)
    const sunDay =
      featureNeedsDay(world) && world.clock?.day !== undefined
        ? { day: world.clock.day, utcOffset: world.clock.utc_offset ?? pack.origin.lon / 15 }
        : {};
    const a = atmosphereFor(skyHour, skyWeather, {
      latitude: pack.origin.lat,
      longitude: pack.origin.lon,
      utcOffset: status.map.utc_offset ?? -7,
      ...sunDay,
    });
    view.setAtmosphere(a);
    tintSurroundings(a);
    tintChimneySmoke(chimneySmoke, a);
    if (preview) return;
    world.visibility.setNight(a.night);
    syncClock();
  };
  // school and playground zones go by the time of day (sim/speed-zones.js); a benchmark replay, as
  // the benchmark itself, drives none
  // (and, with sun glare on, so does the sun: a challenge's date and time zone stay; a free drive has the
  // sky's sun, at the city's offset: sim/sun-glare.js)
  const sunClock = () =>
    !featureNeedsDay(world)
      ? {}
      : world.clock?.day !== undefined
        ? {
            day: world.clock.day,
            ...(world.clock.utc_offset !== undefined ? { utc_offset: world.clock.utc_offset } : {}),
          }
        : challenge
          ? {}
          : { utc_offset: status.map.utc_offset ?? -7 };
  function syncClock() {
    if (!replay)
      world.setClock({
        ...mapClock(hour, map),
        ...(featureNeedsWeekday(world) ? { weekday: clock.weekday } : {}),
        ...sunClock(),
      });
  }
  clock.update(world.t);
  function rememberConditions() {
    const next = new URL(location.href);
    next.searchParams.set("weather", world.weather);
    next.searchParams.set("time", formatClock(hour));
    next.searchParams.set("clock", String(clock.rate));
    history.replaceState(history.state, "", next);
  }
  weatherView.apply(world.weather);
  applySky();
  hud.setWeather(world.weather);
  hud.setTime(describeClock(hour, TIME_PRESETS));
  hud.onWeatherChange((name) => {
    world.weather = setWeather(name).name;
    weatherView.apply(world.weather);
    applySky();
    autopilot.bumpEpoch();
    rememberConditions();
    hud.badge(`weather: ${name}`, "", 800);
  });
  function setHour(value) {
    if (challenge && parseHour(value) !== clock.hour) challengeModified = true;
    clock.setHour(parseHour(value), world.t);
    hour = clock.hour;
    applySky();
    hud.setTime(describeClock(hour, TIME_PRESETS));
    autopilot.bumpEpoch();
    rememberConditions();
  }
  hud.onTimeChange((name) => {
    setHour(name);
    hud.badge(`time: ${formatClock(hour)}`, "", 800);
  });
  $("#clock-rate").value = String(clock.rate);
  $("#clock-rate").addEventListener("change", (ev) => {
    clock.setRate(Number(ev.target.value), world.t);
    rememberConditions();
  });
  const trafficSelect = $("#traffic-density");
  const trafficCount = replay ? fleet.vehicles.filter((n) => n.kind !== "bike").length : options.traffic;
  if (![...trafficSelect.options].some((o) => Number(o.value) === trafficCount)) {
    trafficSelect.add(new Option(`Custom · ${trafficCount}`, String(trafficCount)));
  }
  trafficSelect.value = String(trafficCount);
  $("#world-seed").value = String(replay ? replay.scenario.traffic_seed : options.seed);
  // Start new world lights up, and says what it will change, once traffic or the seed differ from this world.
  const runningWorld = { traffic: trafficSelect.value, seed: $("#world-seed").value };
  hud.setSettingsSubtitle(
    `${challenge?.title || (pack.synthetic ? "Practice grid" : status.map.label)} · seed ${runningWorld.seed} · ${trafficCount} traffic car${trafficCount === 1 ? "" : "s"}`,
  );
  const worldNote = $("#world-settings-note"),
    worldNoteText = worldNote.textContent;
  function showPendingWorld() {
    const changes = [];
    if (trafficSelect.value !== runningWorld.traffic)
      changes.push(`traffic ${trafficSelect.selectedOptions[0]?.textContent || trafficSelect.value}`);
    if ($("#world-seed").value !== runningWorld.seed) changes.push(`seed ${$("#world-seed").value || "–"}`);
    $("#restart-world").classList.toggle("on", changes.length > 0);
    worldNote.textContent = changes.length ? `Start a new world to apply ${changes.join(" and ")}.` : worldNoteText;
  }
  trafficSelect.addEventListener("change", showPendingWorld);
  $("#world-seed").addEventListener("input", showPendingWorld);
  $("#world-seed").addEventListener("change", showPendingWorld);
  // The garage swaps the car in the live scene (ROADMAP R3.2): paint at once, the vehicle once the car
  // stands still in a free drive. A challenge or a watched benchmark keeps the car it was set up with.
  let selectedVehicle = garage.vehicle,
    selectedPaint = garage.paint;
  const vehicleLocked = Boolean(challenge || replay);
  function updateGarage() {
    $("#vehicle-options").style.setProperty("--vehicle-paint", `#${selectedPaint}`);
    document.querySelectorAll("[data-vehicle]").forEach((button) => {
      button.setAttribute("aria-pressed", String(button.dataset.vehicle === selectedVehicle.id));
      button.disabled = vehicleLocked && button.dataset.vehicle !== selectedVehicle.id;
    });
    document.querySelectorAll("[data-paint]").forEach((button) => {
      button.setAttribute("aria-pressed", String(button.dataset.paint === selectedPaint));
    });
    restoreGarageSpec();
  }
  // (hovering or focusing a vehicle previews its spec against the car in use; a paint, its colour)
  const restoreGarageSpec = bindGaragePreview({
    vehicles: $("#vehicle-options"),
    paints: $("#paint-options"),
    spec: $("#vehicle-spec"),
    current: () => ({ model: selectedVehicle, paint: selectedPaint }),
    modelFor: getVehicleModel,
  });
  $("#garage-mode").textContent = vehicleLocked
    ? `${challenge ? "This challenge" : "This replay"} keeps its car. Paint changes straight away.`
    : "Changes apply to the car you are driving";
  // Keep the car on reload and in shared links, without adding history entries.
  function rememberGarage() {
    if (vehicleLocked) return;
    const next = new URL(location.href);
    next.searchParams.set("car", selectedVehicle.id);
    next.searchParams.set("paint", selectedPaint);
    history.replaceState(history.state, "", next);
  }
  // Body geometry and paints are cached per style and colour (render/cars.js, marked shared); the
  // car's own lamps, beam cones and wiper parts go with it, and its spot lights free their shadow maps.
  function releaseCar(mesh) {
    for (const light of mesh.userData.headlights || []) light.dispose?.();
    retireActor(mesh);
  }
  function rebuildEgoMesh() {
    const previous = egoMesh;
    const next = createCarMesh(parseInt(selectedPaint, 16), "ego", selectedVehicle.id);
    addHeadlights(next);
    next.position.copy(previous.position);
    next.rotation.copy(previous.rotation);
    view.scene.remove(previous);
    releaseCar(previous);
    view.scene.add(next);
    egoMesh = next;
    view.vehicleCamera = next.userData.hoodCamera;
    view.vehicleHeight = selectedVehicle.height;
  }
  function chooseVehicle(model) {
    if (model.id === selectedVehicle.id || vehicleLocked) return false;
    if (lab?.reviewing || photo?.active) {
      hud.badge("Return to the live drive to change cars.", "safety", 1800);
      return false;
    }
    if (Math.abs(world.ego.v) > 0.5) {
      hud.badge("Stop the car, then choose the new vehicle.", "safety", 1800);
      return false;
    }
    // A drive scored in one car does not continue in another (one barely begun is not saved).
    if (drive && !drive.finished) {
      const report = withDecidedBy(drive.finish("vehicle changed"));
      if (drive.distance > 1) saveDrive(report);
      driveReport.lastUpdate = -Infinity;
      driveReport.update(drive);
    }
    if (autopilot.enabled) {
      autopilot.setEnabled(false);
      hud.setAutopilot(false);
      overlays.setCandidates(null);
    }
    // A route is built for one car's size (Route checks controls within its front bumper's reach), so
    // the new car starts without one rather than follow the old car's.
    // (a route still loading for the old car is dropped too)
    routeRequests.cancel();
    const hadRoute = !!world.route;
    if (hadRoute) replaceDriveRoute(null, null);
    world.ego.spec = model.spec;
    autopilot.bumpEpoch();
    autopilot.executing = null;
    recorder.reset(); // (a rewind cannot return to the previous car's frames)
    selectedVehicle = model;
    rebuildEgoMesh();
    lastWeather = null; // (the conditions line names the car)
    hud.badge(hadRoute ? `car: ${model.name} · choose the destination again` : `car: ${model.name}`, "", 1800);
    return true;
  }
  $("#vehicle-options").addEventListener("click", (ev) => {
    const button = ev.target.closest("[data-vehicle]");
    if (!button) return;
    if (chooseVehicle(getVehicleModel(button.dataset.vehicle))) {
      updateGarage();
      rememberGarage();
    }
  });
  $("#paint-options").addEventListener("click", (ev) => {
    const button = ev.target.closest("[data-paint]");
    if (!button || !PAINT_COLORS.includes(button.dataset.paint) || button.dataset.paint === selectedPaint) return;
    selectedPaint = button.dataset.paint;
    rebuildEgoMesh();
    updateGarage();
    rememberGarage();
  });
  updateGarage();
  $("#restart-world").addEventListener("click", () => {
    const seed = $("#world-seed");
    if (!seed.reportValidity()) return;
    if (drive && !drive.finished && drive.distance > 1) saveDrive(withDecidedBy(drive.finish("world restarted")));
    autopilot.setEnabled(false);
    const next = new URL(location.href);
    next.searchParams.delete("replay");
    next.searchParams.delete("explore");
    next.searchParams.set("seed", seed.value);
    next.searchParams.set("traffic", trafficSelect.value);
    next.searchParams.set("car", selectedVehicle.id);
    next.searchParams.set("paint", selectedPaint);
    next.searchParams.set("time", formatClock(hour));
    next.searchParams.set("weather", world.weather);
    next.searchParams.set("quality", view.quality);
    next.searchParams.set("clock", String(clock.rate));
    navigateAfterFinish(next);
  });
  hud.onQualityChange((name) => {
    view.setQuality(name);
    hud.setQuality(view.quality);
    const saved = qualitySetting.write(view.quality);
    const next = new URL(location.href);
    if (!saved || next.searchParams.has("quality")) {
      if (saved) next.searchParams.delete("quality");
      else next.searchParams.set("quality", view.quality);
      history.replaceState(history.state, "", next);
    }
    hud.badge(`graphics: ${view.quality}`, "", 800);
  });
  const minimap = new Minimap($("#minimap"), map, (pt) => setDestination(pt), {
    clearButton: $("#clear-route"),
    modeButton: $("#map-view-toggle"),
    onClearRoute: challenge || replay ? null : () => clearDestination(),
    onModeChange: (expanded) => layout.set({ mapOverview: expanded }),
    onZoom: (span) => minimapSpan.write(span),
    northButton: $("#map-north-up"),
    onNorthUp: (on) => minimapNorth.write(on),
    collapseButton: $("#map-collapse"),
    onCollapse: (hidden) => minimapHidden.write(hidden),
    hoverLabel: $("#map-hover"),
    minIntervalMs: 33,
  });
  const minimapSpan = preference("minimap-span", 175, undefined, { valid: (v) => FOLLOW_SPANS_M.includes(v) });
  const minimapNorth = preference("minimap-north", false);
  const minimapHidden = preference("minimap-hidden", false);
  minimap.setFollowSpan(minimapSpan.read());
  minimap.setNorthUp(minimapNorth.read());
  minimap.setCollapsed(minimapHidden.read());
  bindMapPicker($("#minimap"), $("#minimap-cursor"), {
    openOverview: () => minimap.setExpanded(true),
    fromCar: () => minimap.toPx(world.ego.x, world.ego.y),
    bounds: () => minimap.pxBounds(),
    onSelect: (x, y) => minimap.pickKeyboard(x, y),
    size: () => minimap.logicalSize(),
    onZoom: (step) => minimap.zoomBy(step),
    onMove: (x, y) => minimap.describe([x, y]),
  });
  $("#feature-switches").hidden = Boolean(challenge || replay);
  $("#feature-switches-locked").hidden = !(challenge || replay);
  const showMapNote = () =>
    hud.setMapNote(
      pack.synthetic
        ? `Synthetic grid (map fetch failed: ${status.map.error})`
        : `© OpenStreetMap contributors (ODbL) · ${pack.edges.length} roads · ${pack.intersections.length} signals · ${pack.stops.length} stops`,
      agentAvailable("jev") ? "" : "no TypeSafe key, Jev unavailable",
    );
  showMapNote();

  function toggleAutopilot() {
    if (simulationError || graphicsLost || photo?.active) return;
    if (lab?.reviewing) {
      lab.branch("manual");
      return;
    }
    if (!autopilot.enabled && !world.route) {
      hud.badge("Set a destination on the minimap or choose a suggested drive in Explore cities.", "", 2400);
      return;
    }
    autopilot.setEnabled(!autopilot.enabled);
    hud.setAutopilot(autopilot.enabled);
    hud.badge(autopilot.enabled ? `AUTOPILOT: ${autopilot.brainName.toUpperCase()}` : "MANUAL", "", 900);
    if (!autopilot.enabled) overlays.setCandidates(null);
  }
  hud.onAutopilotClick(toggleAutopilot);
  // The Decision and LLM buttons each drive with the last model chosen in their pillar (Decision
  // defaults to Jev); their ▾ menus pick another or open the Connect a model dialog.
  const modelPreference = {
    decision: preference("decision", "", undefined, { legacy: true }),
    llm: preference("llm", "", undefined, { legacy: true }),
  };
  const remembered = { decision: modelPreference.decision.read(), llm: modelPreference.llm.read() };
  let pausedBeforeSetup = false;
  const pillarDefault = (pillar) => {
    const current = pillarOf(autopilot.brainName) === pillar ? autopilot.brainName : remembered[pillar];
    return pillar === "decision" ? defaultDecisionId(current) : defaultLlmId(current);
  };
  function showPillars() {
    for (const pillar of ["decision", "llm"]) {
      const d = agentDefinitions().find((agent) => agent.id === pillarDefault(pillar));
      hud.setPillar(pillar, {
        label: d?.label || "",
        available: d ? d.available !== false : false,
        offered: pillar === "decision" || !status.demo,
        menu: !status.demo,
      });
    }
  }
  const agentNote = () => `${decisionSummary(status)} ${llmSummary(status)}`;
  function agentsChanged() {
    lab?.refreshAgents(agentNote());
    showPillars();
    showMapNote();
  }
  // Models added, changed or removed in the setup dialog get fresh brains; removing the active one hands back to Rules.
  function syncBrains(changed) {
    for (const id of changed) {
      const brain = id.startsWith("decision:") ? decisionBrainFor(id) : llmBrainFor(id);
      if (brain) autopilot.brains[id] = brain;
      else delete autopilot.brains[id];
      if (autopilot.brainName === id) {
        if (brain) autopilot.bumpEpoch();
        else selectBrain("rules");
      }
    }
  }
  async function checkEndpoints() {
    const checks = [
      status.decision?.endpoints?.length && checkDecisionEndpoints(),
      status.llm?.endpoints?.length && checkLlmEndpoints(),
    ];
    await Promise.allSettled(checks.filter(Boolean)); // a failed probe leaves the agent "configured"
    agentsChanged();
  }
  async function modelsChanged(result) {
    if (result.decision) status.decision = result.decision;
    if (result.llm) status.llm = result.llm;
    if (result.keys) status.keys = result.keys;
    status.configured = !!status.decision?.jev?.configured;
    syncBrains([...registerDecisionAgents(status.decision), ...registerLlmAgents(status.llm)]);
    setup.setStatus("decision", status.decision);
    setup.setStatus("llm", status.llm);
    setup.setStatus("keys", status.keys);
    agentsChanged();
    await checkEndpoints();
  }
  const setup = new ModelSetup({
    onSaved: modelsChanged,
    onUse: (id) => selectBrain(id),
    onPause: (on) => {
      if (on) {
        pausedBeforeSetup = world.paused;
        world.paused = true;
        input.clear();
      } else world.paused = pausedBeforeSetup;
    },
  });
  setup.setStatus("decision", status.decision);
  setup.setStatus("llm", status.llm);
  setup.setStatus("keys", status.keys);
  new ModelMenu($("#decision-menu-toggle"), {
    agents: KINDS.decision.agents,
    onPick: (id) => selectBrain(id),
    onSetup: () => setup.open("decision"),
    onKeys: status.demo ? null : () => setup.open("keys"),
    current: () => pillarDefault("decision"),
    label: "decision models",
  });
  new ModelMenu($("#llm-menu-toggle"), {
    agents: KINDS.llm.agents,
    onPick: (id) => selectBrain(id),
    onSetup: () => setup.open("llm"),
    onKeys: status.demo ? null : () => setup.open("keys"),
    current: () => pillarDefault("llm"),
  });
  function selectBrain(name) {
    if (name === "decision" || name === "llm") {
      const pillar = name;
      name = pillarDefault(pillar);
      if (!name) {
        hud.setBrain(autopilot.brainName);
        setup.open(pillar);
        return;
      }
    }
    if (!Object.hasOwn(autopilot.brains, name) || !autopilot.brains[name]) {
      hud.badge("Unknown agent. Choose a driver in Settings.", "safety", 1500);
      return;
    }
    const definition = agentDefinitions().find((agent) => agent.id === name);
    if (definition?.available === false) {
      hud.badge(`${definition.label}: ${definition.note || "unavailable"}`, "safety", 2200);
      hud.setBrain(autopilot.brainName);
      // No key yet: offer to add one (Jev's is the TypeSafe key).
      const endpoint = definition.decision || definition.llm;
      if (!status.demo && (name === "jev" || (endpoint && !endpoint.usable)))
        setup.open(pillarOf(name), name === "jev" ? "typesafe" : null);
      return;
    }
    const pillar = pillarOf(name);
    if (pillar in remembered) {
      remembered[pillar] = name;
      modelPreference[pillar].write(name);
    }
    showPillars();
    if (name === autopilot.brainName) return;
    autopilot.setBrain(name);
    hud.setBrain(name);
    lab?.setAgent(name);
    const label = agentDefinitions().find((agent) => agent.id === name)?.label || name;
    hud.badge(`brain: ${label}`, "", 800);
  }
  hud.onBrainChange(selectBrain);
  const audio = new DriveAudio($("#drive-sound"));
  const volume = $("#drive-volume");
  const volumePreference = preference("volume", 100, undefined, { valid: (v) => v >= 0 && v <= 100 });
  volume.value = String(volumePreference.read());
  const applyVolume = () => {
    audio.setVolume(Number(volume.value) / 100);
    $("#drive-volume-value").textContent = `${volume.value}%`;
    volume.setAttribute("aria-valuetext", `${volume.value} percent`);
  };
  applyVolume();
  volume.addEventListener("input", () => {
    applyVolume();
    volumePreference.write(Number(volume.value));
  });
  const cockpit = new Cockpit();
  function cameraChanged() {
    const orbit = view.mode === "orbit";
    // (the button names the camera; its accessible name says what the name is)
    const camera = orbit ? "360°" : view.mode[0].toUpperCase() + view.mode.slice(1);
    $("#camera-view").textContent = camera;
    $("#camera-view").setAttribute("aria-label", `Camera view: ${orbit ? "360°" : view.mode}`);
    if (photo?.active) photo.setCamera(view.mode);
    $("#camera-orbit").setAttribute("aria-pressed", String(orbit));
    $("#orbit-actions").hidden = !orbit;
    $("#camera-help").hidden = !orbit;
  }
  function enableOrbit() {
    if (view.mode !== "orbit") {
      view.setCamera("orbit");
      cameraChanged();
    }
  }
  const switchCamera = () => {
    view.toggleCamera();
    cameraChanged();
    hud.badge(`camera: ${view.mode === "orbit" ? "360°" : view.mode}`, "", 700);
  };
  $("#camera-view").addEventListener("click", switchCamera);
  $("#camera-orbit").addEventListener("click", () => {
    view.setCamera(view.mode === "orbit" ? "chase" : "orbit");
    cameraChanged();
  });
  const zoomCamera = (delta) => {
    enableOrbit();
    view.orbit.zoom(delta, world.ego.spec);
  };
  $("#camera-zoom-out").addEventListener("click", () => zoomCamera(160));
  $("#camera-zoom-in").addEventListener("click", () => zoomCamera(-160));
  $("#camera-recenter").addEventListener("click", () => {
    view.orbit.reset();
  });
  new OrbitControls($("#view"), {
    rotate: (dx, dy) => {
      enableOrbit();
      view.orbit.rotate(dx, dy);
    },
    zoom: zoomCamera,
    pinch: (scale) => {
      enableOrbit();
      view.orbit.setDistance(view.orbit.distance * scale, world.ego.spec);
    },
    recenter: () => {
      if (view.mode === "orbit") view.orbit.reset();
    },
    release: (flung) => view.orbit.release(flung),
  });
  const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  const motionPreference = preference("camera-motion", "", undefined, { valid: (v) => ["", "on", "off"].includes(v) });
  const resetMotion = h(
    "button",
    {
      type: "button",
      class: "chip-button",
      onclick: () => {
        motionOverride = "";
        motionPreference.reset();
        applyMotion();
      },
    },
    "Use system camera motion",
  );
  const cameraMotion = $("#camera-motion");
  cameraMotion.closest("label").after(resetMotion);
  let motionOverride = motionPreference.read();
  // (the Accessibility setting's interface motion, once applied, decides the default; ui/a11y-settings.js)
  const applyMotion = () => {
    const reduced = document.body.classList.contains("reduce-motion")
      ? true
      : document.body.classList.contains("full-motion")
        ? false
        : motionQuery.matches;
    cameraMotion.checked = motionOverride ? motionOverride === "on" : !reduced;
    view.cameraMotion = cameraMotion.checked;
    resetMotion.hidden = !motionOverride;
  };
  applyMotion();
  motionQuery.addEventListener("change", applyMotion);
  cameraMotion.addEventListener("change", () => {
    motionOverride = cameraMotion.checked ? "on" : "off";
    motionPreference.write(motionOverride);
    applyMotion();
  });
  for (const id of ["wipers", "letter-shortcuts", "left-handed-touch"]) {
    const control = $(`#${id}`);
    const setting = preference(id, control.checked);
    control.checked = setting.read();
    control.addEventListener("change", () => setting.write(control.checked));
  }
  const handedness = $("#left-handed-touch");
  const applyHandedness = () => document.body.classList.toggle("left-handed-touch", handedness.checked);
  handedness.addEventListener("change", applyHandedness);
  applyHandedness();
  let pausedBeforePhoto = false;
  let photoHour, photoWeather;
  let perceptionShown = false; // (the sensing view's state while photo mode hides it)
  const photo = new PhotoMode({
    view,
    place: pack.synthetic ? "practice grid" : status.map.label,
    getHour: () => hour,
    setHour: (value) => {
      photoHour = parseHour(value);
      if (photo.active) applySky(photoHour, photoWeather, true);
    },
    getWeather: () => world.weather,
    orbit: (dx, dy) => view.orbit.rotate(dx, dy),
    zoom: (delta) => view.orbit.zoom(delta, world.ego.spec),
    setCarVisible: (on) => {
      egoMesh.visible = on;
    },
    onShutter: () => assists.shutter(),
    setWeather: (value) => {
      photoWeather = value;
      if (!photo.active) return;
      weatherView.apply(photoWeather);
      applySky(photoHour, photoWeather, true);
    },
    onEnter: () => {
      routeRequests.cancel();
      photoHour = hour;
      photoWeather = world.weather;
      pausedBeforePhoto = world.paused;
      world.paused = true;
      input.clear();
      touch?.release();
      hud.toggleKeys(false);
      // (a photo shows the scene, not the route, the paths or the sensing view drawn over it)
      overlays.setVisible(false);
      perceptionShown = perception.group.visible;
      perception.group.visible = false;
    },
    onExit: () => {
      overlays.setVisible(true);
      perception.group.visible = perceptionShown;
      weatherView.apply(world.weather);
      applySky();
      input.clear();
      world.paused = lab?.reviewing ? true : pausedBeforePhoto;
      cameraChanged();
    },
  });
  $("#photo-mode").addEventListener("click", () => photo.enter());
  let manualSignal = null;
  function togglePause() {
    if (simulationError || graphicsLost || photo?.active) return; // photo mode holds the world still until it closes
    if (lab?.reviewing) {
      lab.togglePlay();
      return;
    }
    world.paused = !world.paused;
    hud.badge(world.paused ? "PAUSED" : "RESUMED", "", 700);
  }
  const pauseButton = $("#pause-world");
  pauseButton.addEventListener("click", togglePause);
  const conditionsReadout = $("#world-conditions");
  const wipers = $("#wipers");
  const leftIndicator = $("#left-indicator");
  const rightIndicator = $("#right-indicator");
  function signal(side) {
    if (autopilot.enabled) return;
    world.ego.signal = world.ego.signal === side ? null : side;
    manualSignal = world.ego.signal ? { t: world.t, heading: world.ego.psi } : null;
  }
  const shortcutSetting = $("#letter-shortcuts");
  const input = new Input({
    shortcutsEnabled: () => shortcutSetting.checked,
    interceptKey: (key, repeat) => {
      if (photo.active) {
        if (PHOTO_KEYS.includes(key)) {
          if (!repeat) photo.handleKey(key);
          return true;
        }
        if (key.startsWith("arrow") || ["+", "=", "-", "_"].includes(key)) return photo.handleKey(key) || true;
        // Hold back driving and other shortcuts; Tab, Enter and other navigation keys reach the panel.
        const shortcut = /^[a-z0-9/?]$/.test(key) || key.startsWith("arrow");
        return shortcut && !["o", "m", "c"].includes(key);
      }
      if (key !== " " || !lab?.isReviewing()) return false;
      if (!repeat) lab.togglePlay();
      return true;
    },
    autopilot: toggleAutopilot,
    camera: switchCamera,
    signalLeft: () => signal("left"),
    signalRight: () => signal("right"),
    horn: () => {
      if (!assists.horn()) hud.badge("Sound is off · press M or Sound to hear the horn", "", 1600);
    },
    recenter: () => {
      if (view.mode === "orbit") view.orbit.reset();
      else if (!photo.active) {
        view.setCamera("chase");
        cameraChanged();
      }
    },
    status: () =>
      assists.speakStatus({
        speedMps: world.ego.v,
        limitMps: world._road?.limit,
        driver: $("#drive-mode")?.textContent,
        paused: world.paused,
        street: world._road?.name,
        heading: world.ego.psi,
        violations: world.violations,
        navDistance: $("#nav-distance")?.textContent,
        navText: $("#nav")?.textContent,
        conditions: conditionsReadout.textContent,
      }),
    inspector: () => panel.toggle(),
    perception: () => lab.toggleEyes(),
    telemetry: () => insights.toggle("pilot"),
    sound: () => audio.toggle(),
    explorer: () => explorer.open(),
    lab: () => lab.home(),
    reset: () => {
      if (photo.active || lab?.reviewing) return;
      if (challenge) challengeModified = true;
      drive?.reset();
      world.resetToLane();
      autopilot.bumpEpoch();
      autopilot.executing = null;
    },
    pause: togglePause,
    brain1: () => selectBrain("decision"),
    brain2: () => selectBrain("rules"),
    brain3: () => selectBrain("llm"),
    help: () => hud.toggleKeys(),
    photo: () => photo.toggle(),
    escape: () => {
      if (photo.active) {
        photo.exit();
        return;
      }
      if (!hud.el.keysHelp.hidden) hud.toggleKeys(false);
      else if (!panel.el.hidden) panel.toggle(false);
      else if (!hud.el.settings.hidden) hud.toggleSettings(false);
      else insights.close();
    },
  });
  shortcutSetting.addEventListener("change", () => {
    input.clearKeys();
    input.refreshShortcutHints();
  });
  input.refreshShortcutHints();
  const assists = new DriveAssists({
    input,
    audio,
    getTouch: () => touch,
    blocked: () => photo.active || settingsOpen(),
  });
  assists.onMotionChange = applyMotion;
  applyMotion();
  // A gamepad and, on touch screens, the on-screen controls drive through the same input (ui/gamepad.js,
  // ui/touch.js); they change nothing in the simulation.
  // While a dialog or photo mode holds the drive, the pad moves through its controls (ui/focus-nav.js).
  // The Settings sheet is a section, not a native dialog: while it is open the pad moves through it
  // (B closes it) rather than driving.
  const settingsSheet = $("#settings");
  const settingsOpen = () => !!settingsSheet && !settingsSheet.hidden;
  const navigationRoot = () =>
    photo.active
      ? photo.panel.hidden
        ? photo.reveal
        : photo.panel
      : [...document.querySelectorAll("dialog[open]")].at(-1) || (settingsOpen() ? settingsSheet : null);
  assists.gamepad = input.addSource(
    new GamepadInput({
      actions: input.actions,
      blocked: () => input.isBlocked() || photo.active || settingsOpen(),
      navigate: (action) => {
        if (document.hidden || !input.windowFocused) return;
        const root = navigationRoot();
        if (!root) return;
        const onBack = photo.active
          ? () => photo.exit()
          : root === settingsSheet
            ? () => hud.toggleSettings(false)
            : null;
        if (photo.active && photo.panel.hidden && action !== "back") photo.collapse(false);
        else navigateFocus(root, action, { onBack });
      },
      canLook: () => !input.isBlocked() && !settingsOpen() && !lab?.reviewing,
      look: (dx, dy) => {
        if (!photo.active) enableOrbit();
        else if (view.mode !== "orbit") photo.setCamera("orbit");
        view.orbit.rotate(dx, dy);
      },
      onConnect: (pad, { switched } = {}) =>
        hud.badge(switched ? connectMessage(pad).replace("CONNECTED", "SWITCHED") : connectMessage(pad), "", 3500),
      onDisconnect: (_id, { driving } = {}) => deviceLost(driving, "GAMEPAD"),
    }),
  );
  // A pad or wheel lost mid-drive pauses a manual drive, as a console does, rather than coasting on.
  function deviceLost(driving, what) {
    if (driving && !autopilot.enabled && !world.paused && !photo.active && !lab?.reviewing) {
      togglePause();
      hud.badge(`${what} DISCONNECTED · PAUSED`, "alert", 3000);
    } else hud.badge(`${what} DISCONNECTED`, "", 1500);
  }
  assists.connect({ badge: (text) => hud.badge(text, "", 3500), lost: deviceLost });
  // (the Trip tab, saved places, units, settings search and backup, voice guidance and manual aids)
  const extras = new HudExtras({
    hud,
    insights,
    input,
    audio,
    minimap,
    map,
    mapKey: map.routingBbox.join(","),
    worldName: () => $("#settings-subtitle")?.textContent.trim() || $("#current-city")?.textContent.trim() || "",
    setDestination: (pt) => setDestination(pt),
    togglePause,
    announcer: assists.announcer,
    captions: assists.captions,
  });
  let touch = null;
  const coarsePointer = window.matchMedia?.("(pointer: coarse)");
  const touchSetting = $("#touch-setting");
  const touchPreference = preference("touch", "auto", undefined, {
    valid: (v) => ["auto", "show", "hide"].includes(v),
  });
  const touchOverride = params.get("touch");
  touchSetting.value = ["1", "true"].includes(touchOverride)
    ? "show"
    : ["0", "false"].includes(touchOverride)
      ? "hide"
      : touchPreference.read();
  touchSetting.addEventListener("change", () => {
    touchPreference.write(touchSetting.value);
    if (new URLSearchParams(location.search).has("touch")) {
      const next = new URL(location.href);
      next.searchParams.delete("touch");
      history.replaceState(history.state, "", next);
    }
    showTouch();
  });
  const showTouch = () => {
    const on = touchSetting.value === "auto" ? touchWanted("", coarsePointer?.matches) : touchSetting.value === "show";
    if (on && !touch) {
      touch = input.addSource(new TouchControls({ actions: input.actions, range: assists.touchRange() }));
      assists.applyTouch(touch);
      input.refreshShortcutHints(touch.el);
    }
    if (touch) {
      if (!on && touch.el.contains(document.activeElement)) {
        const focusTarget = touchSetting.getClientRects().length ? touchSetting : $("#settings-toggle");
        focusTarget.focus({ preventScroll: true });
      }
      touch.el.hidden = !on;
      if (!on) touch.release();
    }
    document.body.classList.toggle("touch-driving", on);
    layout.set({ touch: on }); // (the HUD, and the replay deck docked in it, stand above the controls)
  };

  let pausedBeforeReport = false;
  driveReport = new DriveReport({
    onFinish: () => finishDrive("finished"),
    onNewDrive: () => explorer.open(),
    getReplayTarget: (report, incident) => reportIncidentTarget(recorder, report, incident),
    onReplay: (index, comparison) => {
      lab.update(recorder, performance.now());
      lab.openReplay(index, comparison);
    },
    onOpen: () => {
      pausedBeforeReport = world.paused;
      world.paused = true;
    },
    onClose: () => {
      world.paused = lab?.reviewing ? true : pausedBeforeReport;
    },
  });
  insights.adopt("coach", driveReport.card); // (the drive coach lives in the insights drawer)
  $("#reset-hud-layout").addEventListener("click", () => {
    hud.resetLayout();
    insights.close();
    panel.selectTab("state");
    minimap.resetZoom();
    minimap.setNorthUp(false);
    minimap.setCollapsed(false);
    hud.badge("HUD layout reset", "", 900);
  });
  const insightsFinish = $("#insights-finish");
  insightsFinish.addEventListener("click", () => {
    if (!driveReport.finishButton.disabled) driveReport.finishButton.click();
  });
  function startDrive(title, route = null) {
    if (challenge && drive) challengeModified = true; // Only the original authored attempt counts.
    if (drive && !drive.finished && drive.distance > 1) saveDrive(withDecidedBy(drive.finish("replaced")));
    assists.resetDrive();
    drive = new DriveScore(world, {
      title,
      route,
      map: pack.synthetic ? "Practice grid" : status.map.label,
      driver: autopilot.enabled ? autopilot.brainName : "manual",
    });
    if (challenge && !challengeModified && route && drive.driver === "manual")
      drive.metrics = new DriveMetrics(route.length);
    if (challenge?.roadTest) drive.observer = new RoadTestObserver(); // (the road test's examiner: lab/examiner.js)
    arrivalPending = false;
    recorder.reset();
    lab?.endReview();
    driveReport.lastUpdate = -Infinity;
    driveReport.update(drive);
    decidedAtStart = { ...autopilot.decidedBy };
    recorder.record({ world, fleet, autopilot, drive, clock }, true);
  }
  // Who made an AI drive's decisions (bench/metrics.js): none for a manual or Rules drive. Counted from
  // this autopilot's start of the drive; one made since, by a world rebuilt, has no share.
  function withDecidedBy(report) {
    if (!["manual", "rules"].includes(report.driver ?? drive?.driver) && decidedAtStart) {
      const decided = decidedByCounts(autopilot.decidedBy, decidedAtStart);
      if (decided.model_share !== null && Object.values(decided).every((n) => n === null || n >= 0))
        Object.assign(report, decided);
    }
    return report;
  }
  function finishDrive(reason) {
    if (finishing.has(drive)) return finishing.get(drive);
    if (lab?.reviewing) return;
    if (!drive || drive.finished) return;
    if (drive.simulationError) reason = "error";
    // A manual driver finishes a drive with the review button; a feature may count where the car stands as
    // an arrival (parked in a space, say). The AI reports its own arrival.
    if (reason === "finished" && drive.driver === "manual" && world.route && Math.abs(world.ego.v) < 0.05) {
      const arrival = featureManualArrival(world, challenge);
      if (arrival) {
        drive.noteArrival(arrival);
        reason = "arrived";
      }
    }
    if (autopilot.enabled) {
      autopilot.setEnabled(false);
      hud.setAutopilot(false);
      overlays.setCandidates(null);
    }
    const report = drive.finish(reason);
    report.config = challenge
      ? challengeConfig(challenge)
      : {
          map: status.map.id,
          seed: options.seed,
          traffic: options.traffic,
          weather: world.weather,
          time: formatClock(hour),
          clock: clock.rate,
          car: selectedVehicle.id,
        };
    report.branched = recorder.branched;
    report.recording_id = recorder.recordingId;
    report.config.pack = pack.pack_version;
    report.modified = challengeModified;
    if (challenge && practiceEligible(challenge, report)) {
      report.config.map_sha = mapFingerprint(map);
      if (drive.metrics?.jerkN)
        report.benchmarkMetrics = challengeScoreInputs(
          drive.metrics.summary(world, autopilot, report.status === "arrived"),
          report.hard_brakes,
        );
    }
    withDecidedBy(report);
    const finishedDrive = drive;
    recorder.record({ world, fleet, autopilot, drive, clock }, true);
    const publish = () => {
      const saved = saveDrive(report);
      if (drive !== finishedDrive || !drive.finished) return;
      driveReport.lastUpdate = -Infinity;
      driveReport.update(drive);
      driveReport.show(report, saved);
    };
    if (challenge) {
      const saving = challenge.roadTest
        ? saveRoadTest(challenge, report, examine(challenge, report))
        : savePractice(challenge, report);
      const done = saving
        .then((practice) => {
          lab.practice = practice;
          report.practice = { outcome: practice.outcome, saved: practice.available };
          publish();
        })
        .finally(() => {
          finishing.delete(finishedDrive);
        });
      finishing.set(finishedDrive, done);
      return done;
    }
    publish();
  }

  let pausedBeforeExplorer = false;
  const explorer = new Explorer({
    map: { ...status.map, synthetic: pack.synthetic },
    routePlan:
      challenge || replay
        ? null
        : new ExplorerRoutePlan({
            map,
            label: status.map.label,
            load: (point, signal) => api("/api/route", routePayload(point, 3), { signal, timeoutMs: ROUTE_TIMEOUT_MS }),
            build: (data) => new Route(data, map, world.ego.spec),
            drive: async (route, point, name) => {
              if (await routeRequests.choose(point, { route, title: `Drive to ${name}`, check: false }))
                explorer.close();
              else
                explorer.routePlan.status.textContent = routeStatus.textContent || "The drive cannot start right now.";
            },
          }),
    getStart: () => ({ x: world.ego.x, y: world.ego.y, heading: world.ego.psi }),
    onOpen: () => {
      if (lab?.reviewing) lab.live();
      pausedBeforeExplorer = world.paused;
      world.paused = true;
    },
    onClose: () => {
      world.paused = pausedBeforeExplorer;
    },
    onDrive: async (d) => {
      const installed = await routeRequests.choose(d.destination, {
        route: d.route,
        title: d.title,
        check: Object.keys(featureRouteOptions(world)).length > 0,
      });
      if (!installed && !routeStatus.hidden)
        hud.badge(`Could not start the suggested drive. ${routeStatus.textContent}`, "safety", 2500);
    },
    onMap: (id) => {
      if (drive && !drive.finished && drive.distance > 1) saveDrive(withDecidedBy(drive.finish("map changed")));
      autopilot.setEnabled(false);
      const next = new URL(location.href);
      next.searchParams.delete("bbox");
      next.searchParams.delete("replay");
      next.searchParams.delete("challenge");
      next.searchParams.delete("drive");
      next.searchParams.set("map", id);
      next.searchParams.set("explore", "1");
      next.searchParams.set("weather", world.weather);
      next.searchParams.set("time", formatClock(hour));
      next.searchParams.set("clock", String(clock.rate));
      next.searchParams.set("quality", view.quality);
      return navigateAfterFinish(next);
    },
  });

  const routeStatus = $("#route-status");
  const mapCanvas = $("#minimap");
  function routePayload(point, k = 1) {
    return {
      bbox: map.routingBbox.join(","),
      ...(pack.synthetic ? { synthetic: true } : {}),
      from: { x: world.ego.x, y: world.ego.y, heading: world.ego.psi },
      to: { x: point[0], y: point[1] },
      k,
      ...featureRouteOptions(world),
    };
  }
  const routeRequests = new RouteRequest({
    request: api,
    payload: routePayload,
    install: installRoute,
    show: (message, busy = false) => {
      routeStatus.hidden = !message;
      routeStatus.textContent = message;
      mapCanvas.setAttribute("aria-busy", String(busy));
    },
    canInstall: () => !simulationError && !graphicsLost && !lab?.reviewing && !photo.active,
  });
  canvas.addEventListener("webglcontextlost", () => {
    graphicsLost = true;
    world.paused = true;
    input.clear();
    routeRequests.cancel();
    graphicsNotice.hidden = false;
  });
  function replaceDriveRoute(route, destination) {
    autopilot.parker.clear(world);
    world.route = route;
    world.destination = destination;
    world.turnaround = null;
    autopilot.pausedTurnaround = null;
    autopilot.turnaroundRoute = null;
    autopilot.pendingRoutes = null;
    autopilot.detourRouting = null;
    autopilot.offRouteFor = 0;
    autopilot.bumpEpoch();
    autopilot.executing = null;
    overlays.setRoute(route);
    overlays.setCandidates(null);
  }

  function clearDestination() {
    if (simulationError || lab?.reviewing) return;
    routeRequests.cancel();
    replaceDriveRoute(null, null);
    autopilot.setEnabled(false);
    hud.setAutopilot(false);
    if (drive && !drive.finished) {
      const report = withDecidedBy(drive.finish("route cleared"));
      if (drive.distance > 1) saveDrive(report);
      driveReport.lastUpdate = -Infinity;
      driveReport.update(drive);
    }
    if (drive) recorder.record({ world, fleet, autopilot, drive, clock }, true);
    hud.badge("Route cleared", "", 1000);
  }
  function installRoute(data, pt, title) {
    const route = new Route(data, map, world.ego.spec);
    if (challenge) challengeModified = true;
    replaceDriveRoute(route, pt);
    hud.badge(`route: ${world.route.summary}`, "", 2200);
    if (!autopilot.enabled) toggleAutopilot();
    startDrive(title || `Drive to ${map.nearestLane(...pt)?.lane.edgeRef.name || "your destination"}`, world.route);
  }

  let pausedBeforeLab = false;
  const replayTarget = {
    world,
    fleet,
    autopilot,
    clock,
    setDrive: (restored) => {
      drive = restored;
    },
  };
  function restoreFrame(index) {
    routeRequests.cancel();
    recorder.restore(index, replayTarget);
    input.clearKeys();
    arrivalPending = false;
    capturePose(world.ego, previousEgo);
    actors.restore(egoMesh, !lab.playing);
    world._road = world.roadInfo();
    panel.set(autopilot.lastDecision);
    hud.setBrain(autopilot.brainName);
    lab.setAgent(autopilot.brainName);
    hud.setAutopilot(autopilot.enabled);
    overlays.setRoute(world.route);
    overlays.setCandidates(autopilot.lastDecision?.candidates, autopilot.lastDecision?.chosenId);
    hour = clock.hour;
    setWeather(world.weather);
    weatherView.apply(world.weather);
    applySky();
    hud.setWeather(world.weather);
    hud.setTime(describeClock(hour, TIME_PRESETS));
    $("#clock-rate").value = String(clock.rate);
    skyAt = world.t;
    acc = 0;
    lastWeather = null;
    manualSignal = world.ego.signal && !autopilot.enabled ? { t: world.t, heading: world.ego.psi } : null;
    driveReport.lastUpdate = -Infinity;
    driveReport.update(drive);
  }
  lab = new DriveLab({
    navigate: navigateAfterFinish,
    city: { ...status.map, ...cityStyle },
    demo: !!status.demo,
    agentNote: agentNote(),
    onConnectModel: () => setup.open(),
    onPause: (on) => {
      if (on) {
        if (lab?.reviewing) lab.live();
        pausedBeforeLab = world.paused;
        world.paused = true;
        input.clearKeys();
      } else world.paused = pausedBeforeLab;
    },
    onScenic: (driver) =>
      routeRequests.lookup(
        async (signal) => {
          const { drives } = await api(
            "/api/drives",
            {
              bbox: map.routingBbox.join(","),
              ...(pack.synthetic ? { synthetic: true } : {}),
              from: { x: world.ego.x, y: world.ego.y, heading: world.ego.psi },
            },
            { signal, timeoutMs: ROUTE_TIMEOUT_MS },
          );
          if (!drives.length) throw new Error("Try another position or city in Explore cities.");
          return drives[0];
        },
        async (scenic) => {
          setHour("golden");
          selectBrain("rules");
          if (
            !(await routeRequests.choose(scenic.destination, {
              route: scenic.route,
              title: scenic.title,
              check: Object.keys(featureRouteOptions(world)).length > 0,
            }))
          )
            return;
          if (driver === "manual") {
            autopilot.setEnabled(false);
            hud.setAutopilot(false);
            drive.driver = "manual";
          }
          world.paused = false;
        },
      ),
    onSeek: restoreFrame,
    onLive: () => {
      restoreFrame(recorder.frames.length - 1);
      recorder.restoreSpend(autopilot);
      world.paused = false;
    },
    onBranch: (index, driver) => {
      restoreFrame(index);
      let alternative, branchSnap, candidates;
      if (driver.startsWith("candidate:")) {
        branchSnap = buildSnapshot(world);
        candidates = sampleCandidates(branchSnap, world);
        const { eligible } = simulateAll(candidates, branchSnap, world);
        alternative = eligible.find((c) => c.id === driver.slice(10));
        if (!alternative) {
          hud.badge("That manoeuvre no longer passes safety checks. Choose another.", "safety", 2000);
          return false;
        }
      }
      recorder.branch(index);
      recorder.restoreSpend(autopilot);
      if (drive) {
        drive.finished = null;
        drive.driver = "mixed";
        drive.incident(
          "takeover",
          alternative ? "Replay branch with an alternate manoeuvre" : `Replay branch with ${driver}`,
        );
      }
      if (alternative) {
        autopilot.setEnabled(true);
        autopilot.apply(
          {
            motion: alternative.law.vTarget <= 0.1 ? "stop" : "drive",
            candidateId: alternative.id,
            meta: { source: "replay_choice", model: "replay", latency_ms: 0, input_tokens: 0, cost_usd: 0 },
          },
          branchSnap,
          candidates,
          { state: autopilot.lastDecision?.state || {}, questions: {}, flags: [] },
        );
        autopilot.lastStart = world.t * 1000 + 1000;
      } else if (driver === "manual") autopilot.setEnabled(false);
      else {
        selectBrain(driver);
        autopilot.setEnabled(!!world.route);
      }
      if (!alternative) autopilot.executing = null;
      world.paused = false;
      hud.setAutopilot(autopilot.enabled);
    },
    onAgent: (name, definition) => {
      if (definition) autopilot.brains[name] = definition.create();
      selectBrain(name);
    },
    onPerception: (on) => {
      perception.setEnabled(on);
      $("#insights-eyes-off").hidden = on;
      if (on) insights.open("eyes");
      overlays.showCandidates = on || panel.candidateToggle.checked;
      overlays.setCandidates(autopilot.lastDecision?.candidates, autopilot.lastDecision?.chosenId);
    },
  });
  // The drive lab builds its own parts of the HUD (ui/lab.js); each goes to its docked region: agent
  // controls to the Agents settings tab, AI eyes to its insights tab, the lab shortcuts behind More and
  // the replay deck to the bottom dock under the instrument cluster.
  hud.adoptSettings("agents");
  insights.adopt("eyes", lab.perception);
  $("#insights-eyes-off").hidden = !lab.perception.hidden;
  $("#insights-eyes-on").addEventListener("click", () => lab.toggleEyes(true));
  const labActions = $(".hud-top-left > .lab-actions");
  if (labActions) $("#trip-more").append(labActions);
  $("#dock-bottom").append(lab.replay);
  watchReplayDeck(lab.replay, layout);
  // The lab's Telemetry button opens the drawer on the pilot tab; the drawer keeps the button in step.
  const labTelemetry = lab.toggleTelemetry.bind(lab);
  lab.toggleTelemetry = (force) => insights.toggle("pilot", force);
  layout.subscribe((state) => labTelemetry(state.insights && state.insightsTab === "pilot"));
  showTouch();
  coarsePointer?.addEventListener?.("change", showTouch);

  function setDestination(pt) {
    if (simulationError) return;
    if (lab?.reviewing) lab.live();
    return routeRequests.choose(pt);
  }

  // Turn-by-turn guidance for manual drivers; the autopilot's own snapshot is used when it drives.
  let cachedNav = null,
    navRoute = null,
    navAt = -Infinity;
  function routeNav(now) {
    const route = world.route;
    if (!route) {
      navRoute = null;
      cachedNav = null;
      return null;
    }
    if (route === navRoute && now - navAt < 100) return cachedNav;
    navRoute = route;
    navAt = now;
    const p = route.project(world.ego.x, world.ego.y);
    if (p.distance > 25) return (cachedNav = null);
    const remaining = route.remaining(p.s),
      next = route.turnsAfter(p.s)[0];
    return (cachedNav = {
      next_turn: next ? next.dir : "none",
      exit: next?.exit ?? null,
      turn_in_m: next ? next.at_m - p.s : remaining,
      turn_street: next?.street || "",
      remaining_m: remaining,
      arrived: remaining < 3.5,
    });
  }

  if (challenge) {
    const requested = params.get("drive") || "manual";
    const driver = requested === "manual" || agentAvailable(requested) ? requested : "manual";
    selectBrain(driver === "manual" ? "rules" : driver);
    if (driver !== requested)
      hud.badge("Requested driver unavailable. The challenge starts in manual mode.", "safety", 3000);
    autopilot.setEnabled(driver !== "manual");
    hud.setAutopilot(autopilot.enabled);
    overlays.setRoute(world.route);
    startDrive(challenge.title, world.route);
    if (challenge.roadTest) examinerPrompt = new ExaminerPrompt(challenge, world.route);
    $(".hud-top-left").append(
      examinerPrompt?.element ||
        h("div", { class: "challenge-banner" }, h("strong", {}, challenge.title), challenge.lesson),
    );
    for (const selector of ["#weather", "#time", "#clock-rate", "#traffic-density", "#world-seed", "#restart-world"])
      $(selector).disabled = true;
  }
  if (replay) {
    overlays.setRoute(world.route);
    hud.setAutopilot(true);
    hud.badge(`REPLAY ${replay.scenario.id}: ${autopilot.brainName.toUpperCase()}`, "", 2200);
    startDrive(`Replay ${replay.scenario.id}`, world.route);
  }
  showPillars();
  checkEndpoints();
  hud.noticeTime = () => world.t; // (the insights log stamps notices in drive time)
  window.__jev = {
    world,
    hud,
    map,
    view,
    // (with `?stats=1`, the live readout's latest numbers for scripts: render/frame-stats.js snapshot)
    frameStats: () => frameStats?.snapshot() ?? null,
    autopilot,
    fleet,
    setDestination,
    overlays,
    signs,
    audio,
    cockpit,
    clock,
    driveReport,
    explorer,
    minimap,
    extras,
    insights,
    layout,
    get egoMesh() {
      return egoMesh;
    },
    get vehicle() {
      return selectedVehicle;
    },
    recorder,
    lab,
    perception,
    photo,
    input,
    assists,
    get touch() {
      return touch;
    },
    get drive() {
      return drive;
    },
    get simulationError() {
      return simulationError;
    },
    finishDrive,
    setTime: setHour,
  };
  $("#loading").hidden = true;
  canvas.inert = false;
  hud.show();
  if (params.has("explore")) explorer.open();
  else if (!challenge && !replay && !params.has("drive")) lab.home();

  let last = performance.now();
  let acc = 0;
  const announcedFeatures = new Map();
  let indicatorLit = false,
    announcedCrosswalk = null,
    announcedZone = null,
    announcedBox = null,
    announcedAdvance = null;
  let lastWeather, lastClockLabel, lastSight;
  let skyAt = world.t;
  function frame(now) {
    // Schedule before stepping: a failed simulation must not permanently stop rendering or controls.
    if (!manual) requestAnimationFrame(frame);
    if (simulationError || graphicsLost) world.paused = true;
    // A pulse queued while driving was suspended never reaches physics, even if this poll resumes it.
    if (simulationError || world.paused || photo.active) input.stepped();
    input.poll();
    touch?.setAutopilot(autopilot.enabled);
    lab.update(recorder, now);
    // never negative: headless runs advance the clock by hand, ahead of requestAnimationFrame
    const dt = Math.max(0, Math.min(0.25, (now - last) / 1000));
    last = now;
    // A held progress lock can delay the report. Keep its final frame still and preserve
    // world.paused so closing the report restores the original pause state.
    if (!simulationError && !world.paused && !photo.active && !finishing.has(drive)) {
      acc = Math.min(acc + dt, FIXED_DT * 5);
      let steps = 0;
      while (acc >= FIXED_DT && steps < 5) {
        if (input.anyDriving && (!drive || drive.finished)) startDrive("Free drive");
        if (autopilot.enabled && input.anyDriving) {
          toggleAutopilot();
        }
        if (drive && !drive.finished && !arrivalPending) {
          const driver = autopilot.enabled ? autopilot.brainName : "manual";
          if (driver !== drive.driver) drive.driver = "mixed";
        }
        capturePose(world.ego, previousEgo);
        actors.capture();
        let road;
        try {
          road = stepWorld(
            { world, fleet, autopilot, input, profiler: window.__jev?.profiler ?? null },
            FIXED_DT,
            world.t * 1000,
          );
          input.stepped();
        } catch (error) {
          simulationError = String(error?.message || error || "Unknown simulation error").slice(0, 240);
          console.error("Simulation stopped", error);
          world.paused = true;
          autopilot.setEnabled(false);
          hud.setAutopilot(false);
          input.clear();
          routeRequests.cancel();
          acc = 0;
          drive?.incident("simulation_error", simulationError);
          document.body.append(
            h(
              "div",
              { id: "simulation-error", class: "simulation-error", role: "alert" },
              h("strong", {}, "Drive stopped after a simulation error"),
              h("p", {}, simulationError),
              h("button", { class: "chip-button", onclick: () => location.reload() }, "Restart drive"),
            ),
          );
          break;
        }
        if (
          drive?.metrics &&
          !drive.finished &&
          drive.driver === "manual" &&
          !challengeModified &&
          !recorder.branched
        ) {
          try {
            drive.metrics.record(world, drivenMetricSnapshot(world), road, FIXED_DT);
          } catch (error) {
            drive.metrics = null;
            console.warn("Benchmark score unavailable", error);
          }
        }
        if (drive && !drive.finished && !autopilot.enabled && world.route && Math.abs(world.ego.v) < 0.5) {
          const projection = world.route.project(world.ego.x, world.ego.y);
          if (projection.distance < 4 && world.route.remaining(projection.s) < 3.5) {
            arrivalPending = true;
            world.route = null;
            world.destination = null;
            overlays.setRoute(null);
            overlays.setCandidates(null);
            hud.badge("ARRIVED", "stop", 1500);
          }
        }
        drive?.record(world, world._road, FIXED_DT);
        if (arrivalPending) {
          arrivalPending = false;
          finishDrive("arrived");
        }
        assists.events(world.events);
        for (const ev of world.events) {
          recorder.mark(world.t, ev.type);
          if (ev.type === "collision") {
            hud.flash();
            hud.badge(`COLLISION · ${(ev.kind || "object").replace(/_/g, " ").toUpperCase()}`, "alert", 1500);
          } else if (ev.type === "red_light") hud.badge("RAN A RED LIGHT", "alert", 1500);
          else if (ev.type === "stop_sign") hud.badge(featureEventBadge(ev) ?? "RAN A STOP SIGN", "alert", 1500);
          else if (ev.type === "failed_to_yield") hud.badge(`FAILED TO YIELD TO ${ev.to.toUpperCase()}`, "alert", 1500);
          else if (ev.type === "close_pass") hud.badge("PASSED A CYCLIST TOO CLOSE", "alert", 1500);
          else if (ev.type === "kerb_strike") hud.badge("KERB STRIKE", "alert", 1200);
          else {
            const notice = featureEventBadge(ev);
            if (notice) hud.badge(notice, "alert", 1500);
          }
        }
        if (drive && !drive.finished) recorder.record({ world, fleet, autopilot, drive, clock });
        acc -= FIXED_DT;
        steps++;
        if (world.paused || finishing.has(drive)) {
          acc = 0;
          break;
        }
      }
    } else {
      input.stepped(); // no live steps while paused, reviewing or in Photo mode: drop one-step pulses
    }
    hour = clock.update(world.t);
    syncClock();
    if (world.t - skyAt >= 1) {
      if (clock.rate) applySky();
      skyAt = world.t;
    }
    const clockLabel = formatClock(hour);
    const sight = Math.round(world.visibility.range);
    if (world.weather !== lastWeather || clockLabel !== lastClockLabel || sight !== lastSight) {
      lastWeather = world.weather;
      lastClockLabel = clockLabel;
      lastSight = sight;
      const conditions = `${selectedVehicle.name} · ${clockLabel} · ${world.weather[0].toUpperCase() + world.weather.slice(1)} · ${sight} m sight`;
      conditionsReadout.textContent = conditions;
    }
    touch?.setPressed("pause", world.paused);
    touch?.setPressed("signalLeft", world.ego.signal === "left");
    touch?.setPressed("signalRight", world.ego.signal === "right");
    if (pauseButton.getAttribute("aria-pressed") !== String(world.paused)) {
      pauseButton.setAttribute("aria-pressed", String(world.paused));
      pauseButton.textContent = world.paused ? "Resume" : "Pause";
    }
    const alpha = world.paused || photo.active ? 1 : acc / FIXED_DT;
    const replayNext = lab.reviewing ? recorder.frames[Number(lab.slider.value) + 1]?.state : null;
    const replayAlpha = lab.replayAlpha;
    const renderEgo = replayNext
      ? replayActorPose(world.ego, replayNext.world.ego, replayAlpha)
      : Number.isFinite(previousEgo.x)
        ? interpolatePose(world.ego, previousEgo, alpha)
        : world.ego;
    for (const inter of map.intersections.values()) {
      // (with an advance green, each approach shows its own lights; a feature may put them out)
      const dark = featureSignalLamp(world, inter.id) === "dark";
      roads.signals.set(
        inter.id,
        inter.plan?.advance
          ? Object.fromEntries(
              inter.approaches.map((a) => [`@${a.edge}`, dark ? "dark" : approachPhase(inter, a.edge, world.t)]),
            )
          : dark
            ? { A: "dark", B: "dark" }
            : world.phase(inter.id),
        world.t,
      );
      roads.signals.setPed(
        inter.id,
        dark ? { A: "dark", B: "dark" } : { A: pedPhase(inter, "A", world.t), B: pedPhase(inter, "B", world.t) },
        world.t,
      );
    }
    actors.sync();
    if (manualSignal && !autopilot.enabled) {
      const turned =
        Math.abs(
          Math.atan2(Math.sin(world.ego.psi - manualSignal.heading), Math.cos(world.ego.psi - manualSignal.heading)),
        ) > 0.5;
      if (world.t - manualSignal.t > 12 || (turned && Math.abs(world.ego.delta) < 0.08)) {
        world.ego.signal = null;
        manualSignal = null;
      }
    }
    const lightsOn = syncCarLights(lighting.night.value, weatherView.name !== "dry", weatherView.name);
    const actorDt = (world.paused || photo.active) && !lab.playing ? 0 : dt;
    const renderTime = actorTime(world.t, replayNext?.world.t, replayAlpha);
    const drawnEgo = actors.updateEgo(egoMesh, renderEgo, actorDt, lightsOn, renderTime);
    syncBeamCones(egoMesh, lightsOn, !!world.ego.highBeam);
    featureViews.updateSignals();
    roads.streetLights.setOutage?.(!!world.streetLightsOut);
    view.updateCamera(renderEgo, dt);
    // (lamps are chosen from where the camera is this frame, not where it was the last)
    if (roads.streetLights.lights) roads.streetLights.lights.update(view.camera, dt);
    const spray = weatherView.spray;
    if (spray) {
      spray.begin(view.camera, renderTime);
      spray.add(drawnEgo);
    }
    beams.begin(view.camera, lightsOn);
    beams.add(drawnEgo, true);
    actors.updateVehicles(actorDt, lightsOn, alpha, replayNext, replayAlpha, visitRoadVehicle);
    spray?.end();
    beams.end();
    announceFeatureNotices("first", world, autopilot, featureViews, announcedFeatures, hud, fleet);
    // a vehicle stopped at a crosswalk ahead in the next lane, that the car must not pass: say so once
    const cw = world.crowd.marked.find((c) => {
      const d = frontTo(c, world.ego);
      return d !== null && d > 0 && d < 50 && !looked(world, c);
    });
    const stopped = cw && stoppedAt(world, cw, world.ego).find((n) => world.visibility.sees(world.ego, n));
    const cwKey = stopped ? `${cw.id}:${stopped.id}` : null;
    if (stopped && cwKey !== announcedCrosswalk) {
      hud.badge(`${crosswalkVehicleName(stopped).toUpperCase()} STOPPED AT CROSSWALK · DON'T PASS`, "safety", 2500);
    }
    announcedCrosswalk = cwKey;
    announceFeatureNotices("afterCrosswalk", world, autopilot, featureViews, announcedFeatures, hud, fleet);
    // a signal ahead the car could not clear, for traffic past the junction: say so once
    const box = boxNotice(world);
    if (box && box.key !== announcedBox) {
      announcedBox = box.key;
      hud.badge(box.text, "safety", 2500);
    }
    if (!box) announcedBox = null;
    // an advance green on the car's approach: whether its turn is protected, or the arrow is not its
    // light: say so once
    const advance = advanceNotice(world);
    if (advance && advance.key !== announcedAdvance) {
      announcedAdvance = advance.key;
      hud.badge(advance.text, advance.protected ? "stop" : "safety", 2500);
    }
    if (!advance) announcedAdvance = null;
    announceFeatureNotices("beforeMerge", world, autopilot, featureViews, announcedFeatures, hud, fleet);
    announceFeatureNotices("beforePlow", world, autopilot, featureViews, announcedFeatures, hud, fleet);
    announceFeatureNotices("parking", world, autopilot, featureViews, announcedFeatures, hud, fleet);
    announceFeatureNotices("afterTraffic", world, autopilot, featureViews, announcedFeatures, hud, fleet);
    announceFeatureNotices("beforeLeftOnRed", world, autopilot, featureViews, announcedFeatures, hud, fleet);
    announceFeatureNotices("afterTurnNotice", world, autopilot, featureViews, announcedFeatures, hud, fleet);
    announceFeatureNotices("end", world, autopilot, featureViews, announcedFeatures, hud, fleet);
    // (a siren, a level crossing's gong: each feature's sound from its nearest source)
    if (audio.enabled || assists.captions.enabled)
      for (const sound of FEATURE_SOUNDS) {
        const distance = sound.distance(world, fleet);
        if (audio.enabled) audio[sound.name](distance, world.t, world.paused || document.hidden);
        assists.sound(sound.name, distance, world.t);
      }
    announceFeatureNotices("beforeZone", world, autopilot, featureViews, announcedFeatures, hud, fleet);
    // into a school or playground zone in effect: say so once
    const zone = world._road?.zone;
    if (zone && zone.id !== announcedZone)
      hud.badge(`${ZONE_NAMES[zone.kind].toUpperCase()} · ${Math.round(world._road.limit * 3.6)} KM/H`, "", 2500);
    announcedZone = zone?.id ?? null;
    actors.updatePeople(alpha, replayNext, replayAlpha, weatherView.name);
    overlays.tick(world.t, view.camera, renderEgo, view.cameraMotion !== false);
    lab.showPerception(perception.update(world, now, autopilot.lastDecision, autopilot.executing));
    weatherView.update(dt);
    featureViews.update(fleet, actors.people, actorDt, lightsOn);
    if (!graphicsLost) {
      frameStats?.begin();
      view.render(dt, photo.active);
      frameStats?.end(now);
      adaptive?.update(dt * 1000);
    }
    cockpit.update(view.mode, world.weather, world.t, wipers.checked);
    audio.update(
      world.ego,
      world.weather,
      world.paused,
      view.mode === "hood",
      assists.soundScene(world, input.throttle),
    );
    assists.frame({
      speed: world.ego.v,
      limit: world._road?.limit,
      manual: !autopilot.enabled && !lab.reviewing,
      paused: world.paused || photo.active,
      ego: world.ego,
      signal: world.ego.signal,
      nav: autopilot.enabled ? autopilot.snap?.nav : routeNav(now),
      autopilot: autopilot.enabled,
      finished: !!drive?.finished,
      reversing: world.ego.v < -0.3,
    });
    const blink = !!world.ego.signal && world.t % 0.8 < 0.45;
    if (blink !== indicatorLit && !world.paused) assists.blink(blink, world.ego.signal);
    indicatorLit = blink;
    leftIndicator.classList.toggle("active", !!blink && world.ego.signal === "left");
    rightIndicator.classList.toggle("active", !!blink && world.ego.signal === "right");
    const snap = autopilot.enabled ? autopilot.snap : null;
    const nav = snap?.nav || routeNav(now);
    // (the minimap fades the route already driven and rings the next turn)
    const progress =
      world.route && nav && Number.isFinite(nav.remaining_m) ? world.route.length - nav.remaining_m : null;
    minimap.draw({
      ego: world.ego,
      npcs: actors.minimapVehicles(),
      marks: actors.minimapMarks,
      route: world.route,
      destination: world.destination,
      progress,
      turnAt: progress !== null && nav.next_turn && nav.next_turn !== "none" ? progress + nav.turn_in_m : null,
      remaining: nav?.remaining_m ?? null,
    });
    hud.update(
      {
        ego: world.ego,
        road: world._road,
        nav,
        violations: world.violations,
        decision: autopilot.lastDecision,
        totals: autopilot.totals,
        paused: world.paused,
        autopilot: autopilot.enabled,
        hasRoute: !!world.route,
        routeLength: world.route?.length ?? null,
        score: driveReport.current?.qualified ? driveReport.current.score : null,
        target: snap?.target?.v ?? null,
        clockHour: clock.hour,
        turns: world.route?.turns ?? null,
      },
      now,
    );
    extras.frame({
      ego: world.ego,
      road: world._road,
      nav,
      route: world.route,
      destination: world.destination,
      autopilot: autopilot.enabled,
      paused: world.paused || photo.active,
      reviewing: !!lab.reviewing,
      dt,
      clockHour: clock.hour,
      violations: world.violations,
      totals: autopilot.totals,
      controls: autopilot.enabled
        ? null
        : { steer: input.right - input.left, throttle: input.throttle, brake: input.brake },
    });
    panel.render(now);
    driveReport.update(drive, now);
    // (the collapsed drawer offers Finish whenever the coach card would)
    if (insightsFinish.hidden !== driveReport.finishButton.disabled)
      insightsFinish.hidden = driveReport.finishButton.disabled;
    examinerPrompt?.update(world, drive, now);
    if (lab.reviewing) driveReport.finishButton.disabled = true;
  }
  // Headless screenshots run in a hidden page where requestAnimationFrame never fires; they advance
  // frames by hand through window.__jev.advance(seconds).
  let manual = false;
  window.__jev.advance = (seconds, fps = 30) => {
    manual = true;
    try {
      for (let t = 0; t < seconds; t += 1 / fps) frame(last + 1000 / fps);
    } finally {
      manual = false;
    }
  };
  requestAnimationFrame(frame);
}
