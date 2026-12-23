/** Values that can be bound to a SQL parameter. Arrays expand to `(?, ?, …)` for use with `in`. */
export type SqlValue = string | number | bigint | boolean | null | undefined | Date | Uint8Array;
export type Row = Record<string, any>;

/** The two SQLite engines (sqlite-wasm in the browser, node:sqlite on Node) behind one tiny interface. */
export interface SqlDriver {
  prepare(text: string): SqlStatement;
  /** Run a script of any number of statements. */
  exec(script: string): void;
  /** Rows changed by the last statement. */
  changes(): number;
  /** The database file's bytes. */
  dump(): Uint8Array;
  close(): void;
}
export interface SqlStatement {
  readonly columns: string[];
  all(params: any[]): Row[];
  finalize(): void;
}

/** The machine is saved in parts of this many bytes, compressed one by one: hosts such as GitHub Pages refuse large files. */
export const PART = 1 << 24;

export interface LinuxImage {
  /** Size of the guest's memory, in MiB. */
  memory: number;
  /** The port the Linuxfile's CMD listens on, if any. */
  port?: number;
  /** Bytes of the saved machine, unpacked. */
  size: number;
  /** Bytes a browser downloads before the machine can resume. */
  download?: number;
  /** Where a browser finds them, in _fullstatic/. The names have a hash of the content, so two builds are never mixed up. */
  files?: { kernel: string; disk: string; parts: string[] };
  /** SHA-256 of the base image; the snapshot is stamped with it. */
  baseSha256: string;
  user: string;
  workdir: string;
  env: Record<string, string>;
}

export interface Manifest {
  name: string;
  version: string;
  /** App URL path → static file info. */
  assets: Record<string, { type: string; size: number }>;
  hasServer: boolean;
  linux: LinuxImage | null;
  /** Migration files, in order. */
  migrations: { name: string; sql: string }[];
  /** Files every new app starts with in /data. */
  seed: Record<string, string>;
  inspector: boolean;
  /** Optional Wisp proxy that gives Linux programs outbound TCP. */
  wisp?: string;
  icon?: string;
  background?: string;
  /** Resume Linux when the app first uses it, never ahead of time. */
  linuxOnDemand?: boolean;
  /** For an app that another app deployed: where the server module is, the site that hosts it, and that site's build. */
  server?: string;
  host?: string;
  runtime?: string;
}

export interface SiteVersion {
  /** A hash of the deployed files. */
  version: string;
  /** When it was deployed, in milliseconds. */
  at: number;
  files: number;
  bytes: number;
  note?: string;
  /** True for the version that visitors get. */
  live: boolean;
}
export interface Site { name: string; url: string; version: string; at: number }

/** Deploy other apps from this one. Each gets an address, a server, a database and versions of its own. */
export interface Sites {
  /**
   * Check the files, store them as a new version, and make it live. `files` maps paths such as "server.js" and
   * "public/index.html" to their contents.
   */
  deploy(name: string, files: Record<string, string | Uint8Array>, options?: {
    note?: string;
    onLog?: (line: string) => void
  }): Promise<Site & { changed: boolean }>;
  list(): Promise<Site[]>;
  /** Every version that is kept, newest first. */
  versions(name: string): Promise<SiteVersion[]>;
  /** The files of a version, as they were deployed. Default: the live one. */
  files(name: string, version?: string): Promise<Record<string, string>>;
  /** Make an earlier version live again. The app keeps its data. */
  rollback(name: string, version: string): Promise<void>;
  /** Take an app down, and delete its versions and its data. */
  remove(name: string): Promise<void>;
}

export type TraceEvent =
  | {
    type: "request";
    at: number;
    id: number;
    method: string;
    path: string;
    status: number;
    ms: number;
    profile: string;
    lane: "native" | "linux"
  }
  | { type: "sql"; at: number; text: string; rows: number; ms: number }
  | { type: "sh"; at: number; cmd: string; exitCode: number | null; ms: number }
  | { type: "log"; at: number; level: string; text: string }
  | { type: "linux"; at: number; state: string; ms: number };

/** What a server module may export as its default. */
export interface AppServer {
  fetch(request: Request): Response | Promise<Response>;
}

export class FullstaticError extends Error {
  constructor(message: string, readonly hint?: string) {
    super(hint ? `${message}\n  → ${hint}` : message);
    this.name = "FullstaticError";
  }
}
