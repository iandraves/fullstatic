import { inBrowser, listen, restartServer } from "fullstatic/client";
import { choices, columnKinds, draw, recall, store } from "./chart.js";
import { count, numberFormat, plural } from "./format.js";
import { look, pieces } from "./sql.js";

const $ = (id) => document.getElementById(id);
const nameBox = $("name"), sqlBox = $("sql"), answerBox = $("answer");
const MAX_BYTES = 100 * 1024 * 1024;

let state = { tables: [], saved: [], recent: [], last: null };
let open = { id: null, name: "", sql: "" }; // the query on the page, as it was when it was opened, saved or run
let used = null;                            // the query in the lists that gave the answer
let answer = null, chart = null;            // chart: { kind, x, y }, the positions of the columns
let turn = 0;                               // counts the runs, so that a late answer is not shown

// --- The server

async function api(method, path, body, headers) {
  const json = body !== undefined && !(body instanceof Blob);
  const response = await fetch(`/api/${path}`, { method, headers, body: json ? JSON.stringify(body) : body });
  if (response.ok) return response;
  const text = await response.text();
  let message = text;
  try {
    message = JSON.parse(text).error ?? text;
  } catch {}
  throw new Error(message || `The app answered with ${response.status}.`);
}
const json = async (...request) => (await api(...request)).json();

let first = true, asked = 0, applied = 0;
async function refresh() {
  const mine = ++asked, next = await json("GET", "state");
  if (mine < applied) return; // a later one was faster
  applied = mine;
  const before = state;
  state = next;
  const same = (key) => JSON.stringify(before[key]) === JSON.stringify(next[key]);
  if (first || !same("saved")) list($("saved"), next.saved, savedItem, "Give a query a name, and it stays here.");
  if (first || !same("recent")) list($("recent"), next.recent, recentItem);
  if (first || !same("tables")) list($("tables"), next.tables, tableItem, "None yet.");
  first = false;
  $("recent-section").hidden = !next.recent.length;
  arrange();
  mark();
}

/** Without a table there is nothing to ask. A query that is open stays, to be read and saved. */
function arrange() {
  const tables = state.tables.length > 0;
  $("empty").hidden = tables;
  answerBox.hidden = $("new").hidden = !tables;
  $("query").hidden = !tables && !sqlBox.value;
}

// --- The lists

function element(name, properties = {}, ...children) {
  const { data, ...rest } = properties;
  const el = Object.assign(document.createElement(name), rest);
  if (data) Object.assign(el.dataset, data);
  el.append(...children);
  return el;
}

/** Draws a list again, and leaves the keyboard where it was. */
function list(box, items, item, none = "") {
  const focus = box.contains(document.activeElement) ? document.activeElement.dataset.key : undefined;
  box.replaceChildren(...items.map(item));
  if (!items.length) box.append(element(box.localName === "ul" ? "li" : "p", { className: "none" }, none));
  if (focus) [...box.querySelectorAll("[data-key]")].find((el) => el.dataset.key === focus)?.focus();
}

const oneLine = (sql) => sql.replace(/\s+/g, " ");

function queryItem(query, title, content) {
  const go = element("button", { type: "button", className: "go", title: query.sql, data: { key: `q${query.id}`, id: query.id } }, content);
  go.onclick = () => openQuery(query);
  const remove = element("button", { type: "button", className: "remove", title: "Delete", data: { key: `d${query.id}` } }, "×");
  remove.setAttribute("aria-label", `Delete ${title}`);
  remove.onclick = () => deleteQuery(query, title);
  return element("li", {}, go, remove);
}
const savedItem = (query) => queryItem(query, `“${query.name}”`, query.name);
const recentItem = (query) => queryItem(query, "this recent query", element("code", {}, oneLine(query.sql)));

/** The spread of a column's values, as small bars. */
function picture(bars = []) {
  const box = element("i", { className: "shape", ariaHidden: "true" });
  for (const height of bars) {
    const bar = element("i");
    bar.style.height = `${Math.max(height ? 12 : 0, height * 100)}%`;
    box.append(bar);
  }
  return box;
}

