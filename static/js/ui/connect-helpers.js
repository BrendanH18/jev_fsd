// Text, checks and model-list search for the Connect a model dialog (ui/model-setup.js). Nothing here
// touches the page or sends a request; the server checks everything again.

// Typical tokens of one decision, from the committed recordings (docs/model-results.md).
const TYPICAL_TOKENS = { decision: { input: 3500, output: 0 }, llm: { input: 6500, output: 150 } };
const DRIVER_ID = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const KEY_PREFIXES = [
  ["sk-ant-", "anthropic", "an Anthropic"],
  ["sk-or-", "openrouter", "an OpenRouter"],
  ["gsk_", "groq", "a Groq"],
  ["xai-", "xai", "an xAI"],
];

const price = (value) => (Number.isFinite(value) && value >= 0 ? value : null);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const trimEnd = (url) =>
  String(url || "")
    .trim()
    .replace(/\/+$/, "");

// Keys are often copied as a line of a shell or .env file, or of a request header.
export function cleanKey(text) {
  const key = String(text || "")
    .trim()
    .replace(/^(?:export\s+)?[A-Z][A-Z0-9]*_[A-Z0-9_]*=/, "")
    .replace(/^(?:authorization:\s*)?bearer\s+/i, "")
    .trim();
  return /^(["']).*\1$/.test(key) ? key.slice(1, -1).trim() : key;
}

// What is wrong with a typed key ("" when nothing is), by the server's own rule, and what merely looks wrong.
export function keyProblem(key) {
  return /^[\x21-\x7e]*$/.test(key) && !/["'#]/.test(key)
    ? ""
    : "That key has a space or a character keys never contain. Copy it again, without the text around it.";
}
export function keyWarning(key, providerId) {
  const other = KEY_PREFIXES.find(([prefix]) => key.startsWith(prefix));
  return other && providerId && providerId !== "custom" && other[1] !== providerId
    ? `This looks like ${other[2]} key.`
    : "";
}

// A URL copied from a provider's docs often ends with the path of one request.
export const cleanUrl = (text) =>
  trimEnd(text).replace(/\/(?:chat\/completions|completions|models|messages|v1\/systemone)$/, "");

const LOCAL_HOSTS = [
  /^(?:localhost|host\.docker\.internal|\[::1\])$/,
  /^(?:127|10)\.\d+\.\d+\.\d+$/,
  /^(?:192\.168|169\.254|172\.(?:1[6-9]|2\d|3[01]))\.\d+\.\d+$/,
  /^\[(?:f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):/,
  /\.(?:local|localhost)$/,
];

export function urlProblem(text, hasKey = false) {
  let url;
  try {
    url = new URL(String(text).trim());
  } catch {
    return "Enter a valid server URL, starting with http:// or https://.";
  }
  if (!["http:", "https:"].includes(url.protocol))
    return "Enter a valid server URL, starting with http:// or https://.";
  if (url.username || url.password)
    return "Take the name and password out of the URL. A key goes in the API key field.";
  if (url.search || url.hash) return "Take everything from the ? or # on out of the URL.";
  if (hasKey && url.protocol === "http:" && !LOCAL_HOSTS.some((local) => local.test(url.hostname)))
    return `Use https:// for ${url.hostname}. Over http:// your key could be read on the way.`;
  return "";
}

// The first problem with the form, as {field, text}, or null.
export function formProblem({ model, url, key, driver, custom }) {
  if (!model.trim()) return { field: "model", text: "Enter a model ID before saving." };
  const badUrl = custom && urlProblem(url, !!key);
  if (badUrl) return { field: "url", text: badUrl };
  if (keyProblem(key)) return { field: "key", text: keyProblem(key) };
  if (driver && !DRIVER_ID.test(driver))
    return { field: "driver", text: "A driver ID has up to 32 lowercase letters, digits, - and _." };
  return null;
}

// The ID the server gives a model when none is typed.
export function driverIdFor(model) {
  const id = model
    .trim()
    .split("/")
    .at(-1)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[-_]+/, "")
    .slice(0, 32)
    .replace(/[-_]+$/, "");
  return DRIVER_ID.test(id) ? id : "";
}

export function priceText(model, kind = "llm") {
  const input = price(model?.price_per_mtok_input);
  const output = kind === "decision" ? null : price(model?.price_per_mtok_output);
  if (input === 0 && !output) return "free";
  return [input !== null && `$${input} per M input`, output !== null && `$${output} per M output`]
    .filter(Boolean)
    .join(" / ");
}

// "about $0.15 for 1,000 decisions", or "" without an input price.
export function costText(kind, input, output) {
  if (price(input) === null) return "";
  const tokens = TYPICAL_TOKENS[kind];
  const usd = (input * tokens.input + (price(output) ?? 0) * tokens.output) / 1000;
  return `about $${usd >= 10 ? usd.toFixed(0) : Number(usd.toPrecision(2))} for 1,000 decisions`;
}

export const contextText = (model) =>
  model.context_length >= 1000 ? `${Math.round(model.context_length / 1000).toLocaleString("en")}K context` : "";

// Every word has to be in the ID or the name.
export function searchModels(models, { query = "", sort = "name", free = false, maxPrice = null } = {}) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const cost = (m) => price(m.price_per_mtok_input);
  const found = models.filter((m) => {
    const text = `${m.id} ${m.name || ""}`.toLowerCase();
    if (!words.every((word) => text.includes(word))) return false;
    if (free && (cost(m) !== 0 || price(m.price_per_mtok_output))) return false;
    return maxPrice === null || (cost(m) !== null && cost(m) <= maxPrice);
  });
  const byId = (a, b) => a.id.localeCompare(b.id);
  const byPrice = (a, b) => {
    const [first, second] = [cost(a) ?? Number.MAX_VALUE, cost(b) ?? Number.MAX_VALUE];
    return first - second || byId(a, b);
  };
  return found.sort(sort === "price" ? byPrice : byId);
}

// The listed model a mistyped ID most likely meant, or null.
export function closestModel(models, typed) {
  const plain = (id) => id.toLowerCase().replace(/[^a-z0-9]/g, "");
  const wanted = plain(typed);
  if (wanted.length < 4) return null;
  let best = null;
  for (const model of models) {
    for (const text of [plain(model.id), plain(model.id.split("/").at(-1))]) {
      const away = distance(wanted, text, 2);
      if (away <= 2 && (!best || away < best.away)) best = { away, id: model.id };
    }
  }
  return best?.id ?? null;
}

// Edits between two strings, or limit + 1 when there are more than `limit`.
function distance(a, b, limit) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (Math.min(...next) > limit) return limit + 1;
    row = next;
  }
  return row[b.length];
}

