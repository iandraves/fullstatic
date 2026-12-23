// Compiles src/gateway/gateway.c in fullstatic's own Linux. With --check, only says whether the binary is up to date.
import { readFileSync, writeFileSync } from "node:fs";
import { createKernel, fetchDistro } from "unkernel/node";

const at = (f) => new URL(`../src/gateway/${f}`, import.meta.url);
const vm = await createKernel(
  {
    worker: true,
    memoryMiB: 1024,
    distro: { kind: "file", path: await fetchDistro("alpine") },
    net: { kind: "net", backend: { kind: "direct" } },
    log: () => {},
  }
);
const run = async (command, input) => {
  const r = await vm.exec("sh", ["-c", command], { user: "root", input, encoding: "buffer" });
  if (r.exitCode) throw new Error(new TextDecoder().decode(r.stderr));
  return r.stdout;
};
await run("apk add --no-cache gcc >/dev/null");
const built = await run(
  "cat > /tmp/g.c && gcc -Os -Wall -Wextra -Wno-unused-parameter -Wno-missing-field-initializers -Werror -std=gnu11 -ffreestanding -nostdlib -static -fno-stack-protector -fno-asynchronous-unwind-tables -Wl,--build-id=none,-z,noseparate-code,-z,norelro,-s -Wa,--noexecstack -o /tmp/g /tmp/g.c && strip -R .comment /tmp/g && cat /tmp/g",
  readFileSync(at("gateway.c"))
);
await vm.stop();
if (process.argv.includes("--check")) {
  if (!readFileSync(at("gateway")).equals(Buffer.from(built))) {
    console.error("src/gateway/gateway is out of date. Run `npm run gateway`.");
    process.exit(1);
  } console.log("up to date");
}
else { writeFileSync(at("gateway"), built, { mode: 0o755 }); console.log(`src/gateway/gateway: ${built.length} bytes`); }
process.exit(0);
