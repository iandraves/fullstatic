# Countersign

A company's spend-approval app: four roles, 400 people, 40,000 expenses, a live audit log, and a month-end job in Python. It is one [server.ts](server.ts), two [migrations](migrations), one [Python script](jobs/close.py) and some pages without a framework.

```sh
npm run dev examples/countersign                          # in your browser. In the root of this repository, after `npm ci` and `npm run build`
node dist/cli.js start --dir examples/countersign         # the same app as a normal server, with one database for everyone
```

Or open [the live one](https://iandraves.github.io/fullstatic/countersign/).

The page shows four people signed in at once, each with cookies of their own. Sign in at `/app` as `maya@example.com` (employee), `theo@example.com` (manager), `priya@example.com` (finance) or `sam@example.com` (admin). The password is `countersign`.

Rules worth reading in the code: expenses above $1,000 need a second signature, nobody signs their own, managers see only their department, and every refusal is recorded. [The tests](../../test/countersign.test.mjs) check each of them.
