// An atmosphere (atmosphere.js atmosphereFor) as plain numbers for tools and captions: where the
// sun is, how strong the key light is, how far the fog lets you see. Read-only.

// The distance in metres at which the scene's fog leaves 5% of an object's contrast (the usual
// definition of visibility), for the exponential-squared fog the scene uses at eye level:
// transmittance exp(-(density * d)^2) = 0.05. Infinity without fog.
export function fogVisibility(density) {
  if (!(density > 0)) return Infinity;
  return Math.sqrt(Math.log(20)) / density;
}

const deg = (rad) => (rad * 180) / Math.PI;
const round = (v, digits = 3) => (Number.isFinite(v) ? Number(v.toFixed(digits)) : null);

export function describeAtmosphere(a) {
  if (!a) return null;
  const sun = a.sun?.dir,
    key = a.key?.dir;
  // (Three.js coordinates: y is up, x east, -z north)
  const elevation = (dir) => (dir ? round(deg(Math.asin(Math.max(-1, Math.min(1, dir.y)))), 1) : null);
  // compass bearing: 0 north, 90 east
  const bearing = (dir) => (dir ? round((deg(Math.atan2(dir.x, -dir.z)) + 360) % 360, 1) : null);
  return {
    weather: a.weather ?? null,
    sun_elevation_deg: elevation(sun),
    sun_bearing_deg: bearing(sun),
    key_elevation_deg: elevation(key),
    key_intensity: round(a.key?.intensity),
    fill_intensity: round(a.hemi?.intensity),
    exposure: round(a.exposure),
    night: round(a.night),
    wet: round(a.wet),
    stars: round(a.stars),
    cloud_cover: round(a.clouds?.cover),
    fog_density: round(a.fogDensity, 5),
    visibility_m: Number.isFinite(fogVisibility(a.fogDensity)) ? Math.round(fogVisibility(a.fogDensity)) : null,
  };
}
