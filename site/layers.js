// What each layer shows. The code, the rows and the output are those of the real app in examples/dispatch.
import { ahead, blocks, COLORS as VANS, place, position } from "../examples/dispatch/public/streets.js";
import { COLORS, tokens } from "./code.js";
import { PICTURE } from "./shapes.js";

const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const SANS = '-apple-system, "SF Pro Display", system-ui, "Segoe UI", Roboto, sans-serif';
const fill = (g, c, x = 0, y = 0, w = PICTURE.w, h = PICTURE.h) => {
  g.fillStyle = c;
  g.fillRect(x, y, w, h);
};
const text = (g, s, x, y, c, font, align = "left") => {
  g.fillStyle = c;
  g.font = font;
  g.textAlign = align;
  g.fillText(s, x, y);
};
/** Paints lines of code in the same colors as the samples on the page. */
const code = (g, source, lang, { x = 40, y, step, size }) => {
  let left = x, row = 0;
  g.font = `500 ${size}px ${MONO}`;
  g.textAlign = "left";
  for (const [k, t] of tokens(source, lang)) t.split("\n").forEach((part, i) => {
    if (i) {
      row++;
      left = x;
    }
    g.fillStyle = COLORS[k];
    g.fillText(part, left, y + row * step);
    left += g.measureText(part).width;
  });
};

// Parts of the example's server.js, moved to the left
export const EXCERPT = `const send = (x, y) => sql.one\`
  insert into parcels (x, y)
  values (\${x}, \${y}) returning *\`;

if (pathname === "/api/events")
  return subscribe(["map"]);

const stops = await sh\`python3 /srv/plan.py\`
  .input(input).json();`;
/** Commands with their real output */
export const SHELL = [
  ["uname -srm", "Linux 7.3.8+ aarch64"],
  ["python3 --version", "Python 3.14.11"],
  ["ls /srv", "plan.py"],
];
/** The first rows of the example's table */
export const ROWS = [
  { id: 1, x: 0, y: 0, van: 1 },
  { id: 2, x: 4, y: 3, van: 2 },
  { id: 3, x: 1, y: 2, van: 3 },
  { id: 4, x: 5, y: 1, van: 4 },
  { id: 5, x: 2, y: 0, van: 1 },
  { id: 6, x: 6, y: 3, van: 2 },
];
const PROBLEM = '{"vans":[[0,0],[9,5]],"parcels":[{"x":2,"y":1},{"x":7,"y":5},{"x":4,"y":0}]}';

/** What each file of the example gives: commands with their real output, and "app" for a picture of the page. */
export const RESULTS = {
  "server.js": [
    [
      "npx fullstatic fetch /api/map",
      '{"delivered":104000,"parcels":[{"id":104001,"x":4,"y":1,"van":null,"arrives":null},{"id":104002,"x":9,"y":0,"van":null,"arrives":null},{"id":104003,"x":12,"y":3,"van":null,"arrives":null},{"id":104004,"x":0,"y":4,"van":null,"arrives":null},{"id":104005,"x":7,"y":2,"van":null,"arrives":null},{"id":104006,"x":5,"y":5,"van":null,"arrives":null},{"id":104007,"x":3,"y":7,"van":null,"arrives":null},{"id":104008,"x":11,"y":5,"van":null,"arrives":null},{"id":104009,"x":8,"y":7,"van":null,"arrives":null},{"id":104010,"x":1,"y":3,"van":null,"arrives":null},{"id":104011,"x":6,"y":4,"van":null,"arrives":null},{"id":104012,"x":10,"y":2,"van":null,"arrives":null},{"id":104013,"x":4,"y":6,"van":null,"arrives":null},{"id":104014,"x":12,"y":7,"van":null,"arrives":null}],"vans":[{"id":1,"route":[[1,1,0]]},{"id":2,"route":[[11,1,0]]},{"id":3,"route":[[2,6,0]]},{"id":4,"route":[[10,6,0]]}]}',
      "json",
    ],
  ],
  "public/main.js": ["app"],
  "migrations/001_parcels.sql": [
    [
      'npx fullstatic sql "select van, count(*) as parcels from parcels group by van"',
      "van  parcels\n───  ───────\n∅    14\n1    26000\n2    26000\n3    26000\n4    26000",
      "out",
    ],
  ],
  Linuxfile: [
    ['npx fullstatic sh "uname -srm"', "Linux 7.3.8+ aarch64", "out"],
    ['npx fullstatic sh "python3 --version"', "Python 3.14.11", "out"],
  ],
  "jobs/plan.py": [
    [`npx fullstatic sh "echo '${PROBLEM.replaceAll('"', '\\"')}' | python3 /srv/plan.py"`, "[[[2, 1], [4, 0]], [[7, 5]]]", "json"],
    "app",
  ],
};

