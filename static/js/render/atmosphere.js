// Sun/moon lighting and sky colors for the selected city in late September local time, defaulting
// to Vancouver (~49.27 N). Weather overlays cloud/fog; `lighting` holds shared shader uniforms.

import * as THREE from "three";
import { sunAngles, nightLevel } from "../sim/speed-zones.js";
import { solarAngles } from "../sim/solar.js";

export const lighting = {
  night: { value: 0 }, // 0 in daylight, 1 once it is dark enough that street lights are on
  wet: { value: 0 }, // 0 dry, 1 soaked: puddles, shine
  time: { value: 0 }, // seconds, for anything animated in a shader (wind in the trees)
  sunDir: { value: new THREE.Vector3(0, 1, 0) },
  mist: { value: 0 }, // 0 in clear air, 1 in thick fog: how strongly lamps and headlights show halos and beams
  clouds: { value: 0 }, // cover of a broken cloud deck whose shadows drift over the ground (0 for none)
  dew: { value: 0 }, // 0 to 1: dew on the grass of a dry early morning
  late: { value: 0 }, // 0 in the evening, 1 in the small hours: people have gone to bed
  closed: { value: 0 }, // 0 while the shops are open, 1 once they have closed for the night
};

// How late it is for the people in the buildings: 0 until 23:00, all the way by 01:30, and
// waking up again from 05:00 to 06:30. Shops close from 21:00 to 22:00 and open from 07:00 to 08:00.
export function lateness(hour) {
  if (!Number.isFinite(hour)) return { late: 0, closed: 0 };
  const h = ((hour % 24) + 24) % 24;
  const t = h < 12 ? h + 24 : h; // hours since noon, past midnight counting on
  const late = smooth(23, 25.5, t) * (1 - smooth(29, 30.5, t));
  const closed = smooth(21, 22, t) * (1 - smooth(31, 32, t));
  return { late, closed };
}

// Materials that glow after dark (lamp heads, light pools): their emissive intensity (or opacity)
// follows `lighting.night` between a day and a night value.
const nightMaterials = new Map();
export function glowsAtNight(material, day, night, prop = "emissiveIntensity") {
  let properties = nightMaterials.get(material);
  if (!properties) {
    properties = new Map();
    nightMaterials.set(material, properties);
    const release = () => {
      material.removeEventListener("dispose", release);
      nightMaterials.delete(material);
    };
    material.addEventListener("dispose", release);
  }
  properties.set(prop, { day, night });
  material[prop] = day + (night - day) * lighting.night.value;
  return material;
}
export function updateNightMaterials() {
  const k = lighting.night.value;
  for (const [material, properties] of nightMaterials)
    for (const [prop, { day, night }] of properties) material[prop] = day + (night - day) * k;
}

// Sun direction in Three.js coordinates (x east, y up, z south) and its elevation (rad). (A location
// with a `day` of the year, from a sun glare challenge's clock, has the sun of that date: sim/sun-glare.js)
export function sunPosition(hour, location = null) {
  if (!Number.isFinite(hour)) hour = 15.5;
  const {
    elevation: el,
    H,
    latitude,
    declination: DECLINATION,
  } = Number.isFinite(location?.day) ? solarAngles(hour, location) : sunAngles(hour, location);
  // azimuth from north, clockwise
  const cosAz = (Math.sin(DECLINATION) - Math.sin(el) * Math.sin(latitude)) / (Math.cos(el) * Math.cos(latitude));
  let az = Math.acos(Math.max(-1, Math.min(1, cosAz)));
  if (H > 0) az = 2 * Math.PI - az;
  const east = Math.sin(az) * Math.cos(el),
    north = Math.cos(az) * Math.cos(el);
  return { dir: new THREE.Vector3(east, Math.sin(el), -north).normalize(), elevation: el, azimuth: az };
}

// Sky keyframes by sun elevation (degrees). glow is the warm band on the horizon toward the sun.
const KEYS = [
  { el: -14, zenith: 0x03050b, horizon: 0x0a0f1b, ground: 0x040507, glow: 0x000000, sun: 0x000000 },
  { el: -6, zenith: 0x0d1630, horizon: 0x2c3150, ground: 0x0d0f14, glow: 0x6b3b3a, sun: 0x000000 },
  { el: -1.5, zenith: 0x243c6c, horizon: 0x9f7f7e, ground: 0x2e2d2c, glow: 0xff7a3c, sun: 0xff5a1e },
  { el: 3, zenith: 0x35599a, horizon: 0xe8b089, ground: 0x5d5a4e, glow: 0xff9a4d, sun: 0xff9a55 },
  { el: 10, zenith: 0x3c6fb6, horizon: 0xe3cfb4, ground: 0x7c826f, glow: 0x7a4a24, sun: 0xffd29a },
  { el: 25, zenith: 0x3f79c4, horizon: 0xc9dbea, ground: 0x8d9a86, glow: 0x000000, sun: 0xfff0dc },
  { el: 90, zenith: 0x3a76c6, horizon: 0xc4d8ea, ground: 0x8d9a86, glow: 0x000000, sun: 0xfff4e6 },
];

