// "Connect a model": set up a decision-model or LLM driver without editing files, and the ▾ menus
// next to the Decision and LLM buttons for choosing which model each button drives with.
//
// One dialog with a tab per pillar and an API keys tab. A pillar tab picks a provider preset, takes a
// model (and the provider's key if none is saved yet), and posts them to /api/decision/save or
// /api/llm/save. The server writes the key to .env and the endpoint to its endpoints file, then reloads
// (jev/llm_setup.py, jev/decision_setup.py). The API keys tab keeps one key per provider, shared by its
// decision models and LLMs (/api/keys/save, jev/key_setup.py). A key is sent once and never comes
// back: the dialog only learns whether a provider has one saved. On the Decision tab, TypeSafe with the
// built-in Jev's model saves only TYPESAFE_API_KEY, which turns Jev on.

import { api, h } from "../common.js";
import { agentDefinitions, agentOptionLabel } from "../brain/registry.js";
import { decisionIds } from "../brain/decision.js";
import {
  activityText,
  cleanKey,
  cleanUrl,
  closestModel,
  contextText,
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
} from "./connect-helpers.js";
import { preference } from "./preferences.js";

const money = (value) => (Number.isFinite(value) && value >= 0 ? String(value) : "");
const hasPrice = (model) => money(model?.price_per_mtok_input) !== "" || money(model?.price_per_mtok_output) !== "";

export const KINDS = {
  decision: {
    tab: "Decision models",
    api: "/api/decision",
    heading: "Add a decision model",
    listsWithoutKey: ["openrouter", "typesafe", "fireworks"],
    intro: "Decision models answer the driving questions with probabilities, from exactly the state Jev sees.",
    prices: "Price, USD per million input tokens (optional; output is free)",
    priceNote:
      "When the provider reports each call's cost (OpenRouter does), that is counted instead. Spend counts toward JEV_FSD_BUDGET_USD.",
    agents: () =>
      decisionIds()
        .map((id) => agentDefinitions().find((d) => d.id === id))
        .filter(Boolean),
  },
  llm: {
    tab: "LLMs",
    api: "/api/llm",
    heading: "Add a model",
    listsWithoutKey: ["openrouter"],
    intro: "Drive with a language model from any provider, or one running on this computer.",
    prices: "Price, USD per million tokens (optional)",
    priceNote:
      "With prices, spend counts toward JEV_FSD_BUDGET_USD and stops at the cap. Without them, cost shows as unknown.",
    agents: () => agentDefinitions().filter((d) => d.llm),
  },
};
const endpointOf = (d) => d.decision || d.llm;
const KEYS_TAB = "API keys";
const USED_BY = { decision: "Decision models", llm: "LLMs" };
const CONFIRM_MS = 5000;
const BROWSE_ROWS = 60;

// Your models that need a provider's key (an entry of /api/status `keys`).
const modelsUsing = (key) => [
  ...new Set(
    Object.values(KINDS)
      .flatMap((kind) => kind.agents())
      .filter((d) => (d.id === "jev" ? key.id === "typesafe" : endpointOf(d)?.api_key_env === key.key_env)),
  ),
];

