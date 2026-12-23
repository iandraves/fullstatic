// What large headings are filled with: white, which turns into static toward the foot of each line.
export const GRAIN = { w: 320, h: 64 };
const soft = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** The gray of each grain, for one line of text. "clear" goes from 0, which is all static, to 1. The same grains stay static every time. */
export function grain(clear) {
  const { w, h } = GRAIN;
  let seed = 7;
  const random = () => {
    seed = seed + 0x6d2b79f5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, seed | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 2 ** 32;
  };
  return Uint8Array.from({ length: w * h }, (_, i) => {
    const y = ((i / w | 0) + 0.5) / h, foot = 0.8 * soft(0.46, 0.86, y), share = 1 + (foot - 1) * clear;
    const own = random(), gray = 0.16 + 0.72 * random() ** 1.3;
    // Few shades are enough, and they make a small file.
    return own >= share ? 255 : Math.round(gray * 10) * 25;
  });
}
