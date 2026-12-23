// The code samples: colors, the Copy buttons, and four short ones that type themselves. test/samples.test.mjs runs them.
import { html } from "./code.js";
import { $, calm, el, wait } from "./dom.js";

export const SAMPLES = [
  {
    title: "A server is one function",
    text: "sql is SQLite, on the visitor's device. Values are always safe.",
    code: `import { sql } from "fullstatic/server";

export default {
  fetch: () => Response.json(
    sql\`select * from notes\`),
};`,
    gives: "GET /  200 in 0.2 ms\n[{\"id\":1,\"text\":\"Buy milk\"}]",
  },
  {
    title: "Use any Linux program",
    text: "This one shrinks a photo that never leaves the device.",
    code: `import { sh } from "fullstatic/server";

const photo = new Uint8Array(
  await request.arrayBuffer());
return new Response(
  sh\`magick - -resize 800 webp:-\`
    .input(photo).stream());`,
    gives: "photo.jpg   3000 px, 556 KB\nphoto.webp   800 px,  53 KB",
  },
  {
    title: "Describe the machine",
    text: "The Linuxfile works like a Dockerfile. The build saves the machine while it runs, so visitors never wait for it to boot.",
    code: `FROM alpine
RUN apk add --no-cache imagemagick python3
COPY jobs/ /srv/
CMD python3 /srv/worker.py`,
    lang: "dockerfile",
    gives: "✓ Linux is ready\n  25 MB, loaded in the background",
  },
  {
    title: "Keep every page up to date",
    text: "Pages hear about changes at once, in all tabs. There is no socket to look after.",
    code: `// on the server
publish("note", { text: "Buy milk" });

// in the page
listen("/api/events", {
  note: ({ text }) => list.append(text),
});`,
    gives: "tab 1  Buy milk\ntab 2  Buy milk",
  },
];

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
