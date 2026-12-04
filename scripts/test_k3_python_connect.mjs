// Third-thousand batch (06, python): the text, checks and search behind the Connect a model dialog.
import assert from "./safe_assert.mjs";
import {
  activityText,
  cleanKey,
  cleanUrl,
  closestModel,
  costText,
  driverIdFor,
  formProblem,
  keyProblem,
  keyWarning,
  priceText,
  readinessText,
  savedEndpoint,
  searchModels,
  urlProblem,
} from "../static/js/ui/connect-helpers.js";

for (const pasted of [
  "sk-or-abc",
  " sk-or-abc\n",
  "OPENROUTER_API_KEY=sk-or-abc",
  "export OPENROUTER_API_KEY='sk-or-abc'",
  "Authorization: Bearer sk-or-abc",
  '"sk-or-abc"',
])
  assert.equal(cleanKey(pasted), "sk-or-abc", pasted);
// (a key may hold "=" itself)
assert.equal(cleanKey("abc123=="), "abc123==");
assert.equal(cleanKey("AbC=def"), "AbC=def");
assert.equal(keyProblem("sk-or-abc=="), "");
for (const bad of ["two words", "ключ", 'a"b', "a#b"]) assert.ok(keyProblem(bad), bad);
assert.equal(keyWarning("sk-ant-x", "openrouter"), "This looks like an Anthropic key.");
assert.equal(keyWarning("sk-ant-x", "anthropic"), "");
assert.equal(keyWarning("sk-ant-x", "custom"), "");

assert.equal(cleanUrl("https://a.example/v1/chat/completions/"), "https://a.example/v1");
assert.equal(cleanUrl("http://localhost:8080/v1/systemone"), "http://localhost:8080");
assert.equal(cleanUrl("https://a.example/v1"), "https://a.example/v1");
for (const good of ["https://a.example/v1", "http://localhost:8080", "http://192.168.1.5:1234/v1", "http://[::1]:80"])
  assert.equal(urlProblem(good, true), "", good);
for (const [bad, why] of [
  ["", "valid server URL"],
  ["ftp://a.example", "valid server URL"],
  ["https://me:secret@a.example", "name and password"],
  ["https://a.example/v1?key=1", "? or #"],
  ["http://a.example/v1", "https:// for a.example"],
  ["http://10.evil.example", "https://"],
])
  assert.ok(urlProblem(bad, true).includes(why), bad);
assert.equal(urlProblem("http://a.example/v1", false), "");

const form = { model: "m", url: "", key: "", driver: "", custom: false };
assert.equal(formProblem(form), null);
for (const [change, field] of [
  [{ model: " " }, "model"],
  [{ custom: true }, "url"],
  [{ key: "a b" }, "key"],
  [{ driver: "Has Space" }, "driver"],
])
  assert.equal(formProblem({ ...form, ...change })?.field, field);
assert.equal(driverIdFor("lab/GPT 4.1 (mini)"), "gpt-4-1-mini");

assert.equal(priceText({ price_per_mtok_input: 0, price_per_mtok_output: 0 }), "free");
assert.equal(priceText({ price_per_mtok_input: 1, price_per_mtok_output: 2 }), "$1 per M input / $2 per M output");
assert.equal(priceText({ price_per_mtok_input: 1, price_per_mtok_output: 2 }, "decision"), "$1 per M input");
// Jev at $0.042 a million tokens: about $0.00014 a decision, as docs/model-results.md measured.
assert.equal(costText("decision", 0.042, null), "about $0.15 for 1,000 decisions");
assert.equal(costText("llm", 1, 10), "about $8 for 1,000 decisions");
assert.equal(costText("llm", null, 10), "");

const models = [
  { id: "lab/big", name: "Big", price_per_mtok_input: 5 },
  { id: "lab/small", price_per_mtok_input: 0.5 },
  { id: "lab/unknown" },
  { id: "lab/free", price_per_mtok_input: 0 },
];
const ids = (options) => searchModels(models, options).map((m) => m.id.slice(4));
assert.deepEqual(ids({ query: "LAB big" }), ["big"]);
assert.deepEqual(ids({ sort: "price" }), ["free", "small", "big", "unknown"]);
assert.deepEqual(ids({ maxPrice: 1 }), ["free", "small"]);
assert.deepEqual(ids({ free: true }), ["free"]);
assert.equal(closestModel(models, "lab/smal"), "lab/small");
assert.equal(closestModel(models, "unknwon"), "lab/unknown");
assert.equal(closestModel(models, "something-else"), null);

const saved = { model: "lab/big", endpoint: "https://a.example/v1" };
assert.equal(savedEndpoint([saved], " lab/big ", "https://a.example/v1/")?.model, "lab/big");
assert.equal(savedEndpoint([saved], "lab/big", "https://b.example/v1"), undefined);
assert.equal(activityText({}), "no calls yet");
assert.equal(
  activityText({ calls: 1, errors: 2, latency_ms: { mean: 81.6 }, spent_usd: 0.01, cooldown_s: 3.2 }),
  "1 call · 2 errors · 82 ms average · $0.0100 spent · resting for 4 s",
);
assert.equal(readinessText([{}, { available: false }, {}]), "2 ready · 1 needs a key");

console.log("test_k3_python_connect: PASS");
