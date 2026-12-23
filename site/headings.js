// Headings come out of the static when they are first seen.
import { calm } from "./dom.js";
import { GRAIN, grain } from "./grain.js";

/** The fillings on the way from static to clear, as pictures */
async function frames(n) {
  const c = document.createElement("canvas"), g = c.getContext("2d");
  Object.assign(c, { width: GRAIN.w, height: GRAIN.h });
  const pictures = Array.from({ length: n }, (_, k) => {
    const dots = Uint32Array.from(grain(k / n), (v) => 0xff000000 | v * 0x10101), picture = new Image();
    g.putImageData(new ImageData(new Uint8ClampedArray(dots.buffer), GRAIN.w), 0, 0);
    picture.src = c.toDataURL();
    return picture;
  });
  await Promise.all(pictures.map((p) => p.decode()));
  return pictures.map((p) => `url(${p.src})`);
}

async function begin() {
  const pictures = await frames(12), watch = new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) if (isIntersecting) {
      watch.unobserve(target);
      target.style.backgroundImage = "";
      target.animate({ backgroundImage: [...pictures, getComputedStyle(target).backgroundImage] }, { duration: 750 });
    }
  }, { rootMargin: "0px 0px -12% 0px" });
  for (const heading of document.querySelectorAll(".band > h2")) {
    if (heading.getBoundingClientRect().top < innerHeight) continue;
    heading.style.backgroundImage = pictures[0];
    watch.observe(heading);
  }
}
if (!calm.matches) void begin();
