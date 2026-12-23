// What an app costs each month. For each cloud: hours of machines, and a bar of static. Under them fullstatic: files, and a clear line.
import { $, calm, el } from "./dom.js";
import { logo } from "./logos.js";
import { CHECKED, CLOUDS, DOWNLOAD, dollars, hourly, rent, send } from "./prices.js";
import { own, snow } from "./snow.js";

const picked = { people: 10_000, hours: 10 };
/** What is on the screen now. It follows what was picked. */
let shown, frame;
/** The machines of each cloud, and last the files, from the cloud that asks the most for them */
const sums = () => [...CLOUDS.map((c) => rent(c, picked.people, picked.hours)), Math.max(...CLOUDS.map((c) => send(c, picked.people)))];

const many = (n) => Math.round(n).toLocaleString("en-US");
const part = (sum) => sum / Math.max(...shown.slice(0, -1));
const row = (id, name, html) => {
  const li = el("li", { className: id, innerHTML: `<h3>${logo(id)}${name}</h3>${html}` });
  $("bars").append(li);
  return li;
};
const rows = CLOUDS.map(({ id, name }, n) => {
  const li = row(id, name, '<p><b></b> a month</p><p class="why"></p><canvas aria-hidden="true"></canvas>'), sum = li.querySelector("b");
  const bar = snow(li.querySelector("canvas"), (w) => {
    const end = Math.round(part(shown[n]) * w);
    return (x, y, i) => x < end && own(i) < 0.86 ? 0.8 : 0;
  });
  return () => {
    sum.textContent = dollars(shown[n]);
    li.querySelector(".why").textContent = `You rent machines for ${many(picked.people * picked.hours)} hours, at $${hourly(CLOUDS[n]).toFixed(4)} an hour`;
    bar.lay(0.2);
  };
});
const ours = row("fullstatic", "fullstatic", '<p><b></b> a month</p><p class="why"></p><i></i><p class="less"></p>');
rows.push(() => {
  ours.querySelector("b").textContent = dollars(shown.at(-1));
  ours.querySelector("i").style.width = `${part(shown.at(-1)) * 100}%`;
  const gb = picked.people * DOWNLOAD, [low, by] = CLOUDS.map((c) => [rent(c, picked.people, picked.hours), c.name]).sort(([a], [b]) => a - b)[0];
  ours.querySelector(".why").textContent = `You rent nothing, and send ${many(gb)} GB of files${gb <= 100 ? ", which is free on GitHub Pages" : ""}`;
  ours.querySelector(".less").textContent = `${many(low / sums().at(-1))} times less than ${by}`;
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
    const done = Math.min(1, Math.max(0, now - start) / 600), eased = 1 - (1 - done) ** 3;
    draw(done === 1 ? to : to.map((v, n) => from[n] + (v - from[n]) * eased));
    if (done < 1) frame = requestAnimationFrame(step);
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
