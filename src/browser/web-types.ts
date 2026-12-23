/**
 * Browsers drop Set-Cookie from every Response a script makes. A server needs
 * it, so inside the app a Response keeps an unguarded copy of its headers. It
 * also remembers a text or byte body, which then crosses to the page in one
 * message instead of through a stream.
 */
const Native = globalThis.Response;
export const RAW = Symbol("raw body");

class AppResponse extends Native {
  constructor(body?: BodyInit | null, init?: ResponseInit) {
    super(body, init);
    const headers = new Headers(super.headers);
    const given = init?.headers;
    if (given) {
      const list: Iterable<any> = given instanceof Headers ? given.getSetCookie().map((v) => ["set-cookie", v])
        : Symbol.iterator in given ? given as any : Object.entries(given);
      for (const [k, v] of list) if (String(k).toLowerCase() === "set-cookie") headers.append("set-cookie", v);
    }
    Object.defineProperty(this, "headers", { value: headers });
    if (typeof body === "string" || body instanceof Uint8Array) (this as any)[RAW] = body;
  }
  static override json(data: unknown, init?: ResponseInit): Response {
    const headers = new Headers(init?.headers);
    if (!headers.has("content-type")) headers.set("content-type", "application/json");
    return new AppResponse(JSON.stringify(data), { ...init, headers });
  }
  static override redirect(url: string | URL, status = 302): Response {
    return new AppResponse(null, { status, headers: { location: String(url) } });
  }
}
Object.defineProperty(AppResponse, "name", { value: "Response" });
globalThis.Response = AppResponse as any;
