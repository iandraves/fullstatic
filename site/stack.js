// The top of the page: the four layers, their names, Deploy, and the live screen of each layer.
import { $, BACK, calm, el, wait } from "./dom.js";
import { crash, deploy } from "./engine.js";
import { delivered, LAYERS } from "./layers.js";
import { LIVE } from "./live.js";
import { fit } from "./samples.js";
import { createScene } from "./scene.js";
import { PICTURE } from "./shapes.js";

const canHover = matchMedia("(hover: hover)");
const STATUS = { off: "Not running", starting: "Starting", running: "Running", stopped: "Stopped" };
const SPACE = 72;
const TALL = 64;
const names = $("names"), more = $("more"), play = $("deploy"), stack = $("stack");
let live = false;
let busy = false;
let news = "";
let mode = "";
let at = [];
let held = [];
let last = [];
let over = -1;
let count = 0;
/** The live screens: the open one, and those that are still fading */
const screens = new Set();
const states = LAYERS.map(() => "off");
const buttons = LAYERS.map((l, i) => {
  const b = el(
    "button",
    { innerHTML: `<b>${l.name}</b><span>${STATUS.off}</span><small>${l.line}</small><i></i>`, ariaExpanded: "false", ariaDisabled: "true" }
  );
  b.onclick = () => press(i);
  b.onpointerenter = (e) => e.pointerType !== "touch" && scene.hover(i);
  b.onpointerleave = () => scene.hover(-1);
  b.onfocus = () => b.matches(":focus-visible") && scene.focus(i);
  b.onblur = () => scene.focus(-1);
  return b;
});
names.append(...buttons.toReversed());
$("lines").innerHTML = LAYERS.map(() => "<g><path/><circle r='2.75'/></g>").join("");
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
  const last = (want.length - 1) * SPACE;
  return runs.flatMap((r) => Array(r.n).fill(r.sum / r.n)).map(
    (v, k) => Math.max(TALL / 2, Math.min(end - TALL / 2 - last, v)) + k * SPACE
  );
}
/** The transform that lays a box of w by h over four points, in perspective. */
function over4(w, h, [[x0, y0], [x1, y1], [x2, y2], [x3, y3]]) {
  const dx1 = x1 - x2;
  const dx2 = x3 - x2;
  const dy1 = y1 - y2;
  const dy2 = y3 - y2;
  const sx = x0 - x1 + x2 - x3;
  const sy = y0 - y1 + y2 - y3;
  const det = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / det;
  const k = (dx1 * sy - sx * dy1) / det;
  return `matrix3d(${[
    (x1 - x0 + g * x1) / w, (y1 - y0 + g * y1) / w, 0, g / w, (x3 - x0 + k * x3) / h, (y3 - y0 + k * y3) / h, 0,
    k / h, 0, 0, 1, 0, x0, y0, 0, 1,
  ]})`;
}
function onFrame({ outlines, starts: from, heights, tie, key, faces }) {
  const dx = stack.offsetLeft, up = stack.offsetTop;
  const inside = (corners) => corners.map(([x, y]) => [x + dx, y + up]);
  if (!play.classList.contains("away")) play.style.transform = over4(290, 115, inside(key));
  for (const { i, box, w, h } of screens) box.style.transform = over4(w, h, inside(faces[i]));
  if (mode === "narrow") return;
  const x = names.offsetLeft;
  const edge = dx + Math.max(...outlines.flat().map((p) => p[0]));
  const want = spaced(heights.toReversed(), $("scene").clientHeight).toReversed();
  // A line is hidden while a slab that slid out covers its start, or while it would cross the line of a more important layer.
  const shown = [];
  for (const i of [over, scene?.picked ?? -1, 3, 2, 1, 0])
    if (i >= 0 && !shown.includes(i) && from[i][3] && shown.every((j) => (from[i][1] - from[j][1]) * (j - i) > 0))
      shown.push(i);
  want.forEach((v, i) => {
    wires[i].classList.toggle("covered", !shown.includes(i));
    const y = at[i] = Math.round(((held[i] ?? v) + (v - (held[i] ?? v)) * tie) * devicePixelRatio) / devicePixelRatio;
    const a = from[i][0] + dx;
    const b = from[i][1];
    const bend = Math.min(edge + 8, x - 22);
    // Where the free edge has a gap, the line fades over to its other side.
    if (Math.abs(b - (last[i] ?? b)) > 16) wires[i].animate([{ opacity: 0 }, { opacity: 0, offset: 0.25 }, {}], 320);
    last[i] = b;
    buttons[i].style.translate = `0 ${y - TALL / 2}px`;
    wires[i].lastChild.setAttribute("cx", a);
    wires[i].lastChild.setAttribute("cy", b);
    wires[i].firstChild.setAttribute(
      "d",
      Math.abs(b - y) < 0.75 ? `M${a} ${b}L${x} ${y}` : `M${a} ${b}H${bend}L${x - 12} ${y}H${x}`
    );
  });
}
const onState = (i, s, note) => {
  states[i] = s;
  buttons[i].children[1].textContent = note ?? STATUS[s];
  buttons[i].ariaDisabled = String(s !== "running");
};
/** The same states without the picture, for browsers that cannot draw it. */
const plain = () => {
  document.body.classList.add("flat");
  const nothing = () => {
  };
  return {
    picked: -1,
    hover: nothing,
    focus: nothing,
    peek: nothing,
    key: nothing,
    feed: nothing,
    layout: nothing,
    pick(i) {
      this.picked = i;
    },
    async set(i, s, { now, note } = {}) {
      onState(i, s, note);
      if (!now) await wait(250);
    }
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
      key: true,
      onFrame,
      onState,
      onPick: press,
      canPick: (i) => states[i] === "running",
      onHover(i) {
        over = i;
        light();
      }
    });
  } catch (e) {
    console.warn(e);
  }
};
let scene;
scene = make() ?? plain();

