// A page that loads something in every way that browsers have.
export default String.raw`<!doctype html>
<html><head><meta charset="utf-8"><title>Loads</title>
<script type="importmap">{ "imports": { "the-lib": "/lib.js" } }</script>
<link rel="stylesheet" href="/styled.css"><link rel="stylesheet" href="/api/style.css"></head>
<body><p id="styled">styled</p>
<img id="file" src="/pixel.svg"><img id="set" srcset="/pixel.svg 1x, pixel.svg?two 2x"><img id="server" src="/api/picture">
<iframe src="/page?framed=1"></iframe>
<script src="/api/script.js"></script>
<script type="module">
import { name } from "/lib.js";
import { name as mapped } from "the-lib";
const d = document.body.dataset;
d.root = name;
d.map = mapped;
d.late = (await import("./lib.js")).name;
const made = new Image();
made.id = "made";
made.src = "/pixel.svg";
document.body.append(made);
document.body.insertAdjacentHTML("beforeend", '<img id="html" src="/pixel.svg">');
const box = document.createElement("div");
box.innerHTML = '<img id="html-server" src="/api/picture">';
document.body.append(box);
const w = new Worker("/worker.js", { type: "module" });
d.worker = await new Promise((r) => { w.onmessage = (e) => r(e.data); });
for (let i = 0; i < 100 && ![...document.images].every((i) => i.naturalWidth); i++) await new Promise((r) => setTimeout(r, 20));
d.done = "yes";
</script></body></html>
`;
