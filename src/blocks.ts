/**
 * A font for the characters that programs draw with: lines, boxes, blocks and braille. Those of installed fonts do not
 * meet when rows have space between them, or are not there at all. These are made for the size of the terminal's cells.
 */
import { font, type Outline } from "./font.ts";

// For each character from U+2500 on, its arms: up, right, down and left, each absent, light, heavy or double.
const ARMS = "44881122000000000000000014182428509060a00509060a4181428215191625261a292a519152616292a1a25494589864a468a84585498946864a8a5595" +
  "5999566566965aa5699aa9a66aaa00000000cc331c343cd070f00d070fc143c31d373fd173f3dc74fccd47cfdd77ff00000000000000400104108002082048218412";

/** `w` × `h` is a cell, `base` its baseline from the top, and `size` the font's size, all in CSS pixels. */
export function blocks(w: number, h: number, base: number, size: number) {
  const em = 2048, k = em / size, glyphs = new Map<number, Outline[]>();
  const light = Math.max(1, Math.round(size / 13)), heavy = light * 2 + (light > 1 ? 0 : 1), X = w / 2, Y = Math.round((h - light) / 2) + light / 2;
  // Shapes that reach an edge go a little beyond it, so that no seam shows between two cells.
  const px = (x: number) => Math.round((x <= 0 ? -0.5 : x >= w ? w + 0.5 : x) * k);
  const py = (y: number) => Math.round((base - (y <= 0 ? -2 : y >= h ? h + 2 : y)) * k);
  const rect = (x0: number, y0: number, x1: number, y1: number): Outline => [[px(x0), py(y0)], [px(x1), py(y0)], [px(x1), py(y1)], [px(x0), py(y1)]];
  /** A line with a width, from point to point. */
  const path = (points: [number, number][], t: number): Outline => {
    const side = points.map(([x, y], i) => {
      const a = points[Math.max(0, i - 1)]!, b = points[Math.min(points.length - 1, i + 1)]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      return [x, y, (b[1] - a[1]) / l * t / 2, (a[0] - b[0]) / l * t / 2] as const;
    });
    const at = (x: number, y: number): [number, number] => [Math.round(x * k), Math.round((base - y) * k)];
    const all = [...side.map(([x, y, a, b]) => at(x + a, y + b)), ...side.reverse().map(([x, y, a, b]) => at(x - a, y - b))];
    // Clockwise, so that shapes that overlap add up
    const area = all.reduce((s, p, i) => { const q = all[(i + 1) % all.length]!; return s + p[0] * q[1] - q[0] * p[1]; }, 0);
    return area > 0 ? all.reverse() : all;
  };

  for (let i = 0; i < 128; i++) {
    const v = parseInt(ARMS.slice(i * 2, i * 2 + 2), 16), arms = [v & 3, v >> 2 & 3, v >> 4 & 3, v >> 6];
    if (!v) continue;
    const wide = (a: number, b: number) => Math.max(...[a, b].map((n) => n === 2 ? heavy : n === 3 ? light * 3 : n ? light : 0)) / 2;
    const out: Outline[] = [];
    arms.forEach((n, d) => {
      if (!n) return;
      const upright = !(d & 1), after = d === 1 || d === 2; // away from the start: to the right, or down
      const [mid, cross, end] = upright ? [Y, X, h] : [X, Y, w];
      const line = (off: number, t: number, from: number) => {
        const a = cross + off - t / 2, b = cross + off + t / 2, [s, e] = after ? [mid + from, end] : [0, mid - from];
        out.push(upright ? rect(a, s, b, e) : rect(s, a, e, b));
      };
      const [before, behind] = [arms[upright ? 3 : 0]!, arms[upright ? 1 : 2]!];
      if (n < 3) {
        const other = arms[d ^ 2] === 3 ? 0 : wide(before, behind);
        return line(0, n === 2 ? heavy : light, before === 3 || behind === 3 ? before && behind && !arms[d ^ 2] ? light : -light * 1.5 : -other);
      }
      // Two lines. Each ends where it meets a line of the crossing arm on its side, or goes around the corner.
      for (const [off, here, there] of [[-light, before, behind], [light, behind, before]] as const)
        line(off, light, here ? here === 3 ? light / 2 : -light / 2 : there === 3 ? -light * 1.5 : -light / 2);
    });
    glyphs.set(0x2500 + i, out);
  }
  // Lines with gaps
  for (const [code, n, t, upright] of [
    [0x2504, 3, light, 0], [0x2505, 3, heavy, 0], [0x2506, 3, light, 1], [0x2507, 3, heavy, 1], [0x2508, 4, light, 0], [0x2509, 4, heavy, 0],
    [0x250a, 4, light, 1], [0x250b, 4, heavy, 1], [0x254c, 2, light, 0], [0x254d, 2, heavy, 0], [0x254e, 2, light, 1], [0x254f, 2, heavy, 1],
  ] as const) glyphs.set(code, Array.from({ length: n }, (_, i) => {
    const s = (upright ? h : w) / n, a = s * (i + 0.2), b = s * (i + 0.8);
    return upright ? rect(X - t / 2, a, X + t / 2, b) : rect(a, Y - t / 2, b, Y + t / 2);
  }));
  // Round corners and diagonals
  const r = Math.min(X, Y);
  [[1, 1], [-1, 1], [-1, -1], [1, -1]].forEach(([sx, sy], i) => {
    const cx = X + sx! * r, cy = Y + sy! * r;
    const arc = Array.from({ length: 9 }, (_, n): [number, number] => [cx - sx! * r * Math.cos(n / 8 * Math.PI / 2), cy - sy! * r * Math.sin(n / 8 * Math.PI / 2)]);
    glyphs.set(0x256d + i, [path([[X, sy! > 0 ? h + 2 : -2], ...arc, [sx! > 0 ? w + 0.5 : -0.5, Y]], light)]);
  });
  const rising = path([[0, h], [w, 0]], light), falling = path([[0, 0], [w, h]], light);
  glyphs.set(0x2571, [rising]).set(0x2572, [falling]).set(0x2573, [rising, falling]);

  // Blocks: halves, eighths and quarters
  glyphs.set(0x2580, [rect(0, 0, w, h / 2)]).set(0x2590, [rect(X, 0, w, h)]).set(0x2594, [rect(0, 0, w, h / 8)]).set(0x2595, [rect(w * 7 / 8, 0, w, h)]);
  for (let i = 1; i <= 8; i++) glyphs.set(0x2580 + i, [rect(0, h * (1 - i / 8), w, h)]);
  for (let i = 1; i < 8; i++) glyphs.set(0x2590 - i, [rect(0, 0, w * i / 8, h)]);
  [4, 8, 1, 13, 9, 7, 11, 2, 6, 14].forEach((q, i) => glyphs.set(0x2596 + i, [
    q & 1 && rect(0, 0, X, h / 2), q & 2 && rect(X, 0, w, h / 2), q & 4 && rect(0, h / 2, X, h), q & 8 && rect(X, h / 2, w, h),
  ].filter((x): x is Outline => !!x)));
  // Shades: a quarter, half, and three quarters of the dots
  for (const [i, on] of [[0, (x: number, y: number) => !(y & 1) && !((x + (y >> 1)) & 1)], [1, (x: number, y: number) => !((x + y) & 1)], [2, (x: number, y: number) => !!(y & 1) || !!((x + (y >> 1)) & 1)]] as const) {
    const dots: Outline[] = [];
    for (let y = 0; y < 8; y++) for (let x = 0; x < 4; x++) if (on(x, y)) dots.push(rect(x * w / 4 || 0.01, y * h / 8 || 0.01, (x + 1) * w / 4 - 0.01, (y + 1) * h / 8 - 0.01));
    glyphs.set(0x2591 + i, dots);
  }
  // Braille, which spinners and charts use
  const dot = Math.min(w / 4, h / 8) * 0.62;
  for (let b = 0; b < 256; b++) glyphs.set(0x2800 + b, [0, 1, 2, 6, 3, 4, 5, 7].flatMap((bit, i) => {
    if (!(b >> bit & 1)) return [];
    const x = w * (i < 4 ? 0.28 : 0.72), y = h * (0.2 + (i & 3) * 0.2);
    return [Array.from({ length: 8 }, (_, n): [number, number] => [Math.round((x + dot * Math.sin(n * Math.PI / 4)) * k), Math.round((base - y + dot * Math.cos(n * Math.PI / 4)) * k)])];
  }));
  return font("fullstatic blocks", em, Math.round(base * k), Math.round((h - base) * k), Math.round(w * k), glyphs);
}
export const BLOCKS_RANGE = "U+2500-259F, U+2800-28FF";
