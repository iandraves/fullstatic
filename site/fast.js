// How fast: what the screen shows in the first frames of a later visit.
import { $ } from "./dom.js";
import { LAYERS } from "./layers.js";
import { PICTURE } from "./shapes.js";
import { own, snow } from "./snow.js";

const app = LAYERS.at(-1);
/** The app as it looks before the server has answered, and after. */
function draw(canvas, answered) {
  canvas.width = PICTURE.w;
  canvas.height = PICTURE.h;
  const g = canvas.getContext("2d");
  app.paint(g, answered ? app.sample : {});
  if (answered) for (const [x, y, w, h, , color] of app.boxes(app.sample, 0)) {
    g.fillStyle = color;
    g.beginPath();
    g.roundRect(x, y, w, h, Math.min(w, h) / 3.5);
    g.fill();
  }
}
const frames = [...$("frames").children];
new IntersectionObserver(([entry], observer) => {
  if (!entry.isIntersecting) return;
  observer.disconnect();
  frames.forEach((frame, i) => {
    const [picture, noise] = frame.querySelectorAll("canvas"), much = [1, 0.72, 0, 0, 0][i];
    draw(picture, i === 4);
    if (much) snow(noise, () => (x, y, k) => own(k) < much ? 0.8 : 0).lay();
    else noise.remove();
  });
  $("frames").classList.add("seen");
}, { rootMargin: "0px 0px -20% 0px" }).observe($("frames"));
