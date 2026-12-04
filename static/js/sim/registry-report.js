// Read-only tooling for the feature registry (sim/features/index.js, docs/feature-interface.md): which
// feature runs where, what one record declares, a self-check of what loading the registry does not
// refuse, a fingerprint of the registration order, and the hook table docs/feature-interface.md carries.
// Nothing here runs a hook or touches a World. In the browser console:
//   const url = new URL("js/sim/registry-report.js", document.baseURI);
//   const r = await import(url); r.featureCard("geese")

import { FEATURES, SLOTS } from "./features/index.js";
import { requestedHookLists } from "./features/hook-lists.js";
import { hookEntries, slotOf } from "./feature-schema.js";
import { CORE_FLAG_TEXT } from "../brain/tracks.js";

// The fields that are data the core reads with recordsAt() rather than hook lists it runs.
export const DATA_FIELDS = Object.freeze(["metric", "prompt", "notice"]);

const byKey = new Map(FEATURES.map((f) => [f.key, f]));
function record(key) {
  if (typeof key !== "string" || !byKey.has(key))
    throw new RangeError(`Feature registry: no feature "${String(key)}"; registered: ${[...byKey.keys()].join(", ")}`);
  return byKey.get(key);
}

// The features whose `name` entries sit at `slot`, in registration order (the order they run there).
const ownersAt = (name, slot) =>
  FEATURES.filter((f) => hookEntries(f[name]).some((entry) => slotOf(entry) === slot)).map((f) => f.key);

// Every hook and data field the core runs, with each slot in its declared order and the features there in
// the order they run.
export function slotTable() {
  return Object.entries(SLOTS).map(([name, slots]) => ({
    name,
    data: DATA_FIELDS.includes(name),
    slots: slots.map((slot) => ({ slot, features: ownersAt(name, slot) })),
  }));
}

// Slots the core runs that no registered feature uses: places a feature could still move to, or a
// declaration left behind when the last feature at it moved.
export function idleSlots() {
  const out = [];
  for (const { name, slots } of slotTable())
    for (const { slot, features } of slots) if (!features.length) out.push({ name, slot });
  return out;
}

// Slots where two or more features run: the places where registration order decides the result.
export function sharedSlots() {
  const out = [];
  for (const { name, slots } of slotTable())
    for (const { slot, features } of slots) if (features.length > 1) out.push({ name, slot, features });
  return out;
}

// Where in the run order at a slot a feature's hook is (0 first), or -1 when it has none there.
export function hookPosition(name, slot, key) {
  record(key);
  if (!Object.hasOwn(SLOTS, name) || !SLOTS[name].includes(slot))
    throw new RangeError(`Feature registry: no slot "${String(slot)}" for ${String(name)}`);
  return ownersAt(name, slot).indexOf(key);
}

// Each hook and data field one feature registers, in SLOTS order, with its place at the slot.
export function featureHooks(key) {
  const f = record(key);
  const out = [];
  for (const [name, slots] of Object.entries(SLOTS)) {
    const entries = hookEntries(f[name]);
    for (const slot of slots)
      if (entries.some((entry) => slotOf(entry) === slot))
        out.push({ name, slot, position: ownersAt(name, slot).indexOf(key), data: DATA_FIELDS.includes(name) });
  }
  return out;
}

// What one record declares, as plain data: its option and flag, the World fields it owns, its metric,
// what it draws and says, and how many hooks it has.
export function featureCard(key) {
  const f = record(key);
  const hooks = featureHooks(key);
  return {
    key: f.key,
    position: FEATURES.indexOf(f),
    flag: f.flag ?? f.key.toLowerCase(),
    property: f.property ?? f.key,
    fleet: !!f.buildFleet,
    worldOption: !f.buildFleet || !!f.worldOption,
    buildAt: f.buildAt ?? null,
    seen: f.seen ?? null,
    calls: f.calls ?? null,
    metric: f.metric ? { name: f.metric.name, slot: slotOf(f.metric), failure: f.metric.failure } : null,
    verdict: f.verdict?.failure ?? null,
    snapshotFields: Object.keys(f.snapshot ?? {}),
    flagText: Object.keys(f.flagText ?? {}),
    priority: [...(f.priority ?? [])],
    obstacle: !!f.obstacle,
    view: typeof f.view === "function",
    sound: f.sound?.name ?? null,
    notices: hookEntries(f.notice).length,
    prompt: f.prompt ? slotOf(f.prompt) : null,
    coach: !!f.coach,
    hooks: hooks.filter((h) => !h.data).length,
    slots: hooks.map(({ name, slot }) => `${name}@${slot}`),
  };
}

