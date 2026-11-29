// The Settings > Garage readouts: the spec line, how a vehicle compares with the one being driven, and
// previews while the pointer or focus rests on a vehicle or a paint. The pure parts are checked under
// Node (scripts/test_k2_hud-ui_settings.mjs); main.js keeps choosing and swapping the car.

export const PAINT_NAMES = Object.freeze({
  "1f5fd6": "Ocean blue",
  f2f4f5: "Pearl white",
  "292d34": "Graphite",
  a32932: "Canyon red",
  "315b4d": "Forest green",
  c4c8ce: "Silver",
});

export function paintName(hex) {
  return Object.hasOwn(PAINT_NAMES, hex) ? PAINT_NAMES[hex] : `#${hex}`;
}

export function specLine(model, paint) {
  const spec = model.spec;
  return `${model.name}${paint ? ` in ${paintName(paint)}` : ""} · ${spec.length.toFixed(2)} × ${spec.width.toFixed(2)} m · ${spec.mass.toLocaleString("en-CA")} kg · ${Math.round(spec.power / 1000)} kW at wheels · ${model.drive}`;
}

// How `model` differs from `current` in length, mass and power, such as "0.62 m longer · 470 kg heavier".
export function specDelta(model, current) {
  if (!model || !current || model.id === current.id) return "";
  const parts = [];
  const length = model.spec.length - current.spec.length;
  if (Math.abs(length) >= 0.05) parts.push(`${Math.abs(length).toFixed(2)} m ${length > 0 ? "longer" : "shorter"}`);
  const mass = model.spec.mass - current.spec.mass;
  if (Math.abs(mass) >= 10)
    parts.push(`${Math.abs(mass).toLocaleString("en-CA")} kg ${mass > 0 ? "heavier" : "lighter"}`);
  const power = Math.round((model.spec.power - current.spec.power) / 1000);
  if (power) parts.push(`${Math.abs(power)} kW ${power > 0 ? "more" : "less"} power`);
  if (model.drive !== current.drive) parts.push(model.drive);
  return parts.length ? `${parts.join(" · ")} than the ${current.name}` : `Same size as the ${current.name}`;
}

// Hover or focus on a vehicle shows its spec and how it compares; on a paint, the silhouettes take the
// colour. Leaving restores the car in use. `current()` returns { model, paint }; `modelFor(id)` a model.
export function bindGaragePreview({ vehicles, paints, spec, current, modelFor, signal } = {}) {
  if (!vehicles || !spec) return () => {};
  const restore = () => {
    const { model, paint } = current();
    spec.textContent = specLine(model, paint);
    spec.classList.remove("previewing");
    vehicles.style.setProperty("--vehicle-paint", `#${paint}`);
  };
  const previewVehicle = (button) => {
    const { model, paint } = current();
    const next = modelFor(button.dataset.vehicle);
    if (!next || next.id === model.id || button.disabled) return restore();
    spec.textContent = `${specLine(next, null)} · ${specDelta(next, model)}`;
    spec.classList.add("previewing");
    vehicles.style.setProperty("--vehicle-paint", `#${paint}`);
  };
  const previewPaint = (button) => {
    if (!button.dataset.paint) return;
    vehicles.style.setProperty("--vehicle-paint", `#${button.dataset.paint}`);
  };
  const options = { signal };
  for (const type of ["pointerover", "focusin"])
    vehicles.addEventListener(
      type,
      (event) => {
        const button = event.target.closest?.("[data-vehicle]");
        if (button) previewVehicle(button);
      },
      options,
    );
  vehicles.addEventListener("pointerleave", restore, options);
  vehicles.addEventListener("focusout", (event) => !vehicles.contains(event.relatedTarget) && restore(), options);
  if (paints) {
    for (const type of ["pointerover", "focusin"])
      paints.addEventListener(
        type,
        (event) => {
          const button = event.target.closest?.("[data-paint]");
          if (button) previewPaint(button);
        },
        options,
      );
    paints.addEventListener("pointerleave", restore, options);
    paints.addEventListener("focusout", (event) => !paints.contains(event.relatedTarget) && restore(), options);
  }
  return restore;
}