export class ModelSetup {
  // onSaved(result): the server's {llm, decision, id?, saved?, removed?, notes} after a save or removal.
  // onUse(id): drive with a configured model. onPause(on): pause the world while the dialog is open.
  // `storage` remembers the last tab and provider (never a key); the browser's own unless given.
  constructor({ onSaved, onUse, onPause, request = api, storage }) {
    Object.assign(this, { onSaved, onUse, onPause, request });
    this.tabPreference = preference("connect-tab", "decision", storage, {
      valid: (kind) => kind === "keys" || Object.hasOwn(KINDS, kind),
    });
    this.providerPreference = {
      decision: preference("connect-provider-decision", "", storage),
      llm: preference("connect-provider-llm", "", storage),
    };
    this.kind = this.tabPreference.read();
    this.live = new Map(); // driver id -> its state and activity, after "Check models"
    this.providers = { decision: [], llm: [] };
    this.keys = []; // /api/status `keys`: one entry per provider key, never the key itself
    // kind -> provider id last selected
    this.chosen = { decision: this.providerPreference.decision.read(), llm: this.providerPreference.llm.read() };
    this.models = [];
    this.session = 0;
    this.mutation = null;
    this.dialog = h("dialog", { class: "drive-dialog llm-setup", "aria-labelledby": "llm-setup-title" });
    this.dialog.addEventListener("close", () => {
      if (!this.dialog.open) this.endSession();
    });
    this.dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      this.close();
    });
    this.dialog.addEventListener("click", (ev) => {
      if (ev.target !== this.dialog) return;
      const rect = this.dialog.getBoundingClientRect();
      if (ev.clientX < rect.left || ev.clientX > rect.right || ev.clientY < rect.top || ev.clientY > rect.bottom)
        this.close();
    });
    this.paused = false;
    document.body.append(this.dialog);
  }

  // `block` is /api/status's `decision` or `llm` block, or the same block from a save reply.
  setStatus(kind, block) {
    if (kind === "keys") {
      if (Array.isArray(block)) this.keys = block;
      return;
    }
    if (Array.isArray(block?.providers)) this.providers[kind] = block.providers;
    if (kind === "decision" && block?.jev) this.jevModel = block.jev.model;
  }

  open(kind = this.kind, providerId = null) {
    // (a remembered tab can be empty: no server has listed its providers or keys)
    if (kind === "keys" && !this.keys.length) kind = "decision";
    if (this.mutation || (kind === "keys" ? !this.keys.length : !this.providers[kind]?.length)) return;
    if (this.dialog.open && kind === this.kind && (kind === "keys" || !providerId || providerId === this.provider.id))
      return;
    this.modelRequest?.abort();
    this.session++;
    this.kind = kind;
    this.tabPreference.write(kind);
    if (kind === "keys") {
      this.render();
      if (!this.dialog.open) {
        this.setPaused(true);
        this.dialog.showModal();
      }
      return;
    }
    if (providerId) this.chosen[kind] = providerId;
    const providers = this.providers[kind];
    this.provider = providers.find((p) => p.id === this.chosen[kind]) || providers[0];
    this.selectedProvider = null;
    this.render();
    if (!this.dialog.open) {
      this.setPaused(true);
      this.dialog.showModal();
    }
    this.selectProvider(this.provider);
  }
  close() {
    this.dialog.close();
    this.endSession();
  }
  endSession() {
    if (!this.paused) return;
    this.session++;
    this.modelRequest?.abort();
    this.modelRequest = null;
    if (this.key) {
      this.key.value = "";
      this.key.type = "password";
    }
    for (const input of this.dialog.querySelectorAll(".key-row input")) input.value = "";
    this.disarm();
    this.setPaused(false);
  }
  setPaused(on) {
    if (this.paused !== on) {
      this.paused = on;
      this.onPause(on);
    }
  }

  // A button that removes something asks for a second press within five seconds.
  confirm(button, question) {
    const again = this.armed?.button === button;
    this.disarm();
    if (again) return true;
    const text = button.textContent;
    const timer = setTimeout(() => this.disarm(), CONFIRM_MS);
    this.armed = { button, text, timer };
    button.textContent = "Confirm?";
    this.status.textContent = question;
    return false;
  }
  disarm() {
    if (!this.armed) return;
    clearTimeout(this.armed.timer);
    this.armed.button.textContent = this.armed.text;
    this.armed = null;
  }

  tabText(k) {
    const n = k === "keys" ? this.keys.filter((key) => key.key_set).length : this.ownModels(k).length;
    return `${KINDS[k]?.tab ?? KEYS_TAB}${n ? ` (${n})` : ""}`;
  }
  ownModels = (kind) => KINDS[kind].agents().filter((d) => !d.builtin);

  // A show/hide button for a key field.
  revealButton(input) {
    const button = h(
      "button",
      {
        type: "button",
        class: "chip-button",
        "aria-pressed": "false",
        onclick: () => {
          const show = input.type === "password";
          input.type = show ? "text" : "password";
          button.textContent = show ? "Hide key" : "Show key";
          button.setAttribute("aria-pressed", String(show));
        },
      },
      "Show key",
    );
    return button;
  }

  render() {
    this.disarm();
    const move = (ev) => {
      if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.isComposing || this.mutation) return;
      if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(ev.key)) return;
      const buttons = [...ev.currentTarget.querySelectorAll("button:not([disabled])")];
      const index = buttons.indexOf(ev.target);
      if (index < 0) return;
      ev.preventDefault();
      ev.stopPropagation();
      const direction = ["ArrowLeft", "ArrowUp"].includes(ev.key) ? -1 : 1;
      const next =
        ev.key === "Home"
          ? 0
          : ev.key === "End"
            ? buttons.length - 1
            : (index + direction + buttons.length) % buttons.length;
      buttons[next].click();
      const selected =
        ev.currentTarget.getAttribute("role") === "tablist"
          ? this.dialog.querySelector('[role="tab"][aria-selected="true"]')
          : buttons[next];
      selected?.focus();
    };
    const tab = (k) =>
      h(
        "button",
        {
          type: "button",
          role: "tab",
          class: "llm-provider",
          "data-kind": k,
          "aria-selected": String(k === this.kind),
          disabled: k === "keys" ? !this.keys.length : !this.providers[k].length,
          tabindex: k === this.kind ? 0 : -1,
          onclick: () => {
            if (k !== this.kind) this.open(k);
          },
        },
        this.tabText(k),
      );
    const top = [
      h(
        "div",
        { class: "dialog-header" },
        h("h2", { id: "llm-setup-title" }, "Connect a model"),
        h("button", { class: "chip-button", "aria-label": "Close", onclick: () => this.close() }, "×"),
      ),
      h(
        "div",
        { class: "model-tabs", role: "tablist", "aria-label": "Models and keys", onkeydown: move },
        [...Object.keys(KINDS), "keys"].map(tab),
      ),
    ];
    if (this.kind === "keys") {
      this.dialog.replaceChildren(...top, ...this.renderKeys());
      return;
    }
    const kind = KINDS[this.kind];
    const radio = (p) =>
      h(
        "button",
        {
          type: "button",
          role: "radio",
          class: "llm-provider",
          "data-provider": p.id,
          "aria-checked": String(p.id === this.provider.id),
          "aria-label": p.key_set ? `${p.label}, key saved` : p.label,
          tabindex: p.id === this.provider.id ? 0 : -1,
          onclick: () => this.selectProvider(p),
        },
        p.key_set ? `${p.label} ✓` : p.label,
      );
    // Enter in any field but the model saves; in the model field it picks a suggestion.
    const enter = (ev) => {
      if (ev.key === "Enter" && !ev.isComposing) {
        ev.preventDefault();
        this.save();
      }
    };
    this.dialog.replaceChildren(
      ...top,
      h("p", { class: "muted" }, kind.intro),
      (this.saved = h("section", { class: "llm-saved", "aria-label": "Your models" })),
      h("h3", { class: "label llm-add-heading" }, kind.heading),
      h(
        "div",
        { class: "llm-providers", role: "radiogroup", "aria-label": "Provider", onkeydown: move },
        this.providers[this.kind].map(radio),
      ),
      (this.hint = h("p", { class: "muted llm-hint" })),
      (this.urlRow = h(
        "label",
        { class: "llm-field" },
        h("span", { class: "label" }, "Server URL"),
        (this.url = h("input", {
          type: "url",
          placeholder: this.kind === "decision" ? "https://my-server.example.com" : "https://my-server.example.com/v1",
          autocomplete: "off",
          spellcheck: "false",
          oninput: () => this.invalidateModelList(),
          onchange: () => {
            this.url.value = cleanUrl(this.url.value);
            this.loadModels();
          },
          onkeydown: enter,
        })),
      )),
      (this.keyRow = h(
        "label",
        { class: "llm-field" },
        h("span", { class: "label" }, "API key"),
        h(
          "span",
          { class: "llm-inline" },
          (this.key = h("input", {
            type: "password",
            autocomplete: "off",
            spellcheck: "false",
            oninput: () => {
              this.invalidateModelList();
              this.checkKey(this.key, this.provider.id, this.keyWarning);
            },
            onchange: () => this.loadModels(),
            onkeydown: enter,
          })),
          (this.showKey = this.revealButton(this.key)),
          (this.keyLink = h("a", { target: "_blank", rel: "noopener noreferrer" }, "Get a key ↗")),
        ),
        (this.keyNote = h("small", { class: "muted" })),
        (this.keyWarning = h("small", { class: "llm-warning", role: "status" })),
      )),
      (this.keySaved = h(
        "p",
        { class: "llm-key-saved", hidden: true },
        (this.keySavedText = h("span", {})),
        h("button", { type: "button", class: "chip-button", onclick: () => this.open("keys") }, "Manage keys"),
      )),
      h(
        "label",
        { class: "llm-field" },
        h("span", { class: "label" }, "Model"),
        h(
          "span",
          { class: "llm-inline" },
          (this.model = h("input", {
            type: "text",
            list: "llm-model-list",
            placeholder: "Start typing to search",
            autocomplete: "off",
            spellcheck: "false",
            oninput: () => {
              this.fillPrices();
              this.describeModel();
            },
            onchange: () => this.describeModel(true),
          })),
          (this.testButton = h(
            "button",
            { type: "button", class: "chip-button", onclick: () => this.loadModels(true) },
            "Test connection",
          )),
        ),
        (this.list = h("datalist", { id: "llm-model-list" })),
      ),
      (this.modelNote = h("p", { class: "muted llm-status", role: "status" })),
      this.renderBrowser(),
      (this.modelStatus = h("p", { class: "muted llm-status", role: "status" })),
      (this.names = h(
        "details",
        { class: "llm-prices-details" },
        h("summary", { class: "label" }, "Name and driver ID (optional)"),
        h(
          "div",
          { class: "llm-prices" },
          h(
            "label",
            {},
            "Name in menus ",
            (this.labelInput = h("input", { type: "text", maxlength: "60", autocomplete: "off", onkeydown: enter })),
          ),
          h(
            "label",
            {},
            "Driver ID ",
            (this.driver = h("input", {
              type: "text",
              maxlength: "32",
              autocomplete: "off",
              spellcheck: "false",
              oninput: () => this.describeModel(),
              onkeydown: enter,
            })),
          ),
          h("p", { class: "muted" }, "Give a second copy of a model its own ID to compare two settings."),
        ),
      )),
      h(
        "details",
        { class: "llm-prices-details" },
        (this.priceSummary = h("summary", { class: "label" }, "Price")),
        h(
          "fieldset",
          { class: "llm-prices" },
          h("legend", { class: "label" }, kind.prices),
          h(
            "label",
            {},
            "Input ",
            (this.priceIn = h("input", {
              type: "number",
              min: "0",
              step: "any",
              inputmode: "decimal",
              onkeydown: enter,
            })),
          ),
          (this.priceOutLabel = h(
            "label",
            { hidden: this.kind === "decision" },
            "Output ",
            (this.priceOut = h("input", {
              type: "number",
              min: "0",
              step: "any",
              inputmode: "decimal",
              onkeydown: enter,
            })),
          )),
          (this.priceReset = h(
            "button",
            {
              type: "button",
              class: "chip-button",
              hidden: true,
              onclick: () => {
                this.priceEdited = [false, false];
                if (this.editing) this.editing.prices = null;
                this.priceIn.value = "";
                this.priceOut.value = "";
                this.fillPrices();
              },
            },
            "Use the list price",
          )),
          h("p", { class: "muted" }, kind.priceNote),
        ),
      ),
      h(
        "div",
        { class: "dialog-footer" },
        (this.status = h("p", { class: "muted llm-status", role: "status" })),
        (this.saveButton = h(
          "button",
          { type: "button", class: "toggle primary", onclick: () => this.save() },
          "Save and drive",
        )),
      ),
    );
    this.priceEdited = [false, false];
    [this.priceIn, this.priceOut].forEach((field, i) => {
      field.addEventListener("input", () => {
        this.priceEdited[i] = true;
        this.updatePriceSummary();
      });
    });
    for (const field of [this.model, this.url, this.key, this.driver])
      field.addEventListener("input", () => field.removeAttribute("aria-invalid"));
    this.renderSaved();
  }

  // The provider's models as a list to search, filter and pick from.
  renderBrowser() {
    const update = () => this.updateBrowser();
    const list = (this.browseList = h("div", {
      class: "llm-browse-list",
      onkeydown: (ev) => {
        if (!["ArrowDown", "ArrowUp"].includes(ev.key)) return;
        const rows = [...list.querySelectorAll("button")];
        const next = rows[rows.indexOf(ev.target) + (ev.key === "ArrowDown" ? 1 : -1)];
        ev.preventDefault();
        ev.stopPropagation();
        (next ?? this.browseQuery).focus();
      },
    }));
    this.browser = h(
      "details",
      { class: "llm-prices-details", hidden: true, ontoggle: update },
      h("summary", { class: "label" }, "Browse models"),
      h(
        "div",
        { class: "llm-inline llm-browse-filters" },
        (this.browseQuery = h("input", {
          type: "search",
          placeholder: "Words in the name",
          "aria-label": "Search models",
          oninput: update,
          onkeydown: (ev) => {
            if (ev.key !== "ArrowDown") return;
            ev.preventDefault();
            list.querySelector("button")?.focus();
          },
        })),
        (this.browseSort = h(
          "select",
          { "aria-label": "Sort models", onchange: update },
          h("option", { value: "name" }, "By name"),
          h("option", { value: "price" }, "Cheapest first"),
        )),
        (this.browseMax = h("input", {
          type: "number",
          min: "0",
          step: "any",
          placeholder: "Max $ per M",
          "aria-label": "Highest input price, USD per million tokens",
          oninput: update,
        })),
        h("label", {}, (this.browseFree = h("input", { type: "checkbox", onchange: update })), " Free"),
      ),
      (this.browseCount = h("p", { class: "muted llm-status", role: "status" })),
      list,
    );
    return this.browser;
  }

  updateBrowser() {
    this.browser.hidden = !this.models.length;
    if (!this.browser.open) return;
    const found = searchModels(this.models, {
      query: this.browseQuery.value,
      sort: this.browseSort.value,
      free: this.browseFree.checked,
      maxPrice: this.browseMax.value === "" ? null : Number(this.browseMax.value),
    });
    this.browseCount.textContent = `${found.length} of ${this.models.length} models${
      found.length > BROWSE_ROWS ? `, the first ${BROWSE_ROWS} shown` : ""
    }`;
    this.browseList.replaceChildren(
      ...found
        .slice(0, BROWSE_ROWS)
        .map((m) =>
          h(
            "button",
            { type: "button", class: "llm-browse-row", onclick: () => this.pickModel(m.id) },
            h("strong", {}, m.name || m.id),
            h("small", { class: "muted" }, [m.id, priceText(m, this.kind), contextText(m)].filter(Boolean).join(" · ")),
          ),
        ),
    );
  }

  pickModel(id) {
    this.model.value = id;
    this.model.removeAttribute("aria-invalid");
    this.fillPrices();
    this.describeModel();
    this.browser.open = false;
    this.model.focus();
  }

  // Under the model field: whether saving updates a saved model, or (once typed) a likely typing mistake.
  describeModel(typed = false) {
    const id = this.model.value.trim();
    this.driver.placeholder = driverIdFor(id);
    this.modelNote.replaceChildren();
    if (!id) return;
    const endpoints = KINDS[this.kind].agents().map(endpointOf).filter(Boolean);
    const driver = this.driver.value.trim() || driverIdFor(id);
    const saved = savedEndpoint(endpoints, id, this.provider.base_url || this.url.value, driver);
    if (saved) {
      this.modelNote.textContent = `Already saved as ${saved.label}. Saving ${
        saved.name === driver ? "updates it" : "adds it again under another driver ID"
      }.`;
      return;
    }
    if (!typed || !this.models.length || this.models.some((m) => m.id === id)) return;
    const close = closestModel(this.models, id);
    this.modelNote.replaceChildren(
      `${this.provider.label} does not list this model. `,
      ...(close
        ? [h("button", { type: "button", class: "chip-button", onclick: () => this.pickModel(close) }, `Use ${close}`)]
        : []),
    );
  }

  // Strip what was copied along with a key, and say when it looks like another provider's.
  checkKey(input, providerId, note) {
    const key = cleanKey(input.value);
    if (key !== input.value.trim()) input.value = key;
    note.textContent = keyProblem(key) || keyWarning(key, providerId);
  }

  // Put a saved model back in the form, to change it and save it again under the same driver ID.
  edit(d) {
    const endpoint = endpointOf(d);
    const same = (p) => p.base_url && p.base_url.replace(/\/+$/, "") === endpoint.endpoint.replace(/\/+$/, "");
    const providers = this.providers[this.kind];
    this.selectedProvider = null;
    this.selectProvider(providers.find(same) || providers.find((p) => p.id === "custom"));
    if (this.provider.id === "custom") {
      this.url.value = endpoint.endpoint;
      this.loadModels();
    }
    this.model.value = endpoint.model;
    this.labelInput.value = d.label;
    this.driver.value = endpoint.name;
    this.fillPrices();
    const prices = [endpoint.price_per_mtok_input, endpoint.price_per_mtok_output];
    // (as list prices, so that choosing another model replaces them)
    this.autoPrices = prices.map(money);
    [this.priceIn.value, this.priceOut.value] = this.autoPrices;
    this.priceEdited = [true, true];
    this.editing = { model: endpoint.model, label: d.label, prices };
    this.updatePriceSummary();
    this.status.textContent = `Change ${d.label}, then save it.`;
    this.model.focus();
  }

  async copyId(d) {
    try {
      await navigator.clipboard.writeText(d.id);
      this.status.textContent = `Copied ${d.id}.`;
    } catch {
      this.status.textContent = `The driver ID is ${d.id}.`;
    }
  }

  // Ask each server whether it answers (free), and read what each model has done this run.
  async checkModels() {
    if (this.mutation) return;
    const kind = this.kind;
    const session = this.session;
    this.status.textContent = "Checking your models…";
    try {
      const checked = await this.request(`${KINDS[kind].api}/check`, { force: true });
      const { endpoints } = await this.request("/api/diagnostics");
      const replies = new Map(checked.endpoints.map((reply) => [reply.name, reply]));
      for (const endpoint of endpoints[kind].endpoints)
        this.live.set(endpoint.id, {
          ...endpoint,
          status: replies.get(endpoint.name)?.status,
          detail: replies.get(endpoint.name)?.detail,
        });
      if (session !== this.session) return;
      const bad = checked.endpoints.filter((reply) => reply.status !== "ready").length;
      this.status.textContent = bad ? `${bad} of ${checked.endpoints.length} did not answer.` : "Every model answered.";
      this.renderSaved();
    } catch (error) {
      if (session === this.session) this.status.textContent = `Could not check your models. ${error.message}`;
    }
  }

  renderSaved() {
    if (!this.saved) return;
    for (const button of this.dialog.querySelectorAll("[data-kind]"))
      button.textContent = this.tabText(button.dataset.kind);
    const agents = KINDS[this.kind].agents();
    this.saved.hidden = !agents.length;
    const detail = (d) =>
      d.id === "jev"
        ? `TypeSafe · ${d.available === false ? "no key yet: choose TypeSafe below" : "key set"}`
        : `${endpointOf(d).model} · ${d.note || "configured"}`;
    const button = (text, label, onclick, options = {}) =>
      h(
        "button",
        {
          type: "button",
          class: "chip-button",
          "aria-label": label,
          disabled: !!this.mutation,
          onclick,
          ...options,
        },
        text,
      );
    const activity = (d) => {
      const live = this.live.get(d.id);
      if (!live) return [];
      return [
        h(
          "small",
          { class: "muted" },
          [live.status === "ready" ? "" : live.detail || live.status, activityText(live)].filter(Boolean).join(" · "),
        ),
        live.last_error
          ? h("small", { class: "llm-warning", title: live.last_error }, `Last error: ${live.last_error}`)
          : null,
      ];
    };
    this.saved.replaceChildren(
      ...(agents.length
        ? [
            h(
              "div",
              { class: "llm-saved-heading" },
              h("h3", { class: "label" }, "Your models"),
              h("small", { class: "muted" }, readinessText(agents)),
              agents.some((d) => !d.builtin)
                ? button("Check models", "Check that your models answer", () => this.checkModels())
                : null,
            ),
            ...agents.map((d) =>
              h(
                "div",
                { class: "llm-saved-row" },
                h("span", {}, h("strong", {}, d.label), h("small", { class: "muted" }, detail(d)), ...activity(d)),
                h(
                  "span",
                  { class: "llm-inline" },
                  h(
                    "button",
                    {
                      type: "button",
                      class: "chip-button",
                      disabled: d.available === false || !!this.mutation,
                      onclick: () => {
                        this.close();
                        this.onUse(d.id);
                      },
                    },
                    "Drive",
                  ),
                  d.available === false && this.keys.some((k) => modelsUsing(k).includes(d))
                    ? button("Add key", `Add the key for ${d.label}`, () => this.openKey(d))
                    : null,
                  d.builtin ? null : button("Edit", `Edit ${d.label}`, () => this.edit(d)),
                  d.builtin ? null : button("Copy ID", `Copy the driver ID of ${d.label}`, () => this.copyId(d)),
                  d.builtin
                    ? null
                    : button("Remove", `Remove ${d.label}`, (ev) => {
                        if (this.confirm(ev.currentTarget, `Press Confirm to remove ${d.label}.`)) this.remove(d);
                      }),
                ),
              ),
            ),
          ]
        : []),
    );
  }

  // The API keys tab, at the key a model is missing.
  openKey(d) {
    const key = this.keys.find((k) => modelsUsing(k).includes(d));
    this.open("keys");
    this.dialog.querySelector(`[data-key="${key.id}"] input`)?.focus();
  }

  selectProvider(p) {
    if (this.mutation || this.selectedProvider === p) return;
    this.selectedProvider = p;
    this.provider = p;
    this.chosen[this.kind] = p.id;
    this.providerPreference[this.kind].write(p.id);
    this.editing = null;
    this.labelInput.value = "";
    this.driver.value = "";
    this.keyWarning.textContent = "";
    this.modelNote.replaceChildren();
    this.invalidateModelList();
    for (const b of this.dialog.querySelectorAll("[data-provider]")) {
      b.setAttribute("aria-checked", String(b.dataset.provider === p.id));
      b.tabIndex = b.dataset.provider === p.id ? 0 : -1;
    }
    this.hint.textContent = p.hint;
    this.urlRow.hidden = p.id !== "custom";
    this.url.value = "";
    // A provider key that is already saved is used as is; it is replaced or removed on the API keys tab.
    const shared = p.needs_key && p.key_set;
    this.keyRow.hidden = p.local || shared;
    this.keySaved.hidden = !shared;
    this.keySavedText.textContent = shared ? `Uses your saved ${p.label} key.` : "";
    const both = this.keys.find((k) => k.key_env === p.key_env)?.used_by?.length > 1;
    this.keyNote.textContent = p.needs_key
      ? `Saved once in .env and kept on the API keys tab${both ? ", for this provider's decision models and LLMs" : ""}.`
      : "";
    this.key.value = "";
    this.key.type = "password";
    this.showKey.textContent = "Show key";
    this.showKey.setAttribute("aria-pressed", "false");
    this.key.placeholder = p.needs_key ? `Paste your ${p.label} key` : "Only if your server needs one";
    this.keyLink.hidden = !p.key_url;
    if (p.key_url) this.keyLink.href = p.key_url;
    else this.keyLink.removeAttribute("href");
    this.models = [];
    this.list.replaceChildren();
    this.model.value = "";
    this.priceIn.value = "";
    this.priceOut.value = "";
    this.autoPrices = null;
    this.modelStatus.textContent = "";
    this.status.textContent = "";
    // Some lists load without a key (OpenRouter's catalogs, TypeSafe's documented models); others need a saved key or a local server.
    if (KINDS[this.kind].listsWithoutKey.includes(p.id) || p.key_set || p.local) this.loadModels();
    else this.modelStatus.textContent = p.needs_key ? "Paste a key to load the model list, or type a model id." : "";
  }

  invalidateModelList() {
    this.modelRequest?.abort();
    this.modelRequest = null;
    this.models = [];
    this.list.replaceChildren();
    this.testButton.disabled = !!this.mutation;
    this.modelStatus.textContent = "";
    this.modelStatus.removeAttribute("aria-busy");
    this.updateBrowser();
    this.fillPrices();
  }

  async loadModels(test = false) {
    if (this.mutation || !this.dialog.open) return;
    const p = this.provider;
    this.invalidateModelList();
    const badUrl = p.id === "custom" && urlProblem(this.url.value, !!this.key.value.trim());
    if (badUrl) {
      this.modelStatus.textContent = badUrl;
      if (test) this.url.focus();
      return;
    }
    const badKey = keyProblem(this.key.value.trim());
    if (badKey) {
      this.modelStatus.textContent = badKey;
      if (test) this.key.focus();
      return;
    }
    const started = performance.now();
    const request = (this.modelRequest = new AbortController());
    this.modelStatus.textContent = test ? "Testing connection…" : "Loading models…";
    this.modelStatus.setAttribute("aria-busy", "true");
    this.testButton.disabled = true;
    try {
      const res = await this.request(
        `${KINDS[this.kind].api}/models`,
        {
          provider: p.id,
          base_url: p.id === "custom" ? this.url.value.trim() : undefined,
          api_key: this.key.value.trim() || undefined,
        },
        { signal: request.signal },
      );
      if (this.modelRequest !== request) return;
      if (!Array.isArray(res?.models)) throw new Error("The provider returned an invalid model list.");
      const models = new Map();
      for (const model of res.models) {
        if (typeof model?.id === "string" && model.id.trim() && !models.has(model.id)) models.set(model.id, model);
      }
      this.models = [...models.values()];
      this.list.replaceChildren(
        ...this.models.map((m) =>
          h("option", { value: m.id }, [m.name || m.id, priceText(m, this.kind)].filter(Boolean).join(" · ")),
        ),
      );
      const count = this.models.length;
      const endpoint = res.endpoint || p.label;
      this.modelStatus.textContent =
        (test ? `Answered in ${((performance.now() - started) / 1000).toFixed(2)} s. ` : "") +
        (count
          ? `${count} ${count === 1 ? "model" : "models"} from ${endpoint}${this.models.some(hasPrice) ? ", with prices" : ""}. Type to search.`
          : `${endpoint} listed no models. Enter a model ID to continue.`) +
        (res.note ? ` ${res.note}` : "");
      if (this.kind === "decision" && p.id === "typesafe" && !this.model.value)
        this.model.value = this.jevModel || this.models[0]?.id || "";
      this.updateBrowser();
      this.fillPrices();
    } catch (error) {
      if (this.modelRequest === request) this.modelStatus.textContent = `Could not list models. ${error.message}`;
    } finally {
      if (this.modelRequest === request) {
        this.modelRequest = null;
        this.modelStatus.removeAttribute("aria-busy");
        this.testButton.disabled = !!this.mutation;
      }
    }
  }

  // Prices edited by hand take precedence while the selected model stays the same.
  fillPrices() {
    const id = this.model.value.trim();
    const model = this.models.find((entry) => entry.id === id);
    if (this.priceModel !== id) {
      this.priceModel = id;
      // A saved model's name goes with it, not with another model chosen while editing.
      if (this.editing && this.labelInput.value === (id === this.editing.model ? "" : this.editing.label))
        this.labelInput.value = id === this.editing.model ? this.editing.label : "";
      this.priceEdited = [false, false];
    }
    const saved = this.editing?.model === id && this.editing.prices;
    const prices = saved || [model?.price_per_mtok_input, model?.price_per_mtok_output];
    const fields = [this.priceIn, this.priceOut];
    this.autoPrices ??= ["", ""];
    fields.forEach((field, i) => {
      if (this.priceEdited[i]) return;
      const value = money(prices[i]);
      if (!field.value || field.value === this.autoPrices[i]) field.value = value;
      this.autoPrices[i] = value;
    });
    this.updatePriceSummary();
  }

  updatePriceSummary() {
    const set = [
      this.priceIn.value !== "" && `$${this.priceIn.value} per M input`,
      this.kind === "llm" && this.priceOut.value !== "" && `$${this.priceOut.value} per M output`,
    ].filter(Boolean);
    const [input, output] = [this.priceIn, this.priceOut].map((field) =>
      field.value === "" ? null : Number(field.value),
    );
    const cost = costText(this.kind, input, output);
    this.priceSummary.textContent = set.length
      ? `Price: ${set.join(" · ")}${cost ? ` (${cost})` : ""}`
      : this.provider.local || !this.model.value.trim()
        ? "Price: not set (optional)"
        : "Price: not set. Only a cost the provider reports counts toward the budget.";
    const listed = this.models.find((m) => m.id === this.model.value.trim());
    const list = [listed?.price_per_mtok_input, listed?.price_per_mtok_output].map(money);
    this.priceReset.hidden =
      !hasPrice(listed) ||
      (this.priceIn.value === list[0] && (this.kind === "decision" || this.priceOut.value === list[1]));
  }

  label(model, listed) {
    const p = this.provider;
    if (this.kind === "decision" && p.id === "typesafe") return `Jev ${model.replace(/^jev-/, "")} (TypeSafe)`;
    return listed?.name ? `${listed.name.slice(0, 40)} (${p.label})` : undefined;
  }

  lock(action) {
    this.mutation = action;
    this.status.textContent = action;
    this.dialog.setAttribute("aria-busy", "true");
    this.disarm();
    this.locked = [
      ...this.dialog.querySelectorAll("button:not(:disabled), input:not(:disabled), select:not(:disabled)"),
    ].filter((control) => !control.closest(".dialog-header"));
    for (const control of this.locked) control.disabled = true;
  }

  unlock() {
    this.mutation = null;
    this.dialog.removeAttribute("aria-busy");
    for (const control of this.locked) control.disabled = false;
    this.testButton.disabled = !!this.modelRequest;
    this.renderSaved();
  }

  async save() {
    if (this.mutation) return;
    const p = this.provider;
    const kind = this.kind;
    const model = this.model.value.trim();
    const listed = this.models.find((m) => m.id === model);
    const key = cleanKey(this.key.value);
    const driver = this.driver.value.trim();
    const problem = formProblem({ model, url: this.url.value, key, driver, custom: p.id === "custom" });
    if (problem) {
      const field = { model: this.model, url: this.url, key: this.key, driver: this.driver }[problem.field];
      this.status.textContent = problem.text;
      if (field === this.driver) this.names.open = true;
      field.setAttribute("aria-invalid", "true");
      field.focus();
      return;
    }
    if (!this.priceIn.reportValidity() || (kind === "llm" && !this.priceOut.reportValidity())) return;
    const payload = {
      provider: p.id,
      model,
      name: driver || undefined,
      label: this.labelInput.value.trim() || this.label(model, listed),
      base_url: p.id === "custom" ? cleanUrl(this.url.value) : undefined,
      api_key: key || undefined,
      // (an emptied price clears the saved one only when that model was opened to be edited)
      price_per_mtok_input: this.priceIn.value === "" ? (this.editing ? "" : undefined) : Number(this.priceIn.value),
      price_per_mtok_output:
        kind === "decision" || this.priceOut.value === ""
          ? this.editing && kind === "llm"
            ? ""
            : undefined
          : Number(this.priceOut.value),
    };
    const session = this.session;
    this.lock("Saving…");
    this.modelRequest?.abort();
    this.modelRequest = null;
    this.modelStatus.removeAttribute("aria-busy");
    this.modelStatus.textContent = "";
    try {
      const res = await this.request(`${KINDS[kind].api}/save`, payload);
      if (session === this.session) {
        this.key.value = "";
        this.key.type = "password";
        this.showKey.textContent = "Show key";
        this.showKey.setAttribute("aria-pressed", "false");
      }
      await this.applied(res);
      if (session !== this.session) return;
      this.provider = this.providers[kind].find((x) => x.id === p.id) || p;
      this.status.textContent = res.notes?.length ? res.notes.join(" ") : "Saved.";
      if (!res.notes?.length && res.id) {
        this.close();
        this.onUse(res.id);
      }
    } catch (error) {
      if (session === this.session) this.status.textContent = `Could not save the model. ${error.message}`;
    } finally {
      this.unlock();
    }
  }

  async remove(definition) {
    if (this.mutation) return;
    this.lock(`Removing ${definition.label}…`);
    try {
      const res = await this.request(`${KINDS[this.kind].api}/remove`, { name: endpointOf(definition).name });
      await this.applied(res);
      this.status.textContent = `Removed ${definition.label}.`;
    } catch (error) {
      this.status.textContent = `Could not remove ${definition.label}. ${error.message}`;
    } finally {
      this.unlock();
    }
  }

  // Both pillars come back after any save: a provider key (OpenRouter's) can serve both.
  async applied(res) {
    for (const kind of Object.keys(KINDS)) this.setStatus(kind, res[kind]);
    this.setStatus("keys", res.keys);
    await this.onSaved(res);
  }

  // The API keys tab: one row per provider key, shared by that provider's decision models and LLMs.
  renderKeys() {
    const status = (k) => (k.from_shell ? "set in your shell" : k.key_set ? "saved" : "not set");
    const row = (k) => {
      const input = h("input", {
        type: "password",
        autocomplete: "off",
        spellcheck: "false",
        "aria-label": `${k.label} API key`,
        placeholder: k.key_set ? "Paste a new key to replace it" : `Paste your ${k.label} key`,
        onkeydown: (ev) => {
          if (ev.key === "Enter") this.saveKey(k, input);
        },
        oninput: () => this.checkKey(input, k.id, note),
      });
      const note = h("small", { class: "llm-warning", role: "status" });
      const used = modelsUsing(k).map((d) => d.label);
      return h(
        "div",
        { class: "llm-saved-row key-row", "data-key": k.id },
        h(
          "span",
          {},
          h("strong", {}, k.label),
          h("small", { class: "muted" }, k.used_by.map((kind) => USED_BY[kind]).join(" · ")),
          h("small", { class: `key-status${k.key_set ? " key-set" : ""}` }, status(k)),
          used.length ? h("small", { class: "muted", title: used.join(", ") }, `Used by ${used.join(", ")}`) : null,
          note,
        ),
        h(
          "span",
          { class: "llm-inline" },
          input,
          this.revealButton(input),
          h(
            "button",
            { type: "button", class: "chip-button", disabled: !!this.mutation, onclick: () => this.saveKey(k, input) },
            "Save",
          ),
          k.in_file
            ? h(
                "button",
                {
                  type: "button",
                  class: "chip-button",
                  "aria-label": `Remove the ${k.label} key`,
                  disabled: !!this.mutation,
                  onclick: (ev) => {
                    const stops = used.length ? ` ${used.join(", ")} will stop working.` : "";
                    const question = `Press Confirm to remove the ${k.label} key.${stops}`;
                    if (this.confirm(ev.currentTarget, question)) this.removeKey(k);
                  },
                },
                "Remove",
              )
            : null,
          k.key_url ? h("a", { href: k.key_url, target: "_blank", rel: "noopener noreferrer" }, "Get a key ↗") : null,
        ),
      );
    };
    return [
      h(
        "p",
        { class: "muted" },
        "One key per provider, saved in .env on this computer. It serves every model from that provider and never reaches the browser again.",
      ),
      h("section", { class: "llm-saved key-list", "aria-label": "API keys" }, ...this.keys.map(row)),
      h("div", { class: "dialog-footer" }, (this.status = h("p", { class: "muted llm-status", role: "status" }))),
    ];
  }

  async saveKey(entry, input) {
    if (this.mutation) return;
    const key = cleanKey(input.value);
    if (keyProblem(key)) {
      this.status.textContent = keyProblem(key);
      input.setAttribute("aria-invalid", "true");
      input.focus();
      return;
    }
    input.removeAttribute("aria-invalid");
    if (!key) {
      this.status.textContent = `Paste your ${entry.label} key first.`;
      input.focus();
      return;
    }
    await this.keyChange(
      `Saving the ${entry.label} key…`,
      "/api/keys/save",
      { provider: entry.id, api_key: key },
      (res) => (res.notes?.length ? res.notes.join(" ") : `Saved the ${entry.label} key.`),
    );
  }

  async removeKey(entry) {
    if (this.mutation) return;
    await this.keyChange(`Removing the ${entry.label} key…`, "/api/keys/remove", { provider: entry.id }, (res) =>
      [
        `Removed the ${entry.label} key. Its models stay saved and work again with a new key.`,
        ...(res.notes || []),
      ].join(" "),
    );
  }

  async keyChange(action, path, body, done) {
    this.mutation = action;
    this.status.textContent = action;
    this.dialog.setAttribute("aria-busy", "true");
    for (const control of this.dialog.querySelectorAll(".key-row button, .key-row input")) control.disabled = true;
    let message;
    let changed = false;
    try {
      const res = await this.request(path, body);
      await this.applied(res);
      message = done(res);
      changed = true;
    } catch (error) {
      message = `Could not change the key. ${error.message}`;
    } finally {
      this.mutation = null;
      this.dialog.removeAttribute("aria-busy");
    }
    const rows = () => [...this.dialog.querySelectorAll(".key-row")];
    if (changed && this.dialog.open && this.kind === "keys") {
      // Show the new state, keeping what was typed in the other rows and the focus on this one.
      const drafts = new Map(rows().map((row) => [row.dataset.key, row.querySelector("input").value]));
      drafts.delete(body.provider);
      this.render();
      for (const row of rows()) row.querySelector("input").value = drafts.get(row.dataset.key) ?? "";
      rows()
        .find((row) => row.dataset.key === body.provider)
        ?.querySelector("input")
        .focus();
    } else {
      // A failed change keeps the typed key for another try.
      for (const control of this.dialog.querySelectorAll(".key-row button, .key-row input")) control.disabled = false;
    }
    if (this.status) this.status.textContent = message;
  }
}

