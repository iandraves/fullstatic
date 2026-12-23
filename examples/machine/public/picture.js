// Shows the pictures that the program prints. Each one is a PPM file: "P6 480 270 255", then red, green and blue.
const canvas = document.getElementById("picture"), pen = canvas.getContext("2d");
let current, image, waiting = 0;
export const seen = { count: 0, at: 0 };

function show(width, height, bytes, from) {
  if (canvas.width !== width || canvas.height !== height || !image) {
    canvas.width = width;
    canvas.height = height;
    image = pen.createImageData(width, height);
    image.data.fill(255);
  }
  const { data } = image;
  for (let i = 0, k = from; i < data.length; i += 4) {
    data[i] = bytes[k++];
    data[i + 1] = bytes[k++];
    data[i + 2] = bytes[k++];
  }
  pen.putImageData(image, 0, 0);
  if (!seen.count) document.body.classList.add("on");
  seen.count++;
  seen.at = performance.now();
}

/** Follows the program until it ends. The one before goes on until this one has its first picture. */
export async function watch(url) {
  const mine = new AbortController(), before = current;
  current = mine;
  let first = true;
  try {
    const reader = (await fetch(url, { signal: mine.signal })).body.getReader();
    let held = new Uint8Array(1 << 19), size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      if (size + value.length > held.length) {
        const more = new Uint8Array(2 * (size + value.length));
        more.set(held.subarray(0, size));
        held = more;
      }
      held.set(value, size);
      size += value.length;
      // Whatever has arrived in the meantime: only the newest whole picture is worth drawing.
      let at = 0, newest;
      for (;;) {
        const head = /^P6\s+(\d+)\s+(\d+)\s+\d+\s/.exec(String.fromCharCode(...held.subarray(at, Math.min(size, at + 24))));
        if (!head) break;
        const [, w, h] = head.map(Number), start = at + head[0].length, end = start + w * h * 3;
        if (end > size) break;
        newest = [w, h, start];
        at = end;
      }
      if (newest) {
        show(newest[0], newest[1], held, newest[2]);
        if (first) before?.abort();
        first = false;
      }
      held.copyWithin(0, at, size);
      size -= at;
    }
  } catch (e) {
    if (e.name !== "AbortError") await new Promise((ok) => setTimeout(ok, 200));
  } finally {
    if (current === mine) current = undefined;
  }
}
export const stop = () => {
  current?.abort();
  current = undefined;
};
export const running = () => !!current;

/** No signal: static, until there are pictures again. */
const snow = document.getElementById("static"), grains = snow.getContext("2d");
export function lost(on) {
  document.body.classList.toggle("lost", on);
  if (!on || waiting) return;
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const draw = () => {
    if (!document.body.classList.contains("lost")) return waiting = 0;
    snow.width = innerWidth / 3;
    snow.height = innerHeight / 3;
    const im = grains.createImageData(snow.width, snow.height), all = new Uint32Array(im.data.buffer);
    for (let i = 0; i < all.length; i++) {
      const v = Math.random() ** 2.6 * 200 | 0;
      all[i] = 0xff000000 | v << 16 | v << 8 | v;
    }
    grains.putImageData(im, 0, 0);
    waiting = still ? 0 : setTimeout(draw, 60);
  };
  draw();
}
