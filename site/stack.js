// The top of the page: the four layers, their names, Deploy, and the screen of the layer that is open.
import { $, BACK, calm, el, wait } from "./dom.js";
import { crash, deploy, request, shell, tested, warm } from "./engine.js";
import { LAYERS } from "./layers.js";
import { LIVE } from "./live.js";
import { createScene } from "./scene.js";
import { KEY, PICTURE } from "./shapes.js";

const canHover = matchMedia("(hover: hover)");
const beside = matchMedia("(min-width: 1120px) and (min-aspect-ratio: 11/10), (min-width: 900px) and (min-aspect-ratio: 6/5)");
const STATUS = { off: "off", starting: "starting", running: "live", stopped: "killed" };
const APP = LAYERS.length - 1;
/** How far apart the names are, and how tall */
const SPACE = 76, TALL = 60;
const names = $("names"), more = $("more"), play = $("deploy"), stack = $("stack"), box = $("scene");
let live = false, busy = false, mode = "", over = -1;
/** Where the names are now, where they were when a layer opened, and where their lines start */
let at = [], held = [], last = [];
/** The screens on the layers: the open one, and those that are still fading */
const screens = new Set();
const states = LAYERS.map(() => "off");
const buttons = LAYERS.map((l, i) => {
  const b = el("button", { innerHTML: `<b>${l.name}</b><span>${STATUS.off}</span><small>${l.line}</small>`, ariaExpanded: "false" });
  b.onclick = () => press(i);
  b.onpointerenter = (e) => e.pointerType !== "touch" && scene.hover(i);
  b.onpointerleave = () => scene.hover(-1);
  b.onfocus = () => b.matches(":focus-visible") && scene.focus(i);
  b.onblur = () => scene.focus(-1);
  b.dataset.state = "off";
  return b;
});
names.append(...buttons.toReversed());
$("lines").innerHTML = LAYERS.map(() => "<g><path/><rect width='5' height='5'/></g>").join("");
const wires = [...$("lines").children];

