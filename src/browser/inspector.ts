import css from "./inspector.css";
import type { Manifest, TraceEvent } from "../core/types.ts";

type Tab = "requests" | "database" | "terminal" | "files";
const el = (tag: string, props: Record<string, any> = {}, ...kids: (Node | string)[]) => {
  const n = document.createElement(tag);
  Object.assign(n, props);
  n.append(...kids);
  return n;
};
const ms = (v: number) => v < 0.05
  ? "<0.1 ms"
  : v < 1
  ? `${v.toFixed(2)} ms`
  : v < 100
  ? `${v.toFixed(1)} ms`
  : v < 1000
  ? `${Math.round(v)} ms`
  : `${(v / 1000).toFixed(1)} s`;
const size = (v: number) => v < 1024
  ? `${v} B`
  : v < 1 << 20
  ? `${(v / 1024).toFixed(1)} KB`
  : `${(v / (1 << 20)).toFixed(1)} MB`;

const count = (n: number) => `${n.toLocaleString()} row${n === 1 ? "" : "s"}`;

export function create(base: string, manifest: Manifest) {
  const api = (path: string, body?: unknown, method = body === undefined ? "GET" : "POST") =>
    fetch(
      `${base}__fullstatic${path}`,
      { method, body: body === undefined ? undefined : body instanceof Uint8Array ? body as any : JSON.stringify(body) }
    );
  const call = async (path: string, body?: unknown) => {
    const r = await (await api(path, body)).json();
    if (r?.error) throw new Error(r.error);
    return r;
  };

  const host = el("div", { id: "fullstatic-inspector", hidden: true });
  const root = host.attachShadow({ mode: "open" });
  const style = el("style", { textContent: css });
  root.append(style);
  const tabs: Tab[] = ["requests", "database", ...(manifest.linux ? ["terminal" as const] : []), "files"];
  const nav = el("div", { className: "tabs", role: "tablist" });
  const stats = el("div", { className: "stats" });
  const view = el("div", { className: "view" });
  const close = el(
    "button",
    { className: "close", title: "Close (Ctrl+`)", ariaLabel: "Close", textContent: "×", onclick: () => toggle() }
  );
  const grip = el("div", { className: "grip" });
  root.append(el("section", { className: "panel" }, grip, el("header", {}, nav, stats, close), view));
  document.body.append(host);

  grip.onpointerdown = (e) => {
    grip.setPointerCapture(e.pointerId);
    document.querySelectorAll("iframe").forEach((f) => { f.style.pointerEvents = "none"; });
    grip.onpointermove = (m) => {
      host.style.height = `${Math.min(innerHeight - 60, Math.max(140, innerHeight - m.clientY))}px`;
      layout();
    };
    grip.onpointerup = () => {
      grip.onpointermove = null;
      document.querySelectorAll("iframe").forEach((f) => { f.style.pointerEvents = ""; });
    };
  };

  let current: Tab = "requests";
  const panes = {} as Record<Tab, HTMLElement & { shown?: () => void }>;
  const buttons = tabs.map(
    (t) => el("button", { role: "tab", textContent: t[0]!.toUpperCase() + t.slice(1), onclick: () => select(t) })
  );
  nav.append(...buttons);
  const make: Record<Tab, () => HTMLElement> = { requests, database, terminal, files };

  function select(t: Tab) {
    current = tabs.includes(t) ? t : "requests";
    buttons.forEach((b, i) => { b.ariaSelected = String(tabs[i] === current); });
    if (!panes[current]) view.append(panes[current] = make[current]());
    for (const [k, p] of Object.entries(panes)) p.hidden = k !== current;
    panes[current].shown?.();
  }

  function layout() {
    const f = document.querySelector("iframe");
    if (f) f.style.height = host.hidden ? "100%" : `calc(100% - ${host.offsetHeight}px)`;
    panes.terminal?.shown?.();
  }

  function toggle(tab?: string) {
    if (tab && !host.hidden && tab !== current) return select(tab as Tab);
    host.hidden = !host.hidden && !tab;
    document.getElementById("inspect")?.toggleAttribute("hidden", !host.hidden);
    if (!host.hidden) { select((tab as Tab) ?? current); void refresh(); }
    layout();
  }

  async function refresh() {
    if (host.hidden) return;
    try {
      const s = await call("/status");
      const linux = (
        {
          none: "",
          off: "Linux asleep",
          starting: s.linux.download && s.linux.received < s.linux.download
            ? `Linux ${size(s.linux.received)} of ${size(s.linux.download)}`
            : "Linux starting",
          running: `Linux up in ${ms(s.linux.startMs)}`,
          failed: "Linux failed",
        } as any
      )[s.linux.state];
      stats.textContent = [
        `booted in ${ms(s.bootMs)}`,
        `database ${size(s.database.bytes)}`,
        linux,
        s.persistent ? "" : "not persistent",
      ].filter(Boolean).join("  ·  ");
    } catch { /* the app is restarting */ }
    setTimeout(refresh, 2000);
  }

  // ── Requests: what the server did, request by request ──────────────────
  function requests() {
    const list = el("div", { className: "log", tabIndex: 0 });
    const es = new EventSource(`${base}__fullstatic/events`);
    let stick = true;
    list.onscroll = () => { stick = list.scrollHeight - list.scrollTop - list.clientHeight < 30; };
    es.onopen = () => list.replaceChildren();
    es.onmessage = ({ data }) => {
      const e: TraceEvent = JSON.parse(data);
      const row = (kind: string, a: string, b: string, right: string, tone = "") => el(
        "div",
        { className: `row ${kind} ${tone}` },
        el("span", { className: "kind", textContent: a }),
        el("span", { className: "what", textContent: b, title: b }),
        el("span", { className: "ms", textContent: right })
      );
      if (e.type === "request")
        list.append(
          row(
            "request",
            e.method,
            `${e.status}  ${e.path}${e.profile === "default" ? "" : `   as ${e.profile}`}`,
            ms(e.ms),
            e.status >= 500 ? "bad" : e.status >= 400 ? "warn" : "ok"
          )
        );
      else if (e.type === "sql") list.append(row("sql", "sql", e.text.replace(/\s+/g, " "), `${count(e.rows)}  ${ms(e.ms)}`));
      else if (e.type === "sh") list.append(
        row("sh", "sh", e.cmd, `${e.exitCode ? `exit ${e.exitCode}  ` : ""}${ms(e.ms)}`, e.exitCode ? "warn" : "")
      );
      else if (e.type === "linux") list.append(
        row("sh", "linux", e.state, e.ms ? ms(e.ms) : "", e.state === "failed" ? "bad" : "")
      );
      else list.append(row("line", e.level, e.text, "", e.level === "error" ? "bad" : e.level === "warn" ? "warn" : ""));
      while (list.childElementCount > 500) list.firstElementChild!.remove();
      if (stick) list.scrollTop = list.scrollHeight;
    };
    return list;
  }

  // ── Database: tables, and a query field ──────────────────────────────────
  function database() {
    const side = el("div", { className: "side" }), out = el("div", { className: "out" });
    const input = el(
      "textarea",
      { rows: 2, spellcheck: false, ariaLabel: "SQL query", placeholder: "select … (⌘↵ or Ctrl+Enter to run)" }
    ) as HTMLTextAreaElement;
    const run = async () => {
      try {
        const r = await call("/sql", { query: input.value });
        const cols = Object.keys(r.rows[0] ?? {});
        out.replaceChildren(
          el(
            "p",
            {
              className: "note",
              textContent: `${count(r.rows.length)} in ${ms(r.ms)}${r.rows.length > 500 ? ", showing 500" : ""}`,
            }
          ),
          el("table", {}, el("thead", {}, el("tr", {}, ...cols.map((c) => el("th", { textContent: c })))),
            el(
              "tbody",
              {},
              ...r.rows.slice(0, 500).map(
                (row: any) => el(
                  "tr",
                  {},
                  ...cols.map(
                    (c) => el(
                      "td",
                      {
                        textContent: row[c] === null
                          ? "null"
                          : typeof row[c] === "object"
                          ? JSON.stringify(row[c])
                          : String(row[c]),
                        className: row[c] === null ? "null" : typeof row[c],
                      }
                    )
                  )
                )
              )
            )));
        void tablesOf();
      } catch (e) { out.replaceChildren(el("p", { className: "note bad", textContent: (e as Error).message })); }
    };
    input.onkeydown = (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void run(); } };
    const tablesOf = async () => {
      const t = await call("/tables");
      side.replaceChildren(...t.map(({ name, rows }: any) => el("button", { onclick: () => {
        input.value = `select * from "${name}" limit 100`;
        void run();
      } }, el("span", { textContent: name }), el("small", { textContent: rows.toLocaleString() }))));
    };
    const pane = el(
      "div",
      { className: "split" },
      side,
      el(
        "div",
        { className: "main" },
        el("div", { className: "query" }, input, el("button", { textContent: "Run", onclick: run })),
        out
      )
    );
    (pane as any).shown = tablesOf;
    return pane;
  }

  // ── Terminal: a login shell in the app's Linux ─────────────────────────
  function terminal() {
    const pane = el("div", { className: "term" });
    void import(`${base}_fullstatic/terminal.js?v=${manifest.runtime ?? manifest.version}`).then((m) => {
      const t = m.terminal(pane, `${base}__fullstatic/terminal`);
      (pane as any).shown = () => t.focus();
      t.focus();
    })
      .catch(
        () => pane.append(
          el("p", { className: "note", textContent: "The terminal did not load. Check the network and reload the page." })
        )
      );
    return pane;
  }

  // ── Files: the /data volume ────────────────────────────────────────────
  function files() {
    const list = el("div", { className: "out" });
    const save = el("button", { textContent: "Export data", title: "Download the database and files as one file", onclick: async () => {
      const a = el(
        "a",
        { href: URL.createObjectURL(await (await api("/export")).blob()), download: `${manifest.name}.fullstatic` }
      ) as HTMLAnchorElement;
      a.click();
    } });
    const pick = el("input", { type: "file", accept: ".fullstatic", hidden: true, onchange: async () => {
      const file = pick.files![0]; if (!file) return;
      try { await call("/import", new Uint8Array(await file.arrayBuffer())); } catch (e) {
        note.textContent = (e as Error).message;
        note.classList.add("bad");
      }
      pick.value = "";
    } }) as HTMLInputElement;
    const load = el(
      "button",
      { textContent: "Import data", title: "Replace everything here with an exported file", onclick: () => pick.click() }
    );
    const note = el("p", { className: "note", textContent: "Files in /data, shared by the server and Linux" });
    let sure = false;
    const reset = el("button", { className: "danger", textContent: "Erase data", onclick: async () => {
      if (!sure) {
        sure = true;
        reset.textContent = "Erase all data?";
        setTimeout(() => { sure = false; reset.textContent = "Erase data"; }, 3000);
        return;
      }
      await api("/reset", {});
    } });
    const pane = el("div", { className: "main" }, el("div", { className: "query" }, note, pick, save, load, reset), list);
    (pane as any).shown = async () => {
      const f = await call("/files");
      list.replaceChildren(
        f.length ? el(
          "table",
          {},
          el(
            "tbody",
            {},
            ...f.map(
              (x: any) => el(
                "tr",
                {},
                el("td", { textContent: `/data${x.path}` }),
                el("td", { className: "number", textContent: size(x.size) }),
                el("td", { textContent: new Date(x.modified).toLocaleString() })
              )
            )
          )
        ) : el("p", { className: "note", textContent: "No files yet." })
      );
    };
    return pane;
  }

  return { toggle, show: () => { if (host.hidden) toggle(); }, fell() {} };
}
