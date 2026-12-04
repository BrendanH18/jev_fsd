// The benchmark page's panels around the route table: the verdict strip, the score spread, the results
// by kind of route and the driver's earlier runs. Each takes its element and the run to show. Display
// only, computed from the results (bench/score-display.js).
import { h, usd } from "../common.js";
import { partMeans, routeKinds, scoreDistribution } from "./score-display.js";
import { sparkBar } from "./stats.js";

const pct = (x) => `${Math.round(x * 100)}%`;

// One square per route in suite order, coloured by its verdict; a click goes to the route's row.
export function renderStrip(box, { suite, results, current = null }, goTo) {
  const byId = new Map(results.map((result) => [result.id, result]));
  box.hidden = !suite.length;
  box.replaceChildren(
    ...suite.map(({ id }, index) => {
      const result = byId.get(id);
      const verdict = result ? (result.pass ? "passed" : "failed") : index === current ? "running" : "not driven";
      return h("button", {
        type: "button",
        class: `strip-route ${verdict.replace(" ", "-")}`,
        title: [`${id} ${verdict}`, result?.failures?.join(", ")].filter(Boolean).join(": "),
        "aria-label": `${id} ${verdict}`,
        onclick: () => goTo(id),
      });
    }),
  );
}

// The scores' spread over the run and the three driving measures that cost it most.
export function renderScoreDist(box, results) {
  const finished = results.filter((result) => !result.stopped);
  const { bar, quartiles, text } = scoreDistribution(finished);
  box.hidden = !quartiles;
  const habits = partMeans(finished).slice(0, 3);
  box.replaceChildren(
    ...(quartiles
      ? [
          h("span", {}, "Scores 0 to 100:"),
          h("span", { class: "spark", title: text, "aria-hidden": "true" }, bar),
          h("span", {}, `lowest ${quartiles.min} · median ${quartiles.median} · highest ${quartiles.max}`),
          h(
            "span",
            { title: "The measures behind comfort and margin with the lowest mean over the run (100% is best)" },
            `· weakest measures: ${habits.map((row) => `${row.label} ${pct(row.mean)}`).join(", ")}`,
          ),
        ]
      : []),
  );
}

// Passes and mean score by route length, signals, stop signs and left turns. A group's name finds its routes.
export function renderKinds(box, results, find) {
  const kinds = routeKinds(results);
  box.hidden = !kinds.length;
  if (!kinds.length) return;
  box
    .querySelector("tbody")
    ?.replaceChildren(
      ...kinds.map((row) =>
        h(
          "tr",
          {},
          h("td", {}, h("button", { type: "button", class: "table-sort", onclick: () => find(row.find) }, row.group)),
          h("td", {}, `${row.passed} of ${row.n}`),
          h("td", {}, `${pct(row.rate)} (${pct(row.low)} to ${pct(row.high)})`),
          h("td", {}, row.score ?? "–"),
        ),
      ),
    );
}

// "4 saved runs of rules under these conditions, oldest first: ▆█▆█ pass rate 75% to 100%". `runs` are
// the run list's entries, newest first; the line needs two to say anything.
export function earlierRunsText(runs, driver) {
  const rates = runs.map((run) => run.summary?.pass_rate).filter(Number.isFinite);
  if (rates.length < 2) return "";
  const low = Math.min(...rates);
  const high = Math.max(...rates);
  return `${rates.length} saved runs of ${driver} under these conditions, oldest first: ${sparkBar([...rates].reverse())} pass rate ${low === high ? pct(low) : `${pct(low)} to ${pct(high)}`}`;
}

// What `count` routes would cost with `driver`, from its newest saved run that recorded a cost, or ""
// when it has none. `runs` are the run list's entries, newest first.
export function costEstimateText(runs, driver, count) {
  const priced = runs.find(
    (run) => run.config?.brain === driver && run.summary?.cost_usd > 0 && run.summary.scenarios > 0,
  );
  if (!priced || !(count > 0)) return "";
  const each = priced.summary.cost_usd / priced.summary.scenarios;
  return `About ${usd(each * count)} for ${count} routes (${priced.name} cost ${usd(each)} a route).`;
}
