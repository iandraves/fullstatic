// The city, and how vans move through it. The server and the page both use this file.

/** Corners from left to right, and from top to bottom */
export const WIDE = 13, HIGH = 8;
/** How long a van needs from one corner to the next, in milliseconds */
const BLOCK = 1100;

/** Where a van is at a time. A route is a list of [x, y, when]. */
export function position(route, now) {
  const next = route.findIndex(([, , when]) => when > now);
  if (next < 1) return route.at(next).slice(0, 2);
  const [x0, y0, from] = route[next - 1], [x1, y1, to] = route[next], part = (now - from) / (to - from);
  return [x0 + (x1 - x0) * part, y0 + (y1 - y0) * part];
}

/** The next corner that a van comes to, and when. */
export function corner(route, now) {
  const [x, y] = position(route, now), [toX, toY] = route.find(([, , when]) => when > now) ?? route.at(-1);
  const at = [toX > x ? Math.ceil(x) : Math.floor(x), toY > y ? Math.ceil(y) : Math.floor(y)];
  return [...at, now + (Math.abs(at[0] - x) + Math.abs(at[1] - y)) * BLOCK];
}

/** The route from where a van is now, along all its stops. */
export function drive(route, stops, now) {
  const way = [[...position(route, now).map((v) => Number(v.toFixed(3))), now], corner(route, now)];
  const go = (x, y) => {
    const [x0, y0, when] = way.at(-1), blocks = Math.abs(x - x0) + Math.abs(y - y0);
    if (blocks) way.push([x, y, when + blocks * BLOCK]);
  };
  for (const [x, y] of stops) {
    // Straight on as far as it helps, then around the corner.
    const [[x0, y0], [x1, y1]] = way.slice(-2);
    if (x0 !== x1) go(x, y1);
    else go(x1, y);
    go(x, y);
  }
  return way;
}

/** When a route first comes past a corner. */
export function arrival(route, x, y) {
  for (let i = 1; i < route.length; i++) {
    const [x0, y0] = route[i - 1], [x1, y1, when] = route[i], left = Math.abs(x1 - x) + Math.abs(y1 - y);
    if (Math.abs(x - x0) + Math.abs(y - y0) + left === Math.abs(x1 - x0) + Math.abs(y1 - y0)) return when - left * BLOCK;
  }
}

/** What is left of a route: where the van is now, and every turn after that. */
export const ahead = (route, now) => [position(route, now), ...route.filter(([, , when]) => when > now)];

// ── The map, 800 wide and 436 high ──
export const COLORS = ["#1450ff", "#00a66a", "#f59300", "#8b3dff"];
/** Where a corner is on the map. */
export const place = (x, y) => [40 + x * 60, 22 + y * 56];
/** The corner that is closest to a point on the map. */
export const nearest = (left, top) => [
  Math.max(0, Math.min(WIDE - 1, Math.round((left - 40) / 60))),
  Math.max(0, Math.min(HIGH - 1, Math.round((top - 22) / 56))),
];
/** The buildings between the streets, as [left, top, width, height, floors, color]. A park has no floors. */
export function blocks() {
  const all = [];
  for (let y = 0; y < HIGH - 1; y++) for (let x = 0; x < WIDE - 1; x++) {
    const seed = Math.imul(x * 131 + y * 977 + 7, 2654435761) >>> 24, [left, top] = place(x, y).map((v) => v + 11), wide = 38, high = 34;
    if (seed % 13 === 5) all.push([left, top, wide, high, 0, "#dcf0df"]);
    else if (seed % 3 === 0) all.push([left, top, wide, high, 1 + seed % 4, "#e6e8ee"]);
    else if (seed % 3 === 1) all.push(
      [left, top, 17, high, 1 + seed % 5, "#e6e8ee"],
      [left + 20, top, 18, high, 1 + seed % 3, "#eceef2"],
    );
    else all.push(
      [left, top, wide, 15, 1 + seed % 4, "#eceef2"],
      [left, top + 18, wide, 16, 1 + seed % 5, "#e2e5ec"],
    );
  }
  return all;
}
