// Third-thousand batch (06, python): Connect a model helpers, validation, catalog search, spend estimation and error handling.
import assert from "./safe_assert.mjs";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildSavePayload,
  classifySetupError,
  deriveEndpointName,
  estimateDriveSpend,
  filterModels,
  findDuplicateEndpoint,
  formatEndpointHealth,
  formatPriceBadge,
  isLocalHostUrl,
  keyUsageSummary,
  maskSecretForLog,
  providerCapabilities,
  sortModels,
  summarizeConfiguredDrivers,
  validateApiKeyFormat,
  validateConnectForm,
  validateModelId,
  validatePriceInput,
  validateServerUrl,
} from "../static/js/ui/connect-helpers.js";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// 76 & 77: URL validation and local host detection
assert.equal(isLocalHostUrl("http://localhost:11434/v1"), true);
assert.equal(isLocalHostUrl("http://127.0.0.1:8080"), true);
assert.equal(isLocalHostUrl("http://[::1]:8080"), true);
assert.equal(isLocalHostUrl("http://192.168.1.50:1234/v1"), true);
assert.equal(isLocalHostUrl("http://dev.localhost:9000"), true);
assert.equal(isLocalHostUrl("https://api.openai.com/v1"), false);
assert.equal(isLocalHostUrl("not-a-url"), false);

assert.equal(validateServerUrl("https://api.example.com/v1/", { needsKey: true }).url, "https://api.example.com/v1");
assert.equal(validateServerUrl("http://localhost:8080", { needsKey: true }).ok, true);
assert.equal(validateServerUrl("http://api.example.com/v1", { needsKey: true }).ok, false);
assert.equal(validateServerUrl("https://user:pass@api.example.com/v1").ok, false);
assert.equal(validateServerUrl("https://api.example.com/v1?foo=1").ok, false);
assert.equal(validateServerUrl("ftp://api.example.com").ok, false);
assert.equal(validateServerUrl("").ok, false);

// 78: API key format and provider prefix hints
assert.equal(validateApiKeyFormat("sk-ant-validkey123", "anthropic").ok, true);
assert.equal(validateApiKeyFormat("sk-ant-validkey123", "anthropic").warning, null);
assert.ok(validateApiKeyFormat("wrong-prefix-123", "anthropic").warning?.includes("sk-ant-"));
assert.equal(validateApiKeyFormat("key with space", "openai").ok, false);
assert.equal(validateApiKeyFormat('key"quote', "openai").ok, false);
assert.equal(validateApiKeyFormat("a".repeat(600), "openai").ok, false);

// 79 & 80: price and model ID validation
assert.equal(validatePriceInput("").value, undefined);
assert.equal(validatePriceInput("0.42").value, 0.42);
assert.equal(validatePriceInput("-1").ok, false);
assert.equal(validatePriceInput("2000000").ok, false);
assert.equal(validateModelId("  gpt-6-luna  ").model, "gpt-6-luna");
assert.equal(validateModelId("").ok, false);
assert.equal(validateModelId("a".repeat(201)).ok, false);

// 81: whole-form validation
const badForm = validateConnectForm({
  kind: "llm",
  provider: { id: "custom" },
  model: "my-model",
  baseUrl: "http://remote.example.com/v1",
  apiKey: "sk-123456",
  priceIn: "0.5",
  priceOut: "1.5",
});
assert.equal(badForm.ok, false);
assert.equal(badForm.field, "url");

const goodForm = validateConnectForm({
  kind: "llm",
  provider: { id: "anthropic" },
  model: "claude-haiku-5-5",
  apiKey: "badprefix-123",
  priceIn: "0.1",
  priceOut: "0.5",
});
assert.equal(goodForm.ok, true);
assert.equal(goodForm.warnings.length, 1);

// 82: endpoint name slug derivation
assert.equal(deriveEndpointName("openai/gpt-6-luna"), "gpt-6-luna");
assert.equal(deriveEndpointName("accounts/fireworks/models/rune"), "rune");
assert.equal(deriveEndpointName("---"), "");

// 83 & 84: catalog filtering and sorting
const catalog = [
  { id: "alpha/cheap", name: "Cheap Alpha", price_per_mtok_input: 0.05, price_per_mtok_output: 0.1 },
  { id: "beta/free", name: "Free Beta", price_per_mtok_input: 0, price_per_mtok_output: 0 },
  { id: "gamma/unpriced", name: "Gamma Local" },
  { id: "delta/pro", name: "Delta Pro", price_per_mtok_input: 5.0, price_per_mtok_output: 15.0 },
];
assert.equal(filterModels(catalog, "", { freeOnly: true }).length, 1);
assert.equal(filterModels(catalog, "", { pricedOnly: true }).length, 3);
assert.equal(filterModels(catalog, "", { maxInputPrice: 0.1 }).length, 2);
assert.equal(filterModels(catalog, "delta pro")[0].id, "delta/pro");
assert.equal(sortModels(catalog, "price_asc")[0].id, "beta/free");
assert.equal(sortModels(catalog, "price_asc").at(-1).id, "gamma/unpriced");
assert.equal(sortModels(catalog, "price_desc")[0].id, "delta/pro");
assert.equal(sortModels(catalog, "name")[0].id, "alpha/cheap");

