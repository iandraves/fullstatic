// "The server moves into the page": the same four slabs, usually far apart, and together with fullstatic.
import { $, BACK, calm, wait } from "./dom.js";
import { LAYERS } from "./layers.js";
import { createScene } from "./scene.js";

const world = $("world");
const tags = Object.fromEntries(["page", "cloud", "trip", "host"].map((k) => [k, $(`tag-${k}`)]));
const flows = [...$("flow").children];
let where = "usual", moved, touched = calm.matches;
const box = (points) => {
  const x = points.map((p) => p[0]), y = points.map((p) => p[1]);
  return { left: Math.min(...x), right: Math.max(...x), top: Math.min(...y), bottom: Math.max(...y) };
};
const most = (h, k, sign) => h.reduce((a, b) => sign * b[k] > sign * a[k] ? b : a);
const POSES = (() => {
  const k = 2.62;
  const rx = Math.cos(33 * Math.PI / 180) * k;
  const rz = -Math.sin(33 * Math.PI / 180) * k;
  const stack = [0, 1, 2, 3].map((i) => ({ x: 0, y: (i - 1.5) * 0.62, z: 0 }));
  return {
    inside: stack,
    wide: [...[0, 1, 2].map((i) => ({ x: rx, y: (i - 1.15) * 0.62, z: rz })), { x: -rx, y: 0.62, z: -rz }],
    tall: [...[0, 1, 2].map((i) => ({ x: 0, y: (i - 1) * 0.46 - 1.35, z: 0 })), { x: 0, y: 2.1, z: 0 }],
  };
})();
const set = (node, x, y) => {
  node.style.translate = `${x.toFixed(1)}px ${y.toFixed(1)}px`;
};
function trace({ outlines, middle }) {
  const small = world.clientWidth < 620;
  const own = box(outlines[3]);
  const all = box(outlines.flat());
  const far = box(outlines.slice(0, 3).flat());
  const a = where === "inside" ? all : own;
  set(tags.page, (a.left + a.right) / 2, a.top - 14);
  set(tags.cloud, (far.left + far.right) / 2, small ? far.bottom + 52 : far.top - 14);
  if (where === "inside") {
    const y = middle[2][1];
    if (small) {
      set(tags.host, all.left + (all.right - all.left) * 0.22, all.bottom + 62);
      set(tags.trip, all.left + (all.right - all.left) * 0.78, all.bottom + 62);
    } else {
      set(tags.host, all.left - 30, y);
      set(tags.trip, all.right + 30, y);
    }
  } else if (small) {
    const [x0, y0] = most(outlines[3], 1, 1);
    const roof = (x) => {
      const h = outlines[2];
      let y = Infinity;
      h.forEach((a, i) => {
        const b = h[(i + 1) % h.length];
        if (a[0] <= x !== b[0] <= x) y = Math.min(y, a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]));
      });
      return y;
    };
    const y1 = roof(x0);
    const m = (y0 + y1) / 2;
    flows[0].setAttribute("d", `M${x0 + 4} ${y0 + 6}Q${x0 + 24} ${m} ${x0 + 4} ${roof(x0 + 4) - 7}`);
    flows[1].setAttribute("d", `M${x0 - 10} ${roof(x0 - 10) - 7}Q${x0 - 30} ${m} ${x0 - 10} ${y0 + 6}`);
    set(tags.trip, x0 - 104, m - 12);
  } else {
    const [x0, y0] = most(outlines[3], 0, 1);
    const [x1, y1] = most(outlines[2], 0, -1);
    const m = (x0 + x1) / 2;
    const n = (y0 + y1) / 2;
    flows[0].setAttribute("d", `M${x0 + 8} ${y0 - 5}Q${m} ${n - 34} ${x1 - 8} ${y1 - 5}`);
    flows[1].setAttribute("d", `M${x1 - 8} ${y1 + 5}Q${m} ${n + 34} ${x0 + 8} ${y0 + 5}`);
    set(tags.trip, m, n - 34);
  }
}
const usual = () => world.clientWidth < 620 ? "tall" : "wide";
function layWorld() {
  const w = world.clientWidth;
  const small = w < 620;
  const h = small ? 540 : Math.round(Math.max(360, Math.min(560, w * 0.47)));
  world.style.height = `${h}px`;
  world.classList.toggle("small", small);
  if (!moved) return;
  Object.assign(world.querySelector("canvas").style, { width: `${w}px`, height: `${h}px` });
  moved.pose(where === "inside" ? "inside" : usual());
  moved.layout(w, h, small ? { x: 8, y: 62, w: w - 16, h: h - 130 } : { x: 6, y: 64, w: w - 12, h: h - 76 });
}
let turn = 0;
/** Labels and lines leave first, then everything travels as one, and they return where it has arrived. */
async function move(to) {
  const mine = ++turn;
  for (const b of $("switch").children) b.ariaPressed = String(b.dataset.to === to);
  $("versus").dataset.where = to;
  if (moved && !calm.matches) {
    world.classList.add("moving");
    await wait(200);
    if (mine !== turn) return;
    await moved.pose(to === "inside" ? "inside" : usual(), 1300);
    if (mine !== turn) return;
  } else await moved?.pose(to === "inside" ? "inside" : usual());
  where = to;
  world.dataset.where = to;
  moved?.redraw();
  world.classList.remove("moving");
}
$("switch").onclick = (e) => {
  const b = e.target.closest("button");
  if (b) {
    touched = true;
    move(b.dataset.to);
  }
};
new IntersectionObserver(([e], o) => {
  if (!e.isIntersecting) return;
  o.disconnect();
  try {
    moved = createScene(
      world.querySelector("canvas"),
      LAYERS,
      { background: BACK, onFrame: trace, poses: POSES, pose: usual(), detail: 0.625, still: true }
    );
  } catch (x) {
    console.warn(x);
  }
  if (!moved) {
    world.hidden = true;
    return;
  }
  if (calm.matches) move("inside");
  layWorld();
  world.classList.add("ready");
  new ResizeObserver(layWorld).observe(world);
}, { rootMargin: "500px" }).observe(world);
new IntersectionObserver(async ([e], o) => {
  if (!e.isIntersecting || touched) return;
  o.disconnect();
  await wait(1700);
  if (!touched) move("inside");
}, { threshold: 0.7 }).observe(world);
new IntersectionObserver(([e]) => world.classList.toggle("seen", e.isIntersecting)).observe(world);
layWorld();
move("usual");

