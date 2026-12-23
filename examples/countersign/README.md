# Countersign

A company's expense app: four roles, 400 people, 40,000 expenses, a live audit log and a month-end job in Python. It is one [server.ts](server.ts), two [migrations](migrations), one [Python script](jobs/close.py) and pages without a framework.

**[Open it](https://iandraves.github.io/fullstatic/countersign/)**, or run it from the root of this repository:

```sh
npm ci && npm run build
npm run dev examples/countersign                      # in your browser
node dist/cli.js start --dir examples/countersign     # the same app as a normal server, with one database for everyone
```

The page shows four people signed in at once, each with cookies of their own. To be one of them, open `/app` and sign in as `maya@example.com` (employee), `theo@example.com` (manager), `priya@example.com` (finance) or `sam@example.com` (admin). The password is `countersign`.

## Worth reading

| | |
|---|---|
| [`actions()`](server.ts) | What a person may do to an expense right now. The buttons and the checks both come from it. |
| [`close()`](server.ts) | Writes a CSV, runs Python on it, and streams what Python prints to the page. |
| [`/api/events`](server.ts) | Each person hears only about what they may see. A changed role counts at once. |
| [signature.ts](public/signature.ts) | Draws a signature from a name. |

Expenses above $1,000 need a second signature, nobody signs their own, managers see only their department, and every refusal is recorded. [The tests](../../test/countersign.test.mjs) check each of these rules.
