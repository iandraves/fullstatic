import "./samples.js";
import "./stack.js";
import "./demos.js";
import "./world.js";
import "./agents.js";
import "./cost.js";
import "./fast.js";
import "./name.js";
import "./headings.js";

// Keep the page, for the next visit without a network.
if (isSecureContext) void navigator.serviceWorker?.register("sw.js").catch(() => {});
