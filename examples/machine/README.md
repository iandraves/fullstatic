# A computer in a tab

The demo on [the website](https://iandraves.github.io/fullstatic/). A C program paints a flight over mountains, 30 pictures a second. Linux compiles it in the browser each time you change it, and next to it is a terminal in the same machine.

**[Open it](https://iandraves.github.io/fullstatic/demo/)**, or run it from the root of this repository:

```sh
npm ci && npm run build
npm run dev examples/machine
```

Things to try:

- Drag a number in the code.
- Type `vim flight.c`, change something and save it. The page follows.
- Type `claude` or `opencode`. The browser gets the coding agent from npm, and it can change the program too. For answers it needs your Anthropic API key, which stays in the tab and goes only to Anthropic.
- Type `rm -rf /*`, or a fork bomb. A new machine takes over, and the program comes back out of the database.

## Worth reading

| | |
|---|---|
| [server.js](server.js) | Compiles, keeps every version that worked, streams the pictures, and replaces a broken machine. |
| [agents.js](agents.js) | Linux has no network in a browser. This gets packages from npm and passes requests on to Anthropic. |
| [Linuxfile](Linuxfile) | A C compiler, vim and git in a 28 MB download. |
| [flight.c](data/flight.c) | The program. |
