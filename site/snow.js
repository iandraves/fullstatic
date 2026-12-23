// Static on a canvas: a grid of grains that change a few at a time, so that the whole never flashes.
import { calm } from "./dom.js";

/** The size of a grain, in pixels of the page. On narrow screens they are finer, as everything is. */
const size = () => Math.max(0.62, Math.min(1, innerWidth / 1000));
const WIDE = 2.1, HIGH = 1.5;

/**
 * cover(x, y) says how bright the static is at a place from 0 to 1, or 0 where there is none. It is asked again by lay().
 * 2 is clear white, without static.
 * What lies between, such as a soft edge, is a matter of how many grains there are, not of how bright they are.
 */
export function snow(canvas, cover) {
  const g = canvas.getContext("2d");
  let image, level = [], seen = false, last = 0, frame;
  const grains = (share) => {
    const p = image.data;
    for (let i = 0; i < level.length; i++) {
      if (Math.random() < share) p[i * 4] = p[i * 4 + 1] = p[i * 4 + 2] = level[i] > 1 ? 245 : (36 + 219 * Math.random() ** 1.8) * level[i];
      p[i * 4 + 3] = level[i] ? 255 : 0;
    }
    g.putImageData(image, 0, 0);
  };
  const tick = (now) => {
    frame = seen && !calm.matches ? requestAnimationFrame(tick) : undefined;
    if (now - last < 75 || !level.some(Boolean)) return;
    last = now;
    grains(0.35);
  };
  const field = {
    /** Gives every grain its place. Call it when the size or the cover has changed. */
    lay(share = 1) {
      const w = Math.ceil(canvas.clientWidth / WIDE / size()), h = Math.ceil(canvas.clientHeight / HIGH / size());
      if (!w || !h) return;
      if (canvas.width !== w || canvas.height !== h || !image) {
        canvas.width = w;
        canvas.height = h;
        image = g.createImageData(w, h);
        level = new Float32Array(w * h);
        share = 1;
      }
      const at = cover(w, h);
      for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) level[i] = at(x, y, i);
      grains(share);
    },
  };
  new ResizeObserver(() => field.lay()).observe(canvas);
  new IntersectionObserver(([entry]) => {
    seen = entry.isIntersecting;
    if (seen && !frame) frame = requestAnimationFrame(tick);
  }).observe(canvas);
  return field;
}

/** A number from 0 to 1 that belongs to a grain, and never changes. */
export const own = (i) => {
  let n = Math.imul(i ^ i >>> 16, 0x45d9f3b);
  n = Math.imul(n ^ n >>> 16, 0x45d9f3b);
  return ((n ^ n >>> 16) >>> 0) / 2 ** 32;
};
