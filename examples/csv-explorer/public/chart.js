// A simple chart of an answer: bars, a line or points. One measure, one colour.
import { count, numberFormat, plural } from "./format.js";

const MAX_BARS = 20;
const ROW = -1; // stands for the row's number, when there is no other column to compare by

// --- What fits the answer

const DATE = /^\d{4}(-\d{2}(-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?)?)?$/;

/** "number", "date", "text", or "empty" for each column. */
export function columnKinds({ columns, rows }) {
  return columns.map((_, i) => {
    let kind = "empty";
    for (const row of rows) {
      const v = row[i];
      if (v === null) continue;
      const is = typeof v === "number" ? "number" : DATE.test(v) && !Number.isNaN(time(v)) ? "date" : "text";
      if (kind === "empty") kind = is;
      else if (kind !== is) return "text";
    }
    return kind;
  });
}

/** The chart that suits an answer: { kind, x, y } with the positions of the columns, or null when there is none. */
export function suggest(answer) {
  const kinds = columnKinds(answer), { columns, rows } = answer;
  const numbers = kinds.flatMap((k, i) => (k === "number" ? [i] : []));
  if (!numbers.length || rows.length < 2) return null;

  let x = kinds.indexOf("date");
  if (x < 0) x = kinds.indexOf("text");
  if (x < 0) x = numbers.length > 1 ? numbers[0] : ROW;
  const measures = numbers.filter((i) => i !== x);
  // A column that only counts or names the rows is not what someone wants to see.
  const names = (i) => /(^|_)(id|nr|no|year|month|day)$/i.test(columns[i]) || rows.every((r, n) => n === 0 || r[i] === rows[n - 1][i] + 1);
  const y = measures.find((i) => !names(i)) ?? measures[0];
  return { kind: suggestKind(answer, x, kinds[x]), x, y };
}

function suggestKind({ rows }, x, kind) {
  if (x === ROW) return rows.length > MAX_BARS ? "line" : "bars";
  if (kind === "text" || kind === "empty") return "bars";
  const seen = new Set(rows.map((r) => r[x]));
  return seen.size === rows.length ? "line" : "points";
}

/** A chart that was chosen before, if the answer still has its columns. */
export function recall(answer, chart) {
  const suggested = suggest(answer);
  if (!chart || !suggested) return suggested;
  const kinds = columnKinds(answer);
  const x = chart.x === null ? ROW : answer.columns.indexOf(chart.x), y = answer.columns.indexOf(chart.y);
  const fits = ["bars", "line", "points", "none"].includes(chart.kind) && (x >= 0 || chart.x === null) && kinds[y] === "number";
  return fits ? { kind: chart.kind, x, y } : suggested;
}

/** The same with the names of the columns, to be saved. */
export const store = ({ columns }, { kind, x, y }) => ({ kind, x: x === ROW ? null : columns[x], y: columns[y] });

/** The choices for the two menus: [value, label]. */
export function choices(answer) {
  const kinds = columnKinds(answer);
  const all = answer.columns.map((name, i) => [i, name]);
  return { y: all.filter(([i]) => kinds[i] === "number"), x: [...all, [ROW, "row number"]] };
}

// --- Scales

/** Milliseconds since 1970, in UTC, so that a day is a day everywhere. */
export function time(text) {
  const [, day, clock = "", zone = ""] = /^(\d{4}(?:-\d{2}){0,2})(?:[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[+-]\d{2}:?\d{2})?)?$/.exec(text) ?? [];
  return day ? Date.parse(clock ? `${day}T${clock}${zone.replace(/^(...)(\d\d)$/, "$1:$2") || "Z"}` : day) : NaN;
}

/** Round numbers that span min to max: about `n` of them. */
export function numberTicks(min, max, n, whole = false) {
  if (min === max) [min, max] = min === 0 ? [0, 1] : [Math.min(0, min), Math.max(0, max)];
  const rough = (max - min) / n, power = 10 ** Math.floor(Math.log10(rough));
  let step = power * [1, 2, 5, 10].find((m) => m * power >= rough * 0.999);
  if (whole) step = Math.max(1, step); // there is no half of a counted thing
  const from = Math.floor(min / step + 1e-9), to = Math.ceil(max / step - 1e-9);
  const ticks = [];
  for (let i = from; i <= to; i++) ticks.push(Number((i * step).toPrecision(12)));
  return ticks;
}

