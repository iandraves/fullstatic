// The end of the page: the name in static, sinking into a sea of it.
import { $, el } from "./dom.js";
import { own, snow } from "./snow.js";

const canvas = $("mark");
snow(canvas, (w, h) => {
  const letters = el("canvas", { width: w, height: h }), g = letters.getContext("2d", { willReadFrequently: true });
  const font = (px) => {
    g.font = `600 ${px}px ${getComputedStyle(document.body).fontFamily}`;
    g.letterSpacing = `${-0.05 * px}px`;
    return g.measureText("fullstatic");
  };
  // Grains are wider than high: measure in pixels of the page, and squeeze.
  const side = parseFloat(getComputedStyle(document.querySelector(".foot div")).paddingLeft);
  const page = canvas.clientWidth, m = font(1000);
  const size = (page - 2 * side) / (m.actualBoundingBoxRight + m.actualBoundingBoxLeft);
  const low = m.actualBoundingBoxAscent * size;
  g.scale(w / page, h / canvas.clientHeight);
  g.fillStyle = "#fff";
  font(1000 * size);
  g.fillText("fullstatic", side + m.actualBoundingBoxLeft * size, low + 2);
  const alpha = g.getImageData(0, 0, w, h).data;
  const base = low / canvas.clientHeight * h;
  return (x, y, i) => {
    if (alpha[i * 4 + 3] > 127) return 1;
    // The sea begins behind the letters, and is dense at the bottom of the page.
    const deep = Math.max(0, (y - base * 0.42) / (h - base * 0.42));
    return own(i) < deep ** 1.7 * 1.1 ? 0.2 + 0.16 * deep : 0;
  };
});
