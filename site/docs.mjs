// Makes one page of docs/*.md, and plain text for agents.
import { readFileSync } from "node:fs";
import { html } from "./code.js";
const at = (p) => new URL(p, import.meta.url);
const PAGES = ["getting-started", "server", "linuxfile", "cli", "deploying", "how-it-works", "security-and-limits"];
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const slug = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").trim().replace(/\s/g, "-");
function inline(s, page2) {
  const keep = [], hold = (h) => `${keep.push(h) - 1}`;
  s = s.replace(/(`+)\s?(.+?)\s?\1(?!`)/g, (_, t, c) => hold(`<code>${esc(c)}</code>`)).replace(
    /<kbd>(.*?)<\/kbd>/g,
    (_, c) => hold(`<kbd>${c.replace(/\u0001(\d+)\u0002/g, (_2, i) => keep[i])}</kbd>`)
  );
  s = esc(s).replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, t, u) => {
    const m = u.match(/^(?:([\w-]+)\.md)?(?:#(.+))?$/);
    const to = m ? `#${m[1] ?? page2}${m[2] ? `#${m[2]}` : ""}` : u.startsWith("http") ? u : "";
    return to ? `<a href="${to}">${t}</a>` : `<code>${t}</code>`;
  });
  return s.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(
    /(^|[^\w*])\*([^*]+)\*/g,
    "$1<em>$2</em>"
  ).replace(/\u0001(\d+)\u0002/g, (_, i) => keep[i]).replace(/\u0001(\d+)\u0002/g, (_, i) => keep[i]);
}
const cells = (l) => {
  const out = [""];
  let tick = false;
  for (const c of l.trim().replace(/^\||\|$/g, "")) {
    if (c === "`") tick = !tick;
    if (c === "|" && !tick) out.push("");
    else out[out.length - 1] += c;
  }
  return out.map((c) => c.trim());
};
function page(name) {
  const L = readFileSync(at(`../docs/${name}.md`), "utf8").split("\n"), out = [], heads = [];
  let i = 0, title = name;
  while (i < L.length) {
    const l = L[i];
    let m;
    if (!l.trim()) {
      i++;
      continue;
    }
    if (m = l.match(/^```(\w*)/)) {
      const code = [];
      while (!L[++i].startsWith("```")) code.push(L[i]);
      i++;
      out.push(
        `<div class="code">${m[1] ? '<button class="copy">Copy</button>' : ""}<pre tabindex="0">${html(code.join("\n"), m[1])}</pre></div>`
      );
      continue;
    }
    if (m = l.match(/^(#+) (.*)/)) {
      const id = slug(m[2].replace(/[`*]/g, ""));
      if (m[1].length === 1) title = m[2];
      else if (m[1].length === 2) heads.push([id, inline(m[2], name)]);
      out.push(`<h${m[1].length} id="${name}--${id}">${inline(m[2], name)}</h${m[1].length}>`);
      if (m[1].length === 1) out.push(`<p class="plain"><button data-copy="docs/${name}.md">Copy this page for an agent</button><a href="docs/${name}.md">Plain text</a></p>`);
      i++;
      continue;
    }
    if (l.startsWith("|")) {
      const rows = [];
      while (L[i]?.startsWith("|")) rows.push(cells(L[i++]));
      const [h, , ...b] = rows;
      out.push(
        `<div class="table" tabindex="0"><table>${h.some(Boolean)
          ? `<thead><tr>${h.map((c) => `<th>${inline(c, name)}</th>`).join("")}</tr></thead>`
          : ""}<tbody>${b.map(
            (r) => `<tr>${r.map((c) => `<td>${inline(c, name)}</td>`).join("")}</tr>`
          ).join("")}</tbody></table></div>`
      );
      continue;
    }
    if (/^- /.test(l)) {
      const items = [];
      while (/^(- |  )/.test(L[i] ?? "")) {
        if (L[i].startsWith("- ")) items.push(L[i].slice(2));
        else items[items.length - 1] += ` ${L[i].trim()}`;
        i++;
      }
      out.push(`<ul>${items.map((x) => `<li>${inline(x, name)}</li>`).join("")}</ul>`);
      continue;
    }
    const p = [];
    while (L[i]?.trim() && !/^(```|#+ |\||- )/.test(L[i])) p.push(L[i++]);
    out.push(`<p>${inline(p.join(" "), name)}</p>`);
  }
  return { name, title, heads, html: out.join("\n") };
}
/** GitHub's own mark, from github.com/primer/octicons */
export const GITHUB = '<svg class="mark" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z"/></svg>';

export function docs() {
  const all = PAGES.map(page);
  const nextOf = (i) => all[i + 1]
    ? `<a class="next" href="#${all[i + 1].name}"><span>Next</span>${all[i + 1].title}</a>`
    : "";
  const side = all.map((p) => {
    const sections = p.heads.map(([id, t]) => `<li><a href="#${p.name}#${id}">${t.replace(/<a [^>]*>|<\/a>/g, "")}</a></li>`);
    return `<a href="#${p.name}">${p.title}</a>\n<ul data-of="${p.name}" hidden>${sections.join("")}</ul>`;
  });
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>fullstatic docs</title>
<meta name="description" content="The documentation of fullstatic, for people and for coding agents.">
<link rel="icon" href="icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="icon.png">
<link rel="stylesheet" href="site.css">
<link rel="stylesheet" href="docs.css">
</head>
<body>
<header class="head">
  <b><a href="./">fullstatic</a></b>
  <a href="docs.html" aria-current="page">Docs</a>
  <a href="https://github.com/iandraves/fullstatic">${GITHUB}GitHub</a>
</header>
<main class="wrap">
<nav class="side" aria-label="Documentation">
${side.join("\n")}
</nav>
<label class="pick"><select aria-label="Page">
${all.map((p) => `<option value="${p.name}">${p.title}</option>`).join("\n")}
</select></label>
<div>
${all.map((p, i) => `<article id="page-${p.name}" hidden>\n${p.html}\n${nextOf(i)}\n</article>`).join("\n")}
</div>
</main>
<footer class="foot"><span>MIT licensed</span><a href="llms-full.txt">All pages as plain text</a></footer>
<script type="module" src="docs.js"></script>
</body>
</html>
`;
}

const SITE = "https://iandraves.github.io/fullstatic/", REPOSITORY = "https://github.com/iandraves/fullstatic/blob/main/";
/** A page as it is, with addresses that work anywhere. */
const plain = (file) => readFileSync(at(`../${file}`), "utf8").replace(/\]\((?!https?:|#)([^)]+)\)/g, (_, to) => {
  const url = new URL(to, `https://x/${file}`), path = url.pathname.slice(1);
  return `](${/^(docs\/.*\.md|llms.*\.txt)$/.test(path) ? SITE : REPOSITORY}${path}${url.hash})`;
});
/** For agents: every page by itself, an index of them, and all of them in one file. */
export function text() {
  const files = Object.fromEntries(PAGES.map((name) => [`docs/${name}.md`, plain(`docs/${name}.md`)]));
  const index = plain("llms.txt");
  return { ...files, "llms.txt": index, "llms-full.txt": [index, plain("template/AGENTS.md"), ...Object.values(files)].join("\n\n---\n\n") };
}