const DAY = 86_400_000;
const STEPS = [
  ...[1, 5, 15, 30].map((n) => [n * 60_000, "clock"]),
  ...[1, 3, 6, 12].map((n) => [n * 3_600_000, "clock"]),
  ...[1, 2, 7, 14].map((n) => [n * DAY, "day"]),
  ...[1, 3, 6].map((n) => [n * 30.4 * DAY, "month", n]),
  ...[1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].map((n) => [n * 365.25 * DAY, "month", n * 12]),
];

/** Dates that divide min to max evenly: at most about `n`, as { at, label }. */
export function timeTicks(min, max, n) {
  const [size, unit, months] = STEPS.find(([ms]) => (max - min) / ms <= n) ?? STEPS.at(-1);
  const ticks = [], label = (at) => {
    const iso = new Date(at).toISOString();
    if (unit === "clock") return max - min > DAY ? iso.slice(5, 16).replace("T", " ") : iso.slice(11, 16);
    return iso.slice(0, unit === "day" ? 10 : months % 12 ? 7 : 4);
  };
  if (unit === "month") {
    const start = new Date(min), first = Math.floor((start.getUTCFullYear() * 12 + start.getUTCMonth()) / months) * months;
    for (let m = first; ; m += months) {
      const at = new Date(0).setUTCFullYear(Math.floor(m / 12), m % 12, 1);
      if (at > max) break;
      if (at >= min) ticks.push({ at, label: label(at) });
    }
  } else for (let at = Math.ceil(min / size) * size; at <= max; at += size) ticks.push({ at, label: label(at) });
  return ticks;
}

const axisNumber = (ticks) => {
  const step = Math.abs(ticks[1] - ticks[0]), top = Math.max(...ticks.map(Math.abs));
  if (top >= 1e6 || step < 1e-4) return (v) => v.toLocaleString("en-US", { notation: "compact", maximumSignificantDigits: 4 });
  const digits = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
  return (v) => v.toFixed(digits);
};

// --- Drawing. Everything from a file is text, never HTML.