// 85 & 86: spend estimate and price badge formatting
const estLlm = estimateDriveSpend({ kind: "llm", priceIn: 0.1, priceOut: 0.5, decisions: 120 });
assert.equal(estLlm.priced, true);
assert.ok(estLlm.totalUsd > 0 && estLlm.label.includes("120 decisions"));
const estDec = estimateDriveSpend({ kind: "decision", priceIn: 0.042, decisions: 120 });
assert.equal(estDec.priced, true);
assert.equal(estimateDriveSpend({ kind: "decision" }).priced, false);
assert.equal(formatPriceBadge({ price_per_mtok_input: 0, price_per_mtok_output: 0 }, "llm"), "free");
assert.equal(
  formatPriceBadge({ price_per_mtok_input: 0.042, price_per_mtok_output: 5 }, "decision"),
  "$0.042 per M input",
);

// 87: endpoint health line formatting
assert.equal(formatEndpointHealth({ key: "missing" }), "missing API key");
assert.equal(formatEndpointHealth({ key: "set", calls: 0, errors: 0 }), "ready");
const healthLine = formatEndpointHealth({
  key: "set",
  calls: 4,
  errors: 1,
  cooldown_s: 12,
  latency_ms: { mean: 145.6 },
  spent_usd: 0.0025,
});
assert.ok(healthLine.includes("cooldown 12s") && healthLine.includes("4 calls") && healthLine.includes("146 ms avg"));

// 88 & 89: provider capabilities and key usage summary
const localCap = providerCapabilities({ id: "ollama", local: true, needs_key: false }, "llm");
assert.equal(localCap.mode, "local");
assert.equal(localCap.canAutoList, true);
const orCap = providerCapabilities({ id: "openrouter", local: false, needs_key: true, key_set: false }, "decision");
assert.equal(orCap.listsWithoutKey, true);
assert.equal(orCap.canAutoList, true);

const keySum = keyUsageSummary(
  [
    { id: "openrouter", key_set: true, from_shell: true, in_file: false, used_by: ["decision", "llm"] },
    { id: "anthropic", key_set: false, from_shell: false, in_file: false, used_by: ["llm"] },
  ],
  [{ available: false }],
);
assert.equal(keySum.configured, 1);
assert.equal(keySum.fromShell, 1);
assert.equal(keySum.shared, 1);
assert.equal(keySum.missingForAgents, 1);

// 90 & 91: duplicate detection and save payload builder
const agents = [
  {
    id: "llm:haiku",
    available: true,
    llm: { model: "claude-haiku-5-5", endpoint: "https://api.anthropic.com/v1", calls: 3, spent_usd: 0.01 },
  },
  {
    id: "llm:broken",
    available: false,
    llm: { model: "gpt-6", endpoint: "https://api.openai.com/v1", key: "missing", calls: 0, spent_usd: 0 },
  },
];
assert.equal(
  findDuplicateEndpoint(agents, { provider: { base_url: "https://api.anthropic.com/v1" }, model: "claude-haiku-5-5" })
    ?.id,
  "llm:haiku",
);
assert.equal(
  findDuplicateEndpoint(agents, { provider: { base_url: "https://api.anthropic.com/v1" }, model: "other" }),
  null,
);

const payload = buildSavePayload({
  kind: "decision",
  provider: { id: "typesafe" },
  model: " jev-preview ",
  priceIn: "0.042",
  priceOut: "99",
  labelFn: (m) => `Jev ${m}`,
});
assert.equal(payload.model, "jev-preview");
assert.equal(payload.price_per_mtok_input, 0.042);
assert.equal(payload.price_per_mtok_output, undefined);

// 92, 93 & 94: error classification, secret scrubbing and driver summary
assert.equal(classifySetupError(new Error("HTTP 401 rejected the key")).category, "auth");
assert.equal(classifySetupError(new Error("HTTP 429 rate limit")).category, "rate_limit");
assert.equal(classifySetupError(new Error("did not send within 8 s")).category, "timeout");
assert.equal(classifySetupError(new Error("stale session token")).category, "session");
assert.equal(
  classifySetupError(new Error("connection refused"), { local: true, label: "Ollama" }).category,
  "unreachable",
);
assert.equal(maskSecretForLog("error echoing sk-secret-999 back", "sk-secret-999"), "error echoing *** back");

const driverSum = summarizeConfiguredDrivers(agents);
assert.equal(driverSum.total, 2);
assert.equal(driverSum.ready, 1);
assert.equal(driverSum.missingKey, 1);
assert.equal(driverSum.calls, 3);

// 95: ModelSetup wires connect-helpers.js cleanly
const setupSrc = readFileSync(path.join(REPO, "static/js/ui/model-setup.js"), "utf8");
for (const symbol of [
  "validateConnectForm",
  "validateServerUrl",
  "estimateDriveSpend",
  "formatPriceBadge",
  "formatEndpointHealth",
  "buildSavePayload",
  "classifySetupError",
  "maskSecretForLog",
  "keyUsageSummary",
]) {
  assert.ok(setupSrc.includes(symbol), `model-setup.js should use ${symbol}`);
}

console.log("test_k3_python_connect: PASS (20 checks)");
