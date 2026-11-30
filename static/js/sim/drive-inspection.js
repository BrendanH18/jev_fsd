// Every read-only report on a drive at once: the World, its parked cars and its people, the traffic fleet,
// the route and the autopilot, with one count of what they found. Nothing is stepped and no random number is
// drawn. `inspectDrive(window.__jev)` on a paused drive (the app's handle carries the world, fleet and
// autopilot), or `inspectDrive({ world, fleet, autopilot })` from a test.

import { routeIssues } from "../map/route.js";
import { inspectAutopilot } from "../brain/autopilot-inspection.js";
import { inspectCrowd } from "./crowd-inspection.js";
import { inspectParking } from "./parking-inspection.js";
import { inspectWorld } from "./world-inspection.js";

export function inspectDrive({ world, fleet = null, autopilot = null } = {}) {
  if (!world || typeof world !== "object" || !world.ego) throw new TypeError("inspectDrive requires a world");
  const reports = {
    world: inspectWorld(world),
    parking: inspectParking(world.parked, world.map),
    crowd: inspectCrowd(world.crowd),
    traffic: fleet && typeof fleet.inspectTraffic === "function" ? fleet.inspectTraffic() : null,
    route: world.route ? { issues: routeIssues(world.route) } : null,
    autopilot: autopilot ? inspectAutopilot(autopilot, world) : null,
  };
  const found = {};
  let total = 0;
  for (const [part, report] of Object.entries(reports)) {
    if (!report) continue;
    const issues = report.issues ?? [];
    found[part] = issues.length;
    total += issues.length;
  }
  return { tick: world.tick, t: world.t, clean: total === 0, total, found, ...reports };
}
