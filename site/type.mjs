// The page's own typeface. Letters are written down as shapes, and turned into outlines here.
// `node site/type.mjs` writes site/fullstatic.woff2, and site/grain.png, which fills the large headings.
import { writeFileSync } from "node:fs";
import { brotliCompressSync, constants, crc32, deflateSync } from "node:zlib";
import { font } from "../src/font.ts";
import { GRAIN, grain } from "./grain.js";

/** Units per em, and per step of height: 14 steps for a capital, 10 for a small letter, 4 below. */
const EM = 1000, PITCH = 50;
/** The stem of a letter, and the room beside it */
const S = 122, SIDE = 46;

// ── Shapes: x in units, y in steps from the baseline up. Each one says whether a point is inside. ──
/** A box with elliptic corners, whose radii are in steps: top left, top right, bottom right, bottom left. */
const box = (x0, y0, x1, y1, [tl = 0, tr = tl, br = tl, bl = br] = []) => (x, y) => {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const left = x < (x0 + x1) / 2, up = y > (y0 + y1) / 2, r = up ? left ? tl : tr : left ? bl : br;
  if (!r) return true;
  const dx = r - (left ? x - x0 : x1 - x) / PITCH, dy = r - (up ? y1 - y : y - y0);
  return dx <= 0 || dy <= 0 || dx ** 2.4 + dy ** 2.4 <= r ** 2.4;
};
/** A stroke from the bottom to the top, "w" wide. */
const line = (x0, y0, x1, y1, w = S) => (x, y) => {
  const at = x0 + (x1 - x0) * (y - y0) / (y1 - y0);
  return y >= y0 && y <= y1 && x >= at && x <= at + w;
};
const all = (...shapes) => (x, y) => shapes.some((s) => s(x, y));
/** The first shape without the others. */
const cut = (shape, ...holes) => (x, y) => shape(x, y) && !holes.some((s) => s(x, y));
const R = 3.3, I = 1.7;
/** A round letter, with its counter */
const ring = (x0, y0, x1, y1, r = R) => cut(box(x0, y0, x1, y1, [r]), box(x0 + S, y0 + 2, x1 - S, y1 - 2, [Math.max(0.8, r - 1.6)]));
const stem = (x, y0, y1) => box(x, y0, x + S, y1);
const over = (y) => (_, at) => at > y, under = (y) => (_, at) => at < y;
/** Two storeys, as in S, 3 and 5. */
const upper = (w, m, h) => cut(ring(0, m, w, h, 3), box(w / 2, m + 2, w, h - 3));
const lower = (w, m) => cut(ring(0, 0, w, m + 2, 3), box(-1, 3, w / 2, m));

