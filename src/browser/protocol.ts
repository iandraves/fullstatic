/** Messages between the service worker and the app, over a MessagePort of their own. */
export interface WireRequest {
  t: "req"; id: number; method: string; url: string; headers: [string, string][]; body?: ArrayBuffer;
  /** Who asks: how the app tells its browser profiles apart. */
  client: string; next: string; profile?: string;
}
export type ToServer = WireRequest | { t: "abort"; id: number } | { t: "more"; id: number; chunks: number } | {
  t: "nav";
  client: string;
  next: string;
  profile?: string
} | { t: "ping" };
export type FromServer =
  | { t: "res"; id: number; status: number; headers: [string, string][]; body: string | Uint8Array | null; stream: boolean }
  | { t: "chunk"; id: number; data: Uint8Array }
  | { t: "end"; id: number }
  | { t: "fail"; id: number; message: string }
  /** The list of deployed apps has changed. */
  | { t: "sites" };

/** Chunks of a stream that may be on their way to the page at one time. */
export const AHEAD = 32;

export const PROFILE_PARAM = "__profile";
/** "1" asks for the app's page inside the shell, "shell" for the shell itself, also in a frame. */
export const FRAME_PARAM = "__fullstatic";

/** Where deployed apps are kept, in Cache Storage: apart from the site's own cache, which every build replaces. */
export const sitesCache = (base: string) => `fullstatic-sites ${base}`;
export const siteFiles = (base: string, name: string, version: string) => `${base}_fullstatic/sites/${name}/${version}/`;
export const siteIndex = (base: string) => `${base}_fullstatic/sites/index.json`;
export type SiteIndex = Record<string, {
  current: string;
  versions: { version: string; at: number; files: number; bytes: number; note?: string }[]
}>;
