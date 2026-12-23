// A small editor for C: colors, and numbers that change when you drag them.
const text = document.getElementById("text"), ink = document.getElementById("ink"), box = text.closest(".editor");
const PARTS = /(\/\/.*|\/\*[^]*?\*\/)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|<\w+\.h>)|(#\w+|\b(?:char|const|double|else|enum|float|for|if|int|long|return|static|struct|typedef|unsigned|void|while)\b)|(\b\d[\d.]*(?:e-?\d+)?f?\b|(?<![\w.])\.\d+f?)|(\b[a-z_]\w*(?=\())/g;
const NAMES = ["comment", "string", "word", "number", "call"];
const safe = (s) => s.replace(/[&<]/g, (c) => c === "&" ? "&amp;" : "&lt;");
let wrong = 0;

function color() {
  let html = "", at = 0;
  for (const m of text.value.matchAll(PARTS)) {
    html += `${safe(text.value.slice(at, m.index))}<span class="${NAMES[m.slice(1).findIndex((x) => x !== undefined)]}">${safe(m[0])}</span>`;
    at = m.index + m[0].length;
  }
  html += safe(text.value.slice(at));
  if (wrong) html = html.split("\n").map((l, i) => i + 1 === wrong ? `<div class="wrong">${l || " "}</div>` : `${l}\n`).join("");
  ink.innerHTML = `${html}\n`;
}

/** The number under the pointer: where it starts, its text, and how many digits it has after the point. */
function numberAt(e) {
  const style = getComputedStyle(ink), r = ink.getBoundingClientRect();
  width ??= (() => {
    const probe = ink.appendChild(Object.assign(document.createElement("span"), { textContent: "0".repeat(100) }));
    const w = probe.getBoundingClientRect().width / 100;
    probe.remove();
    return w;
  })();
  const row = Math.floor((e.clientY - r.top - parseFloat(style.paddingTop)) / parseFloat(style.lineHeight));
  const column = (e.clientX - r.left - parseFloat(style.paddingLeft)) / width;
  const lines = text.value.split("\n"), line = lines[row];
  if (row < 0 || line === undefined || /^\s*\/\//.test(line)) return;
  for (const m of line.matchAll(/(?<![\w.])-?\d*\.?\d+(?![\w.]*[xX])/g)) {
    if (column < m.index - 0.3 || column > m.index + m[0].length + 0.3 || line.slice(0, m.index).includes("//")) continue;
    return { start: lines.slice(0, row).join("\n").length + (row ? 1 : 0) + m.index, was: m[0], digits: m[0].split(".")[1]?.length ?? 0 };
  }
}
let width, drag;

export function editor({ changed }) {
  const put = (value) => {
    const { selectionStart: a, selectionEnd: b } = text;
    text.value = value;
    text.setSelectionRange(a, b);
    color();
  };
  text.oninput = () => {
    color();
    changed(text.value, false);
  };
  text.onkeydown = (e) => {
    if (e.key !== "Tab" || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    document.execCommand("insertText", false, "  ");
  };
  // Dragging a number: a step for every few pixels, in its last digit.
  text.onpointermove = (e) => {
    if (!drag) return text.classList.toggle("number", e.pointerType !== "touch" && !!numberAt(e));
    const steps = Math.round((e.clientX - drag.x) / 4);
    if (!drag.on && Math.abs(e.clientX - drag.x) < 4) return;
    drag.on = true;
    e.preventDefault();
    const size = Math.abs(Number(drag.was)), big = !drag.digits && size >= 100 ? 5 : 1;
    const now = (Number(drag.was) + steps * big * 10 ** -drag.digits).toFixed(drag.digits).replace(/^-(0\.?0*)$/, "$1");
    if (now === drag.now) return;
    const { value } = text;
    text.value = value.slice(0, drag.start) + now + value.slice(drag.start + drag.now.length);
    text.setSelectionRange(drag.start, drag.start + now.length);
    drag.now = now;
    color();
    changed(text.value, true);
  };
  text.onpointerdown = (e) => {
    if (e.pointerType === "touch" || e.button) return;
    const n = numberAt(e);
    if (!n) return;
    e.preventDefault();
    drag = { ...n, now: n.was, x: e.clientX };
    text.setPointerCapture(e.pointerId);
  };
  text.onpointerup = text.onpointercancel = () => {
    if (!drag) return;
    text.focus({ preventScroll: true });
    if (!drag.on) text.setSelectionRange(drag.start, drag.start + drag.was.length);
    drag = undefined;
  };
  return {
    get text() { return text.value; },
    set text(value) { if (value !== text.value) put(value); },
    /** Marks a line where the compiler found something wrong; 0 for none. */
    mark(line) {
      if (line === wrong) return;
      wrong = line;
      color();
      const at = ink.querySelector(".wrong");
      if (at && (at.offsetTop < box.scrollTop || at.offsetTop > box.scrollTop + box.clientHeight - 60)) box.scrollTop = at.offsetTop - 80;
    },
  };
}