/** Heights for the names, top one first, as close as possible to the ones wanted but never nearer to each other than SPACE. */
function spaced(want, end) {
  const runs = [];
  want.forEach((v, k) => {
    let run = { sum: v - k * SPACE, n: 1 };
    while (runs.length && runs.at(-1).sum / runs.at(-1).n > run.sum / run.n) {
      const p = runs.pop();
      run = { sum: p.sum + run.sum, n: p.n + run.n };
    }
    runs.push(run);
  });
  const low = (want.length - 1) * SPACE;
  return runs.flatMap((r) => Array(r.n).fill(r.sum / r.n)).map((v, k) => Math.max(TALL / 2, Math.min(end - TALL / 2 - low, v)) + k * SPACE);
}
/** The transform that lays a box of w by h over four points, in perspective. */
function over4(w, h, [[x0, y0], [x1, y1], [x2, y2], [x3, y3]]) {
  // Straight on, whole pixels keep text sharp.
  if (Math.abs(y0 - y1) + Math.abs(x0 - x3) < 0.5 && Math.abs(x1 - x0 - w) < 2) return `translate(${Math.round(x0)}px, ${Math.round(y0)}px)`;
  const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2;
  const sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3, det = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / det, k = (dx1 * sy - sx * dy1) / det;
  return `matrix3d(${[
    (x1 - x0 + g * x1) / w, (y1 - y0 + g * y1) / w, 0, g / w, (x3 - x0 + k * x3) / h, (y3 - y0 + k * y3) / h, 0, k / h, 0, 0, 1, 0, x0, y0, 0, 1,
  ]})`;
}
/** Deploy, as it is written on its key. It lies flat, so the letters are longer than usual, as on a road. */
function label(g, w, h) {
  g.fillStyle = "#fff";
  g.fillRect(0, 0, w, h);
  g.fillStyle = "#0a0a0b";
  g.font = "400 200px fullstatic, ui-monospace, monospace";
  const text = g.measureText("Deploy").width, icon = 104, gap = 56, tall = 1.6, wide = w * 0.84 / (icon + gap + text);
  g.setTransform(wide, 0, 0, tall * wide, (w - wide * (icon + gap + text)) / 2, h / 2 + 70 * tall * wide);
  g.beginPath();
  g.moveTo(0, -140);
  g.lineTo(icon, -70);
  g.lineTo(0, 0);
  g.fill();
  g.fillText("Deploy", icon + gap, 0);
  g.resetTransform();
}
function onFrame({ outlines, starts, heights, tie, key, faces }) {
  const dx = stack.offsetLeft, up = stack.offsetTop;
  const inside = (corners) => corners.map(([x, y]) => [x + dx, y + up]);
  if (!play.classList.contains("away")) play.style.transform = over4(KEY.w * 100, KEY.d * 100, inside(key));
  for (const { i, box, w, h } of screens) box.style.transform = over4(w, h, inside(faces[i]));
  if (mode === "narrow") return;
  const x = names.offsetLeft, edge = dx + Math.max(...outlines.flat().map((p) => p[0]));
  const want = spaced(heights.map((y) => y + up).toReversed(), box.clientHeight).toReversed();
  // A line is hidden while a slab that slid out covers its start, or while it would cross the line of a more important layer.
  const shown = [];
  for (const i of [over, scene?.picked ?? -1, 3, 2, 1, 0])
    if (i >= 0 && !shown.includes(i) && starts[i][3] && shown.every((j) => (starts[i][1] - starts[j][1]) * (j - i) > 0)) shown.push(i);
  want.forEach((v, i) => {
    wires[i].classList.toggle("covered", !shown.includes(i));
    const y = at[i] = Math.round(((held[i] ?? v) + (v - (held[i] ?? v)) * tie) * devicePixelRatio) / devicePixelRatio;
    const a = starts[i][0] + dx, b = starts[i][1] + up, bend = Math.min(edge + 8, x - 22);
    // Where the free edge has a gap, the line fades over to its other side.
    if (Math.abs(b - (last[i] ?? b)) > 16) wires[i].animate([{ opacity: 0 }, { opacity: 0, offset: 0.25 }, {}], 320);
    last[i] = b;
    buttons[i].style.translate = `0 ${y - TALL / 2}px`;
    wires[i].lastChild.setAttribute("x", a - 2.5);
    wires[i].lastChild.setAttribute("y", b - 2.5);
    wires[i].firstChild.setAttribute("d", Math.abs(b - y) < 0.75 ? `M${a} ${b}L${x} ${y}` : `M${a} ${b}H${bend}L${x - 12} ${y}H${x}`);
  });
}
const onState = (i, state, { note, part = 0 } = {}) => {
  states[i] = state;
  buttons[i].dataset.state = state;
  buttons[i].children[1].textContent = note ?? (part ? `${Math.floor(part * 100)}%` : STATUS[state]);
  buttons[i].style.setProperty("--part", part);
};
/** The same states without the picture, for browsers that cannot draw it. */
const plain = () => {
  document.body.classList.add("flat");
  const nothing = () => {};
  return {
    picked: -1, rise: nothing, write: nothing, hover: nothing, focus: nothing, peek: nothing, call: nothing, live: nothing, layout: nothing, steady: nothing, flash: nothing, wake: nothing, go: nothing,
    pick(i) { this.picked = i; },
    async set(i, state, { note } = {}) { onState(i, state, note); },
  };
};
const light = () => {
  buttons.forEach((b, k) => b.classList.toggle("over", k === over));
  wires.forEach((w, k) => w.classList.toggle("on", k === over || k === scene.picked));
};
const make = () => {
  try {
    return createScene(stack, LAYERS, {
      background: BACK,
      key: label,
      onFrame,
      onState,
      onPick: press,
      canPick: (i) => states[i] === "running" || !busy && !live,
      onHover(i) {
        over = i;
        light();
        lift(i === APP);
      },
    });
  } catch (e) {
    console.warn(e);
  }
};
let scene;
scene = make() ?? plain();

