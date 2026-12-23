// What each layer shows while it is closed. All of it is from the real app in examples/machine.
import { COLORS, tokens } from "./code.js";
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

/** Commands with their real output */
export const SHELL = [
  ["uname -srm", "Linux 7.3.8+ aarch64"],
  ["tcc -o flight flight.c -lm", ""],
  ["./flight | head -n 1", "P6 480 270 255"],
];
const TABLE = `create table versions (
  id integer primary key,
  code text not null,
  at integer not null
);`;
/** The heart of the example's server.js */
const SERVER = `const code = await request.text();
files.write("flight.c", code);

await sh\`tcc -o flight flight.c -lm\`;

sql\`insert into versions (code)
    values (\${code})\`;`;

const still = typeof Image === "undefined" ? undefined : Object.assign(new Image(), { src: "pictures/flight.webp" });

/** From the bottom up */
export const LAYERS = [
  {
    id: "linux",
    name: "Linux",
    line: "A real kernel and shell",
    docs: "linuxfile",
    live: "This shell runs in the Linux inside this tab. Try vim flight.c, or htop, or rm -rf /* if you like: a new machine takes over.",
    paint(g) {
      code(g, "#0d0d0f", "sh", SHELL.map(([command, out]) => `$ ${command}${out ? `\n${out}` : ""}`).join("\n"), "sh", 30);
    },
  },
  {
    id: "database",
    name: "Database",
    line: "SQLite, on your device",
    docs: "server#sql",
    live: "Every version of the program that worked is a row in here, stored on your device. Change the query and run it.",
    paint: (g) => code(g, "#121214", "migrations/001_versions.sql", TABLE, "sql", 32),
  },
  {
    id: "server",
    name: "Server",
    line: "Your API, in one function",
    docs: "server",
    live: "These requests are answered inside this tab. The second one compiles a changed program: look at the top layer afterwards.",
    paint: (g) => code(g, "#17171a", "server.js", SERVER, "js", 27),
  },
  {
    id: "app",
    name: "Your app",
    line: "The page people open",
    docs: "server#in-pages-fullstaticclient",
    live: "A C program paints this flight, 30 pictures a second. Drag one of its numbers: Linux compiles it again before you let go.",
    scale: 1,
    ready: still?.decode().catch(() => {}),
    /** The picture of the program that runs, or one from before. */
    paint(g, picture = still?.naturalWidth ? still : undefined) {
      g.fillStyle = "#0d0d0f";
      g.fillRect(0, 0, W, H);
      if (!picture) return;
      const w = picture.naturalWidth || picture.width, h = picture.naturalHeight || picture.height, k = Math.max(W / w, H / h);
      g.imageSmoothingEnabled = false;
      g.drawImage(picture, (W - w * k) * 0.6, (H - h * k) / 2, w * k, h * k);
    },
  },
];
