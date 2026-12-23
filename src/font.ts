/** Points in font units, clockwise. A glyph is a list of outlines. */
export type Outline = [x: number, y: number][];

/**
 * Writes a TrueType font. "advance" is how wide the characters are: all of them, or each one, with 0 for the missing one.
 * "more" adds tables, such as those of a variable font, or replaces them.
 */
export function font(
  name: string, em: number, ascent: number, descent: number, advance: number | ((code: number) => number),
  glyphs: Map<number, Outline[]>, more: Record<string, Uint8Array> = {},
) {
  const codes = [...glyphs.keys()].sort((a, b) => a - b);
  const bytes = (n: number, fill: (v: DataView) => void) => {
    const b = new Uint8Array(n + 3 & ~3); // tables start at multiples of 4
    fill(new DataView(b.buffer));
    return { b, n };
  };
  const wide = typeof advance === "number" ? () => advance : advance;
  /** 16-bit numbers, one after another. */
  const words = (...w: number[]) => bytes(w.length * 2, (v) => w.forEach((x, i) => v.setUint16(i * 2, x & 0xffff)));

  // The first glyph is the one for missing characters. It is empty.
  const outlines = [[], ...codes.map((c) => glyphs.get(c)!)].map((g) => {
    if (!g.length) return new Uint8Array(0);
    const points = g.flat(), xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
    let end = -1, x = 0, y = 0;
    const head = [g.length, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), ...g.map((o) => end += o.length), 0];
    const dx = points.map((p) => { const d = p[0] - x; x = p[0]; return d; });
    const dy = points.map((p) => { const d = p[1] - y; y = p[1]; return d; });
    const size = head.length * 2 + points.length * 5;
    return bytes(size, (v) => {
      head.forEach((n, i) => v.setInt16(i * 2, n));
      const at = head.length * 2;
      points.forEach((_, i) => v.setUint8(at + i, 1));
      [...dx, ...dy].forEach((n, i) => v.setInt16(at + points.length + i * 2, n));
    }).b;
  });
  const loca = [0];
  for (const o of outlines) loca.push(loca.at(-1)! + o.length);
  const all = codes.flatMap((c) => glyphs.get(c)!.flat());
  const box = [0, 1].flatMap((i) => [all.reduce((m, p) => Math.min(m, p[i]!), 0), all.reduce((m, p) => Math.max(m, p[i]!), 0)]);
  const [x0, x1, y0, y1] = box as [number, number, number, number], count = outlines.length;

  // Characters in a row share an entry.
  const runs: [from: number, to: number, glyph: number][] = [];
  codes.forEach((c, i) => {
    const last = runs.at(-1);
    if (last && last[1] === c - 1) last[1] = c; else runs.push([c, c, i + 1]);
  });
  runs.push([0xffff, 0xffff, 0]);
  const n = runs.length, power = 2 ** Math.floor(Math.log2(n));
  const cmap = words(0, 1, 3, 1, 0, 12, 4, 16 + n * 8, 0, n * 2, power * 2, Math.log2(power), (n - power) * 2,
    ...runs.map((r) => r[1]), 0, ...runs.map((r) => r[0]), ...runs.map((r) => r[2] - r[0]), ...runs.map(() => 0));
  const names = [1, 2, 4, 6].map((id) => [id, id === 2 ? "Regular" : id === 6 ? name.replaceAll(" ", "") : name] as const);
  let at = 0;
  const tables: Record<string, { b: Uint8Array; n: number }> = Object.fromEntries(Object.entries({
    "OS/2": bytes(96, (v) => {
      [4, wide(0), 400, 5].forEach((x, i) => v.setUint16(i * 2, x));
      v.setUint16(62, 64);
      v.setUint16(64, codes[0]!);
      v.setUint16(66, codes.at(-1)!);
      [ascent, -descent, 0, ascent, descent].forEach((x, i) => v.setInt16(68 + i * 2, x));
    }),
    cmap,
    glyf: bytes(loca.at(-1)!, (v) => outlines.forEach((o, i) => new Uint8Array(v.buffer).set(o, loca[i]))),
    head: bytes(54, (v) => {
      v.setUint32(0, 0x10000);
      v.setUint32(4, 0x10000);
      v.setUint32(12, 0x5f0f3cf5);
      v.setUint16(16, 3);
      v.setUint16(18, em);
      [x0, y0, x1, y1].forEach((x, i) => v.setInt16(36 + i * 2, x));
      v.setUint16(46, 8);
      v.setInt16(48, 2);
      v.setInt16(50, 1);
    }),
    hhea: words(1, 0, ascent, -descent, 0, Math.max(...codes.map(wide)), x0, 0, x1, 1, 0, 0, 0, 0, 0, 0, 0, count),
    hmtx: bytes(count * 4, (v) => outlines.forEach((o, i) => {
      v.setUint16(i * 4, wide(i ? codes[i - 1]! : 0));
      if (o.length) v.setInt16(i * 4 + 2, new DataView(o.buffer).getInt16(2));
    })),
    loca: bytes(loca.length * 4, (v) => loca.forEach((l, i) => v.setUint32(i * 4, l))),
    maxp: words(1, 0, count, Math.max(...codes.map((c) => glyphs.get(c)!.flat().length)), Math.max(...codes.map((c) => glyphs.get(c)!.length)), 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0),
    name: words(0, names.length, 6 + names.length * 12,
      ...names.flatMap(([id, s]) => { const r = [3, 1, 0x409, id, s.length * 2, at]; at += s.length * 2; return r; }),
      ...names.flatMap(([, s]) => [...s].map((c) => c.charCodeAt(0)))),
    post: bytes(32, (v) => { v.setUint32(0, 0x30000); v.setUint32(12, 1); }),
    ...Object.fromEntries(Object.entries(more).map(([tag, b]) => [tag, bytes(b.length, (v) => new Uint8Array(v.buffer).set(b))])),
  }).sort(([a], [b]) => a < b ? -1 : 1));
  const tags = Object.keys(tables), size = tags.reduce((s, t) => s + tables[t]!.b.length, 12 + tags.length * 16);
  const out = new Uint8Array(size), v = new DataView(out.buffer);
  const sum = (b: Uint8Array) => { const d = new DataView(b.buffer); let s = 0; for (let i = 0; i < b.length; i += 4) s = s + d.getUint32(i) >>> 0; return s; };
  const top = 2 ** Math.floor(Math.log2(tags.length));
  [0x0001, 0, tags.length, top * 16, Math.log2(top), (tags.length - top) * 16].forEach((x, i) => v.setUint16(i * 2, x));
  let to = 12 + tags.length * 16;
  tags.forEach((t, i) => {
    const { b, n } = tables[t]!, e = 12 + i * 16;
    [...t].forEach((c, k) => out[e + k] = c.charCodeAt(0));
    v.setUint32(e + 4, sum(b));
    v.setUint32(e + 8, to);
    v.setUint32(e + 12, n);
    out.set(b, to);
    to += b.length;
  });
  v.setUint32(12 + tags.length * 16 + tags.slice(0, tags.indexOf("head")).reduce((s, t) => s + tables[t]!.b.length, 0) + 8, 0xb1b0afba - sum(out) >>> 0);
  return out;
}
