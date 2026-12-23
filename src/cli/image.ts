import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { gzip, zstdCompressSync, zstdDecompressSync, constants } from "node:zlib";
import { promisify } from "node:util";
import { bundledKernelUrl, createKernel, decodeSnapshot, encodeSnapshot, fetchDistro, nodeFs, type KernelSnapshot, type WorkerKernel } from "unkernel/node";
import { FullstaticError, PART, type LinuxImage } from "../core/types.ts";
import type { Linuxfile } from "./linuxfile.ts";

export interface BuiltImage {
  key: string;
  /** The saved machine, in parts of PART bytes, each compressed. */
  parts: string[];
  base: string;
  kernel: string;
  image: LinuxImage;
  ms: number;
  cached: boolean
}
export type Progress = (e: { step: number; of: number; text: string; state: "start" | "done" | "cached"; ms?: number }) => void;

const sha = (...parts: (string | Uint8Array)[]) => {
  const h = createHash("sha256");
  for (const p of parts) { h.update(p); h.update("\0"); } return h.digest("hex");
};

/** Every file under a path, sorted, for COPY's cache key. */
export function walk(dir: string, skip: (rel: string) => boolean = () => false, root = dir): string[] {
  if (!statSync(dir).isDirectory()) return [dir];
  return readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1)).flatMap((e) => {
    const p = join(dir, e.name);
    return skip(relative(root, p)) ? [] : e.isDirectory() ? walk(p, skip, root) : e.isFile() ? [p] : [];
  });
}

/** The program that connects Linux and the app, and where it is found in the machine. */
const gateway = readFileSync(new URL("./gateway", import.meta.url)), GATEWAY = "/usr/lib/fullstatic/gateway";

let base: Promise<{ path: string; sha256: string }> | undefined;
export const baseImage = () => base ??= fetchDistro("alpine").then(
  (path) => ({ path, sha256: createHash("sha256").update(readFileSync(path)).digest("hex") })
);

/**
 * Build a Linuxfile into a snapshot of a running machine. Each step's result is
 * cached under a hash of everything it depends on, so a build resumes the
 * machine at the last step that did not change.
 */
