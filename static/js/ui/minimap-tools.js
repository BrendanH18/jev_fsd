// Small additions around the driving minimap that need no drawing on its canvas: where a pointer to
// a destination outside the map's view sits on its edge, and which zoom step the + and − buttons can
// still take. Pure code, checked under Node (scripts/test_k3_hud-input-a11y_page.mjs);
// ui/hud-extras.js places the pointer over the canvas.

// Where the destination lies on the driving map, in fractions of its width and height from the top
// left, with the same view the minimap draws: `span` metres across, the car at the centre with north
// up or 64% of the way down with the heading up.
export function mapPoint(ego, destination, { span, northUp = false } = {}) {
  if (![ego?.x, ego?.y, ego?.psi, destination?.x, destination?.y].every(Number.isFinite) || !(span > 0)) return null;
  const dx = destination.x - ego.x,
    dy = destination.y - ego.y;
  // (heading up: forward is up the map and the car's right is the map's right)
  const forward = northUp ? dy : dx * Math.cos(ego.psi) + dy * Math.sin(ego.psi);
  const right = northUp ? dx : dx * Math.sin(ego.psi) - dy * Math.cos(ego.psi);
  return { u: 0.5 + right / span, v: (northUp ? 0.5 : 0.64) - forward / span, distance: Math.hypot(dx, dy) };
}

// A pointer on the map's edge toward a destination outside the view: { u, v } on the edge (inset by
// `margin`), `angle` in degrees clockwise from up, and the straight-line distance. Null when the
// destination is in view or unknown.
export function edgePointer(ego, destination, view, margin = 0.08) {
  const point = mapPoint(ego, destination, view);
  if (!point) return null;
  const inside = point.u >= margin && point.u <= 1 - margin && point.v >= margin && point.v <= 1 - margin;
  if (inside) return null;
  const cu = 0.5,
    cv = view?.northUp ? 0.5 : 0.64;
  const du = point.u - cu,
    dv = point.v - cv;
  // (the furthest along the line from the car that stays inside the inset frame)
  const limit = (d, centre) => (d > 0 ? (1 - margin - centre) / d : d < 0 ? (margin - centre) / d : Infinity);
  const k = Math.min(limit(du, cu), limit(dv, cv));
  return {
    u: cu + du * k,
    v: cv + dv * k,
    angle: Math.round((Math.atan2(du, -dv) * 180) / Math.PI),
    distance: point.distance,
  };
}

// Which of the zoom buttons can act: { in, out } for the span in use among the spans offered.
export function zoomButtons(spans, span) {
  const i = Array.isArray(spans) ? spans.indexOf(span) : -1;
  return { in: i > 0, out: i >= 0 && i < spans.length - 1 };
}
