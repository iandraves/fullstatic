# Question a CSV

An app that an agent wrote from one paragraph. **Nobody has edited it.** [Try it](https://iandraves.github.io/fullstatic/csv/).

Claude Opus 5.6 got this prompt, with fullstatic 0.1.2:

> Make a new app with fullstatic: run npx https://iandraves.github.io/fullstatic/cli init my-app, and read my-app/AGENTS.md before you write any code. Then build this: a place to question a CSV file that must not leave my computer. I drop a file on the page and it becomes a table. I write SQL, and see the rows and a simple chart. My queries are saved, and a click runs them again. Start with a small example file, so that there is something to see. Make it near-black and white, quiet and precise.

It also got rules for the test: work in one directory, look up fullstatic only in the app itself, install nothing else, publish nothing, and report at the end. It was done after 17 minutes, with 23 tests of its own.

The files that every new app starts with, such as `AGENTS.md` and `package.json`, are left out here. Everything else is as the agent left it. Its report also named a bug in fullstatic, which 0.1.3 fixes.

```sh
npm run dev examples/question-a-csv       # in this repository, after npm ci && npm run build
```
