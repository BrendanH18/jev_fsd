// Pure validation, catalog search, spend estimation and error-handling helpers for Connect a model.
// Mirrors the server's endpoint rules (jev/endpoints.py, jev/llm_setup.py) for immediate UI feedback.

const MAX_URL_CHARS = 500;
const MAX_MODEL_CHARS = 200;
const MAX_KEY_CHARS = 512;
const MAX_PRICE_PER_MTOK = 1_000_000;

const PROVIDER_KEY_HINTS = {
  anthropic: { prefix: "sk-ant-", label: "Anthropic keys normally start with sk-ant-" },
  openrouter: { prefix: "sk-or-", label: "OpenRouter keys normally start with sk-or-" },
  openai: { prefix: "sk-", label: "OpenAI keys normally start with sk-" },
  groq: { prefix: "gsk_", label: "Groq keys normally start with gsk_" },
  xai: { prefix: "xai-", label: "xAI keys normally start with xai-" },
};

const LISTS_WITHOUT_KEY = {
  decision: ["openrouter", "typesafe", "fireworks"],
  llm: ["openrouter"],
};

const hasControlChar = (text) => {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 32 || code === 127) return true;
  }
  return false;
};

const isPrivateIpv4 = (host) => {
  const parts = host.split(".");
  if (parts.length !== 4 || !parts.every((p) => /^\d{1,3}$/.test(p))) return false;
  const nums = parts.map(Number);
  if (nums.some((n) => n < 0 || n > 255)) return false;
  const [a, b] = nums;
  return (
    a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254)
  );
};

export function isLocalHostUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return false;
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (!host) return false;
  if (host === "localhost" || host === "host.docker.internal" || host.endsWith(".local") || host.endsWith(".localhost"))
    return true;
  if (host === "[::1]" || host === "::1") return true;
  if (host.startsWith("[::ffff:") && host.endsWith("]")) return isPrivateIpv4(host.slice(8, -1));
  return isPrivateIpv4(host);
}

export function validateServerUrl(rawUrl, { needsKey = false } = {}) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    return { ok: false, error: "Enter a valid server URL." };
  }
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  if (trimmed.length > MAX_URL_CHARS) {
    return { ok: false, error: `Server URL must be at most ${MAX_URL_CHARS} characters.` };
  }
  if (hasControlChar(trimmed) || trimmed.includes("\\") || /\s/.test(trimmed)) {
    return { ok: false, error: "Server URL contains invalid characters or whitespace." };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Enter a valid server URL (http:// or https://)." };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: "Server URL must start with http:// or https://." };
  }
  if (!parsed.hostname) {
    return { ok: false, error: "Server URL must include a host name." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "Do not embed credentials in the server URL; use the API key field." };
  }
  if (parsed.search || parsed.hash) {
    return { ok: false, error: "Server URL must not contain a query string or fragment." };
  }
  const local = isLocalHostUrl(trimmed);
  if (needsKey && parsed.protocol === "http:" && !local) {
    return { ok: false, error: `Use https:// to send an API key to ${parsed.hostname}; http:// is for local servers.` };
  }
  return { ok: true, error: null, url: trimmed, local };
}

export function validateApiKeyFormat(rawKey, providerId = null) {
  if (rawKey == null || rawKey === "") return { ok: true, error: null, warning: null };
  if (typeof rawKey !== "string") return { ok: false, error: "API key must be text.", warning: null };
  const key = rawKey.trim();
  if (!key) return { ok: true, error: null, warning: null };
  if (key.length > MAX_KEY_CHARS) {
    return { ok: false, error: `API key must be at most ${MAX_KEY_CHARS} characters.`, warning: null };
  }
  for (let i = 0; i < key.length; i++) {
    const code = key.charCodeAt(i);
    if (code < 33 || code > 126 || key[i] === '"' || key[i] === "'" || key[i] === "#") {
      return { ok: false, error: "API key must contain visible ASCII without spaces or quotes.", warning: null };
    }
  }
  const hint = providerId ? PROVIDER_KEY_HINTS[providerId] : null;
  const warning = hint && !key.startsWith(hint.prefix) ? `${hint.label}.` : null;
  return { ok: true, error: null, warning };
}