// How the weather changes the sky: cloud cover hides the sun and greys the sky; fog closes in.
// `deck` is how much of the visible sky the drawn cloud layer covers (fog hides it entirely).
// `haze` scales the aerosol (Mie) scattering of the clear-sky model; `mist` is how much the air
// shows light beams and halos.
const WEATHER = {
  dry: { cloud: 0, deck: 0.38, fog: 0.0009, overcast: null, wet: 0, haze: 1, mist: 0.12 },
  rain: {
    cloud: 1,
    deck: 0.96,
    fog: 0.0065,
    overcast: { zenith: 0x5f6a76, horizon: 0x98a2ab, ground: 0x5d655c },
    wet: 1,
    haze: 2.5,
    mist: 0.6,
  },
  fog: {
    cloud: 1,
    deck: 0,
    fog: 0.022,
    overcast: { zenith: 0xaab2b9, horizon: 0xc4c9cd, ground: 0x9aa09a },
    wet: 0.4,
    haze: 4,
    mist: 1,
  },
  snow: {
    cloud: 0.9,
    deck: 0.9,
    fog: 0.007,
    overcast: { zenith: 0x8f9cab, horizon: 0xd3dae1, ground: 0xc9cfd6 },
    wet: 0,
    haze: 2,
    mist: 0.45,
  },
};

const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const col = (hex) => new THREE.Color(hex);

// Clear-sky single scattering, mirrored from the sky shader (scene.js) so that the fog the ground
// fades into matches the sky behind it. Directions are unit vectors in Three.js axes (y up).
const BETA_R = [5.8e-6, 13.5e-6, 33.1e-6]; // Rayleigh scattering of air at sea level, per metre
const BETA_M = 8e-6; // Mie scattering of clear-day haze, per metre
const LUMA = [0.2126, 0.7152, 0.0722];
// Relative air mass along a direction (Kasten and Young): 1 at the zenith, about 38 at the horizon.
export function airMass(cosZenith) {
  const c = Math.max(0, Math.min(1, Number.isFinite(cosZenith) ? cosZenith : 0));
  const z = (Math.acos(c) * 180) / Math.PI;
  return 1 / (c + 0.50572 * Math.max(96.07995 - z, 1e-3) ** -1.6364);
}
export function skyScatter(d, s, haze = 1, out = new THREE.Color()) {
  const betaM = BETA_M * haze;
  const c = d.x * s.x + d.y * s.y + d.z * s.z;
  const phaseR = 0.0596831 * (1 + c * c);
  const phaseM = (0.0795775 * 0.4224) / (1.5776 - 1.52 * c) ** 1.5;
  const view = airMass(d.y),
    sun = airMass(s.y);
  const [r, g, b] = BETA_R.map((betaR) => {
    const tau = betaR * 8000 + betaM * 1200;
    return ((Math.exp(-tau * sun) * (betaR * phaseR + betaM * phaseM)) / (betaR + betaM)) * (1 - Math.exp(-tau * view));
  });
  return out.setRGB(r, g, b);
}
const luma = (c) => c.r * LUMA[0] + c.g * LUMA[1] + c.b * LUMA[2];

// The colour of the horizon a quarter-turn from the sun: the keyframed brightness with the hue of
// the scattering model, as the sky shader draws it there.
function scatteredHorizon(horizon, sunDir, haze, weight) {
  const flat = Math.hypot(sunDir.x, sunDir.z) || 1;
  const side = new THREE.Vector3(-sunDir.z / flat, 0.02, sunDir.x / flat).normalize();
  const lit = skyScatter(side, sunDir, haze);
  const level = luma(horizon);
  const hue = horizon
    .clone()
    .multiplyScalar(1 / Math.max(level, 1e-5))
    .lerp(lit.multiplyScalar(1 / Math.max(luma(lit), 1e-9)), 0.6);
  return horizon.clone().lerp(hue.multiplyScalar(level), weight);
}

