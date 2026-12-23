export const $ = (id) => document.getElementById(id);
export const el = (tag, props) => Object.assign(document.createElement(tag), props);
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** Whether the visitor asked for less motion. */
export const calm = matchMedia("(prefers-reduced-motion: reduce)");
/** The page's background, as WebGL wants it. */
export const BACK = [10 / 255, 10 / 255, 11 / 255];