export function validatePriceInput(rawValue, label = "Price") {
  if (rawValue == null || rawValue === "") return { ok: true, value: undefined, error: null };
  const num = typeof rawValue === "number" ? rawValue : Number(String(rawValue).trim());
  if (!Number.isFinite(num) || num < 0) {
    return { ok: false, value: undefined, error: `${label} must be a non-negative number.` };
  }
  if (num > MAX_PRICE_PER_MTOK) {
    return { ok: false, value: undefined, error: `${label} must be at most ${MAX_PRICE_PER_MTOK} USD per M tokens.` };
  }
  return { ok: true, value: num, error: null };
}

export function validateModelId(rawModel) {
  if (typeof rawModel !== "string" || !rawModel.trim()) {
    return { ok: false, model: "", error: "Enter a model ID before saving." };
  }
  const model = rawModel.trim();
  if (model.length > MAX_MODEL_CHARS) {
    return { ok: false, model, error: `Model ID must be at most ${MAX_MODEL_CHARS} characters.` };
  }
  if (hasControlChar(model)) {
    return { ok: false, model, error: "Model ID must contain printable text." };
  }
  return { ok: true, model, error: null };
}

export function validateConnectForm({ kind, provider, model, baseUrl = "", apiKey = "", priceIn = "", priceOut = "" }) {
  const errors = [];
  const warnings = [];
  let field = null;
  const m = validateModelId(model);
  if (!m.ok) {
    errors.push(m.error);
    field ||= "model";
  }
  const k = validateApiKeyFormat(apiKey, provider?.id);
  if (!k.ok) {
    errors.push(k.error);
    field ||= "key";
  } else if (k.warning) {
    warnings.push(k.warning);
  }
  if (provider?.id === "custom") {
    const u = validateServerUrl(baseUrl, { needsKey: Boolean(String(apiKey || "").trim()) });
    if (!u.ok) {
      errors.push(u.error);
      field ||= "url";
    }
  }
  const pin = validatePriceInput(priceIn, "Input price");
  if (!pin.ok) {
    errors.push(pin.error);
    field ||= "priceIn";
  }
  if (kind === "llm") {
    const pout = validatePriceInput(priceOut, "Output price");
    if (!pout.ok) {
      errors.push(pout.error);
      field ||= "priceOut";
    }
  }
  return { ok: errors.length === 0, errors, warnings, field };
}

export function deriveEndpointName(modelId) {
  if (typeof modelId !== "string") return "";
  const tail = modelId.trim().split("/").at(-1).toLowerCase();
  const slug = tail
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "")
    .slice(0, 32)
    .replace(/^[-_]+|[-_]+$/g, "");
  return /^[a-z0-9]/.test(slug) ? slug : "";
}

export function filterModels(models, query = "", { freeOnly = false, pricedOnly = false, maxInputPrice = null } = {}) {
  const list = Array.isArray(models) ? models : [];
  const tokens = String(query || "")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  const scored = [];
  for (const m of list) {
    if (!m || typeof m.id !== "string" || !m.id.trim()) continue;
    const pin = m.price_per_mtok_input;
    const pout = m.price_per_mtok_output;
    const hasIn = Number.isFinite(pin) && pin >= 0;
    const hasOut = Number.isFinite(pout) && pout >= 0;
    if (freeOnly && !(pin === 0 && (pout === 0 || pout == null))) continue;
    if (pricedOnly && !hasIn && !hasOut) continue;
    if (Number.isFinite(maxInputPrice) && (!hasIn || pin > maxInputPrice)) continue;
    const idLow = m.id.toLowerCase();
    const nameLow = String(m.name || "").toLowerCase();
    if (tokens.length && !tokens.every((t) => idLow.includes(t) || nameLow.includes(t))) continue;
    let rank = 3;
    if (!tokens.length) rank = 0;
    else if (idLow === tokens.join(" ")) rank = 0;
    else if (idLow.startsWith(tokens[0])) rank = 1;
    else if (nameLow.startsWith(tokens[0])) rank = 2;
    scored.push({ model: m, rank });
  }
  scored.sort((a, b) => a.rank - b.rank || a.model.id.localeCompare(b.model.id));
  return scored.map((item) => item.model);
}

