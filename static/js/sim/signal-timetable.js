// What a traffic light will do: every change of every approach and pedestrian signal over the next while,
// for timing a challenge's actors to a phase or finding out why a drive met a red. It reads the same phase
// functions the simulation does (sim/signals.js), so a flashing or dark signal reads as one.
//
//   const { signalTimetable } = await import(new URL("js/sim/signal-timetable.js", document.baseURI));
//   const w = window.__jev.world; const [id] = w.map.intersections.keys();
//   console.table(signalTimetable(w.map, id, { from: w.t }))

import { approachPhase, pedPhase } from "./signals.js";

const STEP_S = 0.1; // (plans are timed in tenths of a second)

// Rows { t, in_s, approach, street, shows } in time order: first what each light shows at `from`, then each
// change within `seconds`. `approach` is the edge a light faces, or "walk A" and "walk B" for the people
// crossing alongside that group's traffic.
export function signalTimetable(map, id, { from = 0, seconds = 60 } = {}) {
  const junction = map?.intersections?.get?.(id);
  if (!junction) throw new RangeError(`There is no signalled junction ${id} on this map`);
  if (!Number.isFinite(from)) throw new RangeError("signalTimetable from must be a sim time in seconds");
  if (!(seconds > 0 && seconds <= 600)) throw new RangeError("signalTimetable seconds must be above 0, up to 600");
  const lights = (junction.approaches ?? []).map((a) => ({
    approach: a.edge,
    street: map.edges.get(a.edge)?.name || "",
    read: (t) => approachPhase(junction, a.edge, t),
  }));
  for (const group of ["A", "B"])
    if (junction.approaches?.some((a) => a.group === group))
      lights.push({ approach: `walk ${group}`, street: "", read: (t) => pedPhase(junction, group, t) });
  const rows = [];
  const shown = new Map();
  for (let k = 0; k <= Math.round(seconds / STEP_S); k++) {
    const after = Math.round(k * STEP_S * 10) / 10;
    for (const light of lights) {
      const shows = light.read(from + after);
      if (shown.get(light.approach) === shows) continue;
      shown.set(light.approach, shows);
      rows.push({
        t: Math.round((from + after) * 10) / 10,
        in_s: after,
        approach: light.approach,
        street: light.street,
        shows,
      });
    }
  }
  return rows;
}
