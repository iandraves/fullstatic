// What each layer shows while it is closed: code at first, and once it runs, what it is doing. The app is examples/build-server.
import { paint } from "../examples/build-server/public/grid.js";
import { COLORS, tokens } from "./code.js";
import { calm } from "./dom.js";
import { PICTURE } from "./shapes.js";

const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const { w: W, h: H } = PICTURE;
/** Paints a file: its name at the top, which shows when the slab lies behind another one, and its code at the bottom, which shows in the stack. */
const code = (g, back, name, source, lang, size) => {
  g.fillStyle = back;
  g.fillRect(0, 0, W, H);
  const x = 44, step = size * 1.75;
  let left = x, y = H - 40 - (source.split("\n").length - 1) * step;
  g.font = `600 21px ${MONO}`;
  g.fillStyle = "#b6b6bd";
  g.fillText(name, 16, 27);
  g.font = `500 ${size}px ${MONO}`;
  for (const [kind, text] of tokens(source, lang)) text.split("\n").forEach((part, i) => {
    if (i) {
      y += step;
      left = x;
    }
    g.fillStyle = COLORS[kind];
    g.fillText(part, left, y);
    left += g.measureText(part).width;
  });
};

const last = ({ runs }, n) => runs.slice(0, n).toReversed();
const cut = (text, n) => text.length > n ? `${text.slice(0, n - 1)}…` : text;
/** What Linux did for the last commit */
const SHELL = `$ git commit -m "4 is IV, 9 is IX"
$ tcc -o test test.c
$ ./test`;
const shell = ({ runs: [run], result }) => `$ git commit -m "${cut(run.message, 24)}"
$ tcc -o test test.c
$ ./test
${result ? (result.slice(0, 123).match(/.{1,41}/g) ?? []).join("\n") : cut(run.error.split("\n")[0], 41)}`;
/** The heart of the example's server.js */
const SERVER = `const { stdout } = await sh\`
  tcc -o test test.c && ./test\`;

sql\`insert into runs (hash, result)
    values (\${hash}, \${stdout})\`;`;
const requests = (tested) => last(tested, 3).map(({ hash, ms }) => `POST /api/test  ${hash}  200  ${ms} ms`).join("\n");
const TABLE = `create table runs (
  id integer primary key,
  hash text not null,
  passed integer not null,
  failed integer not null
);`;
const rows = (tested) => ["id  hash     passed  failed", ...last(tested, 6).map(
  (r) => `${String(r.id).padStart(2)}  ${r.hash}  ${String(r.passed).padStart(6)}  ${String(r.failed).padStart(6)}`,
)].join("\n");

/** From the bottom up */
export const LAYERS = [
  {
    id: "linux",
    name: "Linux",
    line: "A real kernel and shell",
    docs: "linuxfile",
    live: "This shell runs in the Linux inside this tab. Try git log, vim roman.c or htop. Or rm -rf /* if you like: a new machine takes over.",
    paint: (g, tested) => code(g, "#0d0d0f", "sh", tested ? shell(tested) : SHELL, "tests", 28),
  },
  {
    id: "database",
    name: "Database",
    line: "SQLite, on your device",
    docs: "server#sql",
    live: "Every commit that was tested is a row in here, stored on your device. Change the query and run it.",
    paint: (g, tested) => tested ? code(g, "#121214", "select * from runs", rows(tested), "rows", 30) : code(g, "#121214", "migrations/001_runs.sql", TABLE, "sql", 32),
  },
  {
    id: "server",
    name: "Server",
    line: "Your API, in one function",
    docs: "server",
    live: "These requests are answered inside this tab. The second one commits a bug: look at the top layer afterwards.",
    paint: (g, tested) => code(g, "#17171a", "server.js", tested ? `${SERVER}\n\n${requests(tested)}` : SERVER, "js", 26),
  },
  {
    id: "app",
    name: "Your app",
    line: "The page people open",
    docs: "server#in-pages-fullstaticclient",
    live: "A build server. It compiles and tests every commit, right here, with one light for each test. Commit a bug, and see where it goes dark.",
    /** The app as it looks with a window of this size, but bolder. */
    paint(g, { runs, result, at } = { runs: [{ passed: 3999, message: "4 is IV, 9 is IX", hash: "" }], result: ".".repeat(3999), at: -Infinity }) {
      g.fillStyle = "#0a0a0b";
      g.fillRect(0, 0, W, H);
      const [run] = runs, now = performance.now();
      const text = (t, x, y, font, color, align = "left") => {
        Object.assign(g, { font: `${font} ${MONO}`, fillStyle: color, textAlign: align });
        g.fillText(t, x, y);
      };
      text("index.html", 16, 27, "600 21px", "#b6b6bd");
      if (!run) return;
      text(run.failed ? `${run.failed.toLocaleString("en")} tests fail` : run.passed ? "3,999 tests pass" : "It does not compile", 34, 88, "600 42px", "#fff");
      if (run.ms) text(`${run.ms} ms`, W - 34, 86, "500 26px", "#a2a2aa", "right");
      paint(g, 34, 114, W - 68, 286, result, { time: now / 1000, part: calm.matches ? 1 : Math.min(1, (now - at) / 650), sharp: 2 });
      runs.slice(0, 2).forEach((r, i) => {
        const y = 446 + i * 45;
        g.fillStyle = r.passed && !r.failed ? "oklch(.82 .15 155)" : "#6a6a72";
        g.fillRect(34, y - 16, 16, 16);
        text(cut(r.message, 34), 68, y, "500 25px", "#f1f1f4");
        text(r.hash, W - 34, y, "400 25px", "#a2a2aa", "right");
      });
      g.textAlign = "left";
    },
  },
];
