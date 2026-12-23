import { listen } from "fullstatic/client";
import { terminal } from "fullstatic/terminal";
import { editor } from "./editor.js";
import { grid, numberAt } from "./grid.js";

const $ = (id) => document.getElementById(id);
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const many = (n) => n.toLocaleString("en");
const json = async (path, init) => (await fetch(path, init)).json();
const say = (title, detail = "") => {
  $("status").children[0].textContent = title;
  $("status").children[1].textContent = detail;
};
const agent = new URLSearchParams(location.search).get("run");
let runs = [], shown, saved = "", view;

// ── The result ──
const lights = grid($("grid"));
const title = ({ passed, failed, error }) =>
  !error ? `${many(passed)} tests pass`
  : !passed && !failed ? "It does not compile"
  : passed + failed < 3999 ? `The tests stopped after ${many(passed + failed)}`
  : `${many(failed)} of ${many(passed + failed)} tests fail`;
function show(run, sweep) {
  shown = run;
  say(title(run), run.error ? run.error.split("\n")[0] : `Compiled and tested in ${run.ms} ms`);
  lights.show(run.result, sweep);
  document.body.classList.toggle("broken", !!run.error);
  list();
}
function list() {
  const row = (r) => {
    const b = document.createElement("button"), message = document.createElement("b");
    message.textContent = r.message;
    b.innerHTML = `<i class="${r.passed && !r.failed ? "good" : ""}"></i><span>${r.hash}</span><span>${r.passed || r.failed ? `${many(r.passed)} pass` : "does not compile"}</span>`;
    b.children[0].after(message);
    b.ariaCurrent = String(r.id === shown?.id);
    b.onclick = async () => show(await json(`/api/runs/${r.id}`));
    const li = document.createElement("li");
    li.append(b);
    return li;
  };
  $("list").replaceChildren(...runs.map(row));
  const newest = runs[0];
  $("bug").textContent = newest && newest.failed + !newest.passed ? "Commit the fix" : "Commit a bug";
}
/** Asks for a commit, and lets nobody ask twice. */
async function working(button, ask) {
  button.disabled = true;
  try { await ask(); } finally { button.disabled = false; }
}
$("bug").onclick = () => working($("bug"), () => json("/api/bug", { method: "POST" }));
$("grid").onpointermove = ({ offsetX: x, offsetY: y }) => {
  const n = numberAt(x / $("grid").clientWidth, y / $("grid").clientHeight), state = shown?.result[n - 1];
  if (n && state) $("number").textContent = `${n} ${state === "." ? "passes" : "fails"}`;
};
$("grid").onpointerleave = () => { $("number").textContent = "One light for each test"; };

// ── The code ──
const enable = () => { $("commit").lastElementChild.disabled = code.text === saved; };
const code = editor({ changed: enable });
const load = (text) => {
  code.text = saved = text;
  enable();
};
$("commit").onsubmit = async (e) => {
  e.preventDefault();
  const button = $("commit").lastElementChild, body = JSON.stringify({ code: code.text, message: $("message").value.trim() || "Change roman.c" });
  await working(button, () => json("/api/commit", { method: "POST", body }));
  $("message").value = "";
  saved = code.text;
  enable();
};

// ── What the server tells ──
listen("/api/events", {
  start: ({ message }) => say("Testing", message),
  run(run) {
    runs = [run, ...runs];
    show(run);
  },
  code: load,
  gone() {
    say("The machine is gone");
    lights.show("x".repeat(3999));
  },
  async back({ ms }) {
    show(await json(`/api/runs/${runs[0].id}`));
    say("A new machine took over", `The repository was in the database. That took ${Math.round(ms)} ms.`);
    open();
  },
});

// ── The terminal ──
function open() {
  view?.close();
  if (!$("shell").offsetParent) return view = undefined;
  view = terminal($("shell"), "/api/terminal", {
    fontSize: 13,
    theme: { background: "#0a0a0b", foreground: "#f1f1f4", cursor: "#ffffff", cursorAccent: "#0a0a0b", selectionBackground: "#ffffff40" },
  });
}
$("tries").onclick = async ({ target }) => {
  const { type } = target.dataset;
  if (!type) return;
  // In a new terminal, whatever runs in the one before
  open();
  const mine = view;
  mine.focus();
  await wait(250);
  for (const letter of type) {
    if (view !== mine) return;
    mine.type(letter);
    await wait(25);
  }
  await wait(200);
  mine.type("\r");
};
const turn = (to) => {
  document.body.dataset.show = to;
  for (const b of $("show").children) b.ariaPressed = String(b.dataset.show === to);
  if (to === "terminal" && !view) open();
};
$("show").onclick = ({ target }) => target.dataset.show && turn(target.dataset.show);
addEventListener("resize", () => !view && open());

// ── Start: the results of earlier visits are in the database. Linux takes a moment longer. ──
runs = await json("/api/runs");
if (runs.length && !shown) show(await json(`/api/runs/${runs[0].id}`));
if (agent) document.body.classList.add("agent");
turn(agent ? "terminal" : "commits");
load(await (await fetch("/api/code")).text());
$("bug").disabled = false;
if (!view) open();
if (agent === "claude" || agent === "opencode") {
  // Something for the agent to fix
  if (!runs[0]?.error) await json("/api/bug", { method: "POST" });
  await wait(900);
  view.type(`${agent}\r`);
  view.focus();
}
