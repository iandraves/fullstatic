// The code samples: colors, the Copy buttons, and the files of the delivery demo with what they give.
import { html, langOf } from "./code.js";
import { $, el } from "./dom.js";
import { RESULTS } from "./layers.js";

const cached = {};
/** The text of a file of examples/dispatch, which the build copies to example/. */
export const source = (file) => cached[file] ??= fetch(`example/${file}`).then((r) => {
  if (!r.ok) throw new Error(`${file}: ${r.status}`);
  return r.text();
}).then((t) => t.trimEnd());
const app = () => '<img src="pictures/dispatch.webp" width="1280" height="800" alt="A map of a city with four vans, their routes, and the number of parcels delivered">';
/** What a file gives: commands with their output, and the page. */
const shown = (file) => RESULTS[file].map((r) => r === "app" ? app() : `<pre tabindex="0" class="out">${html(`$ ${r[0]}`, "sh").replace(/^/, '<span class="cmdline">')}</span>
${html(r[2] === "json" ? r[1].replaceAll("},", "},\n") : r[1], r[2])}</pre>`).join("");
/** Puts the result beside the code, or under it where the code would be cut off. */
export const fit = (win) => {
  win.classList.remove("stacked");
  const panes = win.querySelector(".panes");
  if (panes.scrollWidth > panes.clientWidth + 1) win.classList.add("stacked");
};
document.addEventListener("click", async (e) => {
  const b = e.target.closest(".copy");
  if (!b) return;
  try {
    await navigator.clipboard.writeText(b.closest(".code").querySelector("pre").textContent);
    b.textContent = "Copied";
  } catch {
    b.textContent = "Select and copy";
  }
  setTimeout(() => {
    b.textContent = "Copy";
  }, 1600);
});
for (const pre of document.querySelectorAll("pre[data-lang], code[data-lang]"))
  pre.innerHTML = html(pre.textContent, pre.dataset.lang);

const FILES = ["server.js", "public/main.js", "migrations/001_parcels.sql", "Linuxfile", "jobs/plan.py"];
const tabs = $("tabs");
const files = $("files");
async function open(file) {
  for (const t of tabs.children) {
    const on = t.dataset.file === file;
    t.ariaSelected = String(on);
    t.tabIndex = on ? 0 : -1;
  }
  {
    const t = tabs.querySelector("[aria-selected=true]");
    tabs.scrollLeft = Math.max(0, t.offsetLeft - tabs.offsetLeft - 60);
  }
  const code = await source(file);
  if (tabs.querySelector("[aria-selected=true]").dataset.file !== file) return;
  $("file").innerHTML = html(code, langOf(file));
  $("result").innerHTML = shown(file);
  fit(files);
}
tabs.append(...FILES.map((f) => {
  const b = el("button", { role: "tab", textContent: f.split("/").pop(), onclick: () => open(f) });
  b.dataset.file = f;
  return b;
}));
tabs.onkeydown = (e) => {
  const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
  if (!d) return;
  const all = [...tabs.children], t = all[(all.indexOf(e.target) + d + all.length) % all.length];
  t.focus();
  t.click();
};
void open(FILES[0]);

