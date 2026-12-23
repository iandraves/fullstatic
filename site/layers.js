// What each layer shows while it is closed: code at first, and once it runs, what it is doing. The app is examples/code-editor.
import { COLORS, tokens } from "./code.js";
import { PICTURE } from "./shapes.js";

const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const { w: W, h: H } = PICTURE;
/** Writes code in its colors, from the first line's place. */
function lines(g, source, lang, size, x, y, width = Infinity) {
  let left = x;
  g.save();
  g.beginPath();
  g.rect(x, 0, Math.min(width, W), H);
  g.clip();
  g.font = `500 ${size}px ${MONO}`;
  for (const [kind, text] of tokens(source, lang)) text.split("\n").forEach((part, i) => {
    if (i) {
      y += size * 1.75;
      left = x;
    }
    g.fillStyle = COLORS[kind];
    g.fillText(part, left, y);
    left += g.measureText(part).width;
  });
  g.restore();
}
/** Paints a file: its name at the top, which shows when the slab lies behind another one, and its code at the bottom, which shows in the stack. */
const code = (g, back, name, source, lang, size) => {
  g.fillStyle = back;
  g.fillRect(0, 0, W, H);
  g.font = `600 21px ${MONO}`;
  g.fillStyle = "#b6b6bd";
  g.fillText(name, 16, 27);
  lines(g, source, lang, size, 44, H - 40 - (source.split("\n").length - 1) * size * 1.75);
};

const FILE = "mountains.c", cut = (text, n) => text.length > n ? `${text.slice(0, n - 1)}…` : text;
/** What Linux did for the last change */
const shell = ({ picture, ms } = {}) => `$ tcc -o program ${FILE} -lm
$ ./program${ms ? `   # ${ms} ms` : ""}
${picture ? cut(picture, 164).match(/.{1,41}/g).join("\n") : "<svg viewBox='0 0 800 500'>…"}`;
/** The heart of the example's server.js */
const SERVER = `const { stdout } = await sh\`
  tcc -o program ${FILE} -lm
  ./program\`;

sql\`insert into versions (code, picture)
    values (\${code}, \${stdout})\`;`;
const requests = ({ versions }) => versions.slice(0, 3).toReversed().map(({ ms }) => `POST /api/run   200   ${ms} ms`).join("\n");
const TABLE = `create table versions (
  id integer primary key,
  code text not null,
  picture text not null,
  ms integer not null
);`;
const rows = ({ versions }) => ["id   ms  picture", ...versions.slice(0, 6).toReversed().map(
  ({ id, ms, picture }) => `${String(id).padStart(2)}  ${String(ms).padStart(3)}  ${cut(picture, 30)}`,
)].join("\n");

/** The picture that the program draws. It is ready to paint a moment later. */
const drawn = new Map();
function image(svg) {
  if (!drawn.has(svg)) {
    drawn.clear();
    const img = new Image();
    img.src = svg.startsWith("<") ? `data:image/svg+xml,${encodeURIComponent(svg)}` : svg;
    drawn.set(svg, { img, ready: img.decode().then(() => { drawn.get(svg).done = true; }, () => {}) });
  }
  return drawn.get(svg);
}
/** What the app starts with: the same lines and the same picture as in the example */
const FIRST = "pictures/mountains.svg";
const CODE = `
double hour = 19;  // from 0 to 24
int ridges = 6;    // how many mountains
int trees = 70;
int place = 8;     // another number

struct { double hour; int sky, glow; }
  {  0, 0x050816, 0x22346b },
  {  5, 0x141a4a, 0x7a5fa8 },
  {  7, 0x3d62b8, 0xffc49a },
  { 12, 0x1f6fd6, 0xd3efff },
  { 17, 0x3565cc, 0xffe3b0 },
  { 19, 0x2b1d6b, 0xffa04d },
};`;
export const ready = (state) => image(state.picture).ready;

/** From the bottom up */
export const LAYERS = [
  {
    id: "linux",
    name: "Linux",
    line: "A real kernel and shell",
    docs: "linuxfile",
    live: "This shell runs in the Linux inside this tab. Try vim mountains.c, and save: the picture changes too. Or type rm -rf /*, and a new machine takes over.",
    paint: (g, last) => code(g, "#0d0d0f", "sh", shell(last), "shell", 28),
  },
  {
    id: "database",
    name: "Database",
    line: "SQLite, on your device",
    docs: "server#sql",
    live: "Every version of the code is a row in here, stored on your device. Change the query and run it.",
    paint: (g, last) => last ? code(g, "#121214", "select * from versions", rows(last), "rows", 30) : code(g, "#121214", "migrations/001_versions.sql", TABLE, "sql", 32),
  },
  {
    id: "server",
    name: "Server",
    line: "Your API, in one function",
    docs: "server",
    live: "These requests are answered inside this tab. The second one changes the program: look at the top layer afterwards.",
    paint: (g, last) => code(g, "#17171a", "server.js", last ? `${SERVER}\n\n${requests(last)}` : SERVER, "js", 26),
  },
  {
    id: "app",
    name: "Your app",
    line: "The page people open",
    docs: "server#in-pages-fullstaticclient",
    live: "A code editor. Its program draws this picture. Change a number in the code, and Linux compiles and runs it again.",
    ready: image(FIRST).ready,
    /** The app as it looks with a window of this size, but bolder. */
    paint(g, { code: source, picture, ms } = { code: CODE, picture: FIRST }) {
      const half = 372, top = 62;
      g.fillStyle = "#0a0a0b";
      g.fillRect(0, 0, W, H);
      g.fillStyle = "#b6b6bd";
      g.font = `600 21px ${MONO}`;
      g.fillText("index.html", 16, 27);
      if (ms) {
        g.textAlign = "right";
        g.fillText(`${ms} ms`, W - 16, 27);
        g.textAlign = "left";
      }
      // The first lines that matter: the numbers to change
      const from = source.indexOf("\ndouble") + 1;
      lines(g, source.slice(from).split("\n").slice(0, 14).join("\n"), "c", 21, 16, top + 26, half - 24);
      const { img, done } = image(picture);
      g.fillStyle = "#17171a";
      g.fillRect(half, top, W - half, H - top);
      if (!done) return;
      const w = W - half, h = H - top, wide = img.naturalWidth / img.naturalHeight * h;
      g.save();
      g.beginPath();
      g.rect(half, top, w, h);
      g.clip();
      g.drawImage(img, half - (wide - w) * 0.72, top, wide, h);
      g.restore();
    },
  },
];
