import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createApp } from "fullstatic/test";

let app; const as = {};
const send = async (who, method, path, body) => {
  const r = await as[who].fetch(path, { method, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
before(async () => {
  app = await createApp(fileURLToPath(new URL("../examples/countersign", import.meta.url)));
  for (const who of ["maya", "theo", "priya", "sam", "nobody"]) as[who] = app.as(who);
  for (const who of ["maya", "theo", "priya", "sam"])
    assert.equal((await send(who, "POST", "/api/session", { email: `${who}@example.com`, password: "countersign" })).status, 200);
});
after(() => app.close());
const file = async (who, amount) => (await send(who, "POST", "/api/expenses", { merchant: "Test", amount })).body.id;
const act = async (who, id, action) => {
  const r = await send(who, "POST", `/api/expenses/${id}/${action}`);
  return r.status === 200 ? r.body.status : r.status;
};

test("a small expense needs one signature, a large one needs two", async () => {
  const small = await file("maya", 40), large = await file("maya", 4800);
  assert.equal(await act("theo", small, "approve"), "approved"); assert.equal(await act("priya", small, "pay"), "paid");
  assert.equal(await act("theo", large, "approve"), "countersign"); assert.equal(await act("theo", large, "countersign"), 403);
  assert.equal(await act("priya", large, "pay"), 409);
  assert.equal(await act("priya", large, "countersign"), "approved");
  assert.equal(await act("priya", large, "pay"), "paid");
});
test("nobody signs their own expense, whatever their role", async () => {
  assert.equal(await act("maya", await file("maya", 10), "approve"), 403);
  assert.equal(await act("theo", await file("theo", 10), "approve"), 403);
});
test("each role reaches only its own things", async () => {
  for (
    const [who, path, status] of [
      ["nobody", "/api/expenses", 401], ["maya", "/api/expenses?view=all", 403], ["theo", "/api/audit", 403],
      ["priya", "/api/people", 403], ["maya", "/api/expenses/1", 403], ["sam", "/api/audit", 200],
      ["priya", "/api/summary", 200],
    ]
  ) {
    assert.equal((await send(who, "GET", path)).status, status, `${who} ${path}`);
  }
  assert.equal(await act("sam", await file("maya", 10), "approve"), 403);
  assert.equal((await send("maya", "POST", "/api/people/1/role", { role: "admin" })).status, 403);
  assert.equal((await send("sam", "POST", "/api/people/4/role", { role: "finance" })).status, 403);
});
test("a role change applies to sessions that are already open", async () => {
  const id = await file("theo", 20);
  assert.equal(await act("maya", id, "approve"), 403);
  await send("sam", "POST", "/api/people/1/role", { role: "manager" });
  assert.equal(await act("maya", id, "approve"), "approved");
  await send("sam", "POST", "/api/people/1/role", { role: "employee" });
});
test("refusals are in the audit log", async () => {
  assert.ok(
    (await send("sam", "GET", "/api/audit")).body.some(
      (a) => a.person === "Maya Okafor" && a.action === "expenses:approve" && !a.allowed
    )
  );
});
test("searching is safe from injection", async () => {
  const r = await send("maya", "GET", `/api/expenses?q=${encodeURIComponent("' or 1=1 --")}`);
  assert.equal(r.status, 200);
  assert.equal(r.body.length, 0);
});
test("month-end close runs in Linux and flags what it finds", async () => {
  assert.equal((await as.maya.fetch("/api/close", { method: "POST" })).status, 403);
  assert.match(await (await as.priya.fetch("/api/close", { method: "POST" })).text(), /Report written/);
  assert.ok(app.sql.value`select count(*) from expenses where flag is not null` >= 4);
  assert.match(await (await as.priya.fetch(`/reports/${new Date().toISOString().slice(0, 7)}`)).text(), /Written by Python/);
});
