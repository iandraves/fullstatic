import { name } from "./lib.js";
postMessage(name === "lib" ? "worker" : "wrong");
