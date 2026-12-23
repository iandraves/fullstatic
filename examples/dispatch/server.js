import { every, publish, sh, sql, subscribe } from "fullstatic/server";
import { arrival, corner, drive, HIGH, WIDE } from "./public/streets.js";

const vans = () =>
  sql`select * from vans`.map((van) => ({ ...van, route: JSON.parse(van.route) }));
const open = () =>
  sql`select * from parcels where arrives is null or arrives > ${Date.now()}`;
const send = (x, y) => sql.one`
  insert into parcels (x, y)
  values (${x}, ${y}) returning *`;
let took;

/** Everything that the page draws. */
const map = () => ({
  delivered: sql.value`select count(*) from parcels where arrives <= ${Date.now()}`,
  parcels: open(),
  vans: vans(),
  took,
});

/** A Python program in Linux decides who brings what. The vans drive on meanwhile. */
async function decide() {
  const start = Date.now();
  const input = JSON.stringify({
    vans: vans().map((van) => corner(van.route, start)),
    parcels: open(),
  });
  const stops = await sh`python3 /srv/plan.py`.input(input).json();
  took = Date.now() - start;

  sql.tx(() => {
    const now = Date.now(), parcels = open();
    vans().forEach(({ id, route }, i) => {
      const way = drive(route, stops[i], now);
      sql`update vans set route = ${JSON.stringify(way)} where id = ${id}`;
      for (const [x, y] of stops[i]) {
        const here = parcels.filter((parcel) => parcel.x === x && parcel.y === y);
        sql`update parcels set van = ${id}, arrives = ${arrival(way, x, y)}
          where id in ${here.map((parcel) => parcel.id)}`;
      }
    });
  });
  publish("map", map());
}

let current = Promise.resolve(), next;
/** One plan at a time. All parcels that come in meanwhile share the next one. */
const plan = () => next ??= current.catch(() => {}).then(() => {
  next = undefined;
  return current = decide();
});

// The city never sleeps: it sends parcels of its own while there is little to do.
every("2 seconds", () => {
  const some = (n) => Math.floor(Math.random() * n);
  for (let i = open().length; i < 14; i += 4) send(some(WIDE), some(HIGH));
  if (sql.value`select count(*) from parcels where arrives is null`) return plan();
});

export default {
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/map") return Response.json(map());
    if (pathname === "/api/events") return subscribe(["map"]);

    if (pathname === "/api/parcels" && request.method === "POST") {
      const { x, y } = await request.json();
      if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= WIDE || y >= HIGH)
        return new Response("That is outside the city.", { status: 400 });
      const parcel = send(x, y);
      publish("map", map());
      plan().catch(console.error);
      return Response.json(parcel, { status: 201 });
    }
    return new Response("Not found", { status: 404 });
  },
};
