import { listen } from "fullstatic/client";
import { terminal } from "fullstatic/terminal";
import { editor } from "./editor.js";

const $ = (id) => document.getElementById(id);
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const text = async (path) => (await fetch(path)).text();
const json = async (path, init) => (await fetch(path, init)).json();
const agent = new URLSearchParams(location.search).get("run");
const isPicture = (output) => /^\s*<svg/.test(output);
const url = (svg) => URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));

// ── The code: it runs whenever you stop typing for a moment, once at a time ──
let pause, running, view, live = false;
const code = editor({
  changed() {
    clearTimeout(pause);
    pause = setTimeout(run, 180);
  },
});
async function run() {
  if (running) return;
  running = code.text;
  try { await json("/api/run", { method: "POST", body: running }); } finally {
    const again = running !== code.text;
    running = undefined;
    if (again) void run();
  }
}
$("change").onclick = async ({ currentTarget: b }) => {
  b.disabled = true;
  try { await json("/api/change", { method: "POST" }); } finally { b.disabled = false; }
};

// ── The output ──
const say = (words) => { $("status").textContent = words; };
function show({ picture, error, ms, next }) {
  live = true;
  $("change").disabled = false;
  $("change").textContent = `Make it ${next}`;
  document.body.classList.toggle("broken", !!error);
  // Compilers write: mountains.c:12: error: what is wrong
  const [, line, what] = /^\w+\.c:(\d+): (?:error: )?(.*)/m.exec(error) ?? [];
  code.wrong = Number(line ?? 0);
  say(error ? line ? `Line ${line}: ${what}` : error.split("\n")[0] : `Compiled and ran in ${ms} ms`);
  if (error) return;
  const drawn = isPicture(picture);
  $("picture").hidden = !drawn;
  $("print").hidden = drawn;
  if (drawn) {
    URL.revokeObjectURL($("picture").src);
    $("picture").src = url(picture);
  } else $("print").textContent = picture;
}
/** The versions that worked, as small pictures. A click brings one back. */
async function list() {
  const versions = await json("/api/versions");
  for (const { src } of $("versions").querySelectorAll("img")) URL.revokeObjectURL(src);
  $("versions").replaceChildren(...versions.map(({ id, picture }, i) => {
    const b = Object.assign(document.createElement("button"), { ariaLabel: i ? `Version ${id}` : `Version ${id}, the current one`, ariaCurrent: String(!i) });
    b.append(isPicture(picture) ? Object.assign(new Image(), { src: url(picture), alt: "" }) : picture.slice(0, 200));
    b.onclick = async () => {
      code.text = await text(`/api/versions/${id}`);
      void run();
    };
    const li = document.createElement("li");
    li.append(b);
    return li;
  }));
}

// ── What the server tells ──
listen("/api/events", {
  start(run) {
    // Somebody else changed it: the button, vim or an agent.
    if (running === undefined) code.text = run.code;
  },
  run(run) {
    show(run);
    if (!run.error) void list();
  },
  gone() {
    say("The machine is gone");
    document.body.classList.add("broken");
  },
  back(run) {
    show(run);
    say(`A new machine took over in ${Math.round(run.ms)} ms. The code was in the database.`);
    const typing = $("shell").contains(document.activeElement);
    open();
    if (typing) view?.focus();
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
addEventListener("resize", () => live && !view && open());

/** How much of Linux has arrived, on a first visit */
async function progress() {
  while (!live) {
    const { linux: { received, download } = {} } = await json("/__fullstatic/status").catch(() => ({}));
    if (!live && received < download) say(`Getting Linux: ${Math.floor(received / download * 100)}%`);
    await wait(150);
  }
}

// ── Start: the code of an earlier visit is still here. ──
if (agent) document.body.classList.add("agent");
turn(agent ? "terminal" : "code");
code.text = await text("/api/code") || await text("/mountains.c");
void list();
void progress();
await run();
if (!view) open();
if (agent === "claude" || agent === "opencode") {
  await wait(900);
  view.type(`${agent}\r`);
  view.focus();
}
