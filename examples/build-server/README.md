# A build server in a tab

The demo on [the website](https://iandraves.github.io/fullstatic/). Each commit is compiled and tested by the Linux in the browser tab. The page shows one light for each of the 3,999 tests, and the results are in the database.

**[Open it](https://iandraves.github.io/fullstatic/demo/)**, or run it from the root of this repository:

```sh
npm ci && npm run build
npm run dev examples/build-server
```

Things to try:

- Press **Commit a bug**, and then **Commit the fix**.
- Change the code, and commit it. Or type `vim roman.c` and `git commit -am "…"` in the terminal, which shows the result as well.
- Type `claude` or `opencode`. The browser gets the coding agent from npm. Ask it to fix the failing tests. For answers it needs your Anthropic API key, which stays in the tab and goes only to Anthropic.
- Type `rm -rf /*`. A new machine takes over, and the repository comes back out of the database.
- Type a fork bomb, `:(){ :|:& };:`, and commit something while it runs. It is still tested.

## How a commit is tested

1. git runs [a hook](hooks/post-commit), which sends the commit to the app's server at `http://app/api/test`.
2. [server.js](server.js) lets Linux check out the commit, compile it with `tcc` and run [the tests](roman/test.c), which print a dot or an x for each number.
3. The result becomes a row in the database, and an event for the page.
4. The hook gets the answer, and git shows it in the terminal.

## Worth reading

| | |
|---|---|
| [server.js](server.js) | All of the above, and how a broken machine is replaced. |
| [agents.js](agents.js) | Linux has no network in a browser. This gets packages from npm and passes requests on to Anthropic. |
| [Linuxfile](Linuxfile) | git, a C compiler and vim in a 28 MB download. |
