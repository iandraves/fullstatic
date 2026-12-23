# Dispatch

The app on [the website](https://iandraves.github.io/fullstatic/demo/): four vans bring parcels through a city, and every part of the stack has work to do.

- **Database**: a year of 104,000 parcels, and where each van is going, in [two tables](migrations/001_parcels.sql).
- **Linux**: a [Python program](jobs/plan.py) decides which van brings what, in which order. It plans again for every new parcel.
- **Server**: [server.js](server.js) stores parcels, runs the program, and sends the new routes to every open page.
- **Page**: [main.js](public/main.js) draws them. A route says when a van is where, so nothing has to be sent while it drives.

```sh
npm run dev examples/dispatch        # in the root of this repository, after `npm ci` and `npm run build`
```

While it runs, send a parcel from a second terminal, and watch the vans turn around:

```sh
curl -d '{"x": 6, "y": 3}' http://localhost:4321/api/parcels
```
