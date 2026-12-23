// A small editor for C: colored text, and on top of it a text field without a color.
const text = document.getElementById("text"), ink = document.getElementById("ink");
const PARTS = /(\/\/.*|\/\*[^]*?\*\/)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|<\w+\.h>)|(#\w+|\b(?:char|const|double|else|enum|float|for|if|int|long|return|static|struct|typedef|unsigned|void|while)\b)|(\b\d[\d.]*\b)|(\b[a-z_]\w*(?=\())/g;
const NAMES = ["comment", "string", "word", "number", "call"];
const safe = (s) => s.replace(/[&<]/g, (c) => c === "&" ? "&amp;" : "&lt;");

function color() {
  let html = "", at = 0;
  for (const m of text.value.matchAll(PARTS)) {
    html += `${safe(text.value.slice(at, m.index))}<span class="${NAMES[m.slice(1).findIndex((x) => x !== undefined)]}">${safe(m[0])}</span>`;
    at = m.index + m[0].length;
  }
  ink.innerHTML = `${html}${safe(text.value.slice(at))}\n`;
}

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
    set text(value) {
      if (value === text.value) return;
      const { selectionStart: a, selectionEnd: b } = text;
      text.value = value;
      text.setSelectionRange(a, b);
      color();
    },
  };
}
