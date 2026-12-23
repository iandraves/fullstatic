// What a weak device has to download, load and hold. Raising a number here is a decision, not a fix.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));

test("download budgets", () => {
  const tmp = mkdtempSync(join(tmpdir(), "fullstatic-"));
  const dir = join(tmp, "app");
  const at = (f) => join(dir, "dist", f);
  try {
    for (const a of [["init", dir], ["build", "--dir", dir]]) execFileSync(process.execPath, [cli, ...a], { stdio: "ignore" });
    const wire = (...files) => files.reduce(
      (n, f) => n + (f.endsWith(".gz") ? statSync(at(f)).size : gzipSync(readFileSync(at(f))).length),
      0
    ) / 1000;
    const _ = (f) => `_fullstatic/${f}`;
    const budgets = {
      "until the page shows": [wire("index.html", "fullstatic-sw.js", _("page.js"), _("bridge.js")), 11],
      "until the server answers": [
        wire(
          "index.html",
          "fullstatic-sw.js",
          _("page.js"),
          _("bridge.js"),
          _("worker.js"),
          _("server.js"),
          _("sqlite3.wasm.gz")
        ),
        520,
      ],
      "Linux": [wire(_("unkernel.wasm.gz"), ...readdirSync(at("_fullstatic")).filter((f) => /^linux[-.]/.test(f)).map(_)) , 9600],
    };
    for (const [what, [kb, max]] of Object.entries(budgets))
      assert.ok(kb <= max, `${what}: ${Math.round(kb)} KB, budget ${max} KB`);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});
