// The end of the page: the name in static, sinking into a sea of it.
import { $, el } from "./dom.js";
import { own, snow } from "./snow.js";

const canvas = $("mark"), field = snow(canvas, (w, h) => {
  const letters = el("canvas", { width: w, height: h }), g = letters.getContext("2d", { willReadFrequently: true });
  const font = (px) => {
    g.font = `${px}px fullstatic`;
    return g.measureText("fullstatic");
  };
  // Grains are wider than high: measure in pixels of the page, and squeeze.
  const side = parseFloat(getComputedStyle(document.querySelector(".head")).paddingLeft), page = canvas.clientWidth;
  const size = (page - 2 * side) / font(1000).width, low = 0.72 * size * 1000;
  g.scale(w / page, h / canvas.clientHeight);
  g.fillStyle = "#fff";
  font(1000 * size);
  g.fillText("fullstatic", side - 0.02 * size * 1000, low);
  const alpha = g.getImageData(0, 0, w, h).data, base = low / canvas.clientHeight * h;
  return (x, y, i) => {
    if (alpha[i * 4 + 3] > 127) return 1;
    // The sea begins behind the letters, and is dense at the bottom of the page.
    const deep = Math.max(0, (y - base * 0.42) / (h - base * 0.42));
    return own(i) < deep ** 1.7 * 1.1 ? 0.2 + 0.16 * deep : 0;
  };
});
void document.fonts.load("20px fullstatic").then(() => field.lay());