const LETTERS = {
  a: [450, all(cut(box(0, 3, 450, 10, [2.6, R, 0, 0]), box(-1, 6, 450 - S, 8, [0, I, 0, 0]), box(-1, 0, 450 - S, 6.9), under(6)), box(450 - S, 0, 450, 7), cut(box(0, 0, 450, 6, [2.8, 0, 0, 2.8]), box(S, 2, 450 - S, 4, [1, 0, 0, 1])))],
  b: [470, all(ring(0, 0, 470, 10), stem(0, 0, 14))],
  c: [440, cut(ring(0, 0, 440, 10), box(250, 3, 441, 7))],
  d: [470, all(ring(0, 0, 470, 10), stem(470 - S, 0, 14))],
  e: [470, all(cut(ring(0, 0, 470, 10), box(250, 3, 471, 4)), box(S, 4, 470, 6))],
  f: [330, all(cut(box(70, 0, 330, 14, [R, 0, 0, 0]), box(70 + S, -1, 331, 12, [I, 0, 0, 0])), box(0, 8, 310, 10))],
  g: [470, all(ring(0, 0, 470, 10), cut(box(30, -4, 470, 10, [0, 0, R, 0]), box(-1, -2, 470 - S, 11, [0, 0, I, 0])))],
  h: [460, all(stem(0, 0, 14), cut(box(0, -9, 460, 10, [0, R, 0, 0]), box(S, -10, 460 - S, 8, [1, I, 0, 0]), under(0)))],
  i: [S, all(stem(0, 0, 10), stem(0, 12, 14))],
  j: [210, all(cut(box(0, -4, 210, 10, [0, 0, R, 0]), box(-1, -2, 210 - S, 11, [0, 0, I, 0])), stem(210 - S, 12, 14))],
  k: [460, all(stem(0, 0, 14), line(S, 3.4, 460 - S - 26, 10, S + 26), line(460 - S - 26, 0, 190, 6.4, S + 26))],
  l: [S, stem(0, 0, 14)],
  m: [740, cut(box(0, -9, 740, 10, [0, R, 0, 0]), box(S, -10, 370 - S / 2, 8, [1, I, 0, 0]), box(370 + S / 2, -10, 740 - S, 8, [1, I, 0, 0]), under(0))],
  n: [460, cut(box(0, -9, 460, 10, [0, R, 0, 0]), box(S, -10, 460 - S, 8, [1, I, 0, 0]), under(0))],
  o: [480, ring(0, 0, 480, 10)],
  p: [470, all(ring(0, 0, 470, 10), stem(0, -4, 10))],
  q: [470, all(ring(0, 0, 470, 10), stem(470 - S, -4, 10))],
  r: [320, cut(box(0, 0, 320, 10, [0]), box(S, -1, 321, 8, [1, 0, 0, 0]))],
  s: [430, all(upper(430, 4, 10), lower(430, 4))],
  t: [330, all(cut(box(70, 0, 330, 13, [0, 0, 0, R]), box(70 + S, 2, 331, 14, [0, 0, 0, I])), box(0, 8, 320, 10))],
  u: [460, cut(box(0, 0, 460, 19, [0, 0, 0, R]), box(S, 2, 460 - S, 20, [0, 0, 1, I]), over(10))],
  v: [470, all(line(165, 0, 0, 10, 140), line(165, 0, 330, 10, 140))],
  w: [700, all(line(130, 0, 0, 10, 130), line(130, 0, 285, 10, 130), line(440, 0, 285, 10, 130), line(440, 0, 570, 10, 130))],
  x: [460, all(line(0, 0, 310, 10, 150), line(310, 0, 0, 10, 150))],
  y: [470, all(line(165, 0, 0, 10, 140), line(85, -4, 330, 10, 140), box(20, -4, 180, -2))],
  z: [420, all(box(0, 0, 420, 2), box(0, 8, 420, 10), line(0, 1.5, 270, 8.5, 150))],
  A: [560, all(line(0, 0, 205, 14, 150), line(410, 0, 205, 14, 150), box(110, 3, 450, 5))],
  B: [510, all(ring(0, 6, 485, 14, 3), ring(0, 0, 510, 8, 3), stem(0, 0, 14))],
  C: [520, cut(ring(0, 0, 520, 14, 3.8), box(300, 4, 521, 10))],
  D: [530, all(ring(0, 0, 530, 14, 4), stem(0, 0, 14))],
  E: [440, all(stem(0, 0, 14), box(0, 0, 440, 2), box(0, 6, 410, 8), box(0, 12, 440, 14))],
  F: [430, all(stem(0, 0, 14), box(0, 6, 400, 8), box(0, 12, 430, 14))],
  G: [530, all(cut(ring(0, 0, 530, 14, 3.8), box(300, 7, 531, 10)), box(290, 5, 530, 7), stem(530 - S, 0, 7))],
  H: [520, all(stem(0, 0, 14), stem(520 - S, 0, 14), box(0, 6, 520, 8))],
  I: [S, stem(0, 0, 14)],
  J: [440, cut(ring(0, 0, 440, 28, R), over(14), box(-1, 4, 200, 15))],
  K: [530, all(stem(0, 0, 14), line(S, 5, 530 - S - 34, 14, S + 34), line(530 - S - 34, 0, 200, 9, S + 34))],
  L: [420, all(stem(0, 0, 14), box(0, 0, 420, 2))],
  M: [660, all(stem(0, 0, 14), stem(660 - S, 0, 14), line(265, 4, 0, 14, 130), line(265, 4, 530, 14, 130))],
  N: [540, all(stem(0, 0, 14), stem(540 - S, 0, 14), line(390, 0, 0, 14, 150))],
  O: [550, ring(0, 0, 550, 14, 4)],
  P: [500, all(ring(0, 5, 500, 14, R), stem(0, 0, 14))],
  Q: [550, all(ring(0, 0, 550, 14, 4), line(420, -1, 270, 5, 130))],
  R: [520, all(ring(0, 6, 500, 14, 3), stem(0, 0, 14), line(370, 0, 240, 6.5, 150))],
  S: [500, all(upper(500, 6, 14), lower(500, 6))],
  T: [500, all(stem(250 - S / 2, 0, 14), box(0, 12, 500, 14))],
  U: [520, cut(ring(0, 0, 520, 28, 3.8), over(14))],
  V: [560, all(line(205, 0, 0, 14, 150), line(205, 0, 410, 14, 150))],
  W: [800, all(line(150, 0, 0, 14, 140), line(150, 0, 330, 14, 140), line(510, 0, 330, 14, 140), line(510, 0, 660, 14, 140))],
  X: [540, all(line(0, 0, 380, 14, 160), line(380, 0, 0, 14, 160))],
  Y: [540, all(line(195, 6, 0, 14, 150), line(195, 6, 390, 14, 150), stem(270 - S / 2, 0, 7))],
  Z: [490, all(box(0, 0, 490, 2), box(0, 12, 490, 14), line(0, 1.5, 330, 12.5, 160))],
  0: [500, ring(0, 0, 500, 14, 3.8)],
  1: [500, all(stem(210, 0, 14), box(70, 0, 480, 2), line(60, 9, 210, 14, 120))],
  2: [500, all(cut(ring(0, 6, 500, 14, 3.4), box(-1, 5, 260, 11)), box(0, 0, 500, 2), cut(box(0, 1, 500, 8, [3.4, 0, 3.4, 0]), box(S, 1, 501, 6, [I, 0, 0, 0]), over(8)))],
  3: [500, all(cut(ring(0, 6, 490, 14, 3), box(-1, 5, 230, 11)), cut(ring(0, 0, 500, 8, 3), box(-1, 3, 230, 9)), box(160, 6, 400, 8))],
  4: [520, all(stem(300, 0, 14), box(0, 3, 520, 5), line(0, 4, 230, 14, 150))],
  5: [500, all(box(20, 12, 470, 14), box(20, 6, 20 + S, 14), cut(ring(0, 0, 500, 9, 3.4), box(-1, 3, 230, 7)))],
  6: [500, all(cut(ring(0, 0, 500, 14, 3.8), box(260, 6, 501, 11)), ring(0, 0, 500, 9, 3.4))],
  7: [480, all(box(0, 12, 480, 14), line(110, 0, 330, 12.5, 150))],
  8: [500, all(ring(12, 6, 488, 14, 3), ring(0, 0, 500, 8, 3))],
  9: [500, all(cut(ring(0, 0, 500, 14, 3.8), box(-1, 3, 240, 8)), ring(0, 5, 500, 14, 3.4))],
  ".": [S, box(0, 0, S, 2)],
  ",": [S, all(box(0, 0, S, 2), box(30, -2, S, 0.1))],
  ":": [S, all(box(0, 0, S, 2), box(0, 7, S, 9))],
  "!": [S, all(box(0, 0, S, 2), box(0, 4, S, 14))],
  "?": [470, all(cut(ring(0, 5, 470, 14, 3.2), box(-1, 4, 200, 11)), stem(170, 4, 7), box(170, 0, 170 + S, 2), box(170, 5, 300, 7))],
  "'": [S, box(0, 10, S, 14)],
  "’": [S, box(0, 10, S, 14)],
  "-": [280, box(0, 5, 280, 7)],
  "+": [440, all(box(0, 5, 440, 7), box(220 - S / 2, 2, 220 + S / 2, 10))],
  "/": [380, line(0, -1, 250, 15, 130)],
  "$": [500, all(upper(500, 6, 14), lower(500, 6), box(205, -2, 295, 16))],
  "%": [760, all(cut(box(0, 8, 300, 14, [2.4]), box(95, 10, 205, 12, [0.8])), cut(box(460, 0, 760, 6, [2.4]), box(555, 2, 665, 4, [0.8])), line(170, 0, 480, 14, 110))],
};
/** Slanted letters stand closer to their neighbors, and so does what is short. */
const NARROW = { v: 18, w: 18, x: 18, y: 18, A: 14, V: 14, W: 14, X: 18, Y: 10, T: 18, k: 34, K: 34, r: 34, f: 26, t: 26, L: 34, F: 34, 7: 34, ".": 44 };