// The saved endpoint for this model on this server, the one named `name` if there are several, or
// undefined. `endpoints` as /api/status lists them.
export function savedEndpoint(endpoints, model, url, name) {
  const found = endpoints.filter((e) => e.model === model.trim() && trimEnd(e.endpoint) === trimEnd(url));
  return found.find((e) => e.name === name) || found[0];
}

// What an endpoint has done since the server started, from its block in /api/diagnostics.
export function activityText(endpoint) {
  const parts = [];
  if (endpoint.calls) parts.push(plural(endpoint.calls, "call"));
  if (endpoint.errors) parts.push(plural(endpoint.errors, "error"));
  if (Number.isFinite(endpoint.latency_ms?.mean)) parts.push(`${Math.round(endpoint.latency_ms.mean)} ms average`);
  if (endpoint.spent_usd > 0) parts.push(`$${endpoint.spent_usd.toFixed(4)} spent`);
  if (endpoint.cooldown_s > 0) parts.push(`resting for ${Math.ceil(endpoint.cooldown_s)} s`);
  return parts.join(" · ") || "no calls yet";
}

// "3 ready · 1 needs a key" for the models of one tab.
export function readinessText(definitions) {
  const missing = definitions.filter((d) => d.available === false).length;
  const ready = definitions.length - missing;
  return [ready && `${ready} ready`, missing && `${missing} need${missing === 1 ? "s" : ""} a key`]
    .filter(Boolean)
    .join(" · ");
}
