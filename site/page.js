import "./samples.js";
import "./stack.js";
import "./demos.js";
import "./world.js";
import "./agents.js";
import "./cost.js";
import "./fast.js";
import "./name.js";

// Headings come out of the static when they are first seen.
const watch = new IntersectionObserver((entries) => {
  for (const { isIntersecting, target } of entries) if (isIntersecting) {
    target.classList.add("clear");
    watch.unobserve(target);
  }
}, { rootMargin: "0px 0px -12% 0px" });
for (const heading of document.querySelectorAll(".band > h2")) watch.observe(heading);

// Keep the page, for the next visit without a network.
if (isSecureContext) void navigator.serviceWorker?.register("sw.js").catch(() => {});