export function sortModels(models, by = "id") {
  const list = Array.isArray(models) ? [...models] : [];
  const priceOf = (m) =>
    Number.isFinite(m?.price_per_mtok_input) && m.price_per_mtok_input >= 0 ? m.price_per_mtok_input : null;
  if (by === "name") {
    return list.sort((a, b) => String(a.name || a.id).localeCompare(String(b.name || b.id)));
  }
  if (by === "price_asc") {
    return list.sort((a, b) => {
      const pa = priceOf(a);
      const pb = priceOf(b);
      if (pa == null && pb == null) return a.id.localeCompare(b.id);
      if (pa == null) return 1;
      if (pb == null) return -1;
      return pa - pb || a.id.localeCompare(b.id);
    });
  }
  if (by === "price_desc") {
    return list.sort((a, b) => {
      const pa = priceOf(a);
      const pb = priceOf(b);
      if (pa == null && pb == null) return a.id.localeCompare(b.id);
      if (pa == null) return 1;
      if (pb == null) return -1;
      return pb - pa || a.id.localeCompare(b.id);
    });
  }
  return list.sort((a, b) => String(a.id).localeCompare(String(b.id)));
}

export function estimateDriveSpend({ kind = "llm", priceIn, priceOut = 0, decisions = 120 }) {
  const pin = Number.isFinite(priceIn) && priceIn >= 0 ? priceIn : null;
  const pout = kind === "decision" ? 0 : Number.isFinite(priceOut) && priceOut >= 0 ? priceOut : 0;
  if (pin == null && (kind === "decision" || !Number.isFinite(priceOut) || priceOut <= 0)) {
    return { priced: false, perDecisionUsd: null, totalUsd: null, label: "" };
  }
  const inTokens = kind === "decision" ? 2400 : 2200;
  const outTokens = kind === "decision" ? 0 : 180;
  const perDecisionUsd = ((pin || 0) * inTokens + pout * outTokens) / 1_000_000;
  const totalUsd = perDecisionUsd * Math.max(0, decisions);
  const formatted =
    totalUsd === 0
      ? "$0"
      : totalUsd < 0.01
        ? `<$0.01`
        : `~$${totalUsd < 1 ? totalUsd.toFixed(2) : totalUsd.toFixed(1)}`;
  return {
    priced: true,
    perDecisionUsd: Number(perDecisionUsd.toFixed(6)),
    totalUsd: Number(totalUsd.toFixed(5)),
    label: `${formatted} / ${decisions} decisions`,
  };
}

export function formatPriceBadge(model, kind = "llm") {
  const pin =
    Number.isFinite(model?.price_per_mtok_input) && model.price_per_mtok_input >= 0 ? model.price_per_mtok_input : null;
  const pout =
    kind === "decision"
      ? null
      : Number.isFinite(model?.price_per_mtok_output) && model.price_per_mtok_output >= 0
        ? model.price_per_mtok_output
        : null;
  if (pin === 0 && (pout === 0 || pout === null)) return "free";
  const parts = [];
  if (pin !== null) parts.push(`$${pin} per M input`);
  if (pout !== null) parts.push(`$${pout} per M output`);
  return parts.join(" / ");
}

export function formatEndpointHealth(endpoint) {
  if (!endpoint) return "configured";
  if (endpoint.key === "missing") return "missing API key";
  const parts = [];
  if (endpoint.cooldown_s > 0) parts.push(`cooldown ${endpoint.cooldown_s}s`);
  if (endpoint.calls > 0) parts.push(`${endpoint.calls} ${endpoint.calls === 1 ? "call" : "calls"}`);
  if (endpoint.errors > 0) parts.push(`${endpoint.errors} ${endpoint.errors === 1 ? "error" : "errors"}`);
  if (Number.isFinite(endpoint.latency_ms?.mean)) parts.push(`${Math.round(endpoint.latency_ms.mean)} ms avg`);
  if (endpoint.spent_usd > 0) parts.push(`$${endpoint.spent_usd.toFixed(4)}`);
  return parts.length ? parts.join(" · ") : "ready";
}

export function providerCapabilities(provider, kind = "llm") {
  if (!provider) return { mode: "unknown", listsWithoutKey: false, needsUrl: false, needsKeyInput: false };
  const mode = provider.id === "custom" ? "custom" : provider.local ? "local" : "hosted";
  const listsWithoutKey = (LISTS_WITHOUT_KEY[kind] || []).includes(provider.id);
  const needsUrl = mode === "custom";
  const needsKeyInput = Boolean(provider.needs_key && !provider.key_set);
  return {
    mode,
    listsWithoutKey,
    needsUrl,
    needsKeyInput,
    canAutoList: listsWithoutKey || Boolean(provider.key_set) || mode === "local",
  };
}

