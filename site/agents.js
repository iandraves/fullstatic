// A thousand little apps: static, until each of them goes live as a small, sharp page. None of them needs a server.
import { $, calm } from "./dom.js";
import { own, snow } from "./snow.js";

const APPS = 1000, wall = $("wall"), [noise, sharp] = wall.querySelectorAll("canvas"), g = sharp.getContext("2d");
let live = calm.matches ? APPS : 0, drawn = 0, across, wide, high, gap;
/** The apps in a mixed order that is always the same, and the turn that each of them has in it. */
const order = [...Array(APPS).keys()].sort((a, b) => own(a + 7) - own(b + 7)), turn = new Uint16Array(APPS);
order.forEach((app, n) => { turn[app] = n; });

/** Draws the page of an app, in as few strokes as show one: a title, and then a list, a chart or a picture. */
function page(app) {
  const x = app % across * wide, y = Math.floor(app / across) * high, w = wide - gap, h = high - gap, kind = own(app * 3 + 1);
  const fill = (color, left, top, width, height) => {
    g.fillStyle = color;
    g.fillRect(x + left, y + top, width, height);
  };
  fill("#1d1d20", 0, 0, w, h);
  fill("#fff", 2, 2, Math.round((w - 4) * (0.3 + own(app) * 0.5)), 2);
  if (kind < 0.45) for (let t = 7; t < h - 2; t += 3) fill("#85858e", 2, t, Math.round((w - 4) * (0.4 + own(app * 31 + t) * 0.6)), 1);
  else if (kind < 0.75) for (let l = 2; l < w - 3; l += 3) {
    const tall = Math.round((h - 9) * (0.2 + own(app * 17 + l) * 0.8));
    fill("#b9b9c1", l, h - 2 - tall, 2, tall);
  } else fill(["#55555c", "#74747d", "#9a9aa3"][app % 3], 2, 7, w - 4, h - 9);
}
const field = snow(noise, (w) => {
  const grain = wall.clientWidth / w, tall = noise.clientHeight / Math.ceil(noise.height);
  return (x, y, i) => {
    const px = x * grain, py = y * tall, app = Math.floor(py / high) * across + Math.floor(px / wide);
    return px % wide < wide - gap && py % high < high - gap && turn[app] >= live && own(i) < 0.75 ? 0.42 : 0;
  };
});
function draw() {
  for (; drawn < Math.floor(live); drawn++) page(order[drawn]);
  $("apps").textContent = drawn.toLocaleString("en-US");
  field.lay(0.1);
}
new ResizeObserver(() => {
  const w = wall.clientWidth, h = noise.clientHeight, dots = devicePixelRatio;
  [across, gap] = w < 620 ? [25, 2] : [50, 4];
  wide = (w + gap) / across;
  high = (h + gap) / (APPS / across);
  sharp.width = Math.round(w * dots);
  sharp.height = Math.round(h * dots);
  g.setTransform(dots, 0, 0, dots, 0, 0);
  drawn = 0;
  draw();
}).observe(noise);
new IntersectionObserver((entries, observer) => {
  const { isIntersecting, boundingClientRect } = entries.at(-1);
  if (!isIntersecting || calm.matches) return;
  observer.disconnect();
  // Whoever jumps past the wall, or comes from below, finds all apps live.
  if (boundingClientRect.top < 0) {
    live = APPS;
    return draw();
  }
  const start = performance.now();
  requestAnimationFrame(function step(now) {
    const part = Math.min(1, Math.max(0, now - start) / 4200);
    live = APPS * part ** 2.2;
    draw();
    if (part < 1) requestAnimationFrame(step);
  });
}, { threshold: 0.35, rootMargin: "1000000px 0px 0px" }).observe(wall);
