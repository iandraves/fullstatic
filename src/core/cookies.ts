import type { SqlDriver } from "./types.ts";

interface Cookie { name: string; value: string; path: string; expires: number }

/**
 * Browsers strip Set-Cookie from responses that a service worker makes, so the
 * app keeps its own cookies: one jar per profile, never visible to page scripts
 * (every cookie behaves as HttpOnly).
 */
export class CookieJar {
  #jars = new Map<string, Map<string, Cookie>>();
  #put; #del;
  constructor(driver: SqlDriver) {
    driver.exec(
      "create table if not exists cookies (profile text, name text, path text, value text, expires integer, primary key (profile, name, path)) without rowid"
    );
    for (const r of driver.prepare("select * from cookies").all([])) this.#jar(r.profile).set(`${r.name};${r.path}`, r as any);
    this.#put = driver.prepare("insert or replace into cookies (profile, name, path, value, expires) values (?, ?, ?, ?, ?)");
    this.#del = driver.prepare("delete from cookies where profile = ? and name = ? and path = ?");
  }
  #jar(profile: string) { let j = this.#jars.get(profile); if (!j) this.#jars.set(profile, j = new Map()); return j; }

  header(profile: string, path: string): string {
    const jar = this.#jars.get(profile);
    if (!jar?.size) return "";
    const now = Date.now(), out: Cookie[] = [];
    for (const c of jar.values()) {
      if (c.expires && c.expires <= now) continue;
      if (c.path === "/" || path === c.path || path.startsWith(c.path.endsWith("/") ? c.path : `${c.path}/`)) out.push(c);
    }
    return out.sort((a, b) => b.path.length - a.path.length).map((c) => `${c.name}=${c.value}`).join("; ");
  }

  store(profile: string, setCookie: string): void {
    const [pair = "", ...attrs] = setCookie.split(";"), eq = pair.indexOf("=");
    if (eq < 1) return;
    const c: Cookie = { name: pair.slice(0, eq).trim(), value: pair.slice(eq + 1).trim(), path: "/", expires: 0 };
    let maxAge: number | undefined;
    for (const a of attrs) {
      const i = a.indexOf("=");
      const k = (i < 0 ? a : a.slice(0, i)).trim().toLowerCase();
      const v = i < 0 ? "" : a.slice(i + 1).trim();
      if (k === "path" && v.startsWith("/")) c.path = v;
      else if (k === "expires") c.expires = Date.parse(v) || 0;
      else if (k === "max-age" && /^-?\d+$/.test(v)) maxAge = Number(v);
    }
    if (maxAge !== undefined) c.expires = maxAge <= 0 ? 1 : Date.now() + maxAge * 1000;
    const jar = this.#jar(profile), key = `${c.name};${c.path}`;
    if (c.expires && c.expires <= Date.now()) { jar.delete(key); this.#del.all([profile, c.name, c.path]); }
    else { jar.set(key, c); this.#put.all([profile, c.name, c.path, c.value, c.expires]); }
  }
}
