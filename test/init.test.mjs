// npx keeps the first copy of the command that it got, so an old copy has to make new apps too.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const own = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

test("a new app starts with the newest release", () => {
  const tmp = mkdtempSync(join(tmpdir(), "init-"));
  try {
    const answers = {
      newer: ['{ headers: new Headers({ location: "https://github.com/x/y/releases/tag/v99.1.0" }) }', "99.1.0"],
      older: ['{ headers: new Headers({ location: "https://github.com/x/y/releases/tag/v0.0.9" }) }', own],
      strange: ['{ headers: new Headers({ location: "https://example.com/login" }) }', own],
      offline: ['Promise.reject(new TypeError("fetch failed"))', own],
    };
    for (const [what, [answer, version]] of Object.entries(answers)) {
      const stub = `data:text/javascript,${encodeURIComponent(`globalThis.fetch = async () => (${answer});`)}`;
      execFileSync(process.execPath, ["--import", stub, cli, "init", join(tmp, what)], { stdio: "ignore" });
      assert.equal(
        JSON.parse(readFileSync(join(tmp, what, "package.json"), "utf8")).devDependencies.fullstatic,
        `https://github.com/iandraves/fullstatic/releases/download/v${version}/fullstatic-${version}.tgz`, what
      );
    }
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});
