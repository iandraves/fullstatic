/**
 * fullstatic/server: what a server running in an app can use. Import it in
 * server.js, or in anything server.js imports.
 */
import type { Runtime } from "./core/runtime.ts";
import type { ShellCommand } from "./core/linux.ts";
import type { Sql } from "./core/sql.ts";
import type { Volume } from "./core/volume.ts";
import type { Sites } from "./core/types.ts";
import type { TerminalOptions } from "./core/terminal.ts";

// Read once, while this module loads: every app evaluates its own copy of its
// server bundle, so several apps can share one process.
const runtime: Runtime = (globalThis as any)[Symbol.for("fullstatic.runtime")];
if (!runtime)
  throw new Error(
    "fullstatic/server only works inside an app.\n  → Run the app with `npx fullstatic dev`, or test it with createApp() from \"fullstatic/test\"."
  );

/** SQLite. sql`select * from users where id = ${id}` returns an array of rows, synchronously. */
export const sql: Sql = runtime.sql;

/** The /data volume. The server and Linux see the same files, and they outlive the page. */
export const files: Volume = runtime.files;

/** Run a shell command in Linux. Interpolated values are quoted for you. */
export const sh = (strings: TemplateStringsArray, ...values: unknown[]): ShellCommand => runtime.sh(strings, values);

/** The Linux machine. It resumes on first use; start() does it ahead of time. */
export const linux = {
  start: async (): Promise<void> => { await runtime.linux.start(); },
  /** Shut the machine down and free its memory. The next command starts it again, from its first state. */
  stop: (): Promise<void> => runtime.linux.stop(),
  /** Send a request to a server that listens inside Linux. */
  fetch: (request: Request | string, opts: { port?: number } = {}): Promise<Response> => runtime.linux.fetch(request, opts.port),
  get state() { return runtime.linux.state; },
};

/**
 * Put a program on a terminal in a page: return terminal(request, { command: "htop" }) from an endpoint, and call
 * terminal(element, url) from "fullstatic/terminal" in the page.
 */
export const terminal = (request: Request, opts?: TerminalOptions): Promise<Response> => runtime.terminals.handle(request, opts);

/** Send an event to every page subscribed to the topic. Returns how many are. */
export const publish = (topic: string, data?: unknown): number => runtime.events.publish(topic, data);

/**
 * A Server-Sent Events response that streams topics to a page. The filter may be async; an event passes only if it
 * gives true.
 */
export const subscribe = (topics: string | string[], opts?: {
  filter?: (topic: string, data: any) => boolean | Promise<boolean>;
  onClose?: () => void
}): Response => runtime.events.subscribe(topics, opts);

/** Run a function on an interval while the app is open: every("5 minutes", fn). Returns the function that stops it. */
export const every = (interval: string | number, fn: () => unknown): (() => void) => runtime.every(interval, fn);

/**
 * Deploy other apps from this one, each at an address of its own: await sites.deploy("shop", { "server.js": "…"
 * }). Browsers only.
 */
export const sites: Sites = {
  deploy: async (...a) => runtime.sites.deploy(...a), list: async () => runtime.sites.list(), versions: async (n) => runtime.sites.versions(n),
  files: async (...a) => runtime.sites.files(...a), rollback: async (...a) => runtime.sites.rollback(...a), remove: async (n) => runtime.sites.remove(n),
};

export type { ShellCommand, ShellResult, ShellOptions } from "./core/linux.ts";
export type { TerminalOptions } from "./core/terminal.ts";
export { ShellError } from "./core/linux.ts";
export type { Sql } from "./core/sql.ts";
export type { Row, SqlValue, AppServer, Site, Sites, SiteVersion } from "./core/types.ts";
