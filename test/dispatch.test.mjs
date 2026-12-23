// The delivery demo: Python plans, the server stores, and the vans keep their word.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createApp } from "fullstatic/test";
import { arrival, corner, drive, position } from "../examples/dispatch/public/streets.js";

let app;
before(async () => { app = await createApp(fileURLToPath(new URL("../examples/dispatch", import.meta.url))); });
after(() => app.close());
const send = (body) => app.fetch("/api/parcels", { method: "POST", body: JSON.stringify(body) });
const plan = async (city) => JSON.parse((await app.sh(`echo '${JSON.stringify(city)}' | python3 /srv/plan.py`)).stdout);

test("the plan visits every place once, and wastes no way", async () => {
  const parcels = Array.from({ length: 60 }, (_, i) => ({ x: i * 5 % 13, y: i * 3 % 8 }));
  const stops = (await plan({ vans: [[0, 0], [12, 0], [0, 7], [12, 7]], parcels })).flat().map(String);
  assert.deepEqual(stops.toSorted(), [...new Set(parcels.map(({ x, y }) => `${x},${y}`))].toSorted());
  assert.deepEqual(await plan({ vans: [[0, 0]], parcels: [{ x: 6, y: 0 }, { x: 2, y: 0 }, { x: 4, y: 0 }] }), [[[2, 0], [4, 0], [6, 0]]]);
  assert.deepEqual(await plan({ vans: [[0, 0], [5, 5]], parcels: [] }), [[], []]);
});

test("vans follow the streets, and turn only at corners", () => {
  const first = drive([[1, 1, 0]], [[4, 3]], 10_000);
  assert.deepEqual(first.at(-1), [4, 3, 10_000 + 5 * 1100]);
  // A new plan while the van is between two corners: it goes on to the next one.
  const now = 10_000 + 1.5 * 1100, [x, y] = position(first, now), at = corner(first, now), second = drive(first, [[0, 0]], now);
  assert.ok(Number.isInteger(x) !== Number.isInteger(y));
  assert.deepEqual(second[1], at);
  second.slice(1).forEach(([x1, y1], i) => assert.ok(second[i][0] === x1 || second[i][1] === y1));
  for (const [left, top, when] of second.slice(1)) assert.ok(arrival(second, left, top) <= when);
  assert.equal(arrival(second, 12, 7), undefined);
});

test("a parcel gets a van, and arrives when the van is there", async () => {
  const live = await app.events("/api/events");
  assert.equal((await send({ x: 6, y: 3 })).status, 201);
  let data;
  do ({ data } = await live.next()); while (data.parcels.some((parcel) => !parcel.arrives));
  assert.equal(data.delivered, 104_000);
  assert.ok(data.took > 0);
  for (const { x, y, van, arrives } of data.parcels) {
    const [left, top] = position(data.vans.find(({ id }) => id === van).route, arrives);
    assert.ok(Math.abs(left - x) + Math.abs(top - y) < 0.01, `van ${van} is not at ${x}, ${y}`);
  }
});

test("what is outside the city is refused", async () => {
  for (const body of [{ x: 13, y: 0 }, { x: -1, y: 0 }, { x: "1", y: 1 }, { x: 0.5, y: 1 }, {}]) assert.equal((await send(body)).status, 400);
});