function lay() {
  const W = document.documentElement.clientWidth, r = box.getBoundingClientRect();
  mode = W < 720 || document.body.classList.contains("flat") ? "narrow" : beside.matches ? "wide" : "middle";
  // Between a phone and a wide window, the stack takes the rest of the first screen.
  const rest = document.documentElement.clientHeight - (r.top + scrollY) - 20;
  box.style.height = mode === "middle" ? `${Math.round(Math.max(440, Math.min(rest, (r.width - 290) * 0.98 + 90)))}px` : "";
  // There, the text of an open layer is short. Its slab gets the room above the stack, up to that text.
  const above = mode === "middle" ? Math.max(0, $("words").offsetHeight - 200) : 0;
  stack.style.top = above ? `${-above}px` : "";
  const narrow = mode === "narrow", h = narrow ? Math.min(400, W * 0.92) : box.clientHeight + above;
  const left = -stack.offsetLeft || (narrow ? 18 : 0);
  const w = narrow ? W : box.clientWidth + left + (W - r.right), aside = box.clientWidth - names.offsetWidth;
  // Beside the stack there is room for a slab that slides out, and for its line.
  const free = narrow
    ? { x: 14, y: 14, w: w - 28, h: h - 30, limit: w - 8 }
    : { x: left + 2, y: above + 14, w: (aside - 36) / 1.11, h: h - above - 40, limit: left + aside - 34 };
  if (mode === "wide") {
    const tall = Math.min(free.h, free.w * 0.93);
    free.y = Math.max(0, (h - 48 - tall) / 2);
    free.h = tall;
  }
  // An open layer gets all the room there is, up to its text.
  const extra = mode === "wide" ? W * 0.11 : 0;
  const open = narrow ? undefined : { x: left - extra + 2, y: 14, w: extra + aside - 48, h: h - 28 };
  Object.assign(stack.style, { width: `${Math.floor(w)}px`, height: `${h}px` });
  if (narrow) for (const b of buttons) b.style.translate = "";
  scene.layout(w, h, free, open);
  for (const screen of screens) measure(screen);
  place();
}
/** The text of an open layer: in place of the page's own, or on a phone under the name that opened it. */
function place() {
  const i = scene.picked, inside = mode === "narrow";
  if (inside && i >= 0) {
    if (buttons[i].nextSibling !== more) buttons[i].after(more);
  } else if (more.parentNode !== $("words")) $("words").append(more);
  $("before").inert = live || i >= 0 && !inside;
  $("after").inert = !live || i >= 0 && !inside;
  more.inert = i < 0;
  more.hidden = inside && i < 0;
  const away = live || busy || i >= 0 || states[APP] !== "off";
  play.classList.toggle("away", away);
  scene.call(!away);
}
/** A screen has the size that it gets once the camera has arrived, so that its text is sharp there. */
function measure(screen) {
  if (!scene.wide) return;
  screen.w = Math.round(scene.wide);
  screen.h = Math.round(screen.w * PICTURE.h / PICTURE.w);
  Object.assign(screen.box.style, { width: `${screen.w}px`, height: `${screen.h}px` });
}
/** Lays the running layer itself over its slab. The app is there already, in the frame that it was started in. */
function show(i) {
  const l = LAYERS[i], own = i === APP && scene.wide, screen = { i, own, box: own ? shell : el("div", { className: `live ${l.id}` }) };
  if (!own) (scene.wide ? box : more).append(screen.box);
  measure(screen);
  if (i === APP && !own) screen.box.append(el("iframe", { src: shell.src, title: "The app, running in this tab" }));
  else screen.leave = LIVE[l.id]?.(screen.box);
  screen.box.inert = false;
  screens.add(screen);
  setTimeout(() => {
    if (!screens.has(screen) || screen.gone) return;
    screen.box.classList.add("on");
    // What is typed now is meant for the shell. Before, it could not have the focus. On a phone, that would open the keyboard.
    if (canHover.matches) screen.box.querySelector(".xterm textarea")?.focus({ preventScroll: true });
  }, calm.matches ? 0 : 520);
}
async function hide(screen) {
  screen.gone = true;
  screen.box.classList.remove("on");
  screen.box.inert = true;
  if (scene.wide) await wait(calm.matches ? 0 : 160);
  screen.leave?.();
  if (!screen.own) screen.box.remove();
  screens.delete(screen);
}
/** A click on a layer or its name opens it. As long as nothing runs, it starts everything. */
function press(i) {
  if (states[i] === "running" && !busy) choose(scene.picked === i ? -1 : i);
  else if (!live) void start();
}
function choose(i) {
  if (i >= 0 && scene.picked < 0) held = [...at];
  for (const screen of screens) if (!screen.gone) void hide(screen);
  scene.pick(i);
  if (canHover.matches) scene.hover(buttons.findIndex((b) => b.matches(":hover")));
  buttons.forEach((b, k) => { b.ariaExpanded = String(k === i); });
  light();
  if (i >= 0) {
    const l = LAYERS[i];
    const action = i === APP
      ? '<a class="do" href="demo/" target="_blank">Open it in a tab</a>'
      : `<a class="do" href="docs.html#${l.docs}">Read the docs</a>`;
    more.innerHTML = `<h2>${l.name}</h2><p>${l.live}</p><div class="act"><button class="go" id="back">Back</button>${action}</div>`;
    $("back").onclick = close;
  }
  place();
  if (i < 0) return;
  show(i);
  if (mode === "narrow" && scene.wide) box.scrollIntoView({ block: "start" });
}
function close() {
  const i = scene.picked;
  choose(-1);
  buttons[i].focus({ preventScroll: true });
}
addEventListener("keydown", (e) => {
  if (e.key === "Escape" && scene.picked >= 0) close();
});

