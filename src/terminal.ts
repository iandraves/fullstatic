/**
 * fullstatic/terminal: a program from the app's Linux on a page.
 *
 *   server.js   if (pathname === "/api/terminal") return terminal(request, { command: "htop" });
 *   the page    terminal(document.querySelector("#terminal"), "/api/terminal");
 */
import { Terminal, type ITerminalOptions } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import css from "@xterm/xterm/css/xterm.css";

export interface TerminalLook extends ITerminalOptions {
  /** How to reach the server, if not with the page's own fetch: to add a header, for example. */
  fetch?: (url: string, init?: RequestInit) => Promise<Response>;
}
export interface TerminalView {
  focus(): void;
  /** Type something into the program. */
  type(text: string): void;
  /** End the program and remove the terminal. */
  close(): void;
  /** The xterm.js terminal behind it. */
  readonly xterm: Terminal;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ask = (url: string, params: Record<string, string | number>) => {
  const u = new URL(url, location.href);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
  return u.pathname + u.search;
};

/** Show a program in `element`. `url` is an endpoint of the server that returns `terminal(request, …)`. 
 * If the page is reloaded while another tab keeps the app running, it goes on with the same program; else the
 * program starts again, as Linux does. */
export function terminal(
  element: HTMLElement,
  url: string,
  { fetch = (u, i) => globalThis.fetch(u, i), ...options }: TerminalLook = {}
): TerminalView {
  const root = element.getRootNode() as Document | ShadowRoot;
  const into = root instanceof ShadowRoot ? root : document.head;
  if (!into.querySelector("style[data-terminal]")) {
    const s = document.createElement("style");
    s.dataset.terminal = "";
    s.textContent = css;
    into.append(s);
  }
  const term = new Terminal({
    fontFamily: "ui-monospace, 'SF Mono', Menlo, Consolas, monospace", fontSize: 14, lineHeight: 1.25, cursorBlink: false,
    theme: {
      background: "#0e0e0f",
      foreground: "#e8e8ea",
      cursor: "#ffffff",
      cursorAccent: "#0e0e0f",
      selectionBackground: "#ffffff40",
    }, ...options,
  });
  const fit = new FitAddon();
  const key = `fullstatic terminal ${new URL(url, location.href).pathname}`;
  term.loadAddon(fit);

  let id = "", closed = false, typed = "", sending = false;
  const note = (text: string) => term.write(`\x1b[2m${text}\x1b[0m`);
  const resize = (cols = term.cols, rows = term.rows) => fetch(ask(url, { id, cols, rows }), { method: "POST" }).catch(() => {});

  async function start() {
    id = sessionStorage.getItem(key) ?? "";
    const back = !!id;
    if (!back) {
      note("Starting…");
      const r = await fetch(ask(url, { cols: term.cols, rows: term.rows }), { method: "POST" });
      const text = await r.text();
      let answer: any; try { answer = JSON.parse(text); } catch { /* not ours */ }
      if (!answer?.id) throw new Error(answer?.error ?? text.split("\n")[0] ?? `HTTP ${r.status}`);
      id = answer.id; sessionStorage.setItem(key, id); term.write("\r\x1b[K");
    } else void resize(term.cols - 1).then(() => resize()); // full-screen programs draw again when their size changes
    for (let at = 0; !closed;) {
      const r = await fetch(ask(url, { id, from: at })).catch(() => undefined);
      if (r?.status === 404) { sessionStorage.removeItem(key); if (back && !at) return start(); break; }
      if (!r?.ok || !r.body) { await wait(300); continue; }
      at = Number(r.headers.get("x-terminal-from") ?? at);
      const reader = r.body.getReader();
      try { for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        at += value.length;
        await new Promise<void>((ok) => term.write(value, ok));
      } } catch { /* the connection was lost: go on from `at` */ }
      if (r.headers.has("x-terminal-exit")) break;
    }
    id = ""; sessionStorage.removeItem(key);
    if (!closed) note("\r\nIt has ended. Press Enter to start it again.\r\n");
  }
  const go = () => start().catch((e) => {
    id = "";
    note(
      `\r\n${navigator.onLine ? e.message : "Linux has not been downloaded yet, and there is no network."}\r\nPress Enter to try again.\r\n`
    );
  });

  async function send() {
    if (sending) return;
    sending = true;
    while (typed && id) {
      const body = new TextEncoder().encode(typed);
      typed = "";
      await fetch(ask(url, { id }), { method: "POST", body }).catch(() => {});
    }
    sending = false;
  }
  const type = (text: string) => { if (id) { typed += text; void send(); } else if (text === "\r") { term.reset(); void go(); } };
  // The shell asks for the cursor's position after each prompt, and drops the keys that follow a short answer within
  // 50 ms. It takes an answer of 13 to 16 characters without waiting for more. Zeros in front do not change the number.
  term.onData(
    (text) => type(text.replace(/^\x1b\[(\d+);(\d+)R$/, (_, row, col) => `\x1b[${row.padStart(11 - col.length, "0")};${col}R`))
  );
  term.onBinary(type);
  term.onResize(() => { if (id) void resize(); });
  // A box of its own, so that padding around it does not count as room for text.
  const box = document.createElement("div"); box.style.height = "100%"; element.append(box);
  term.open(box); fit.fit(); void go();
  const watch = new ResizeObserver(() => { if (box.offsetWidth && box.offsetHeight) fit.fit(); });
  watch.observe(box);
  return {
    focus: () => term.focus(), type, xterm: term,
    close() {
      closed = true;
      watch.disconnect();
      if (id) void fetch(ask(url, { id }), { method: "DELETE" }).catch(() => {});
      sessionStorage.removeItem(key);
      term.dispose();
      box.remove();
    },
  };
}
