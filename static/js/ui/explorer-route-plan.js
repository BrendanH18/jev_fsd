import { copyText, h } from "../common.js";
import { searchText } from "./explorer.js";
import { turnInstruction } from "./narrator.js";

const metres = (number) => `${Math.round(number)} m`;
const count = (n, noun) => `${n} ${noun}${n === 1 ? "" : "s"}`;

function intersections(map) {
  const places = [];
  const byName = new Map();
  for (const node of map.nodes.values()) {
    const roads = [...(map.inn.get(node.id) || []), ...(map.out.get(node.id) || [])].map((id) => map.edges.get(id));
    const neighbours = new Set(roads.map((road) => (road.from === node.id ? road.to : road.from)));
    if (neighbours.size < 3) continue;
    const names = [...new Set(roads.map((road) => road.name).filter(Boolean))];
    if (names.length < 2) continue;
    const name = names.sort((a, b) => a.localeCompare(b)).join(" & ");
    byName.set(name, (byName.get(name) || 0) + 1);
    places.push({ id: String(node.id), name, point: [node.x, node.y] });
  }
  for (const place of places) {
    if (byName.get(place.name) > 1) {
      const [x, y] = place.point;
      place.name += ` (${metres(Math.abs(x))} ${x < 0 ? "W" : "E"}, ${metres(Math.abs(y))} ${y < 0 ? "S" : "N"} of map origin)`;
    }
  }
  return places.sort((a, b) => a.name.localeCompare(b.name));
}

function difference(route, primary) {
  const chosen = route.edges,
    first = primary.edges;
  let start = 0,
    commonEnd = 0;
  while (start < Math.min(chosen.length, first.length) && chosen[start] === first[start]) start++;
  while (
    commonEnd < Math.min(chosen.length, first.length) - start &&
    chosen.at(-1 - commonEnd) === first.at(-1 - commonEnd)
  )
    commonEnd++;
  const roads = chosen
    .slice(start, chosen.length - commonEnd)
    .map((edge) => route.map.edges.get(edge)?.name || "Unnamed street");
  const change = Math.round(route.length) - Math.round(primary.length);
  const distance = change ? `${metres(Math.abs(change))} ${change > 0 ? "longer" : "shorter"}` : "same distance";
  const via = roads.filter((name, i) => name !== roads[i - 1]).join(" → ");
  const rejoin = commonEnd ? route.map.edges.get(chosen.at(-commonEnd))?.name : null;
  return [`Compared with Route 1: ${distance}.`, via && `Different section: ${via}.`, rejoin && `Rejoins on ${rejoin}.`]
    .filter(Boolean)
    .join(" ");
}

function planSheet(route, place, number, primary) {
  const name = (edge) => route.map.edges.get(edge)?.name || "an unnamed street";
  const end = route.endPoint();
  const offset = Math.hypot(end[0] - place.point[0], end[1] - place.point[1]);
  const controls = route.controls.map((c) => c.control.type);
  const metrics = [
    metres(route.length),
    count(route.turns.length, "turn"),
    count(controls.filter((t) => t === "signal").length, "signal"),
    count(controls.filter((t) => t === "stop").length, "stop sign"),
  ].join(" · ");
  const steps = [
    `Start on ${name(route.edges[0])}`,
    ...route.turns.map((turn) => {
      const action = turnInstruction({ next_turn: turn.dir, turn_street: turn.street, exit: turn.exit });
      return `${metres(turn.at_m)} · ${action}`;
    }),
    `${metres(route.length)} · arrive on ${name(route.edges.at(-1))}, ${metres(offset)} from the chosen intersection`,
  ];
  return { title: `Route ${number}`, metrics, comparison: number > 1 ? difference(route, primary) : "", steps, end };
}

// Keep the same north-up scale across the choices. A common stretch is drawn in the selected colour.
function routeMap(map, plan, plans) {
  const width = 680,
    height = 240,
    inset = 14;
  const canvas = h("canvas", { width, height, "aria-hidden": "true" });
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  let left = Infinity,
    right = -Infinity,
    bottom = Infinity,
    top = -Infinity;
  for (const other of plans) {
    for (const [x, y] of other.data.polyline) {
      left = Math.min(left, x);
      right = Math.max(right, x);
      bottom = Math.min(bottom, y);
      top = Math.max(top, y);
    }
  }
  const scale = Math.min(
    (width - 2 * inset) / Math.max(1, right - left),
    (height - 2 * inset) / Math.max(1, top - bottom),
  );
  const px = (x) => width / 2 + (x - (left + right) / 2) * scale;
  const py = (y) => height / 2 - (y - (bottom + top) / 2) * scale;
  const path = (points) => {
    ctx.moveTo(px(points[0][0]), py(points[0][1]));
    for (let i = 1; i < points.length; i++) ctx.lineTo(px(points[i][0]), py(points[i][1]));
  };
  ctx.fillStyle = "#111e26";
  ctx.fillRect(0, 0, width, height);
  ctx.beginPath();
  for (const road of map.edges.values()) path(road.pts);
  ctx.strokeStyle = "#41515c";
  ctx.stroke();
  if (plan !== plans[0]) {
    ctx.beginPath();
    path(plans[0].data.polyline);
    ctx.strokeStyle = "#dedee9";
    ctx.lineWidth = 3;
    ctx.setLineDash([6, 4]);
    ctx.stroke();
  }
  ctx.beginPath();
  path(plan.data.polyline);
  ctx.setLineDash([]);
  ctx.strokeStyle = "#83d9c4";
  ctx.lineWidth = 4;
  ctx.stroke();
  const [sx, sy] = plan.data.polyline[0];
  ctx.fillStyle = "#83d9c4";
  ctx.beginPath();
  ctx.arc(px(sx), py(sy), 5, 0, 2 * Math.PI);
  ctx.fill();
  ctx.fillStyle = "#ffca80";
  ctx.fillRect(px(plan.end[0]) - 5, py(plan.end[1]) - 5, 10, 10);
  return h(
    "figure",
    {},
    canvas,
    h(
      "figcaption",
      {},
      `North up · ● Start · ■ Arrival · Solid line: ${plan.title}${plan === plans[0] ? "" : " · Dashed line: Route 1"}`,
    ),
  );
}

