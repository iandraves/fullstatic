// How numbers are written on the page.

const DECIMALS = 6; // the most that are shown

/** 298.79999999999995 is what a computer makes of 298.8. Fifteen digits are the ones that count. */
const clean = (n) => Number(n.toPrecision(15));

/**
 * A function that writes the numbers of one column with the same number of decimals, so that they line up.
 * `rounded` says whether any of them has more decimals than are shown.
 */
export function numberFormat(values) {
  let decimals = 0, rounded = false;
  for (const v of values) {
    if (typeof v !== "number") continue;
    const text = String(clean(v)), dot = text.indexOf(".");
    if (dot < 0 || text.includes("e")) continue;
    const n = text.length - dot - 1;
    if (n > DECIMALS) rounded = true;
    decimals = Math.max(decimals, Math.min(n, DECIMALS));
  }
  const format = (v) => {
    const n = clean(v), size = Math.abs(n);
    // Very small and very large numbers would lose their digits.
    if (n !== 0 && (size < 1e-6 || size >= 1e15 || (rounded && size < 1e-3))) return String(Number(n.toPrecision(6)));
    return n.toFixed(decimals);
  };
  return Object.assign(format, { rounded });
}

/** A count in a sentence: 48,213. */
export const count = (n) => n.toLocaleString("en-US");
export const plural = (n, one, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
