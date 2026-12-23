// Every link between the documents leads somewhere.
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (f) => readFileSync(join(root, f), "utf8").replace(/```[\s\S]*?```/g, "");
/** The name that GitHub gives to a heading. */
const anchor = (heading) => heading.toLowerCase().replace(/[^\w\- ]/g, "").trim().replaceAll(" ", "-");

test("links in the documentation", () => {
  const files = [
    ...["README.md", "CONTRIBUTING.md", "AGENTS.md", "SECURITY.md", "THIRD-PARTY.md", "template/AGENTS.md"],
    ...readdirSync(join(root, "docs")).filter((f) => f.endsWith(".md")).map((f) => `docs/${f}`),
    // What git leaves of an example that has moved is only a folder with an old build.
    ...readdirSync(join(root, "examples")).filter((d) => existsSync(join(root, "examples", d, "package.json"))).map((d) => `examples/${d}/README.md`),
  ];
  for (const file of files)
    for (const [, link] of read(file).replace(/`[^`\n]*`/g, "").matchAll(/(?:\]\(|(?:src|href|srcset)=")([^)"\s]+)/g)) {
      if (/^\w+:/.test(link)) continue;
      const [path, heading] = link.split("#"), to = path ? join(dirname(file), path) : file;
      assert.ok(existsSync(join(root, to)), `${file} links to ${link}`);
      if (heading) assert.ok([...read(to).matchAll(/^#+ (.*)$/gm)].some((m) => anchor(m[1]) === heading), `${file} links to ${link}`);
    }
});