function keyed(elDeg) {
  let i = 0;
  while (i < KEYS.length - 2 && elDeg > KEYS[i + 1].el) i++;
  const a = KEYS[i],
    b = KEYS[i + 1];
  const t = Math.max(0, Math.min(1, (elDeg - a.el) / (b.el - a.el)));
  const out = {};
  for (const k of ["zenith", "horizon", "ground", "glow", "sun"]) out[k] = col(a[k]).lerp(col(b[k]), t);
  return out;
}

// The moon stands high in the south-east (the sky shader draws it where its light comes from).
export const MOON_DIR = new THREE.Vector3(0.35, 0.72, 0.6).normalize();

// Everything the renderer needs for one time of day and weather.
export function atmosphereFor(hour, weather = "dry", location = null) {
  if (!Object.hasOwn(WEATHER, weather)) weather = "dry";
  const W = WEATHER[weather];
  if (!Number.isFinite(hour)) hour = 15.5;
  const sun = sunPosition(hour, location);
  const elDeg = (sun.elevation * 180) / Math.PI;
  const sky = keyed(elDeg);
  const day = smooth(-6, 12, elDeg); // 0 at night, 1 in full daylight
  const night = nightLevel(sun.elevation); // street lights on
  const sunUp = smooth(-1, 6, elDeg);
  if (W.overcast) {
    // an overcast sky is as bright as the daylight behind it; at night it reflects the city's
    // sodium-orange glow back down, as low cloud over Vancouver does
    const k = W.cloud;
    const lum = 0.08 + 0.92 * day;
    const cityGlow = col(0x3a2a22).multiplyScalar(night * 0.9);
    for (const key of ["zenith", "horizon", "ground"]) {
      const grey = col(W.overcast[key])
        .multiplyScalar(lum)
        .add(key === "zenith" ? cityGlow.clone().multiplyScalar(0.5) : cityGlow);
      sky[key].lerp(grey, k);
    }
    sky.glow.multiplyScalar(1 - k);
  }
  const cloud = W.cloud;
  // the light the sun gives, reddened and weakened near the horizon and behind cloud
  const sunIntensity = 3.2 * sunUp * (1 - 0.82 * cloud) * (0.55 + 0.45 * smooth(2, 20, elDeg));
  // moonlight: a cool, faint key light from high in the south-east when the sun is down
  const moonUp = 1 - sunUp;
  const moonDir = MOON_DIR.clone();
  const key =
    sunUp > 0.02
      ? { dir: sun.dir, color: sky.sun.clone(), intensity: sunIntensity }
      : { dir: moonDir, color: col(0x9db4ff), intensity: 0.35 * moonUp * (1 - 0.85 * cloud) };
  // Fair-weather clouds are bright on top and blue-grey underneath; storm decks are a darker grey.
  // At dusk the lit side takes the sun's colour, and at night the deck reflects the city's glow.
  const cloudLum = 0.05 + 0.95 * day;
  // After sunset the clouds are still lit from below by the sun behind the horizon: a pink and
  // orange afterglow on the undersides that fades as twilight deepens (strongest on broken cloud).
  const afterglow = smooth(-7, -1.5, elDeg) * (1 - smooth(-1.5, 2.5, elDeg)) * (1 - 0.7 * cloud);
  const clouds = {
    cover: W.deck,
    lit: col(0xffffff)
      .lerp(sky.sun, 0.55 * (1 - smooth(4, 22, elDeg)) * sunUp)
      .multiplyScalar(cloudLum * (1 - 0.35 * cloud))
      .add(col(0x3a2a22).multiplyScalar(night * 0.6))
      .add(col(0xd9785a).multiplyScalar(0.55 * afterglow)),
    shade: sky.zenith
      .clone()
      .lerp(col(0x9aa3ad), 0.55)
      .multiplyScalar(cloudLum * (0.82 - 0.25 * cloud))
      .add(col(0x22191a).multiplyScalar(night * 0.6)),
  };
  // A gentle cinematic grade per light: warmer and richer at the ends of the day, cooler and a
  // little flatter at night, muted under cloud. Applied after tone mapping (see post.js).
  const golden = sunUp * (1 - smooth(6, 20, elDeg)) * (1 - cloud);
  const grade = {
    contrast: 1.06 + 0.04 * golden - 0.04 * cloud * day,
    saturation: 1.08 + 0.08 * golden - 0.12 * cloud - 0.1 * night,
    tint: col(0xffffff)
      .lerp(col(0xffe2c4), 0.45 * golden)
      .lerp(col(0xd8e4ff), 0.35 * night),
    vignette: 0.22 + 0.08 * night,
  };
  // The clear-sky scattering model takes over from the keyframes as the sun clears the horizon
  // and gives way to the overcast greys under cloud. Twilight adds the Belt of Venus while the sun
  // is just below the horizon. A clear night sky glows faintly over the city.
  // A dry morning carries a ground haze that burns off by mid-morning.
  const morning = weather === "dry" ? smooth(4.5, 6.5, hour) * (1 - smooth(8.5, 10.5, hour)) : 0;
  const fogDensity = W.fog * (weather === "dry" ? 1 + night * 0.4 + 1.2 * morning : 1);
  const physical = smooth(-3, 4, elDeg) * (1 - cloud);
  const scatter = {
    physical,
    haze: W.haze,
    twilight: smooth(-7, -2, elDeg) * (1 - smooth(1, 6, elDeg)) * (1 - cloud),
    hazeHeight: 0.04 + 60 * fogDensity,
    cityGlow: col(0x3a2a22).multiplyScalar(night * 0.35 * (1 - cloud)),
  };
  // High cirrus over a fair day, lit white by day, gold by a low sun, and pink for a while after
  // sunset, since it is high enough to see the sun after the street has lost it.
  const cirrusGlow = smooth(-9, -3, elDeg) * (1 - smooth(-1, 4, elDeg));
  const cirrus = {
    cover: weather === "dry" ? 0.6 : 0,
    lit: col(0xf4f6fa)
      .lerp(sky.sun, 0.6 * (1 - smooth(3, 18, elDeg)) * sunUp)
      .multiplyScalar(0.06 + 0.94 * day)
      .add(col(0xf08a7a).multiplyScalar(0.7 * cirrusGlow))
      .add(col(0x2a2024).multiplyScalar(night * 0.4)),
  };
  // The evening star, low in the west in the half hour after sunset, about 25 degrees round from
  // the sun and 12 above it; as a morning star before sunrise, on the eastern side.
  const venus = { dir: new THREE.Vector3(0, -1, 0), level: 0 };
  {
    const turn = (hour > 12 ? -1 : 1) * 0.44;
    const flat = new THREE.Vector3(sun.dir.x, 0, sun.dir.z).normalize();
    const c = Math.cos(turn),
      sn = Math.sin(turn);
    const across = new THREE.Vector3(flat.x * c - flat.z * sn, 0, flat.x * sn + flat.z * c);
    const el = sun.elevation + (12 * Math.PI) / 180;
    venus.dir.set(across.x * Math.cos(el), Math.sin(el), across.z * Math.cos(el)).normalize();
    venus.level = smooth(-3, -6, elDeg) * (1 - smooth(-12, -16, elDeg)) * (1 - cloud) * smooth(0, 3, el * 57.3);
  }
  return {
    hour,
    weather,
    scatter,
    cirrus,
    venus,
    // shafts of light from a low sun through broken cloud
    sunRays: sunUp * (1 - smooth(4, 16, elDeg)) * (1 - cloud) * Math.min(1, W.deck / 0.3),
    moon: { dir: moonDir.clone() },
    mist: W.mist + 0.2 * morning,
    // dew on the lawns of a clear early morning, gone once the sun has been up a while
    dew: weather === "dry" ? smooth(4, 6, hour) * (1 - smooth(8, 10, hour)) : 0,
    ...lateness(hour),
    sun,
    elevationDeg: elDeg,
    day,
    night,
    cloud,
    clouds,
    grade,
    sky,
    fogDensity,
    fogColor: scatteredHorizon(sky.horizon, sun.dir, W.haze, physical),
    key,
    sunGlow: sunUp * (1 - cloud),
    stars: (1 - smooth(-10, -3, elDeg)) * (1 - cloud),
    hemi: {
      sky: sky.zenith
        .clone()
        .lerp(col(0xcfe0f2), 0.6 * day)
        .lerp(col(0x4a5a80), 0.5 * night),
      // (snow on the ground throws back a cool, bright light from below)
      ground: col(0x6c7358)
        .multiplyScalar(0.2 + 0.8 * day)
        .lerp(col(0x3a3028), 0.6 * night)
        .lerp(col(0xdfe4ea).multiplyScalar(0.15 + 0.85 * day), weather === "snow" ? 0.55 : 0),
      intensity: 0.12 + 0.43 * day + 0.45 * cloud * day + 0.35 * night,
    },
    env: 0.2 + 0.35 * day + 0.25 * cloud * day,
    exposure: 1.0 + 0.3 * night - 0.05 * cloud * day,
    wet: W.wet,
    bloom: { strength: 0.22 + 0.2 * night, threshold: 1.0 },
  };
}

// (the time presets and their parser live with the world clock, for the headless sim)
export { TIME_PRESETS, parseHour } from "../sim/world-clock.js";
