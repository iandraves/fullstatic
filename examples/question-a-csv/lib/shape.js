// A small picture of what is in a column, and the steps that suit its values.

const BARS = 16;
const MOST = 5000; // different texts that are counted

/** { bars, step } of numbers, { bars, unit } of dates, { bars } of text. `bars` go from 0 to 1. Null when there is nothing to see. */
export function shape(type, values) {
  if (type === "text") return texts(values);
  const at = type === "date" ? values.map((v) => (v === null ? NaN : Date.parse(v.slice(0, 10)))) : values.map((v) => v ?? NaN);
  let low = Infinity, high = -Infinity;
  for (const v of at) {
    if (v < low) low = v;
    if (v > high) high = v;
  }
  if (!(high > low) || !Number.isFinite(high - low)) return null;
  if (type === "date") {
    const days = (high - low) / 86_400_000;
    return { bars: spread(at, low, high, BARS), unit: days <= 45 ? "day" : days <= 1500 ? "month" : "year" };
  }
  const step = roundStep((high - low) / 12, type === "integer"), first = Math.floor(low / step);
  return { bars: spread(at, first * step, (Math.floor(high / step) + 1) * step, Math.floor(high / step) - first + 1), step };
}

/** The next larger one of 1, 2, 5, 10, 20, 50 and so on. */
function roundStep(rough, whole) {
  const power = 10 ** Math.floor(Math.log10(rough)), step = power * [1, 2, 5, 10].find((m) => m * power >= rough * 0.999);
  return Number(Math.max(whole ? 1 : 0, step).toPrecision(3));
}

function spread(at, low, high, n) {
  const counts = Array(n).fill(0);
  for (const v of at) if (v === v) counts[Math.min(n - 1, Math.floor(((v - low) / (high - low)) * n))]++;
  return relative(counts);
}

function texts(values) {
  const counts = new Map();
  for (const v of values) {
    if (v === null) continue;
    counts.set(v, (counts.get(v) ?? 0) + 1);
    if (counts.size > MOST) return null;
  }
  const most = [...counts.values()].sort((a, b) => b - a).slice(0, BARS);
  return most.length > 1 && most[0] > 1 ? { bars: relative(most) } : null; // nothing to see where all are different
}

function relative(counts) {
  const top = Math.max(...counts);
  return counts.map((n) => Math.round((n / top) * 100) / 100);
}