export class ExplorerRoutePlan {
  constructor({ map, label, load, build, drive }) {
    Object.assign(this, { map, label, load, build, drive });
    this.search = h("input", { type: "search", placeholder: "Street name", oninput: () => this.filter() });
    this.select = h("select", { onchange: () => this.preview() });
    this.status = h("p", { class: "muted", role: "status" });
    this.result = h("div", { class: "plan-results" });
    this.view = h(
      "details",
      { class: "explorer-route-plan", ontoggle: () => this.toggle() },
      h("summary", {}, `Plan a route in ${label}`),
      h(
        "div",
        { class: "explorer-filters plan-fields" },
        h("label", {}, h("span", {}, "Find a street"), this.search),
        h("label", {}, h("span", {}, "Destination intersection"), this.select),
      ),
      this.status,
      this.result,
    );
  }

  toggle() {
    if (!this.view.open) {
      this.clear();
      return;
    }
    this.filter();
  }

  clear() {
    this.request?.abort();
    this.request = null;
    this.result.replaceChildren();
    this.status.replaceChildren();
  }

  reset() {
    this.clear();
    this.search.value = "";
    this.view.open = false;
  }

  filter() {
    this.places ??= intersections(this.map);
    this.clear();
    const words = searchText(this.search.value).trim().split(/\s+/);
    const matches = this.places.filter((p) => words.every((w) => searchText(p.name).includes(w)));
    this.select.replaceChildren(
      h("option", { value: "" }, "Choose an intersection"),
      ...matches.map((p) => h("option", { value: p.id }, p.name)),
    );
    this.select.disabled = !matches.length;
    this.status.textContent = matches.length
      ? `${count(matches.length, "intersection")} available.`
      : "No matching intersections. Try another street or choose a point on the minimap.";
  }

  async preview() {
    this.clear();
    const place = this.places.find((p) => p.id === this.select.value);
    if (!place) return;
    const request = (this.request = new AbortController());
    this.status.textContent = "Finding routes from your car…";
    try {
      const result = await this.load(place.point, request.signal);
      if (request.signal.aborted) return;
      const routes = result.routes.map(this.build);
      const plans = routes.map((route, i) => ({
        data: result.routes[i],
        ...planSheet(route, place, i + 1, routes[0]),
      }));
      if (!plans.length) {
        this.status.textContent = result.reason
          ? `No route to this intersection: ${result.reason}.`
          : "No route to this intersection. Choose another destination.";
        return;
      }
      this.status.textContent = `${count(plans.length, "route")} to ${place.name}.`;
      this.showChoices(plans, place);
    } catch (err) {
      if (request.signal.aborted) return;
      this.status.replaceChildren(
        `Could not plan this trip. ${err.message} `,
        h("button", { class: "chip-button", onclick: () => this.preview() }, "Retry route"),
      );
    }
  }

  showChoices(plans, place) {
    const sheet = h("div");
    if (plans.length > 1) {
      this.result.append(
        h(
          "fieldset",
          { class: "plan-choices" },
          h("legend", {}, "Compare routes"),
          plans.map((plan, index) =>
            h(
              "label",
              {},
              h("input", {
                type: "radio",
                name: "explorer-route-choice",
                checked: index === 0,
                onchange: () => this.showSheet(sheet, plan, place, plans),
              }),
              `${plan.title} · ${plan.metrics}`,
            ),
          ),
        ),
      );
    }
    this.result.append(sheet);
    this.showSheet(sheet, plans[0], place, plans);
  }

  showSheet(sheet, plan, place, plans) {
    const message = h("div", { role: "status", class: "muted" });
    const copy = async () => {
      const text = [this.label, `Destination: ${place.name}`, `${plan.title} · ${plan.metrics}`, ...plan.steps].join(
        "\n",
      );
      if (await copyText(text)) message.textContent = "Directions copied.";
      else {
        if (!message.isConnected) return;
        const field = h("textarea", { readonly: true, "aria-label": "Directions to copy" }, text);
        message.replaceChildren("Select and copy these directions.", field);
        field.select();
      }
    };
    sheet.replaceChildren(
      h("h4", {}, `${plan.title} directions`),
      routeMap(this.map, plan, plans),
      h("p", {}, plan.metrics),
      plan.comparison && h("p", { class: "plan-comparison" }, plan.comparison),
      h(
        "ol",
        {},
        plan.steps.map((s) => h("li", {}, s)),
      ),
      h(
        "div",
        { class: "plan-actions" },
        h(
          "button",
          { class: "toggle", onclick: () => this.drive(plan.data, plan.end, place.name) },
          "Drive this route",
        ),
        h("button", { class: "chip-button", onclick: copy }, "Copy directions"),
      ),
      message,
    );
  }
}