/** Where the map lies on the app's page */
const TOP = 95;
/** A moment in the city, for pictures of the app that are not connected to it */
const SAMPLE = {
  delivered: 104000,
  took: 214,
  vans: [
    [[1.4, 5], [4, 5], [4, 2], [6, 2]],
    [[10, 1.6], [10, 3], [12, 3], [12, 6]],
    [[2, 2.3], [2, 1], [5, 1], [5, 0], [8, 0]],
    [[11.5, 6], [7, 6], [7, 4]],
  ].map((way) => ({ route: way.map(([x, y], i) => [x, y, i]) })),
  parcels: [[4, 3, 1], [6, 2, 1], [12, 3, 2], [12, 6, 2], [3, 1, 3], [8, 0, 3], [9, 6, 4], [7, 4, 4], [7, 6, 4]].map(
    ([x, y, van]) => ({ x, y, van, arrives: Infinity })
  ),
};
/** A color as it looks when it lies thinly over white. */
const pale = (hex) => `#${[1, 3, 5].map((i) => Math.round(255 - (255 - parseInt(hex.slice(i, i + 2), 16)) * 0.42).toString(16).padStart(2, "0")).join("")}`;
export const delivered = ({ delivered, parcels }, now) => delivered + parcels.filter(({ arrives }) => arrives <= now).length;

export const LAYERS = [
  {
    id: "linux",
    name: "Linux",
    line: "A real kernel and shell",
    docs: "linuxfile",
    live: "This is a shell in the Linux that runs in this tab. The program that plans the routes is /srv/plan.py. Files in /data stay when the tab closes.",
    paint(g) {
      fill(g, "#0d0d0f");
      let y = 74;
      for (const [command, out] of SHELL) {
        text(g, "$", 40, y, COLORS.c, `500 32px ${MONO}`);
        code(g, command, "sh", { x: 78, y, step: 0, size: 32 });
        text(g, out, 40, y + 56, "#c9c9d1", `500 32px ${MONO}`);
        y += 134;
      }
      text(g, "$", 40, y, COLORS.c, `500 32px ${MONO}`);
      fill(g, "#ffffff", 80, y - 27, 19, 34);
    }
  },
  {
    id: "database",
    name: "Database",
    line: "SQLite, in the browser",
    docs: "server#sql",
    live: "Every parcel since last year, stored on your device. Add one with insert into parcels (x, y) values (6, 3), and a van goes to bring it.",
    paint(g) {
      fill(g, "#131316");
      const names = Object.keys(ROWS[0]);
      [names, ...ROWS.map(Object.values)].forEach((r, i) => {
        const y = 30 + i * 69;
        if (i) fill(g, "#34343a", 40, y - 5, 720, 1.5);
        r.forEach((s, k) => text(
          g,
          s,
          [150, 350, 550, 750][k],
          y + 41,
          !i ? COLORS.f : k ? COLORS.n : "#ffffff",
          `500 32px ${MONO}`,
          "right"
        ));
      });
    }
  },
  {
    id: "server",
    name: "Server",
    line: "Your API, in one function",
    docs: "server",
    live: "These requests are answered inside this tab. The second one stores a parcel, and lets Python plan the routes again.",
    paint(g) {
      fill(g, "#1a1a1e");
      code(g, EXCERPT, "js", { y: 70, step: 52, size: 27 });
    }
  },
  {
    id: "app",
    name: "Your app",
    line: "The page people open",
    docs: "server#in-pages-fullstaticclient",
    live: "Click the map to send a parcel. The server stores it, a Python program in Linux plans the four routes again, and the vans turn around.",
    sample: SAMPLE,
    paint(g, state) {
      fill(g, "#ffffff");
      g.letterSpacing = "-2.7px";
      if (state.vans) text(g, delivered(state, Date.now()).toLocaleString("en"), 38, 64, "#0a0a0b", `650 59px ${SANS}`);
      g.letterSpacing = "0px";
      text(g, "parcels delivered", 40, 86, "#65656e", `500 15.2px ${SANS}`);
      g.fillStyle = "#0a0a0b";
      g.beginPath();
      g.roundRect(631, 14, 129, 36, 18);
      g.fill();
      text(g, "Send a parcel", 695.5, 37, "#ffffff", `500 15.2px ${SANS}`, "center");
      if (state.took) text(g, `Planned by Python in ${state.took} ms`, 760, 72, "#65656e", `500 15.2px ${SANS}`, "right");
      return blocks().map(([x, y, w, h, floors, color]) => {
        fill(g, color, x, y + TOP, w, h);
        return [x, y + TOP, w, h, floors * 0.0075];
      }).filter((box) => box[4]);
    },
    boxes(state, now) {
      const all = [], around = ([x, y], size, high, color) => all.push([x - size / 2, y + TOP - size / 2, size, size, high, color]);
      state.vans.forEach(({ route }, i) => {
        const way = ahead(route, now).map(([x, y]) => place(x, y));
        way.slice(1).forEach(([x, y], k) => {
          const [x0, y0] = way[k];
          all.push([Math.min(x, x0) - 2.5, Math.min(y, y0) - 2.5 + TOP, Math.abs(x - x0) + 5, Math.abs(y - y0) + 5, 0.003 + i * 4e-4, pale(VANS[i])]);
        });
      });
      for (const { x, y, van, arrives } of state.parcels) if (!(arrives <= now)) {
        around(place(x, y), 18, 0.02, VANS[van - 1] ?? "#9a9aa3");
        around(place(x, y), 9, 0.021, "#ffffff");
      }
      state.vans.forEach(({ route }, i) => around(place(...position(route, now)), 23, 0.055, VANS[i]));
      return all;
    }
  }
];
