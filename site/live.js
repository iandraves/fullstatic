// What a layer shows once it runs: the app itself, its server, its database, and a shell in its Linux.
import { APP, request, tool } from "./engine.js";
import { html } from "./code.js";

const el = (tag, props, ...inside) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...inside);
  return e;
};
/** A line of buttons or a field, with what it took at the end. */
const bar = (...inside) => {
  const took = el("span", { className: "took" });
  const row = el("div", { className: "row" }, ...inside, took);
  return { row, took };
};
const time = (ms) => `${ms < 10 ? ms.toFixed(1) : Math.round(ms)} ms`;

/** Each one fills a box, and returns what to do when the box closes. */
export const LIVE = {
  app(box) {
    const frame = el("iframe", { src: `${APP}?__fullstatic=1`, title: "The app, running in this tab" });
    frame.onload = () => frame.classList.add("on");
    box.append(frame);
  },

  server(box) {
    const out = el("pre", { className: "out", tabIndex: 0 });
    const ask = async (button, path, init) => {
      for (const b of buttons) b.ariaPressed = String(b === button);
      const start = performance.now();
      try {
        const answer = await request(path, init);
        const body = await answer.text();
        const ms = performance.now() - start;
        took.textContent = `${answer.status}, ${time(ms)}`;
        out.innerHTML = html(body.replaceAll("},", "},\n"), "json");
      } catch (e) {
        took.textContent = "";
        out.textContent = e.message;
      }
    };
    const parcel = () => ({ method: "POST", body: JSON.stringify({ x: Math.floor(Math.random() * 13), y: Math.floor(Math.random() * 8) }) });
    const buttons = [
      el("button", { textContent: "GET /api/map", onclick: (e) => ask(e.target, "/api/map") }),
      el("button", { textContent: "POST /api/parcels", onclick: (e) => ask(e.target, "/api/parcels", parcel()) }),
    ];
    const { row, took } = bar(...buttons);
    box.append(row, out);
    buttons[0].click();
  },

  database(box) {
    const query = el(
      "textarea",
      {
        rows: 2,
        spellcheck: false,
        autocapitalize: "off",
        ariaLabel: "SQL",
        value: "select id, x, y, van from parcels\norder by id desc limit 50",
      }
    );
    const out = el("pre", { className: "out", tabIndex: 0 });
    const run = async () => {
      try {
        const { rows, changes, ms } = await tool("sql", { query: query.value });
        const count = rows.length || changes;
        took.textContent = `${count.toLocaleString("en")} ${rows.length ? count === 1 ? "row" : "rows" : "changed"}, ${time(ms)}`;
        out.innerHTML = table(rows.slice(0, 200));
      } catch (e) {
        took.textContent = "";
        out.textContent = e.message;
      }
    };
    query.onkeydown = (e) => {
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        void run();
      }
      if (e.key !== "Escape") e.stopPropagation();
    };
    const { row, took } = bar(query, el("button", { textContent: "Run", onclick: run }));
    box.append(row, out);
    void run();
  },

  linux(box) {
    const shell = el("div", { className: "shell" });
    box.append(shell);
    let view, closed = false;
    import("./terminal.js").then(({ terminal }) => {
      if (closed) return;
      view = terminal(
        shell,
        `${APP}__fullstatic/terminal`,
        {
          fetch: request,
          fontSize: 13,
          theme: {
            background: "#0d0d0f",
            foreground: "#f1f1f4",
            cursor: "#ffffff",
            cursorAccent: "#0d0d0f",
            selectionBackground: "#ffffff40",
          },
        }
      );
      if (matchMedia("(hover: hover)").matches) view.xterm.textarea.focus({ preventScroll: true });
    }, (e) => {
      shell.textContent = e.message;
    });
    return () => {
      closed = true;
      view?.close();
    };
  }
};

/** Rows as text in columns: numbers to the right. */
function table(rows) {
  if (!rows.length) return "";
  const names = Object.keys(rows[0]);
  const text = [names, ...rows.map((r) => names.map((n) => String(r[n])))];
  const wide = names.map((_, k) => Math.max(...text.map((r) => r[k].length)));
  const line = (r) => r.map(
    (v, k) => typeof rows[0][names[k]] === "number" ? v.padStart(wide[k]) : v.padEnd(wide[k])
  ).join("  ").trimEnd();
  return `<span class="t-f">${line(text[0])}</span>
${html(text.slice(1).map(line).join("\n"), "out")}`;
}
