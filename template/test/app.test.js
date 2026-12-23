import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp } from "fullstatic/test";

test("notes are saved and listed", async () => {
  const app = await createApp(); // the whole app, on Node, with an empty database
  const made = await app.fetch("/api/notes", { method: "POST", body: JSON.stringify({ text: "hello" }) });
  assert.equal(made.status, 201);
  assert.equal((await (await app.fetch("/api/notes")).json())[0].text, "hello");
  assert.equal((await app.fetch("/api/notes", { method: "POST", body: "{}" })).status, 400);
  await app.close();
});

test("linux answers", async () => {
  const app = await createApp();
  assert.match((await (await app.fetch("/api/linux")).json()).kernel, /^Linux/);
  await app.close();
});