// ── Outlines: walk around each shape, inside on the right, and keep only the points that matter. ──
const GRID = 5;
/** Where the edge of a shape lies between a point inside and one outside. */
const edge = (inside, [ax, ay], [bx, by]) => {
  for (let k = 0; k < 9; k++) {
    const x = (ax + bx) / 2, y = (ay + by) / 2;
    if (inside(x, y / PITCH)) [ax, ay] = [x, y]; else [bx, by] = [x, y];
  }
  return [(ax + bx) / 2, (ay + by) / 2];
};
function outlines([w, inside]) {
  // The grid lies between the numbers that shapes are made of, so that no edge runs along it.
  const at = ([i, j]) => [i * GRID - 6.85, j * GRID - 4 * PITCH - 6.85], on = ([i, j]) => { const [x, y] = at([i, j]); return inside(x, y / PITCH); };
  /** For each place where an outline crosses the grid: the point there, and the place where it goes on */
  const next = new Map();
  for (let i = 0; i * GRID < w + 20; i++) for (let j = 0; j * GRID < 21 * PITCH; j++) {
    const cell = [[i, j], [i, j + 1], [i + 1, j + 1], [i + 1, j]], is = cell.map(on), into = [], out = [];
    cell.forEach((a, k) => {
      const b = cell[(k + 1) % 4], was = is[k];
      if (was === is[(k + 1) % 4]) return;
      const name = [a, b].map(String).sort().join(), point = was ? edge(inside, at(a), at(b)) : edge(inside, at(b), at(a));
      (was ? out : into).push([name, point]);
    });
    out.forEach(([name, point], k) => next.set(name, [point, into[into.length > 1 && is[0] ? 1 - k : k][0]]));
  }
  const found = [];
  while (next.size) {
    const loop = [];
    for (let [k] = next.keys(); next.has(k);) {
      const [point, to] = next.get(k);
      next.delete(k);
      loop.push(point);
      k = to;
    }
    found.push(corners(simple(loop)));
  }
  return found.filter((l) => l.length > 2).map((l) => l.map((p) => p.map(Math.round)));
}
/** Leaves out points that are less than a unit off the line between others. */
function simple(loop) {
  const off = ([x, y], [ax, ay], [bx, by]) => Math.abs((bx - ax) * (ay - y) - (ax - x) * (by - ay)) / (Math.hypot(bx - ax, by - ay) || 1);
  const part = (from, to) => {
    let far = 0.9, at = 0;
    for (let i = from + 1; i < to; i++) {
      const d = off(loop[i], loop[from], loop[to % loop.length]);
      if (d > far) [far, at] = [d, i];
    }
    return at ? [...part(from, at), ...part(at, to)] : [loop[from]];
  };
  const start = loop.reduce((m, p, i) => p[0] + p[1] < loop[m][0] + loop[m][1] ? i : m, 0);
  loop = [...loop.slice(start), ...loop.slice(0, start)];
  const half = loop.reduce((m, p, i) => Math.hypot(p[0] - loop[0][0], p[1] - loop[0][1]) > Math.hypot(loop[m][0] - loop[0][0], loop[m][1] - loop[0][1]) ? i : m, 0);
  return [...part(0, half), ...part(half, loop.length)];
}
/** The grid cuts a sharp corner a little. This puts it back where the two edges meet. */
function corners(loop) {
  const out = [...loop];
  for (let i = 0; i < out.length && out.length > 3; i++) {
    const [a, b, c, d] = [0, 1, 2, 3].map((k) => out[(i + k) % out.length]), long = (p, q) => Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (long(b, c) > GRID * 1.6 || long(a, b) < GRID * 3 || long(c, d) < GRID * 3) continue;
    const [ux, uy, vx, vy] = [b[0] - a[0], b[1] - a[1], d[0] - c[0], d[1] - c[1]], turn = ux * vy - uy * vx;
    if (Math.abs(turn) < 0.2 * long(a, b) * long(c, d)) continue;
    const t = ((c[0] - a[0]) * vy - (c[1] - a[1]) * vx) / turn, meet = [a[0] + ux * t, a[1] + uy * t];
    if (long(meet, b) > GRID * 2) continue;
    out[(i + 1) % out.length] = meet;
    out.splice((i + 2) % out.length, 1);
  }
  return out;
}