/** Shows on the stack what the engine says. */
const report = (id, state, detail) => {
  const set = scene.set(LAYERS.findIndex((l) => l.id === id), state, { note: detail });
  if (id === "app" && state === "starting") place();
  return set;
};
const time = (ms) => ms < 950 ? `${Math.round(ms)} ms` : `${(ms / 1e3).toFixed(1)} s`;

async function start() {
  if (busy || live) return;
  const r = stack.getBoundingClientRect();
  if (r.bottom - innerHeight > r.height * 0.35) stack.scrollIntoView({ block: "center" });
  busy = true;
  $("trouble").textContent = "";
  scene.peek(false);
  scene.go();
  place();
  try {
    $("news").textContent = `Started in ${time(await deploy(report, box, heard))}. Open a layer to use it.`;
    live = true;
    for (let i = 0; i < LAYERS.length; i++) scene.live(i, showing(i));
    $("after").querySelector("h1").focus({ preventScroll: true });
  } catch (e) {
    LAYERS.forEach((_, i) => void scene.set(i, "off"));
    $("trouble").textContent = e.message;
  }
  busy = false;
  place();
}
const many = (n) => n.toLocaleString("en");
/** What the build server tells goes through the layers: a request, the compiler, a new row, and then the lights. */
function heard(what, run) {
  const flash = (id) => scene.flash(LAYERS.findIndex((l) => l.id === id));
  if (what === "start") {
    flash("server");
    setTimeout(flash, 90, "linux");
  }
  if (what === "run") {
    flash("database");
    setTimeout(flash, 90, "app");
    if (live) $("news").textContent = run.error
      ? `${run.failed ? `${many(run.failed)} of 3,999 tests fail: ` : ""}${run.error.split("\n")[0]}. Linux took ${time(run.ms)} to find out.`
      : `All 3,999 tests pass again, after ${time(run.ms)}.`;
  }
  $("bug").textContent = tested.runs[0]?.failed ? "Commit the fix" : "Commit a bug";
  scene.wake();
}
/** Gives a closed layer something new to paint: after each commit, and all the time while there is static on the app. */
function showing(i) {
  let painted = 0;
  const sweeps = () => performance.now() - tested.at < 750;
  const moving = () => i === APP && scene.picked !== i && !calm.matches && (sweeps() || tested.result.includes("x"));
  return {
    moving,
    news() {
      const now = performance.now(), end = tested.at + 750;
      if (moving()) {
        if (painted > tested.at && now - painted < (sweeps() ? 25 : 90)) return;
        painted = now;
        return tested;
      }
      // Nothing moves, for example because the real app covers it: once, as it looks in the end
      if (painted >= end) return;
      painted = Math.max(now, end);
      return { ...tested, at: -Infinity };
    },
  };
}
$("bug").onclick = async ({ currentTarget: b }) => {
  if (busy) return;
  b.disabled = true;
  if (scene.picked >= 0 && scene.picked !== APP) choose(-1);
  await request("api/bug", { method: "POST" }).catch(() => {});
  b.disabled = false;
};
/** Deploy comes up when the pointer is on it, or anywhere on its slab. Meanwhile, the stack does not move. */
function lift(on) {
  if (!scene) return;
  scene.steady(on);
  scene.rise(on ? 1.45 : 1);
  scene.peek(on && !busy && !live);
}
play.onpointerenter = () => lift(true);
play.onfocus = () => play.matches(":focus-visible") && lift(true);
play.onpointerleave = play.onblur = () => lift(false);
// A press counts wherever the pointer is let go.
play.onpointerdown = (e) => {
  play.setPointerCapture(e.pointerId);
  scene.rise(0.28);
};
play.onpointerup = play.onclick = () => void start();

$("crash").onclick = async ({ currentTarget: b }) => {
  if (busy) return;
  busy = b.disabled = true;
  b.textContent = "Restarting";
  if (scene.picked >= 0) choose(-1);
  try {
    $("news").textContent = `Killed. Everything was back after ${time(await crash(report, heard))}. The commits were in the database.`;
  } catch (e) {
    $("news").textContent = e.message;
  }
  busy = b.disabled = false;
  b.textContent = "Crash the server";
};
lay();
new ResizeObserver(lay).observe(document.documentElement);
void document.fonts.load("20px fullstatic").then(() => {
  scene.write();
  lay();
});
// Most of the time that a first visit takes is the download, so it begins while people read.
if (canHover.matches) addEventListener("load", () => setTimeout(warm, 1500));
