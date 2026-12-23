import { terminal } from "fullstatic/terminal";
globalThis.view = terminal(document.querySelector("#t"), "/api/terminal");
