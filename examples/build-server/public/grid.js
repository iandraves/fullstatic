// One light for each number from 1 to 3999, a hundred in a row. It has a color if its test passes, and is static if it fails.
export const COLUMNS = 100, ROWS = 40;

/** How many letters each number has: that is its color. */
const LETTERS = Array.from({ length: COLUMNS * ROWS }, (_, n) => [...`${n}`].reduce((sum, d) => sum + [0, 1, 2, 3, 2, 1, 2, 3, 4, 2][d], 0));
const COLORS = Array.from({ length: 16 }, (_, k) => `oklch(${0.42 + k * 0.036} ${0.1 + k * 0.004} ${262 - k * 10.5})`);
const GRAYS = Array.from({ length: 12 }, (_, k) => `rgb(${[1, 1, 1.04].map((v) => Math.round((24 + (k / 11) ** 2.2 * 216) * v)).join(" ")})`);
const noise = (n, k) => {
  const v = Math.sin(n * 127.1 + k * 311.7) * 43758.5453;
  return v - Math.floor(v);
};

/**
 * Paints a result: a "." for a test that passed, and an "x" for one that did not. "time" is in seconds, and moves the static.
 * "part" is how much of the result has come in, from 0 to 1.
 */
export function paint(g, x0, y0, w, h, result, { time = 0, part = 1, sharp = 1 } = {}) {
  const whole = (v) => Math.round(v * sharp) / sharp, gap = Math.max(1 / sharp, Math.min(2, w / COLUMNS / 5));
  for (let n = 1; n < COLUMNS * ROWS; n++) {
    const column = n % COLUMNS, row = Math.floor(n / COLUMNS);
    const x = whole(column * w / COLUMNS), y = whole(row * h / ROWS);
    const ahead = part * (COLUMNS + ROWS * 2 + 14) - column - row * 2;
    const state = ahead < 0 ? undefined : result[n - 1];
    if (state === ".") g.fillStyle = part < 1 && ahead < 14 ? "#fff" : COLORS[LETTERS[n]];
    else if (state === "x") g.fillStyle = GRAYS[Math.floor(noise(n, Math.floor(time * 9 + noise(n, 1))) * 12)];
    else g.fillStyle = "#1b1b1f";
    g.fillRect(x0 + x, y0 + y, whole((column + 1) * w / COLUMNS) - x - gap, whole((row + 1) * h / ROWS) - y - gap);
  }
}

/** Which number is at a place, with x and y from 0 to 1. */
export const numberAt = (x, y) => Math.floor(y * ROWS) * COLUMNS + Math.floor(x * COLUMNS);

/** Fills a canvas, and moves only while there is something to see. */
export function grid(canvas) {
  const g = canvas.getContext("2d"), calm = matchMedia("(prefers-reduced-motion: reduce)");
  let result = "", since = -1e9, frame, last = 0;
  const draw = (now = performance.now()) => {
    const { clientWidth: w, clientHeight: h } = canvas, sharp = devicePixelRatio || 1;
    if (canvas.width !== Math.round(w * sharp) || canvas.height !== Math.round(h * sharp)) {
      canvas.width = Math.round(w * sharp);
      canvas.height = Math.round(h * sharp);
    }
    g.setTransform(sharp, 0, 0, sharp, 0, 0);
    g.clearRect(0, 0, w, h);
    const part = calm.matches ? 1 : Math.min(1, (now - since) / 650);
    paint(g, 0, 0, w, h, result, { time: calm.matches ? 0 : now / 1000, part, sharp });
    return part < 1 || !calm.matches && result.includes("x");
  };
  const step = (now) => {
    frame = undefined;
    if (now - last < 30) return go();
    last = now;
    if (draw(now)) go();
  };
  const go = () => { frame ??= requestAnimationFrame(step); };
  new ResizeObserver(() => draw() && go()).observe(canvas);
  return {
    show(next, sweep = true) {
      result = next;
      if (sweep) since = performance.now();
      go();
    },
  };
}
