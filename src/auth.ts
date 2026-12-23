/**
 * fullstatic/auth: accounts, sessions, roles and an audit log, kept in the app's
 * own database.
 */
import { sql } from "fullstatic/server";

export interface User { id: number; email: string; name: string; role: string }
export interface AuthOptions<P extends string = string> {
  /** What each role may do. "*" allows everything; "expenses:*" everything that starts with "expenses:". */
  roles: Record<string, readonly (P | "*" | `${string}:*`)[]>;
  /** The role of new accounts. Default: the last one in `roles`. */
  defaultRole?: string;
  /** How long a session lasts, in days. Default 30. */
  sessionDays?: number;
  /** The name of the session cookie. */
  cookie?: string;
  /** Mark the cookie Secure. Turn it on when `fullstatic start` runs behind HTTPS. */
  secure?: boolean;
  /** Called after each line added to the audit log. */
  onLog?: (entry: { userId: number | null; action: string; target: string | null; allowed: boolean }) => void;
}

/** Thrown by the checks. It is a Response too: send it with `error.response`, or wrap your handler in auth.guard(). */
export class AuthError extends Error {
  constructor(readonly status: 401 | 403 | 400 | 409, message: string) { super(message); this.name = "AuthError"; }
  get response(): Response { return Response.json({ error: this.message }, { status: this.status }); }
}

const enc = new TextEncoder();
const hex = (b: ArrayBuffer | Uint8Array) => Array.from(
  b instanceof Uint8Array ? b : new Uint8Array(b),
  (x) => x.toString(16).padStart(2, "0")
).join("");
const unhex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (x) => parseInt(x, 16));
const ITERATIONS = 210_000;