const closed = new Map(); // tables that were opened or closed by hand
function tableItem(table, position) {
  const columns = table.columns.map((c) => {
    const named = c.label === c.name ? "" : `“${c.label}” in the file. `;
    const show = element("button", { type: "button", draggable: true, title: `${named}Click to see what is in it, or drag it into the query.`, data: { key: `c${table.name}.${c.name}` } },
      element("code", {}, c.name), picture(c.shape?.bars), element("span", {}, c.type));
    show.onclick = () => openQuery({ id: null, name: null, ...look(table.name, c) });
    show.ondragstart = (e) => e.dataTransfer.setData("text/plain", c.quoted ? `"${c.name}"` : c.name);
    return element("li", {}, show);
  });
  const show = element("button", { type: "button", data: { key: `s${table.name}` } }, "Show rows");
  show.onclick = () => showTable(table.name);
  const remove = element("button", { type: "button", data: { key: `r${table.name}` } }, "Remove");
  remove.onclick = () => removeTable(table);
  const details = element("details", { open: !(closed.get(table.name) ?? position > 0) },
    element("summary", { title: table.file, data: { key: `t${table.name}` } }, element("code", {}, table.name), element("span", {}, plural(table.rows, "row"))),
    table.example && element("p", { className: "note" }, "An example, with made-up payments. Drop your own file on this page."),
    element("ul", { className: "columns" }, ...columns),
    ...table.notes.map((note) => element("p", { className: "note" }, note)),
    element("p", { className: "actions" }, show, remove));
  details.firstChild.addEventListener("click", () => closed.set(table.name, details.open)); // before it changes
  return details;
}

/** Shows which query is open, and what saving would do. */
function mark() {
  const id = String(used?.id ?? open.id ?? "");
  for (const go of document.querySelectorAll(".go")) {
    if (go.dataset.id === id) go.setAttribute("aria-current", "true");
    else go.removeAttribute("aria-current");
  }
  const saved = state.saved.find((q) => q.id === open.id), name = nameBox.value.trim(), text = sqlBox.value.trim();
  const save = $("save");
  const other = saved && name && name !== saved.name;
  save.textContent = other ? "Save as new" : saved && saved.sql === text ? "Saved" : saved ? "Save changes" : "Save";
  save.disabled = !text || (!!saved && !other && saved.sql === text);
}

/** Colours the query. The coloured text lies under the box, and makes it as high as the query. */
function paint() {
  $("paint").replaceChildren(...pieces(sqlBox.value).map(([kind, text]) => (kind ? element("span", { className: kind }, text) : text)), "\n");
}

// --- Queries

/** What was typed and never run is kept among the recent queries, before something else takes its place. */
async function keepDraft() {
  const text = sqlBox.value.trim();
  if (text && text !== open.sql && ![...state.saved, ...state.recent].some((q) => q.sql === text)) await api("POST", "queries", { sql: text });
}

function fill(query) {
  open = { id: query.name ? query.id : null, name: query.name ?? "", sql: query.sql };
  nameBox.value = open.name || query.title || "";
  sqlBox.value = open.sql;
  fail("");
  arrange();
  paint();
}

async function openQuery(query) {
  closeMenu();
  await keepDraft().catch(report);
  fill(query);
  await run(query);
}

async function run(query) {
  const text = sqlBox.value.trim();
  if (!text) return fail("Write a query first.");
  const mine = ++turn;
  fail("");
  $("run").disabled = true;
  let failed = false;
  const slow = setTimeout(() => {
    answerBox.classList.add("stale");
    $("status").textContent = "Running";
    $("stop").hidden = !inBrowser; // on a server, one person must not stop it for everybody
  }, 400);
  try {
    const { query: row, ...result } = await json("POST", "ask", { sql: text, id: query?.id ?? open.id });
    if (mine !== turn) return;
    used = row;
    answer = { ...result, sql: text };
    if (open.id === null) open.sql = text;
    chart = recall(answer, row.chart ?? query?.chart);
    show();
    refresh().catch(report);
  } catch (e) {
    if (mine !== turn) return;
    failed = true;
    $("status").textContent = answer ? "The rows below are from the query before." : "";
    fail(e.message);
  } finally {
    clearTimeout(slow);
    if (mine === turn) idle(failed);
  }
}

/** The answer on the page stays dimmed as long as it is not the answer to this query. */
function idle(stale) {
  $("run").disabled = false;
  $("stop").hidden = true;
  answerBox.classList.toggle("stale", stale);
  mark();
}

async function stop() {
  turn++;
  $("status").textContent = "Stopping";
  await restartServer();
  idle(true);
  $("status").textContent = answer ? "Stopped. The rows below are from the query before." : "Stopped.";
}

async function save() {
  const name = nameBox.value.trim();
  if (!name) {
    nameBox.focus();
    return say("Write a name above the query, then save it.");
  }
  try {
    const text = sqlBox.value.trim();
    const shown = answer?.sql === text && chart ? store(answer, chart) : (state.saved.find((q) => q.id === open.id)?.chart ?? null);
    const query = await json("POST", "queries", { id: open.id, name, sql: text, chart: shown });
    open = { id: query.id, name: query.name, sql: query.sql };
    if (answer?.sql === text) used = query;
    nameBox.value = query.name;
    await refresh();
    say(`Saved “${query.name}”.`);
  } catch (e) {
    say(e.message);
  }
}