export function keyUsageSummary(keys, agents = []) {
  const list = Array.isArray(keys) ? keys : [];
  const configured = list.filter((k) => k.key_set).length;
  const fromShell = list.filter((k) => k.from_shell).length;
  const inFile = list.filter((k) => k.in_file).length;
  const shared = list.filter((k) => Array.isArray(k.used_by) && k.used_by.length > 1).length;
  const missingForAgents = (Array.isArray(agents) ? agents : []).filter((a) => a.available === false).length;
  return {
    total: list.length,
    configured,
    fromShell,
    inFile,
    shared,
    missingForAgents,
    label: `${configured} of ${list.length} provider keys set${fromShell ? ` (${fromShell} from shell)` : ""}`,
  };
}

export function findDuplicateEndpoint(agents, { provider, model, baseUrl = "" }) {
  const trimmedModel = String(model || "").trim();
  const targetUrl = (provider?.base_url || baseUrl || "").trim().replace(/\/+$/, "");
  if (!trimmedModel) return null;
  for (const agent of Array.isArray(agents) ? agents : []) {
    const ep = agent?.decision || agent?.llm;
    if (!ep) continue;
    const epUrl = String(ep.endpoint || "")
      .trim()
      .replace(/\/+$/, "");
    if (ep.model === trimmedModel && (!targetUrl || epUrl === targetUrl)) return agent;
  }
  return null;
}

export function buildSavePayload({
  kind,
  provider,
  model,
  listed,
  baseUrl = "",
  apiKey = "",
  priceIn = "",
  priceOut = "",
  labelFn,
}) {
  const trimmedModel = String(model || "").trim();
  const trimmedUrl = String(baseUrl || "").trim();
  const trimmedKey = String(apiKey || "").trim();
  return {
    provider: provider.id,
    model: trimmedModel,
    label: typeof labelFn === "function" ? labelFn(trimmedModel, listed) : undefined,
    base_url: provider.id === "custom" ? trimmedUrl : undefined,
    api_key: trimmedKey || undefined,
    price_per_mtok_input: priceIn === "" || priceIn == null ? undefined : Number(priceIn),
    price_per_mtok_output: kind === "decision" || priceOut === "" || priceOut == null ? undefined : Number(priceOut),
  };
}

export function classifySetupError(error, provider = null) {
  const msg = String(error?.message || error || "");
  const low = msg.toLowerCase();
  if (low.includes("401") || low.includes("403") || low.includes("rejected the key")) {
    return { category: "auth", hint: "Verify the API key and account permissions." };
  }
  if (low.includes("429") || low.includes("rate limit")) {
    return { category: "rate_limit", hint: "Provider rate limited; wait a moment and try again." };
  }
  if (low.includes("within") || low.includes("timed out") || low.includes("timeout")) {
    return { category: "timeout", hint: "Server did not reply in time; check connectivity or local load." };
  }
  if (low.includes("session token") || low.includes("reload the page")) {
    return { category: "session", hint: "Reload the page to refresh the local session token." };
  }
  if (provider?.local || low.includes("connection refused") || low.includes("could not reach")) {
    return {
      category: "unreachable",
      hint: provider?.local ? `Start ${provider.label} locally and retry.` : "Check the server URL and network access.",
    };
  }
  return { category: "other", hint: "" };
}

export function maskSecretForLog(text, secret) {
  const base = String(text ?? "");
  if (!secret || typeof secret !== "string" || !secret.trim()) return base;
  return base.split(secret.trim()).join("***");
}

export function summarizeConfiguredDrivers(agents) {
  const list = Array.isArray(agents) ? agents : [];
  let ready = 0;
  let missingKey = 0;
  let calls = 0;
  let spentUsd = 0;
  for (const d of list) {
    const ep = d?.decision || d?.llm;
    if (d.available === false || ep?.key === "missing") missingKey++;
    else ready++;
    if (ep) {
      calls += ep.calls || 0;
      spentUsd += ep.spent_usd || 0;
    }
  }
  return {
    total: list.length,
    ready,
    missingKey,
    calls,
    spentUsd: Number(spentUsd.toFixed(6)),
  };
}
