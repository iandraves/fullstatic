// What an open layer shows: the app itself, its server, its database, and a shell in its Linux.
import { html } from "./code.js";
import { APP, request, tool } from "./engine.js";

const el = (tag, props, ...inside) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...inside);
  return e;
};
/** A line of buttons or a field, with what it took at the end. */
const bar = (...inside) => {
  const took = el("span", { className: "took" });
  return { row: el("div", { className: "row" }, ...inside, took), took };
};
const time = (ms) => `${ms < 10 ? ms.toFixed(1) : Math.round(ms)} ms`;

/** Each one fills a box, and returns what to do when the box closes. */
export const LIVE = {
  server(box) {
    const out = el("pre", { className: "out", tabIndex: 0 });
    const ask = async (button, path, init) => {
      for (const b of buttons) b.ariaPressed = String(b === button);
      const start = performance.now();
      try {
        const answer = await request(path, init), body = await answer.json();
        took.textContent = `${answer.status}, ${time(performance.now() - start)}`;
        out.innerHTML = html(JSON.stringify(body, null, 2).replaceAll("\\n", "\n    "), "json");
      } catch (e) {
        took.textContent = "";
        out.textContent = e.message;
      }
    };
    /** The program with another time of day. */
    const changed = async () => {
      const { code } = await (await request("/api/program")).json();
      return { method: "PUT", body: code.replace(/(#define SUN +)-?[\d.]+/, (_, name) => `${name}${(Math.random() * 1.3 - 0.4).toFixed(2)}`) };
    };
    const buttons = [
      el("button", { textContent: "GET /api/program", onclick: (e) => ask(e.target, "/api/program") }),
      el("button", { textContent: "PUT /api/program", onclick: async (e) => ask(e.target, "/api/program", await changed()) }),
    ];
    const { row, took } = bar(...buttons);
    box.append(row, out);
    buttons[0].click();
  },

  database(box) {
    const query = el("textarea", {
      rows: 2,
      spellcheck: false,
      autocapitalize: "off",
      ariaLabel: "SQL",
      value: "select id, datetime(at / 1000, 'unixepoch') as at, length(code) as size\nfrom versions order by id desc limit 50",
    });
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
      view = terminal(shell, `${APP}api/terminal`, {
        fetch: request,
        fontSize: 13,
        theme: { background: "#0d0d0f", foreground: "#f1f1f4", cursor: "#ffffff", cursorAccent: "#0d0d0f", selectionBackground: "#ffffff40" },
      });
      if (matchMedia("(hover: hover)").matches) view.focus();
    }, (e) => {
      shell.textContent = e.message;
    });
    return () => {
      closed = true;
      view?.close();
    };
  },
};

/** Rows as text in columns: numbers to the right. */
function table(rows) {
  if (!rows.length) return "";
  const names = Object.keys(rows[0]);
  const cell = (v) => String(v ?? "∅").split("\n")[0].slice(0, 60);
  const text = [names, ...rows.map((r) => names.map((n) => cell(r[n])))];
  const wide = names.map((_, k) => Math.max(...text.map((r) => r[k].length)));
  const line = (r) => r.map((v, k) => typeof rows[0][names[k]] === "number" ? v.padStart(wide[k]) : v.padEnd(wide[k])).join("  ").trimEnd();
  return `<span class="t-f">${line(text[0])}</span>
${html(text.slice(1).map(line).join("\n"), "out")}`;
}