// The feature a name belongs to: its key, URL flag, World property, seen flag, calls map, metric name or
// sound, or null.
export function findFeature(query) {
  if (typeof query !== "string" || !query) return null;
  if (byKey.has(query)) return query;
  for (const f of FEATURES) {
    const names = [f.flag ?? f.key.toLowerCase(), f.property ?? f.key, f.seen, f.calls, f.metric?.name, f.sound?.name];
    if (names.includes(query)) return f.key;
  }
  return null;
}

// Each feature metric's owner, slot and failure text, by metric name.
export function metricOwners() {
  const out = {};
  for (const f of FEATURES)
    if (f.metric) out[f.metric.name] = { feature: f.key, slot: slotOf(f.metric), failure: f.metric.failure };
  return out;
}

// Each road-rule rejection a feature words for models, by rejection id.
export function flagTextOwners() {
  const out = {};
  for (const f of FEATURES) for (const id of Object.keys(f.flagText ?? {})) out[id] = f.key;
  return out;
}

// The URL flag of each feature for a free drive (`?<flag>=0` turns it off), and whether the fleet, the
// World or both take its option.
export function freeDriveFlags() {
  return FEATURES.map((f) => ({
    key: f.key,
    flag: f.flag ?? f.key.toLowerCase(),
    world: !f.buildFleet || !!f.worldOption,
    fleet: !!f.buildFleet,
  }));
}

export const REGISTRY_ISSUES = Object.freeze({
  core_flag_text:
    "A feature words a road-rule rejection the core already words; its text silently replaces the core's.",
  unrequested_hook:
    "A feature has a hook at a slot no loaded module has asked for: it does not run (yet) in this page.",
});

// What loading the registry does not refuse. `requested` (default: the hook lists asked for so far) is the
// [name, slot] list the loaded code runs; call it once the core has loaded, or a slot not yet asked for
// reads as unrequested.
export function registryAudit({ requested = requestedHookLists() } = {}) {
  const issues = [];
  for (const [id, key] of Object.entries(flagTextOwners()))
    if (Object.hasOwn(CORE_FLAG_TEXT, id))
      issues.push({ code: "core_flag_text", message: REGISTRY_ISSUES.core_flag_text, feature: key, id });
  const asked = new Set(requested.map(([name, slot]) => `${name}@${slot}`));
  for (const { name, data, slots } of slotTable()) {
    if (data) continue;
    for (const { slot, features } of slots)
      if (features.length && !asked.has(`${name}@${slot}`))
        for (const feature of features)
          issues.push({ code: "unrequested_hook", message: REGISTRY_ISSUES.unrequested_hook, feature, name, slot });
  }
  return { features: FEATURES.length, issues };
}

// A short, stable hash of the registration order and of every hook's slot, to put beside a saved run or a
// trace: two pages with the same fingerprint run the same features at the same places in the same order.
export function registryFingerprint() {
  const text = FEATURES.map((f) => `${f.key}:${featureCard(f.key).slots.join(",")}`).join(";");
  let a = 0x811c9dc5 ^ text.length,
    b = 0x9747b28c;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995);
    b ^= b >>> 15;
  }
  a ^= a >>> 16;
  b ^= b >>> 13;
  return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
}

export const HOOK_TABLE_START = "<!-- hook-table:start -->";
export const HOOK_TABLE_END = "<!-- hook-table:end -->";

// The hook table of docs/feature-interface.md: each slot in use and the features there in run order.
// scripts/test_k2_sim-brain_registry.mjs checks the page carries this text between the markers
// (`--write` rewrites it).
export function hookTableMarkdown() {
  const rows = ["| Hook | Slot | Features, in run order |", "|---|---|---|"];
  let idle = 0;
  for (const { name, data, slots } of slotTable())
    for (const { slot, features } of slots) {
      if (!features.length) {
        idle++;
        continue;
      }
      rows.push(`| \`${name}\`${data ? " (data)" : ""} | \`${slot}\` | ${features.join(", ")} |`);
    }
  return [
    HOOK_TABLE_START,
    "",
    `${FEATURES.length} features; registry fingerprint \`${registryFingerprint()}\`; ${idle} declared slots have no feature (\`idleSlots()\`).`,
    "",
    ...rows,
    "",
    HOOK_TABLE_END,
  ].join("\n");
}
