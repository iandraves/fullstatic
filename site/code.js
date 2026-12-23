// Colors for sample code. Used by the page, by the pictures on the layers, and by docs.mjs.
export const COLORS = {
  k: "#c9a8ff",
  s: "#9fe3a8",
  f: "#86b6ff",
  n: "#ffc58f",
  t: "#79dbe3",
  c: "#8e8e98",
  p: "#a9a9b3",
  "": "#f1f1f4",
};
const words = (s) => new Set(s.split(" "));
const JS = words(
  "import from export default async await const let var return if else new for of in function class extends throw try catch finally true false null undefined typeof instanceof while break continue type interface as"
);
const SQL = words(
  "select from where group by order limit create table index on insert into values update set delete and or not null primary key references with recursive as join left union all desc asc case when then else end is in like unique default returning check if exists"
);
const TYPES = words("integer text real blob int boolean string number void unknown Promise");
const PY = words(
  "import from as def return for in if else elif not and or lambda with try except raise class True False None while print"
);
const C = words("#include char double else float for if int return struct void while");
const COPY = /\$\{((?:[^{}]|\{[^{}]*\})*)\}/g;

function scan(code, re, name) {
  const out = [];
  for (const m of code.matchAll(re)) {
    const kind = Object.keys(m.groups).find((k) => m.groups[k] !== undefined);
    out.push(...[name(kind, m[0], m.index)].flat(1).map((x) => Array.isArray(x) ? x : [x, m[0]]));
  }
  return out;
}
const LANG = {
  js: (code) => scan(code, /(?<c>\/\/[^\n]*|\/\*[\s\S]*?\*\/)|(?<q>`(?:\\[\s\S]|[^`\\])*`)|(?<s>"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(?<n>\b\d[\d_.]*\b)|(?<w>[A-Za-z_$][\w$]*)|(?<x>\s+)|(?<p>.)/g, (kind, t, i) => {
    if (kind === "q") {
      const inner = /\bsql(\.\w+)?(<[^>]*>)?$/.test(code.slice(0, i)) ? LANG.sql : (x) => [["s", x]];
      const out = [["s", "`"]];
      const body = t.slice(1, -1);
      let at = 0;
      for (const m of body.matchAll(COPY)) {
        out.push(...inner(body.slice(at, m.index)), ["p", "${"], ...LANG.js(m[1]), ["p", "}"]);
        at = m.index + m[0].length;
      }
      out.push(...inner(body.slice(at)), ["s", "`"]);
      return out;
    }
    if (kind === "w") return JS.has(t)
      && code[i - 1] !== "."
      ? "k"
      : /^\s*(<[\w\[\]]*>)?[(`]/.test(code.slice(i + t.length, i + t.length + 30))
      ? "f"
      : /^[A-Z]/.test(t)
      || TYPES.has(t)
      && /:\s*$/.test(code.slice(0, i))
      ? "t"
      : "";
    return kind === "x" ? "" : kind;
  }),
  sql: (code) => scan(
    code,
    /(?<c>--[^\n]*)|(?<s>'[^']*')|(?<n>\b\d+\b)|(?<w>\w+)|(?<x>\s+)|(?<p>.)/g,
    (kind, t, i) => kind === "w"
      ? SQL.has(t.toLowerCase())
      ? "k"
      : TYPES.has(t)
      ? "t"
      : code[i + t.length] === "("
      ? "f"
      : ""
      : kind === "x"
      ? ""
      : kind
  ),
  py: (code) => scan(
    code,
    /(?<c>#[^\n]*)|(?<s>"[^"\n]*"|'[^'\n]*')|(?<n>\b\d+\b)|(?<w>[A-Za-z_]\w*)|(?<x>\s+)|(?<p>.)/g,
    (kind, t, i) => kind === "w" ? code[i + t.length] === "(" ? "f" : PY.has(t) ? "k" : "" : kind === "x" ? "" : kind
  ),
  json: (code) => scan(
    code,
    /(?<s>"(?:\\.|[^"\\])*")|(?<n>-?\b\d[\d.]*\b)|(?<k>true|false|null)|(?<x>\s+)|(?<p>.)/g,
    (kind, t, i) => kind === "s" && /^\s*:/.test(code.slice(i + t.length)) ? "f" : kind === "x" ? "" : kind
  ),
  // A command: its first word, options, strings and comments
  sh: (code) => code.split("\n").flatMap((line, i) => {
    let first = true;
    return [...i ? [["", "\n"]] : [], ...scan(line, /(?<c>(?<![^\s])#.*|^\$ )|(?<s>"[^"]*"|'[^']*')|(?<n>(?<=\s)--?[\w-]+)|(?<w>[^\s"']+)|(?<x>\s+)/g, (kind, t) => {
      if (kind === "w" && first) {
        first = false;
        return "f";
      }
      return kind === "w" || kind === "x" ? "" : kind;
    })];
  }),
  dockerfile: (code) => code.split("\n").flatMap((line, i) => {
    const m = line.match(/^([A-Z]+)(\s+)(.*)$/), nl = i ? [["", "\n"]] : [];
    return m
      ? [...nl, ["k", m[1]], ["", m[2]], ...m[1] === "RUN" || m[1] === "CMD" ? LANG.sh(m[3]) : [["s", m[3]]]]
      : [...nl, [line.startsWith("#") ? "c" : "", line]];
  }),
  yaml: (code) => code.split("\n").flatMap((line, i) => {
    const m = line.match(/^(\s*(?:- )?)([\w-]+)(:)(.*)$/), nl = i ? [["", "\n"]] : [];
    return m
      ? [...nl, ["p", m[1]], ["f", m[2]], ["p", m[3]], ["s", m[4]]]
      : [...nl, [line.trim().startsWith("#") ? "c" : "", line]];
  }),
  html: (code) => scan(
    code,
    /(?<c><!--[\s\S]*?-->)|(?<s>"[^"]*")|(?<k><\/?[\w-]+|\/?>)|(?<x>[^<>"]+)|(?<p>.)/g,
    (kind) => kind === "x" ? "" : kind
  ),
  // A shell, with the picture that the program prints
  shell: (code) => code.split("\n").flatMap((line, i) => [
    ...i ? [["", "\n"]] : [],
    ...line.startsWith("$") ? LANG.sh(line) : LANG.html(line),
  ]),
  c: (code) => scan(
    code,
    /(?<c>\/\/[^\n]*)|(?<s>"(?:\\.|[^"\\\n])*"|'[^'\n]*'|<\w+\.h>)|(?<n>\b\d[\w.]*)|(?<w>#?[A-Za-z_]\w*)|(?<x>\s+)|(?<p>.)/g,
    (kind, t, i) => kind === "w" ? C.has(t) ? "k" : code[i + t.length] === "(" ? "f" : "" : kind === "x" ? "" : kind
  ),
  // Rows of a table, under their names
  rows: (code) => code.split("\n").flatMap((line, i) => i ? [["", "\n"], ...LANG.out(line)] : [["f", line]]),
  // What a command prints
  out: (code) => scan(
    code,
    /(?<s>✓)|(?<f>https?:\/\/\S+)|(?<p>[─]+)|(?<n>\b\d[\d,.]*(?: ms| MB)?\b)|(?<x>[\s\S])/g,
    (kind) => kind === "x" ? "" : kind
  )
};
LANG.ts = LANG.js;
LANG.bash = LANG.sh;
LANG.yml = LANG.yaml;
/** [[color key, text], …] */
export const tokens = (code, lang) => {
  const all = (LANG[lang] ?? ((x) => [["", x]]))(code), out = [];
  for (const [k, t] of all) {
    if (out.length && out.at(-1)[0] === k) out.at(-1)[1] += t;
    else out.push([k, t]);
  }
  return out;
};
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export const html = (code, lang) => tokens(code, lang).map(
  ([k, t]) => k ? `<span class="t-${k}">${esc(t)}</span>` : esc(t)
).join("");
export const css = Object.entries(COLORS).filter(([k]) => k).map(([k, v]) => `.t-${k} { color: ${v}; }`).join(" ");
export const langOf = (file) => ({ js: "js", sql: "sql", py: "py", html: "html" })[file.split(".").pop()]
  ?? "dockerfile";
