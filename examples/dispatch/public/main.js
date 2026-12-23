import { ahead, blocks, COLORS, nearest, place, position } from "./streets.js";

const $ = (id) => document.getElementById(id);
const svg = (tag, attributes) => {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return node;
};
let map = { parcels: [], vans: [] }, frame;

$("blocks").append(...blocks().map(([x, y, width, height, , fill]) => svg("rect", { x, y, width, height, rx: 2, fill })));

/** Shows everything as it is now. Only the time moves the vans, so nothing has to be sent while they drive. */
function draw() {
  const now = Date.now(), open = map.parcels.filter(({ arrives }) => !(arrives <= now));
  $("total").textContent = (map.delivered + map.parcels.length - open.length).toLocaleString("en");
  $("routes").replaceChildren(...map.vans.map(({ route }, i) => svg("path", {
    d: `M${ahead(route, now).map(([x, y]) => place(x, y)).join("L")}`,
    stroke: COLORS[i],
  })));
  $("parcels").replaceChildren(...open.map(({ x, y, van }) => {
    const [cx, cy] = place(x, y);
    return svg("circle", { cx, cy, r: 7, fill: "#fff", "stroke-width": 4.5, stroke: COLORS[van - 1] ?? "#9a9aa3" });
  }));
  $("vans").replaceChildren(...map.vans.map(({ route }, i) => {
    const [x, y] = place(...position(route, now));
    return svg("rect", { x: x - 11, y: y - 11, width: 22, height: 22, rx: 6, fill: COLORS[i] });
  }));
  frame = map.vans.some(({ route }) => route.at(-1)[2] > now) ? requestAnimationFrame(draw) : undefined;
}
function show(data) {
  map = data;
  if (map.took) $("note").textContent = `Planned by Python in ${map.took} ms`;
  cancelAnimationFrame(frame);
  draw();
}

const send = (x, y) => fetch("/api/parcels", { method: "POST", body: JSON.stringify({ x, y }) });
const under = ({ clientX, clientY }) => {
  const at = new DOMPoint(clientX, clientY).matrixTransform($("map").getScreenCTM().inverse());
  return nearest(at.x, at.y);
};
$("send").onclick = () => send(...nearest(Math.random() * 800, Math.random() * 436));
$("map").onclick = (event) => send(...under(event));
$("map").onpointermove = (event) => {
  const [x, y] = place(...under(event));
  $("here").setAttribute("transform", `translate(${x} ${y})`);
};

new EventSource("/api/events").addEventListener("map", ({ data }) => show(JSON.parse(data)));
show(await (await fetch("/api/map")).json());
