// What it costs: for each cloud a bar of static, which is machines that you rent, over a clear line, which is files that you send.
import { $, calm, el } from "./dom.js";
import { CHECKED, CLOUDS, dollars, rent, send } from "./prices.js";
import { own, snow } from "./snow.js";

const picked = { people: 10_000, hours: 10 };
/** What is on the screen now. It follows what was picked. */
let shown, frame;
const sums = () => CLOUDS.map((c) => [rent(c, picked.people, picked.hours), send(c, picked.people)]);

const rows = CLOUDS.map((cloud, n) => {
  const row = el("li", {
    innerHTML: `<h3>${cloud.name}</h3><p><b></b> to rent the machines</p><canvas aria-hidden="true"></canvas><p><i></i><b></b> to send the files</p>`,
  });
  $("bars").append(row);
  const [machines, files] = row.querySelectorAll("b"), line = row.querySelector("i");
  /** How long a sum is, next to the highest one */
  const part = (sum) => sum / Math.max(...shown.map(([r]) => r));
  const bar = snow(row.querySelector("canvas"), (w) => {
    const end = Math.round(part(shown[n][0]) * w);
    return (x, y, i) => x < end && own(i) < 0.86 ? 0.8 : 0;
  });
  return () => {
    machines.textContent = dollars(shown[n][0]);
    files.textContent = dollars(shown[n][1]);
    line.style.width = `${part(shown[n][1]) * 100}%`;
    bar.lay(0.2);
  };
});
const draw = (values) => {
  shown = values;
  for (const row of rows) row();
};

/** Runs from what is shown to the new sums. */
function change() {
  const from = shown, to = sums(), start = performance.now();
  cancelAnimationFrame(frame);
  if (calm.matches) return draw(to);
  frame = requestAnimationFrame(function step(now) {
    const part = Math.min(1, Math.max(0, now - start) / 600), eased = 1 - (1 - part) ** 3;
    draw(part === 1 ? to : to.map((pair, n) => pair.map((v, k) => from[n][k] + (v - from[n][k]) * eased)));
    if (part < 1) frame = requestAnimationFrame(step);
  });
}
for (const group of $("cost").querySelectorAll(".switch")) group.onclick = ({ target }) => {
  const button = target.closest("button");
  if (!button) return;
  for (const b of group.children) b.ariaPressed = String(b === button);
  picked[group.dataset.what] = Number(button.value);
  change();
};
draw(sums());

const link = ({ service, source }) => `<a href="${source}">${service}</a>`, price = (n) => `$${Number(n.toPrecision(4))}`;
$("prices").innerHTML = CLOUDS.map(({ name, region, machine: m, files: f }) => `<tr><th scope="row">${name}<span>${region}</span></th>
<td>${link(m)}<span>${price(m.cpu)} an hour for a processor, ${price(m.memory)} for a GB of memory</span></td>
<td>${link(f)}<span>${price(f.gb)} for a GB, after ${f.free} free ones</span></td></tr>`).join("");
$("checked").textContent = new Date(CHECKED).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