// A ▾ menu: pick which model a pillar button drives with, or open the setup dialog.
export class ModelMenu {
  // agents(): the definitions to list. current(): the id the button drives with, marked in the menu.
  constructor(toggle, { agents, onPick, onSetup, onKeys, current, label = "models" }) {
    Object.assign(this, { toggle, agents, onPick, onSetup, onKeys, current, label });
    this.menu = h("div", {
      class: "llm-menu panel",
      role: "menu",
      "aria-label": toggle.getAttribute("aria-label") || label,
      hidden: true,
    });
    this.menu.id = `${toggle.id}-menu`;
    toggle.setAttribute("aria-controls", this.menu.id);
    toggle.setAttribute("aria-haspopup", "menu");
    toggle.after(this.menu);
    toggle.addEventListener("keydown", (ev) => {
      if (ev.ctrlKey || ev.metaKey || ev.altKey || !["ArrowDown", "ArrowUp"].includes(ev.key)) return;
      ev.preventDefault();
      this.setOpen(true, ev.key === "ArrowUp");
    });
    // Keep the focused item until click, so focusout cannot close and reopen the same menu.
    toggle.addEventListener("pointerdown", (ev) => {
      if (!this.menu.hidden && ev.button === 0) ev.preventDefault();
    });
    toggle.addEventListener("click", () => {
      this.setOpen(this.menu.hidden);
      if (this.menu.hidden) toggle.focus();
    });
    this.menu.addEventListener("keydown", (ev) => {
      if (ev.altKey || ev.ctrlKey || ev.metaKey || ev.isComposing) return;
      const items = [...this.menu.querySelectorAll("[role^=menuitem]:not([disabled])")],
        i = items.indexOf(document.activeElement);
      if (ev.key === "Escape" || ev.key === "ArrowDown" || ev.key === "ArrowUp") ev.stopPropagation(); // not a drive shortcut
      if (ev.key === "Escape") {
        ev.preventDefault();
        this.setOpen(false);
        toggle.focus();
      } else if (ev.key === "Home" || ev.key === "End") {
        ev.preventDefault();
        (ev.key === "Home" ? items[0] : items.at(-1))?.focus();
      } else if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
        ev.preventDefault();
        items[(i + (ev.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
      }
    });
    this.menu.addEventListener("focusout", (ev) => {
      if (!this.menu.contains(ev.relatedTarget)) this.setOpen(false);
    });
    document.addEventListener("pointerdown", (ev) => {
      if (!this.menu.hidden && !this.menu.contains(ev.target) && ev.target !== toggle) this.setOpen(false);
    });
  }
  setOpen(open, last = false) {
    if (open) this.render();
    this.menu.hidden = !open;
    this.toggle.setAttribute("aria-expanded", String(open));
    if (open) {
      const items = [...this.menu.querySelectorAll("[role^=menuitem]:not([disabled])")];
      (last ? items.at(-1) : items[0])?.focus();
    }
  }
  render() {
    const current = this.current(),
      agents = this.agents();
    const pick = (id) => () => {
      this.setOpen(false);
      this.toggle.focus();
      this.onPick(id);
    };
    const connected = agents.some((d) => !d.builtin);
    this.menu.replaceChildren(
      ...agents.map((d) =>
        h(
          "button",
          {
            type: "button",
            role: "menuitemradio",
            tabindex: "-1",
            "aria-checked": String(d.id === current),
            disabled: d.available === false,
            title: endpointOf(d) ? `${endpointOf(d).model} at ${endpointOf(d).endpoint}` : d.description || d.label,
            onclick: pick(d.id),
          },
          agentOptionLabel(d),
        ),
      ),
      h(
        "button",
        {
          type: "button",
          role: "menuitem",
          tabindex: "-1",
          class: "llm-menu-setup",
          onclick: () => {
            this.setOpen(false);
            this.toggle.focus();
            this.onSetup();
          },
        },
        connected
          ? `Connect or manage ${this.label}…`
          : `Connect ${this.label === "models" ? "a model" : `a ${this.label.replace(/s$/, "")}`}…`,
      ),
      this.onKeys
        ? h(
            "button",
            {
              type: "button",
              role: "menuitem",
              tabindex: "-1",
              class: "llm-menu-setup llm-menu-keys",
              onclick: () => {
                this.setOpen(false);
                this.toggle.focus();
                this.onKeys();
              },
            },
            "API keys…",
          )
        : null,
    );
  }
}