const glyphs = new Map([[32, []]]), widths = new Map([[0, 500], [32, 260]]);
for (const [letter, shape] of Object.entries(LETTERS)) {
  const code = letter.charCodeAt(0), side = SIDE - (NARROW[letter] ? NARROW[letter] - 6 : 0);
  glyphs.set(code, outlines(shape).map((o) => o.map(([x, y]) => [x + side, y])));
  widths.set(code, shape[0] + 2 * side);
}
const sfnt = font("fullstatic", EM, 760, 240, (code) => widths.get(code), glyphs);

// ── WOFF2: the same tables, compressed together ──
const u16 = (n) => [n >> 8 & 255, n & 255], u32 = (n) => [...u16(n >>> 16), ...u16(n)], tagged = (s) => [...s].map((c) => c.charCodeAt(0));
const KNOWN = { cmap: 0, head: 1, hhea: 2, hmtx: 3, maxp: 4, name: 5, "OS/2": 6, post: 7, glyf: 0xc0 | 10, loca: 0xc0 | 11 };
const v = new DataView(sfnt.buffer), tables = Array.from({ length: v.getUint16(4) }, (_, i) => {
  const e = 12 + i * 16;
  return { tag: String.fromCharCode(...sfnt.slice(e, e + 4)), data: sfnt.slice(v.getUint32(e + 8), v.getUint32(e + 8) + v.getUint32(e + 12)) };
});
const base128 = (n) => { const out = [n & 127]; while (n >>= 7) out.unshift(n & 127 | 128); return out; };
const list = tables.flatMap(({ tag, data }) => [KNOWN[tag], ...base128(data.length)]);
const body = brotliCompressSync(Buffer.concat(tables.map((t) => t.data)), { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_FONT } });
const length = 48 + list.length + body.length, pad = -length & 3;
writeFileSync(new URL("fullstatic.woff2", import.meta.url), Buffer.concat([Buffer.from([
  ...tagged("wOF2"), ...u32(0x10000), ...u32(length + pad), ...u16(tables.length), 0, 0, ...u32(sfnt.length), ...u32(body.length), ...u16(1), 0, 0, ...u32(0), ...u32(0), ...u32(0), ...u32(0), ...u32(0), ...list,
]), body, Buffer.alloc(pad)]));
console.log(`${glyphs.size} characters, ${(length / 1024).toFixed(1)} KB`);

// ── The picture ──
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]), n = Buffer.alloc(4), sum = Buffer.alloc(4);
  n.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc32(body));
  return Buffer.concat([n, body, sum]);
};
const { w, h } = GRAIN, gray = grain(1), shades = [...new Set(gray)].sort((a, b) => a - b);
// Four bits for each grain, which say what shade it has.
const dots = Buffer.concat(Array.from({ length: h }, (_, y) => Buffer.from([0, ...Array.from({ length: w / 2 }, (_, x) => shades.indexOf(gray[y * w + 2 * x]) << 4 | shades.indexOf(gray[y * w + 2 * x + 1]))])));
writeFileSync(new URL("grain.png", import.meta.url), Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk("IHDR", Buffer.from([...u32(w), ...u32(h), 4, 3, 0, 0, 0])),
  chunk("PLTE", Buffer.from(shades.flatMap((s) => [s, s, s]))),
  chunk("IDAT", deflateSync(dots, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]));