const SVG = "http://www.w3.org/2000/svg";
function svg(name, attributes = {}, text) {
  const el = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attributes)) el.setAttribute(k, v);
  if (text !== undefined) el.textContent = text;
  return el;
}
function html(name, className, text) {
  const el = document.createElement(name);
  el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

const leftOut = (n) => `Not drawn: ${plural(n, "row")}`;
const short = (text) => (text.length > 9 ? `${text.slice(0, 8)}…` : text);
const label = (v) => (v === null ? "null" : v === "" ? "(empty)" : String(v));

/** Draws into `plot`. Gives the notes that belong under the chart. `readout(text)` shows the point under the pointer. */
export function draw(plot, answer, { kind, x, y }, readout) {
  plot.replaceChildren();
  readout("");
  if (kind === "none") return "";
  const all = answer.rows.map((r, i) => ({ x: x === ROW ? i + 1 : r[x], y: r[y] }));
  const points = all.filter((p) => typeof p.y === "number");
  const notes = [];
  if (answer.total > answer.rows.length) notes.push(`Drawn from the first ${count(answer.rows.length)} rows.`);
  if (points.length < all.length) notes.push(`${leftOut(all.length - points.length)} without a number.`);
  const values = numberFormat(points.map((p) => p.y));

  if (kind === "bars") {
    if (points.length > MAX_BARS) notes.push(`The first ${MAX_BARS} of ${count(points.length)} bars.`);
    drawBars(plot, points.slice(0, MAX_BARS), values);
  } else {
    const undated = drawPlane(plot, all, points, kind, x === ROW ? "number" : columnKinds(answer)[x], values, readout);
    if (undated) notes.push(`${leftOut(undated)} without a ${columnKinds(answer)[x]}.`);
  }
  return notes.join(" ");
}

function drawBars(plot, points, format) {
  const low = Math.min(0, ...points.map((p) => p.y)), high = Math.max(0, ...points.map((p) => p.y));
  const span = high - low || 1, zero = (-low / span) * 100;
  const texts = points.map((p) => format(p.y));
  const room = `${Math.max(...texts.map((t) => t.length)) + 1.5}ch`;
  const list = html("div", "bars");
  list.setAttribute("role", "list");
  list.style.setProperty("--after", high > 0 || low === 0 ? room : "0px");
  list.style.setProperty("--before", low < 0 ? room : "0px");
  points.forEach((p, i) => {
    const row = html("div", "bar"), track = html("span", "track"), mark = html("i", ""), value = html("b", p.y < 0 ? "minus" : "", texts[i]);
    row.setAttribute("role", "listitem");
    const name = html("span", "label", label(p.x));
    name.title = label(p.x);
    const width = (Math.abs(p.y) / span) * 100, left = p.y < 0 ? zero - width : zero;
    mark.style.left = `${left}%`;
    mark.style.width = `${width}%`;
    if (p.y < 0) value.style.right = `${100 - left}%`;
    else value.style.left = `${left + width}%`;
    track.append(mark, value);
    row.append(name, track);
    list.append(row);
  });
  plot.append(list);
}

function drawPlane(plot, all, points, kind, xKind, format, readout) {
  // Where each point stands from left to right. Text stands in the order of the rows.
  const place = xKind === "date" ? (p) => (p.x === null ? NaN : time(p.x)) : xKind === "number" ? (p) => p.x ?? NaN : (p) => all.indexOf(p);
  const marks = points.map((p) => ({ ...p, at: place(p) })).filter((p) => Number.isFinite(p.at));
  const lost = points.length - marks.length;
  if (!marks.length) return lost;
  marks.sort((a, b) => a.at - b.at);

  const width = Math.max(240, plot.clientWidth), height = Math.max(220, plot.clientHeight || 260);
  let low = Math.min(...marks.map((p) => p.y)), high = Math.max(...marks.map((p) => p.y));
  // Start at zero, unless that would press the line flat.
  if (low > 0 && low < high * 0.75) low = 0;
  if (high < 0 && high > low * 0.75) high = 0;
  const ys = numberTicks(low, high, Math.max(4, Math.round(height / 72)), marks.every((p) => Number.isInteger(p.y))), yText = axisNumber(ys);
  const last = marks.at(-1), end = kind === "line" ? format(last.y) : "";
  const area = {
    left: Math.max(...ys.map((v) => yText(v).length)) * 7 + 14,
    right: width - (end ? end.length * 7.5 + 14 : 10),
    top: 10,
    bottom: height - 28,
  };
  const first = marks[0].at, range = last.at - first;
  const px = (at) => (range ? area.left + ((at - first) / range) * (area.right - area.left) : (area.left + area.right) / 2);
  const py = (v) => area.bottom - ((v - ys[0]) / (ys.at(-1) - ys[0])) * (area.bottom - area.top);

  const chart = svg("svg", { width, height, viewBox: `0 0 ${width} ${height}`, tabindex: 0, role: "group" });
  for (const v of ys) {
    chart.append(svg("line", { class: v === 0 ? "axis" : "grid", x1: area.left, x2: area.right, y1: py(v), y2: py(v) }));
    chart.append(svg("text", { x: area.left - 10, y: py(v) + 4, "text-anchor": "end" }, yText(v)));
  }

  // Labels under the axis, as many as fit beside each other.
  const fits = (size) => Math.max(1, Math.floor((area.right - area.left) / size)), fit = fits(62);
  let ticks;
  if (!range) ticks = [{ at: first, label: label(marks[0].x) }];
  else if (xKind === "date") {
    ticks = timeTicks(first, last.at, fit);
    if (ticks.some((t) => t.label.length > 8)) ticks = timeTicks(first, last.at, fits(84));
  }
  else if (xKind === "number") {
    const inside = numberTicks(first, last.at, Math.min(fit, 8), marks.every((p) => Number.isInteger(p.at))).filter((v) => v >= first && v <= last.at);
    ticks = inside.map((at) => ({ at, label: Math.abs(at) < 1e6 ? String(at) : axisNumber(inside)(at) }));
  } else {
    const every = Math.ceil(marks.length / fit);
    ticks = marks.filter((_, i) => i % every === 0).map((p) => ({ at: p.at, label: short(label(p.x)) }));
  }
  for (const t of ticks) {
    chart.append(svg("line", { class: "axis", x1: px(t.at), x2: px(t.at), y1: area.bottom, y2: area.bottom + 4 }));
    chart.append(svg("text", { x: px(t.at), y: area.bottom + 19, "text-anchor": "middle" }, t.label));
  }

  if (kind === "line") {
    // A row without a number is a gap in the line.
    const gaps = all.filter((p) => typeof p.y !== "number").map(place).filter(Number.isFinite).sort((a, b) => a - b);
    const starts = marks.map((p, i) => i === 0 || gaps.some((g) => g > marks[i - 1].at && g < p.at));
    // From zero up, the area under the line means something.
    if (ys[0] === 0) {
      const runs = [];
      marks.forEach((p, i) => (starts[i] ? runs.push([p]) : runs.at(-1).push(p)));
      const d = runs.map((run) => `M${px(run[0].at).toFixed(1)} ${area.bottom}${run.map((p) => `L${px(p.at).toFixed(1)} ${py(p.y).toFixed(1)}`).join("")}L${px(run.at(-1).at).toFixed(1)} ${area.bottom}Z`);
      chart.append(svg("path", { class: "area", d: d.join("") }));
    }
    chart.append(svg("path", { class: "line", d: marks.map((p, i) => `${starts[i] ? "M" : "L"}${px(p.at).toFixed(1)} ${py(p.y).toFixed(1)}`).join("") }));
    // Dots while there is room for them. A value between two gaps has no line, so it always has one.
    marks.forEach((p, i) => {
      if (marks.length <= 60 || (starts[i] && (starts[i + 1] ?? true))) chart.append(svg("circle", { class: "dot", cx: px(p.at), cy: py(p.y), r: 2.5 }));
    });
    chart.append(svg("text", { class: "end", x: px(last.at) + 9, y: py(last.y) + 4 }, end));
  } else {
    for (const p of marks) chart.append(svg("circle", { class: "point", cx: px(p.at), cy: py(p.y), r: 3.5 }));
  }

  // The point under the pointer, or the one that the arrow keys reached.
  const guide = svg("line", { class: "guide", y1: area.top, y2: area.bottom }), here = svg("circle", { class: "here", r: 5 });
  const cursor = svg("g", { visibility: "hidden" });
  cursor.append(...(kind === "line" ? [guide, here] : [here]));
  chart.append(cursor);
  let current = -1;
  const show = (i) => {
    current = i;
    const p = marks[i];
    cursor.setAttribute("visibility", p ? "visible" : "hidden");
    if (!p) return readout("");
    guide.setAttribute("x1", px(p.at));
    guide.setAttribute("x2", px(p.at));
    here.setAttribute("cx", px(p.at));
    here.setAttribute("cy", py(p.y));
    readout(format(p.y), xKind === "number" ? String(p.x) : label(p.x));
  };
  chart.addEventListener("pointermove", (e) => {
    const box = chart.getBoundingClientRect(), mx = e.clientX - box.left, my = e.clientY - box.top;
    let nearest = -1, distance = kind === "line" ? Infinity : 24;
    marks.forEach((p, i) => {
      const d = kind === "line" ? Math.abs(px(p.at) - mx) : Math.hypot(px(p.at) - mx, py(p.y) - my);
      if (d < distance) [nearest, distance] = [i, d];
    });
    show(nearest);
  });
  chart.addEventListener("pointerleave", () => show(-1));
  chart.addEventListener("blur", () => show(-1));
  chart.addEventListener("keydown", (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    show(Math.min(marks.length - 1, Math.max(0, current + step)));
  });
  chart.setAttribute(
    "aria-label",
    `${kind === "line" ? "Line" : "Points"} from ${label(marks[0].x)} to ${label(last.x)}: ${plural(marks.length, "value")} between ${format(Math.min(...marks.map((p) => p.y)))} and ${format(Math.max(...marks.map((p) => p.y)))}. The arrow keys go from one to the next. The rows below have the same numbers.`,
  );
  plot.append(chart);
  return lost;
}