export async function buildImage(
  root: string,
  spec: Linuxfile,
  cacheDir: string,
  progress: Progress = () => {},
  onOutput?: (text: string) => void
): Promise<BuiltImage> {
  const t0 = performance.now(), { path, sha256 } = await baseImage();
  mkdirSync(cacheDir, { recursive: true });
  const image: LinuxImage = {
    size: 0,
    memory: spec.memory,
    port: spec.port,
    baseSha256: sha256,
    user: spec.user,
    workdir: spec.workdir,
    env: spec.env,
  };
  const kernel = bundledKernelUrl, k = statSync(kernel);

  const keys: string[] = [];
  let key = sha(
    "fullstatic-image-2",
    sha256,
    gateway,
    String(k.size),
    readFileSync(new URL("../package.json", kernel)),
    String(spec.memory)
  );
  for (const s of spec.steps) {
    const parts: (string | Uint8Array)[] = [key, s.op, JSON.stringify([s.env, s.workdir, s.user])];
    if (s.op === "run") parts.push(s.command);
    else for (const f of s.from) {
      const src = join(root, f);
      if (!existsSync(src)) throw new FullstaticError(`Linuxfile:${s.line}: COPY: no such file: ${f}`);
      for (const file of walk(src)) parts.push(relative(root, file), readFileSync(file));
      parts.push(s.to);
    }
    keys.push(key = sha(...parts));
  }
  const finalKey = sha(
    key,
    spec.cmd ?? "",
    spec.healthcheck ?? "",
    String(spec.port),
    JSON.stringify([spec.env, spec.workdir, spec.user])
  );
  const out = join(cacheDir, `${finalKey.slice(0, 24)}.image`);
  const layer = (id: string) => join(cacheDir, `${id.slice(0, 24)}.layer`);
  const result = (cached: boolean): BuiltImage => {
    const parts = readdirSync(out).filter((f) => f.endsWith(".gz")).sort(
      (a, b) => parseInt(a) - parseInt(b)
    ).map((f) => join(out, f));
    return {
      key: finalKey.slice(0, 16),
      parts,
      base: path,
      kernel: kernel.pathname,
      image: { ...image, size: Number(readFileSync(join(out, "size"), "utf8")) },
      ms: performance.now() - t0,
      cached,
    };
  };
  /** A build may be stopped at any time, or run next to another: what is in the cache under its own name is complete. */
  const store = async (to: string, write: (temporary: string) => unknown) => {
    const t = `${to}.${process.pid}`;
    rmSync(t, { recursive: true, force: true }); await write(t);
    try { renameSync(t, to); } catch (e) {
      rmSync(t, { recursive: true, force: true });
      if (!existsSync(to)) throw e;
    } // another build has just stored the same
  };
  const of = spec.steps.length + (spec.cmd ? 1 : 0);
  const label = (s: Linuxfile["steps"][number]) => (s.op === "run" ? `RUN ${s.command}` : `COPY ${s.from.join(" ")} ${s.to}`);
  const start = (state: "start" | "done" | "cached", ms?: number) => {
    if (spec.cmd) progress({ step: of, of, text: `CMD ${spec.cmd}`, state, ms });
  };
  if (existsSync(out)) {
    spec.steps.forEach((s, i) => progress({ step: i + 1, of, text: label(s), state: "cached" }));
    start("cached");
    return result(true);
  }

  let from = spec.steps.length - 1;
  while (from >= 0 && !existsSync(layer(keys[from]!))) from--;
  let restore: KernelSnapshot | undefined;
  if (from >= 0) restore = decodeSnapshot(zstdDecompressSync(readFileSync(layer(keys[from]!))));
  spec.steps.slice(0, from + 1).forEach((s, i) => progress({ step: i + 1, of, text: label(s), state: "cached" }));

  const vm: WorkerKernel = await createKernel({
    worker: true, memoryMiB: spec.memory, distro: { kind: "file", path, sha256 }, net: {
      kind: "net",
      backend: { kind: "direct" },
    }, restore, log: () => {},
  });
  const snap = async () => {
    // Right after a COPY, for example, the last packets may still be on their way. That passes within milliseconds.
    for (let wait = 5; ; wait *= 2) try { return encodeSnapshot(await vm.snapshot({ dropCaches: true })); } catch (e) {
      if (wait > 5000 || !/in flight|did not park/.test((e as Error).message)) throw e;
      await new Promise((r) => setTimeout(r, wait));
    }
  };
  const run = async (command: string, s: { env: Record<string, string>; workdir: string; user: string }, line: number) => {
    let output = "";
    const p = await vm.spawn("sh", ["-c", `exec 2>&1\n${command}`], { cwd: s.workdir, env: s.env, user: s.user, pty: false });
    p.stderr.cancel().catch(() => {}); p.stdin.close().catch(() => {});
    const dec = new TextDecoder();
    for await (const c of p.stdout as any) { const t = dec.decode(c, { stream: true }); output += t; onOutput?.(t); }
    const end: any = await p.ended;
    if (end.code !== 0)
      throw new FullstaticError(
        `Linuxfile:${line}: the command failed with exit code ${end.code ?? end.signal}.\n  ${command}\n\n${output.trim().split("\n").slice(-25).join("\n")}`,
        /No space left on device|Cannot allocate memory/.test(output) || end.signal === 9 || end.code === 137
          ? `The machine is full. Its memory also holds its disk. Give it more with MEMORY in the Linuxfile, for example MEMORY ${Math.min(2032, spec.memory * 2)}.`
          : undefined,
      );
  };
  try {
    const root0 = { env: {}, workdir: "/", user: "root" };
    // All of Alpine's packages, as in its container image. This base starts with the main ones only.
    if (from < 0)
      await run(
        "cd /etc/apk; grep -q '^[^#].*/community' repositories || sed -n 's|/main$|/community|p' repositories >> repositories",
        root0,
        0
      );
    for (let i = from + 1; i < spec.steps.length; i++) {
      const s = spec.steps[i]!, t = performance.now();
      progress({ step: i + 1, of, text: label(s), state: "start" });
      if (s.op === "run") {
        await run(`mkdir -p ${JSON.stringify(s.workdir)}`, root0, s.line);
        await run(s.command, s, s.line);
      } else {
        const m = await vm.mount("/mnt/project", nodeFs(root), { readOnly: true });
        const many = s.from.length > 1 || s.to.endsWith("/");
        for (const f of s.from) {
          const dir = statSync(join(root, f)).isDirectory();
          const src = JSON.stringify(`/mnt/project/${f}`);
          const to = JSON.stringify(s.to);
          await run(
            dir
              ? `mkdir -p ${to} && cp -R ${src}/. ${to}`
              : many
              ? `mkdir -p ${to} && cp ${src} ${to}`
              : `mkdir -p "$(dirname ${to})" && cp ${src} ${to}`,
            root0,
            s.line
          );
        }
        await run(`chown -R ${s.user} ${JSON.stringify(s.to)}`, root0, s.line);
        await m.unmount();
      }
      const saved = zstdCompressSync(await snap(), { params: { [constants.ZSTD_c_compressionLevel]: 1 } });
      await store(layer(keys[i]!), (f) => writeFileSync(f, saved));
      progress({ step: i + 1, of, text: label(s), state: "done", ms: performance.now() - t });
    }
    await run(
      `mkdir -p ${JSON.stringify(spec.workdir)} /data; rm -rf /var/cache/apk/* /tmp/*; grep -qw app /etc/hosts || echo '127.0.0.1 app' >> /etc/hosts`,
      root0,
      0
    );
    await vm.exec(
      "sh",
      ["-c", `mkdir -p ${dirname(GATEWAY)} && cat > ${GATEWAY} && chmod 755 ${GATEWAY}`],
      { user: "root", input: gateway }
    );
    if (spec.cmd) {
      const t = performance.now(), as = { env: spec.env, cwd: spec.workdir, user: "root" };
      start("start");
      await vm.exec(
        "sh",
        ["-c", `setsid sh -c 'sh -c "$0"; echo $? > /var/log/cmd.exit' "$0" >/var/log/cmd.log 2>&1 </dev/null &`, spec.cmd],
        as
      );
      const read = async (f: string) => (
        await vm.exec("tail", ["-n", "20", `/var/log/cmd.${f}`], { user: "root" })
      ).stdout.trim();
      // Ready: it listens, and passes its HEALTHCHECK. Without either, it has not failed at once.
      let open = !spec.port, check: any;
      const until = performance.now() + (spec.healthcheck ? 300_000 : spec.port ? 60_000 : 250);
      for (;;) {
        if (!open) try { const s = await vm.connect(spec.port!); s.close(); open = true; } catch { /* not yet */ }
        if (
          open && spec.healthcheck && (check = await vm.exec("sh", ["-c", `exec 2>&1\n${spec.healthcheck}`], as)).exitCode === 0
        )
          break;
        if (open && spec.port && !spec.healthcheck) break;
        const code = Number(await read("exit").catch(() => 0)); // a program that goes on in the background exits with 0
        if (code)
          throw new FullstaticError(`Linuxfile: CMD stopped with exit code ${code}.\n  ${spec.cmd}\n\n${await read("log")}`);
        if (performance.now() > until) {
          if (open && !spec.healthcheck) break;
          throw new FullstaticError(
            `Linuxfile: ${open ? "HEALTHCHECK did not succeed within five minutes" : `CMD did not listen on port ${spec.port}`}.\n  ${open ? spec.healthcheck : spec.cmd}\n\n${open ? check?.stdout.trim() : await read("log")}`
          );
        }
        await new Promise((r) => setTimeout(r, 50));
      }
      start("done", performance.now() - t);
    }
    await run(GATEWAY, root0, 0); // after CMD, which may want port 80 for itself
    const bytes = await snap();
    await store(out, async (dir) => {
      mkdirSync(dir); writeFileSync(join(dir, "size"), String(bytes.length));
      await Promise.all(
        Array.from(
          { length: Math.ceil(bytes.length / PART) },
          async (_, i) => writeFileSync(
            join(dir, `${i}.gz`),
            await promisify(gzip)(bytes.subarray(i * PART, (i + 1) * PART), { level: 6 })
          )
        )
      );
    });
  } finally { await vm.stop(); }

  // Keep the layers of this Linuxfile, and drop the ones that nothing refers to any more.
  const keep = new Set([out, ...keys.map(layer)]);
  for (const f of readdirSync(cacheDir)) {
    const at = join(cacheDir, f), unfinished = /\.\d+$/.test(f);
    if (!/\.(layer|image|snap\.gz)(\.\d+)?$/.test(f) || keep.has(at)) continue;
    try {
      if (!unfinished || Date.now() - statSync(at).mtimeMs > 3_600_000) rmSync(at, { recursive: true, force: true });
    } catch { /* another build was faster */ }
  }
  return result(false);
}