function lay() {
  const W = document.documentElement.clientWidth, box = $("scene").getBoundingClientRect();
  mode = W < 720 || document.body.classList.contains("flat")
    ? "narrow"
    : W >= 1120 && innerWidth / innerHeight >= 1.1
    ? "wide"
    : "middle";
  // Between a phone and a wide window, the stack takes the rest of the first screen.
  const rest = document.documentElement.clientHeight - ($("scene").getBoundingClientRect().top + scrollY) - 20;
  $("scene").style.height = mode === "middle"
    ? `${Math.round(Math.max(440, Math.min(rest, (box.width - 290) * 0.98 + 90)))}px`
    : "";
  const h = mode === "narrow" ? Math.min(400, W * 0.92) : $("scene").clientHeight;
  const left = -stack.offsetLeft || (mode === "narrow" ? 18 : 0);
  const w = mode === "narrow" ? W : $("scene").clientWidth + left + (W - box.right);
  const aside = $("scene").clientWidth - names.offsetWidth;
  // Beside the stack there is room for a slab that slides out, and for its line.
  const free = mode === "narrow"
    ? { x: 14, y: 14, w: w - 28, h: h - 30, limit: w - 8 }
    : { x: left + 2, y: 14, w: (aside - 36) / 1.11, h: h - 52, limit: left + aside - 34 };
  if (mode === "wide") {
    const tall = Math.min(free.h, free.w * 0.93);
    free.y = Math.max(0, (h - 60 - tall) / 2);
    free.h = tall;
  }
  $("hint").hidden = false;
  $("hint").style.top = mode === "narrow" ? "" : `${free.y + free.h + 18}px`;
  Object.assign(stack.style, { width: `${Math.floor(w)}px`, height: `${h}px` });
  if (mode === "narrow") for (const b of buttons) b.style.translate = "";
  scene.layout(w, h, free);
  for (const screen of screens) measure(screen);
  place();
  for (const win of document.querySelectorAll(".code.pair")) fit(win);
}
function say() {
  const i = scene.picked;
  $("hint").classList.toggle("bad", !busy && !live && !!news);
  $("hint").textContent = i >= 0
    ? mode === "narrow"
    ? "This is the layer itself, running. Tap its name again to close it."
    : "This is the layer itself, running. Press Back or Escape to close it."
    : busy
    ? "Starting all four layers in this tab."
    : news || "Nothing is running yet. Press Deploy to start it.";
}
/** The details of a layer: in place of the text, or on a phone under the button that opened it. */
function place() {
  const i = scene.picked, inside = mode === "narrow";
  if (inside && i >= 0) {
    if (buttons[i].nextSibling !== more) buttons[i].after(more);
  } else if (more.parentNode !== $("words")) $("words").append(more);
  $("before").inert = live || i >= 0 && !inside;
  $("after").inert = !live || i >= 0 && !inside;
  more.inert = i < 0;
  more.hidden = inside && i < 0;
  {
    const away = live || i >= 0 || play.dataset.done === "1";
    play.classList.toggle("away", away);
    scene.key(away ? 0 : busy ? 0.4 : 1);
  }
  say();
}
/** A screen has the size that it gets once the camera has arrived, so that its text is sharp there. */
function measure(screen) {
  if (!scene.wide) return;
  screen.w = Math.round(scene.wide);
  screen.h = Math.round(screen.w * PICTURE.h / PICTURE.w);
  Object.assign(screen.box.style, { width: `${screen.w}px`, height: `${screen.h}px` });
}
/** Lays the running layer itself over its slab. */
function show(i) {
  const l = LAYERS[i], box = el("div", { className: `live ${l.id}` }), screen = { i, box };
  if (scene.wide) $("scene").append(box);
  else more.append(box);
  measure(screen);
  screen.leave = LIVE[l.id](box);
  screens.add(screen);
  setTimeout(() => box.classList.add("on"), 120);
}
async function hide(screen) {
  screen.box.classList.remove("on");
  screen.box.inert = true;
  if (scene.wide) await wait(calm.matches ? 0 : 220);
  screen.leave?.();
  screen.box.remove();
  screens.delete(screen);
}
/** A click on a layer or its name. Only what runs can be opened. */
function press(i) {
  if (states[i] === "running") return choose(scene.picked === i ? -1 : i);
  if (busy || live) return;
  // Not yet: point at what starts it.
  scene.key(1.5);
  setTimeout(() => !busy && !live && scene.key(1), 200);
}
function choose(i) {
  if (i >= 0 && scene.picked < 0) held = [...at];
  for (const screen of screens) void hide(screen);
  scene.pick(i);
  if (canHover.matches) scene.hover(buttons.findIndex((b) => b.matches(":hover")));
  buttons.forEach((b, k) => {
    b.ariaExpanded = String(k === i);
  });
  light();
  $("lines").classList.toggle("one", i >= 0);
  if (i < 0) {
    place();
    return;
  }
  const l = LAYERS[i];
  const action = l.id === "app"
    ? '<a class="do" href="demo/" target="_blank">Open it in a tab</a>'
    : `<a class="do" href="docs.html#${l.docs}">Read the docs</a>`;
  more.innerHTML = `<div class="text"><h2>${l.name}</h2><p>${l.live}</p><div class="act"><button class="do" id="back">Back</button>${action}</div></div>`;
  $("back").onclick = close;
  place();
  show(i);
  if (mode === "narrow" && scene.wide) $("scene").scrollIntoView({ block: "start" });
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
const report = (id, state, note) => {
  if (id === "app" && state === "starting") {
    play.dataset.done = "1";
    place();
  }
  return scene.set(LAYERS.findIndex((l) => l.id === id), state, { note });
};
/** The app on the top slab is the real one: it draws what the app's server sends. */
const feed = (map) => {
  count = delivered(map, Date.now());
  scene.feed(3, map);
};
const time = (ms) => ms < 950 ? `${Math.round(ms)} ms` : `${(ms / 1e3).toFixed(1)} seconds`;
for (const [type, on] of [["pointerenter", 1], ["focus", 1], ["pointerleave", 0], ["blur", 0]])
  play.addEventListener(type, () => {
  if (!busy && !live && !play.classList.contains("away")) {
    scene.peek(on);
    scene.key(on ? 1.18 : 1);
  }
});
play.onpointerdown = () => {
  if (!busy) scene.key(0.4);
};
play.onclick = async () => {
  if (busy) return;
  const r = stack.getBoundingClientRect();
  if (r.bottom - innerHeight > r.height * 0.35) stack.scrollIntoView({ block: "center" });
  busy = true;
  news = "";
  scene.peek(false);
  play.classList.add("busy");
  play.textContent = "Deploying";
  scene.key(0.4);
  say();
  try {
    news = `Started in ${time(await deploy(report, feed))}, in this tab. Choose a layer to use it.`;
    live = true;
    place();
    $("after").querySelector("h1").focus({ preventScroll: true });
  } catch (e) {
    LAYERS.forEach((_, i) => scene.set(i, "off"));
    delete play.dataset.done;
    place();
    news = e.message;
  }
  busy = false;
  play.classList.remove("busy");
  play.textContent = "Deploy";
  place();
};
$("crash").onclick = async (e) => {
  const b = e.currentTarget;
  b.style.minWidth = `${b.offsetWidth}px`;
  b.disabled = true;
  b.textContent = "Restarting";
  if (scene.picked >= 0) choose(-1);
  try {
    const { ms, map } = await crash(report, feed);
    feed(map);
    news = `Killed, and answering again after ${time(ms)}. All ${count.toLocaleString("en")} deliveries are still there.`;
  } catch (e) {
    news = e.message;
  }
  b.disabled = false;
  b.textContent = "Crash the server";
  say();
};
lay();
new ResizeObserver(lay).observe(document.documentElement);

