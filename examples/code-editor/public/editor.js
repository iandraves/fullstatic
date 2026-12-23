// A small editor for C: colored text, on top of it a text field without a color, and line numbers.
const $ = (id) => document.getElementById(id);
const text = $("text"), ink = $("ink"), lines = $("lines"), mark = $("mark");
const PARTS = /(\/\/.*|\/\*[^]*?\*\/)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|<\w+\.h>)|(#\w+|\b(?:char|const|double|else|enum|float|for|if|int|long|return|static|struct|typedef|unsigned|void|while)\b)|(\b\d\w*(?:\.\d*)?)|(\b[a-z_]\w*(?=\())/g;
const NAMES = ["comment", "string", "word", "number", "call"];
const safe = (s) => s.replace(/[&<]/g, (c) => c === "&" ? "&amp;" : "&lt;");

function color() {
  let html = "", at = 0;
  for (const m of text.value.matchAll(PARTS)) {
    html += `${safe(text.value.slice(at, m.index))}<span class="${NAMES[m.slice(1).findIndex((x) => x !== undefined)]}">${safe(m[0])}</span>`;
    at = m.index + m[0].length;
  }
  ink.innerHTML = `${html}${safe(text.value.slice(at))}\n`;
  const count = text.value.split("\n").length;
  if (lines.childElementCount !== count) lines.innerHTML = Array.from({ length: count }, (_, i) => `<i>${i + 1}</i>`).join("\n");
}
/** The first line that is not the same in two texts */
const differs = (a, b) => {
  const old = a.split("\n");
  return b.split("\n").findIndex((line, i) => line !== old[i]);
};

export function editor({ changed }) {
  text.oninput = () => {
    color();
    changed();
  };
  text.onkeydown = (e) => {
    if (e.key !== "Tab" || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    document.execCommand("insertText", false, "  ");
  };
  return {
    get text() { return text.value; },
    /** Puts other code in, and shows where it changed. */
    set text(value) {
      const before = text.value, { selectionStart: a, selectionEnd: b } = text;
      if (value === before) return;
      text.value = value;
      text.setSelectionRange(a, b);
      color();
      const line = differs(before, value);
      if (!before || line < 0) return;
      const { offsetTop, offsetHeight } = lines.children[line], pane = text.closest(".editor");
      mark.style.cssText = `top: ${offsetTop}px; height: ${offsetHeight}px`;
      mark.animate([{ opacity: 1 }, { opacity: 1, offset: 0.5 }, { opacity: 0 }], 2200);
      if (offsetTop < pane.scrollTop || offsetTop > pane.scrollTop + pane.clientHeight - 40) pane.scrollTop = offsetTop - pane.clientHeight / 3;
    },
    /** Marks the line with an error. 0 is none. */
    set wrong(line) { [...lines.children].forEach((e, i) => e.classList.toggle("wrong", i === line - 1)); },
  };
}
