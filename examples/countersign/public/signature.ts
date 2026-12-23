/** Draws a signature for a name, as an SVG path. The same name always gives the same one. */
export function signature(name: string): string {
  let seed = 7;
  for (const c of name) seed = Math.imul(seed ^ c.charCodeAt(0), 16777619) >>> 0;
  const random = () => (seed = (Math.imul(seed ^ (seed >>> 13), 1597334677) + 1) >>> 0) / 2 ** 32;

  // Each letter is one loop of the pen: tall, low or small, and smaller towards the end.
  const slant = 0.25 + random() * 0.3, base = 34, points: string[] = [];
  let x = 4;
  for (const word of name.split(" ")) {
    const letters = [...word];
    letters.forEach((letter, i) => {
      const size = 1 - (i / letters.length) * 0.55;
      const height = i === 0 ? 27 + random() * 5 : (/[bdfhklt]/.test(letter) ? 19 : /[gjpqy]/.test(letter) ? -13 : 7 + random() * 3) * size;
      const width = i === 0 ? 13 : 5 + random() * 4, loop = i === 0 ? 5 : Math.min(4, Math.abs(height) / 4);
      for (let t = 0; t < 1; t += 0.05) {
        const a = t * 2 * Math.PI, up = height * (1 - Math.cos(a)) / 2;
        points.push(`${(x + width * t + loop * Math.sin(a) + up * slant).toFixed(1)} ${(base - up).toFixed(1)}`);
      }
      x += width;
    });
    x += 5;
  }
  points.push(`${(x + 12).toFixed(1)} ${base - 5}`);
  return `<svg viewBox="0 0 ${Math.round(x + 18)} 48" role="img" aria-label="Signed by ${name.replace(/[<>&"]/g, "")}"><path pathLength="1" d="M${points.join("L")}"/></svg>`;
}
