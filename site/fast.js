// How fast: a strip of time from 0 to 100 ms. It is static until the page shows, and clear once the database has answered.
import { $, calm } from "./dom.js";
import { own, snow } from "./snow.js";

const PAGE = 0.29, DATA = 0.63;
let now = calm.matches ? 1 : 0;
const strip = snow($("signal").querySelector("canvas"), (w, h) => {
  // The signal itself: a wave of lines that stands still where it is clear.
  const wave = (x) => 0.5 + 0.34 * Math.sin(x * 21) * Math.sin(x * 5 + 0.6);
  return (x, y, i) => {
    const t = x / w, noise = t < PAGE ? 1 : t < DATA ? 1 - (t - PAGE) / (DATA - PAGE) : 0;
    if (t > now) return 0;
    if (own(i) < noise * 0.8) return 0.72;
    return t > PAGE && y % 3 && Math.abs(y / h - wave(t)) < 0.075 ? 1 : 0;
  };
});
new IntersectionObserver(([entry], observer) => {
  if (!entry.isIntersecting) return;
  observer.disconnect();
  const start = performance.now();
  requestAnimationFrame(function step(time) {
    now = Math.max(0, Math.min(1, (time - start) / 1600));
    strip.lay(0.2);
    if (now < 1) requestAnimationFrame(step);
  });
}, { threshold: 0.5 }).observe($("signal"));