async function deleteQuery(query, title) {
  try {
    const gone = await json("DELETE", `queries/${query.id}`);
    if (open.id === gone.id) open.id = null;
    if (used?.id === gone.id) used = null;
    await refresh();
    say(`Deleted ${title}.`, "Undo", async () => {
      await api("POST", "queries", gone);
      await refresh();
    });
  } catch (e) {
    say(e.message);
  }
}

// --- The answer

const rest = () => element("td", { className: "rest" });
const fail = (message) => ($("error").textContent = message);

function show() {
  const { columns, rows, total, more, ms } = answer;
  const shown = rows.length < total ? `First ${count(rows.length)} of ${more ? "more than " : ""}${plural(total, "row")}` : plural(total, "row");
  const formats = columnKinds(answer).map((kind, i) => (kind === "number" ? numberFormat(rows.map((r) => r[i])) : null));
  const rounded = formats.some((f) => f?.rounded) ? ", rounded to 6 decimals" : "";
  $("status").textContent = `${shown}${rounded}, ${ms < 1 ? "under 1" : count(Math.round(ms))} ms`;
  $("download").hidden = !rows.length;

  const head = element("tr", {}, ...columns.map((c, i) => element("th", { scope: "col", className: formats[i] ? "number" : "" }, c)), rest());
  const body = rows.map((r) => element("tr", {}, ...r.map((v, i) => {
    if (v === null) return element("td", { className: formats[i] ? "number null" : "null" }, "null");
    const text = String(v);
    return element("td", { className: formats[i] ? "number" : "", title: formats[i]?.rounded || text.length > 40 ? text : "" }, formats[i] ? formats[i](v) : text);
  }), rest()));
  $("rows").replaceChildren(element("thead", {}, head), element("tbody", {}, ...body));
  if (!rows.length) $("rows").append(element("caption", {}, "No rows."));

  showChart();
  answerBox.scrollTo(0, 0);
}

function showChart() {
  $("chart").hidden = !chart;
  // A narrow table stands beside its chart, where there is room.
  answerBox.classList.toggle("beside", !!chart && chart.kind !== "none" && answer.columns.length <= 3);
  if (!chart) return;
  const options = choices(answer);
  const menu = (select, entries, value) => {
    select.replaceChildren(...entries.map(([v, text]) => element("option", { value: v, selected: v === value }, text)));
  };
  menu($("y"), options.y, chart.y);
  menu($("x"), options.x, chart.x);
  $("kind").value = chart.kind;
  document.querySelector(".of").hidden = chart.kind === "none";
  redraw();
}

let drawnAt = "";
const size = () => `${$("plot").clientWidth} ${$("plot").clientHeight}`;
function redraw() {
  $("chart-note").textContent = draw($("plot"), answer, chart, (value, place = "") => {
    $("readout").replaceChildren(...(value ? [element("b", {}, value), ` ${place}`] : []));
  });
  drawnAt = size();
}

for (const id of ["kind", "x", "y"]) $(id).onchange = async () => {
  chart = { kind: $("kind").value, x: Number($("x").value), y: Number($("y").value) };
  showChart();
  if (!used) return;
  // The query keeps its chart. A saved one keeps it too when it was changed on the way, and is saved again.
  await api("PATCH", `queries/${used.id}`, { chart: store(answer, chart) }).then(refresh).catch(report);
};
new ResizeObserver(() => {
  if (chart && answer && size() !== drawnAt) redraw();
}).observe($("plot"));

$("download").onclick = async () => {
  try {
    const blob = await (await api("POST", "download", { sql: answer.sql })).blob();
    const link = element("a", { href: URL.createObjectURL(blob), download: `${nameBox.value.trim().replace(/[\\/:*?"<>|]+/g, "-") || "rows"}.csv` });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  } catch (e) {
    say(e.message);
  }
};

// --- Files and tables

async function showTable(name) {
  await openQuery({ id: null, name: null, sql: `select *\nfrom ${name}` });
}

async function load(chosen) {
  const loaded = [], problems = [];
  for (const file of chosen) {
    say(`Reading ${file.name}`, undefined, undefined, true);
    try {
      if (file.size > MAX_BYTES) throw new Error("This file is larger than 100 MB, which is more than a browser tab can hold.");
      loaded.push(await json("POST", "tables", file, { "x-file-name": encodeURIComponent(file.name) }));
    } catch (e) {
      problems.push(`${file.name}: ${e.name === "NotReadableError" || e.name === "TypeError" ? "The file could not be read." : e.message}`);
    }
  }
  await refresh();
  const said = loaded.map((t) => `${t.file} is the table ${t.name} now, with ${plural(t.rows, "row")}${t.replaced === undefined ? "" : `. Before, it had ${count(t.replaced)}`}.`);
  say([...problems, ...said].join(" "), undefined, undefined, problems.length > 0);
  const last = loaded.at(-1);
  if (!last) return;
  // A new version of a file that is being questioned: ask the same question again.
  const again = last.replaced !== undefined && sqlBox.value.toLowerCase().includes(last.name.toLowerCase());
  if (again) await run();
  else await showTable(last.name);
}

