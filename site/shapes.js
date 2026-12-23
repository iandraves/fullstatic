// The shapes of the scene, as triangles: x, y, z and the direction the surface faces, for each corner.

/** A slab: its width, depth and height, and the radius of its corners */
export const SLAB = { w: 3, d: 2, h: 0.055 }, ROUND = 0.09;
/** The screen on top of it, inside a thin frame */
export const MARGIN = 0.014, SCREEN = { w: SLAB.w - 2 * MARGIN, d: SLAB.d - 2 * MARGIN };
/** The size that pictures for it are drawn at */
export const PICTURE = { w: 800, h: 531 };
/** The key on the top slab that starts everything */
export const KEY = { w: 1.16, d: 0.46, h: 0.13, round: 0.1 };

/** A box from 0 to 1 in height, without its bottom. */
export const cube = (() => {
  const v = [], h = 0.5;
  const face = (n, a, b, c, d) => { for (const q of [a, b, c, a, c, d]) v.push(...q, ...n); };
  face([0, 1, 0], [-h, 1, -h], [-h, 1, h], [h, 1, h], [h, 1, -h]);
  face([0, 0, 1], [-h, 0, h], [h, 0, h], [h, 1, h], [-h, 1, h]);
  face([1, 0, 0], [h, 0, h], [h, 0, -h], [h, 1, -h], [h, 1, h]);
  face([-1, 0, 0], [-h, 0, -h], [-h, 0, h], [-h, 1, h], [-h, 1, -h]);
  face([0, 0, -1], [h, 0, -h], [-h, 0, -h], [-h, 1, -h], [h, 1, -h]);
  return new Float32Array(v);
})();

/** A solid block with round corners and edges. "bevel" is the radius of its edges. */
export function block({ w, d, h }, round, bevel) {
  const STEPS = 12, v = [], rings = [];
  // An outline of the block at a height, moved in by "inset". Its surface faces "out" and "up".
  const ring = (inset, y, out, up) => {
    const points = [];
    for (const [cx, cz, quarter] of [[1, 1, 0], [-1, 1, 1], [-1, -1, 2], [1, -1, 3]]) {
      for (let k = 0; k <= STEPS; k++) {
        const a = (quarter + k / STEPS) * Math.PI / 2, x = Math.cos(a), z = Math.sin(a);
        points.push([cx * (w / 2 - round) + x * (round - inset), y, cz * (d / 2 - round) + z * (round - inset), x * out, up, z * out]);
      }
    }
    rings.push(points);
  };
  for (let k = 0; k <= 5; k++) {
    const a = (1 - k / 5) * Math.PI / 2;
    ring(bevel * (1 - Math.cos(a)), h / 2 - bevel * (1 - Math.sin(a)), Math.cos(a), Math.sin(a));
  }
  for (let k = 0; k <= 4; k++) {
    const a = (-k / 4) * Math.PI / 2;
    ring(bevel * (1 - Math.cos(a)), -h / 2 + bevel * (1 + Math.sin(a)), Math.cos(a), Math.sin(a));
  }
  for (let r = 0; r + 1 < rings.length; r++) {
    const above = rings[r], below = rings[r + 1], n = above.length;
    for (let i = 0; i < n; i++) {
      const a = above[i], b = above[(i + 1) % n], c = below[(i + 1) % n], e = below[i];
      v.push(...a, ...b, ...c, ...a, ...c, ...e);
    }
  }
  // The top and the bottom
  for (const [points, y, up] of [[rings[0], h / 2, 1], [rings.at(-1), -h / 2, -1]]) {
    points.forEach((p, i) => {
      const q = points[(i + 1) % points.length];
      v.push(0, y, 0, 0, up, 0, ...p.slice(0, 3), 0, up, 0, ...q.slice(0, 3), 0, up, 0);
    });
  }
  return new Float32Array(v);
}
