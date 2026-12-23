// The code samples: colors, the Copy buttons, and four short ones that type themselves.
import { html } from "./code.js";
import { $, calm, el, wait } from "./dom.js";
import { SAMPLES } from "./snippets.js";

document.addEventListener("click", async (e) => {
  const button = e.target.closest(".copy");
  if (!button) return;
  try {
    await navigator.clipboard.writeText(button.closest(".code").querySelector("pre").textContent);
    button.textContent = "Copied";
  } catch {
    button.textContent = "Select and copy";
  }
  setTimeout(() => { button.textContent = "Copy"; }, 1600);
});
// The prompt for an agent takes in what people type.
const idea = $("idea"), wish = $("wish"), copy = $("copy-prompt"), empty = wish.textContent;
idea.oninput = () => {
  const text = idea.value.trim();
  wish.textContent = text ? `Then build this: ${text}` : empty;
};
copy.onclick = async () => {
  try {
    await navigator.clipboard.writeText($("ask").textContent);
    copy.textContent = "Copied. Now paste it into your agent";
  } catch {
    getSelection().selectAllChildren($("ask"));
    copy.textContent = "Selected. Copy it from there";
  }
  setTimeout(() => { copy.textContent = "Copy the prompt"; }, 4000);
};
for (const pre of document.querySelectorAll("pre[data-lang]")) pre.innerHTML = html(pre.textContent, pre.dataset.lang);

/** Shows the letters of a sample one after another. All of it is there from the start, so nothing moves. */
async function type(pre) {
  const walk = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT), parts = [];
  while (walk.nextNode()) parts.push(walk.currentNode);
  const later = parts.map((node) => {
    const span = el("span", { className: "later", textContent: node.data });
    node.replaceWith(span);
    return span;
  });
  for (const span of later) {
    span.className = "";
    if (span.textContent.trim()) await wait(26);
  }
}
const watch = new IntersectionObserver((entries) => {
  for (const { isIntersecting, target } of entries) if (isIntersecting) {
    watch.unobserve(target);
    void type(target.querySelector("pre")).then(() => target.classList.remove("typing"));
  }
}, { threshold: 0.6 });
$("samples").append(...SAMPLES.map(({ title, text, code, lang = "js", gives }) => {
  const box = el("div", { className: calm.matches ? "" : "typing", innerHTML: `<h3>${title}</h3><p>${text}</p><pre tabindex="0">${html(code, lang)}</pre><pre class="gives">${gives}</pre>` });
  if (!calm.matches) watch.observe(box);
  return box;
}));