async function derive(password: string, salt: Uint8Array, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  return hex(
    await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-512", salt: salt as BufferSource, iterations }, key, 256)
  );
}
async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${ITERATIONS}$${hex(salt)}$${await derive(password, salt, ITERATIONS)}`;
}
async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [, n, salt, want] = stored.split("$"), got = await derive(password, unhex(salt!), Number(n));
  let diff = got.length ^ want!.length;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ want!.charCodeAt(i);
  return diff === 0;
}
const tokenHash = async (t: string) => hex(await crypto.subtle.digest("SHA-256", enc.encode(t)));

export function createAuth<P extends string = string>(options: AuthOptions<P>) {
  const { roles, sessionDays = 30, cookie = "session" } = options;
  const defaultRole = options.defaultRole ?? Object.keys(roles).at(-1)!;
  sql.exec(`
    create table if not exists users (id integer primary key, email text not null unique collate nocase, name text not null, role text not null, password text not null, created_at text not null default current_timestamp);
    create table if not exists sessions (token text primary key, user_id integer not null references users on delete cascade, expires integer not null) without rowid;
    create table if not exists audit (id integer primary key, at integer not null, user_id integer, action text not null, target text, allowed integer not null, detail text);
  `);
  const attributes = `Path=/; HttpOnly; SameSite=Lax${options.secure ? "; Secure" : ""}`;
  const checkRole = (r: string) => { if (!Object.hasOwn(roles, r)) throw new AuthError(400, `No such role: ${r}`); return r; };

  const auth = {
    /** Create an account. */
    async signUp(input: { email: string; password: string; name?: string; role?: string }): Promise<User> {
      const email = input.email?.trim() ?? "";
      if (!/^\S+@\S+$/.test(email)) throw new AuthError(400, "Enter an email address.");
      if ((input.password?.length ?? 0) < 8) throw new AuthError(400, "Use a password of 8 characters or more.");
      const role = checkRole(input.role ?? defaultRole), password = await hashPassword(input.password);
      if (sql.one`select 1 from users where email = ${email}`)
        throw new AuthError(409, "That email address has an account already.");
      return sql.one<User>`insert into users (email, name, role, password) values (${email}, ${input.name ?? email.split("@")[0]!}, ${role}, ${password}) returning id, email, name, role`!;
    },
    /** Check a password and start a session. Put the cookie in your response's Set-Cookie header. */
    async signIn(email: string, password: string): Promise<{ user: User; cookie: string }> {
      const row = sql.one`select * from users where email = ${String(email ?? "")}`;
      // An unknown address takes as long as a wrong password, so timing does not tell which accounts exist.
      const ok = await checkPassword(String(password ?? ""), row?.password ?? `pbkdf2$${ITERATIONS}$00$00`);
      if (!row || !ok) {
        auth.log(null, "auth:sign-in", String(email ?? ""), false);
        throw new AuthError(401, "Wrong email or password.");
      }
      const user: User = { id: row.id, email: row.email, name: row.name, role: row.role };
      auth.log(user, "auth:sign-in", null, true);
      return { user, cookie: await auth.startSession(user) };
    },
    /** Start a session for a user you have identified in another way. Returns the cookie. */
    async startSession(user: Pick<User, "id">): Promise<string> {
      const token = hex(crypto.getRandomValues(new Uint8Array(32)));
      const expires = Date.now() + sessionDays * 864e5;
      sql`delete from sessions where expires < ${Date.now()}`;
      sql`insert into sessions (token, user_id, expires) values (${await tokenHash(token)}, ${user.id}, ${expires})`;
      return `${cookie}=${token}; ${attributes}; Max-Age=${sessionDays * 86400}`;
    },
    /** End the request's session. Returns the cookie that clears it. */
    async signOut(request: Request): Promise<string> {
      const t = read(request);
      if (t) sql`delete from sessions where token = ${await tokenHash(t)}`;
      return `${cookie}=; ${attributes}; Max-Age=0`;
    },
    /** Who sent this request, or null. The role is read fresh every time, so a change applies at once. */
    async user(request: Request): Promise<User | null> {
      const t = read(request);
      if (!t) return null;
      return sql.one<User>`select u.id, u.email, u.name, u.role from sessions s join users u on u.id = s.user_id where s.token = ${await tokenHash(t)} and s.expires > ${Date.now()}`
        ?? null;
    },
    /** May this user do this? */
    can(user: Pick<User, "role"> | null | undefined, permission: P): boolean {
      const list = user && Object.hasOwn(roles, user.role) ? roles[user.role]! : [];
      return list.some((g) => g === "*" || g === permission || (g.endsWith(":*") && permission.startsWith(g.slice(0, -1))));
    },
    /** The user, if signed in and allowed to do this. Otherwise it throws: a 401, or a 403 that is recorded in the audit log. */
    async require(request: Request, permission?: P, target?: string | number): Promise<User> {
      const user = await auth.user(request);
      if (!user) throw new AuthError(401, "Sign in first.");
      if (permission && !auth.can(user, permission)) auth.deny(user, permission, target);
      return user;
    },
    /** Refuse, and record it: for rules that depend on the data, such as "not your own expense". */
    deny(user: Pick<User, "id" | "role"> | null, action: string, target?: string | number | null, reason?: string): never {
      auth.log(user, action, target, false, reason);
      throw new AuthError(403, reason ?? `Your role (${user?.role ?? "none"}) does not allow ${action}.`);
    },
    /** Change a user's role. */
    setRole(userId: number, role: string): void { sql`update users set role = ${checkRole(role)} where id = ${userId}`; },
    /** Add a line to the audit log. */
    log(user: Pick<User, "id"> | null, action: string, target?: string | number | null, allowed = true, detail?: string): void {
      sql`insert into audit (at, user_id, action, target, allowed, detail) values (${Date.now()}, ${user?.id ?? null}, ${action}, ${target == null ? null : String(target)}, ${allowed}, ${detail ?? null})`;
      options.onLog?.({ userId: user?.id ?? null, action, target: target == null ? null : String(target), allowed });
    },
    /** Wrap a handler so that the checks above become 401 and 403 responses. */
    guard<A extends any[]>(handler: (request: Request, ...rest: A) => Response | Promise<Response>) {
      return async (request: Request, ...rest: A): Promise<Response> => {
        try { return await handler(request, ...rest); } catch (e) { if (e instanceof AuthError) return e.response; throw e; }
      };
    },
    roles: Object.keys(roles),
  };
  const read = (r: Request) => new RegExp(`(?:^|;\\s*)${cookie}=([0-9a-f]+)`).exec(r.headers.get("cookie") ?? "")?.[1];
  return auth;
}
