// The demos, as channels on one screen: static, until a picture comes through.
import { $, calm, wait } from "./dom.js";
import { own, snow } from "./snow.js";

const screen = $("screen"), channels = [...$("channels").querySelectorAll("button")], picture = screen.querySelector("img");
/** How much of the screen is static, from 0 to 1 */
let much = 1, turn = 0;
const field = snow(screen.querySelector("canvas"), () => (x, y, i) => own(i) < much ? 0.8 : 0);

/** Lets the static come or go, grain by grain. */
async function fade(to, ms, mine) {
  const from = much, start = performance.now();
  for (let part = calm.matches ? 1 : 0; ; part = Math.min(1, (performance.now() - start) / ms)) {
    if (mine !== turn) return;
    much = from + (to - from) * part;
    field.lay(0.35);
    if (part === 1) return;
    await new Promise(requestAnimationFrame);
  }
}
async function tune(channel) {
  const mine = ++turn, { image, alt, href } = channel.dataset;
  for (const c of channels) c.setAttribute("aria-pressed", c === channel);
  const next = Object.assign(new Image(), { src: `pictures/${image}.webp` }), loaded = next.decode();
  await fade(1, 180, mine);
  await loaded;
  if (mine !== turn) return;
  Object.assign(picture, { src: next.src, alt });
  screen.href = href;
  await wait(calm.matches ? 0 : 60);
  await fade(0, 620, mine);
}
for (const channel of channels) channel.onclick = () => tune(channel);
new IntersectionObserver(([entry], observer) => {
  if (!entry.isIntersecting) return;
  observer.disconnect();
  void tune(channels[0]);
}, { threshold: 0.35 }).observe(screen);
