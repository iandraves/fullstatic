import { listen } from "fullstatic/client";
import { terminal } from "fullstatic/terminal";
import { editor } from "./editor.js";
import { lost, running, seen, stop, watch } from "./picture.js";

const $ = (id) => document.getElementById(id);
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const state = (text, bad = false) => {
  $("state").textContent = text;
  $("state").classList.toggle("bad", bad);
};
/** The name of this page, to tell its own changes from those of others. */
const me = crypto.randomUUID();
let version = 1, newest = 1, gone = false, view;

// ── The program ──
const code = editor({ changed: (text) => compile(text) });
let next, busy = false;
/** Sends the newest text to the compiler. While it works, only the last change waits. */
async function compile(text) {
  next = text;
  if (busy) return;
  busy = true;
  while (next !== undefined) {
    const body = next;
    next = undefined;
    done(await (await fetch("/api/program", { method: "PUT", body, headers: { "x-page": me } })).json());
  }
  busy = false;
}
function done({ error, line, ms, version: now }) {
  code.mark(error ? line : 0);
  if (error) return state(line ? `Line ${line}: ${error}` : error, true);
  state(`Compiled in ${Math.round(ms)} ms`);
  count(now, now);
  void watch("/api/picture");
}
function count(at, of) {
  version = at;
  newest = of;
  $("version").textContent = `Version ${at}`;
  $("older").disabled = at <= 1;
  $("newer").disabled = at >= of;
}
/** Another version from the database, shown and run without making it a new one. */
async function go(to) {
  const { code: text } = await (await fetch(`/api/versions/${to}`)).json();
  if (!text) return;
  const of = newest;
  code.text = text;
  await compile(text);
  count(to, of);
}
$("older").onclick = () => go(version - 1);
$("newer").onclick = () => go(version + 1);

// ── A link that contains the program: there is no server to keep it on ──
const pass = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
$("share").onclick = async () => {
  const small = await pass(new TextEncoder().encode(code.text), new CompressionStream("deflate-raw"));
  const link = new URL(location.href);
  link.search = "";
  link.hash = small.toBase64?.({ alphabet: "base64url", omitPadding: true }) ?? btoa(String.fromCharCode(...small)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
  await navigator.clipboard.writeText(link.href).then(() => state("Copied. The program is in the link."), () => {
    location.hash = link.hash;
    state("The program is now in the address.");
  });
};
async function shared() {
  if (location.hash.length < 20) return;
  try {
    const bytes = Uint8Array.from(atob(location.hash.slice(1).replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
    return new TextDecoder().decode(await pass(bytes, new DecompressionStream("deflate-raw")));
  } catch { /* not a program */ }
}

// ── The picture. When the machine is broken, ask for a new one. ──
let quiet = 0;
setInterval(async () => {
  if (document.hidden) return;
  const still = performance.now() - seen.at > 2500;
  lost(gone || still);
  if (gone || !still) return quiet = 0;
  if (!running()) void watch("/api/picture");
  if (seen.at && ++quiet === 8) await fetch("/api/heal", { method: "POST" });
}, 250);
document.addEventListener("visibilitychange", () => document.hidden ? stop() : watch("/api/picture"));

let sending = false;
$("picture").onpointermove = async (e) => {
  if (sending) return;
  sending = true;
  await fetch("/api/pointer", { method: "PUT", body: `${(e.clientX / innerWidth * 2 - 1).toFixed(2)} ${(e.clientY / innerHeight * 2 - 1).toFixed(2)}` });
  await wait(30);
  sending = false;
};
$("picture").onpointerleave = () => fetch("/api/pointer", { method: "PUT", body: "0 0" });

listen("/api/events", {
  program({ code: text, from, ...result }) {
    if (from === me) return;
    code.text = text;
    done(result);
  },
  gone() {
    gone = true;
    lost(true);
    state("The computer is gone.", true);
  },
  async back({ ms }) {
    gone = false;
    state(`A new computer took over after ${Math.round(ms)} ms.`);
    void watch("/api/picture");
    open();
    view?.xterm.write(`\r\x1b[K\x1b[2mThat computer is gone. This is a new one, after ${Math.round(ms)} ms.\r\nYour program was in the database.\x1b[0m\r\n\r\n`);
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
  const command = target.dataset.type;
  if (!command) return;
  document.body.classList.toggle("tall", !target.classList.contains("harm"));
  // In a new terminal, whatever runs in the one before.
  open();
  const mine = view;
  mine.focus();
  await wait(250);
  for (const letter of command) {
    if (view !== mine) return;
    mine.type(letter);
    await wait(25);
  }
  await wait(200);
  mine.type("\r");
};
$("show").onclick = ({ target }) => {
  const { show } = target.dataset;
  if (!show) return;
  document.body.dataset.show = show;
  for (const b of $("show").children) b.ariaPressed = String(b === target);
  if (show === "terminal" && !view) open();
};

const start = await (await fetch("/api/program")).json(), given = await shared();
code.text = given ?? start.code;
count(start.version, start.version);
state("Starting Linux");
void compile(code.text);
const agent = new URLSearchParams(location.search).get("run");
if (agent === "claude" || agent === "opencode") {
  document.body.classList.add("agent");
  document.body.dataset.show = "terminal";
}
open();
if (document.body.classList.contains("agent")) {
  await wait(1200);
  view.type(`${agent}\r`);
  view.focus();
}
addEventListener("resize", () => !view && open());
