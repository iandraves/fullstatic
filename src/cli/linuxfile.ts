import { FullstaticError } from "../core/types.ts";

export type Step =
  | { op: "run"; command: string; line: number }
  | { op: "copy"; from: string[]; to: string; line: number };

export interface Linuxfile {
  from: string;
  steps: (Step & { env: Record<string, string>; workdir: string; user: string })[];
  env: Record<string, string>;
  workdir: string;
  user: string;
  memory: number;
  port?: number;
  cmd?: string;
  /** Succeeds once CMD is ready to be saved. */
  healthcheck?: string;
}

const quote = (s: string) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replaceAll("'", `'\\''`)}'`);
const KNOWN = ["FROM", "RUN", "COPY", "WORKDIR", "ENV", "USER", "EXPOSE", "CMD", "HEALTHCHECK", "MEMORY"];

/** Parse a Linuxfile: the part of the Dockerfile language that makes sense for one machine. */
export function parseLinuxfile(text: string): Linuxfile {
  const spec: Linuxfile = { from: "", steps: [], env: {}, workdir: "/", user: "root", memory: 256 };
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = i + 1;
    let s = lines[i]!.trim();
    if (!s || s.startsWith("#")) continue;
    while (s.endsWith("\\") && i + 1 < lines.length) {
      const next = lines[++i]!.trim();
      s = next.startsWith("#") ? s : `${s.slice(0, -1).trimEnd()} ${next}`;
    }
    const m = /^(\w+)(?:\s+([\s\S]*))?$/.exec(s), op = m?.[1]!.toUpperCase() ?? s, arg = (m?.[2] ?? "").trim();
    const bad = (msg: string, hint?: string) => new FullstaticError(`Linuxfile:${line}: ${msg}`, hint);
    if (!KNOWN.includes(op)) throw bad(`${op} is not supported.`, `Linuxfiles have ${KNOWN.join(", ")}.`);
    if (!arg) throw bad(`${op} needs a value.`);
    if (op !== "FROM" && !spec.from) throw bad("The first instruction must be FROM.", "FROM alpine");
    const args = (): string[] => {
      if (arg.startsWith("[")) { try { return JSON.parse(arg); } catch {
        throw bad(`${op}: not valid JSON: ${arg}`);
      } } return arg.split(/\s+/);
    };
    const at = { env: { ...spec.env }, workdir: spec.workdir, user: spec.user, line };
    switch (op) {
      case "FROM":
        if (!/^alpine(:[\w.]+)?$/.test(arg))
          throw bad(`Cannot start from "${arg}".`, "FROM alpine is the only base today; install what you need with RUN apk add.");
        spec.from = "alpine"; break;
      case "RUN": spec.steps.push({ op: "run", command: arg.startsWith("[") ? args().map(quote).join(" ") : arg, ...at }); break;
      case "COPY": {
        const a = args(), to = a.pop()!;
        if (!a.length) throw bad("COPY needs a source and a destination.");
        for (const f of a)
          if (f.startsWith("/") || f.split("/").includes("..")) throw bad(`COPY can only read inside the project, not ${f}.`);
        spec.steps.push(
          {
            op: "copy",
            from: a,
            to: to.startsWith("/") ? to : `${spec.workdir.replace(/\/$/, "")}/${to.replace(/^\.\/?/, "")}`,
            ...at,
          }
        );
        break;
      }
      case "WORKDIR": spec.workdir = arg.startsWith("/") ? arg : `${spec.workdir.replace(/\/$/, "")}/${arg}`; break;
      case "USER": spec.user = arg; break;
      case "ENV": {
        const pairs = arg.includes("=")
          ? [...arg.matchAll(/([\w.]+)=("(?:[^"\\]|\\.)*"|\S*)/g)].map((p) => [p[1]!, p[2]!.replace(/^"|"$/g, "")])
          : [[arg.split(/\s/)[0]!, arg.replace(/^\S+\s+/, "")]];
        for (const [k, v] of pairs) spec.env[k!] = v!;
        break;
      }
      case "EXPOSE": case "MEMORY": {
        const n = parseInt(arg, 10);
        if (!(n > 0) || (op === "EXPOSE" && n > 65535)) throw bad(`${op}: not a number: ${arg}`);
        if (op === "EXPOSE") spec.port = n;
        else if (n < 64 || n > 2032) throw bad("MEMORY takes 64 to 2032 (MiB).", "Browsers do not give a page more than that.");
        else spec.memory = n;
        break;
      }
      case "HEALTHCHECK": {
        // Its options say how often to repeat it, which means nothing for a machine that is saved once.
        const c = /^(?:--\S+\s+)*(?:NONE|CMD\s+([\s\S]+))$/i.exec(arg);
        if (!c) throw bad("HEALTHCHECK needs CMD and a command.", "HEALTHCHECK CMD wget -qO- http://127.0.0.1:8000/ready");
        spec.healthcheck = c[1]?.startsWith("[") ? (JSON.parse(c[1]) as string[]).map(quote).join(" ") : c[1]; break;
      }
      case "CMD": spec.cmd = arg.startsWith("[") ? args().map(quote).join(" ") : arg; break;
    }
  }
  if (!spec.from) throw new FullstaticError("Linuxfile is empty.", "Start with FROM alpine.");
  if (spec.port && !spec.cmd)
    throw new FullstaticError("Linuxfile has EXPOSE but no CMD to listen on that port.", "CMD python3 -m http.server 8000");
  if (spec.healthcheck && !spec.cmd) throw new FullstaticError("Linuxfile has HEALTHCHECK but no CMD to check.");
  return spec;
}