function removeTable(table) {
  const dialog = $("remove");
  $("remove-title").textContent = `Remove ${table.name}?`;
  dialog.querySelector("p").textContent = table.example
    ? "The example goes away, with the queries that came with it."
    : `Its ${plural(table.rows, "row")} are deleted here. ${table.file} on your computer stays as it is, and so do your queries.`;
  dialog.returnValue = "no";
  dialog.onclose = async () => {
    if (dialog.returnValue !== "yes") return;
    try {
      await api("DELETE", `tables/${encodeURIComponent(table.name)}`);
      await refresh();
      if (state.tables.length) say(`Removed ${table.name}.`);
      else clear();
    } catch (e) {
      say(e.message);
    }
  };
  dialog.showModal();
}

/** An empty query, without an answer. */
function clear() {
  turn++;
  answer = chart = used = null;
  fill({ id: null, name: null, sql: "" });
  $("rows").replaceChildren();
  $("chart").hidden = $("download").hidden = true;
  $("status").textContent = "";
  idle(false);
}

// --- Messages

let quiet;
/** Says something at the bottom of the page. It goes away by itself, unless it has to `stay`. */
function say(text, action, onAction, stay = false) {
  const box = $("message"), [words, button] = box.children;
  clearTimeout(quiet);
  words.textContent = text;
  button.hidden = !action && !stay;
  button.textContent = action ?? "Close";
  button.onclick = () => {
    box.hidden = true;
    onAction?.().catch(report);
  };
  box.hidden = !text;
  if (!stay) quiet = setTimeout(() => (box.hidden = true), action ? 12_000 : 7_000);
}
const report = (e) => say(e.message);

// --- What people do

const mac = /Mac|iPhone|iPad/.test(navigator.platform);
$("keys").textContent = mac ? "⌘ ↵" : "Ctrl ↵";
$("run").onclick = () => run();
$("stop").onclick = () => stop().catch(report);
$("query").onsubmit = (e) => {
  e.preventDefault();
  save();
};
addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || $("run").disabled || $("query").hidden || $("remove").open) return;
  e.preventDefault();
  run();
});
sqlBox.oninput = () => {
  paint();
  mark();
};
nameBox.oninput = mark;
$("new").onclick = async () => {
  closeMenu();
  await keepDraft().then(refresh).catch(report);
  clear();
  sqlBox.focus();
};
$("example").onclick = async () => {
  try {
    await api("POST", "example");
    await refresh();
    await openQuery(state.saved.find((q) => q.id === state.last) ?? state.saved[0]);
  } catch (e) {
    say(e.message);
  }
};

const closeMenu = () => {
  $("rail").classList.remove("open");
  $("menu").setAttribute("aria-expanded", "false");
};
$("menu").onclick = () => $("menu").setAttribute("aria-expanded", String($("rail").classList.toggle("open")));

$("choose").onclick = () => $("file").click();
$("file").onchange = async () => {
  const chosen = [...$("file").files];
  $("file").value = "";
  closeMenu();
  await load(chosen).catch(report);
};

const hasFiles = (e) => e.dataTransfer?.types.includes("Files");
const dropping = (yes) => $("drop").classList.toggle("on", yes);
addEventListener("dragover", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = "copy";
  dropping(true);
});
addEventListener("dragleave", (e) => {
  if (!e.relatedTarget) dropping(false);
});
addEventListener("drop", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dropping(false);
  load([...e.dataTransfer.files]).catch(report);
});

// --- Start

async function privacy() {
  if (!inBrowser) {
    $("privacy").textContent = "This copy of the app runs on a server. The files that you open are sent to it, and everyone who uses it sees them.";
    return;
  }
  $("privacy").textContent = "Files and queries stay in this browser, on this computer. Nothing is sent anywhere.";
  const { persistent } = await (await fetch("/__fullstatic/status")).json();
  if (persistent === false) $("privacy").textContent += " This window forgets them when it closes.";
}

try {
  await refresh();
  const last = [...state.saved, ...state.recent].find((q) => q.id === state.last);
  if (last && state.tables.length) {
    fill(last);
    await run(last);
  }
  listen("/api/events", { change: () => refresh().catch(report) });
  await privacy();
} catch (e) {
  report(e);
}
