# A code editor in a tab

The demo on [the website](https://iandraves.github.io/fullstatic/). A C program draws a picture. Whenever it changes, the Linux in the browser tab compiles and runs it, and the database keeps the version.

**[Open it](https://iandraves.github.io/fullstatic/demo/)**, or run it from the root of this repository:

```sh
npm ci && npm run build
npm run dev examples/code-editor
```

Things to try:

- Change a number at the top of the program, such as the hour. The picture follows as you type.
- Write your own program. What starts with `<svg` is shown as a picture, and everything else as text.
- Click an earlier version to go back to it.
- Type `vim mountains.c` in the terminal, and save.
- Type `claude` or `opencode`. The browser gets the coding agent from npm. Ask it to let it snow. For answers it needs your Anthropic API key, which stays in the tab and goes only to Anthropic.
- Type `rm -rf /*`. A new machine takes over, and the code comes back out of the database.

## How a change becomes a picture

1. The page sends the code to `/api/run`. That request is answered by [server.js](server.js), in the same browser.
2. The server writes it to `/data/code/mountains.c`, and lets Linux compile it with `tcc` and run it.
3. What the program prints becomes a row in the database, and an event for the page.

A change in the terminal takes the same way: the server watches the file.

## Worth reading

| | |
|---|---|
| [server.js](server.js) | All of the above, and how a broken machine is replaced. |
| [mountains.c](public/mountains.c) | The program that draws the picture. |
| [agents.js](agents.js) | Linux has no network in a browser. This gets packages from npm and passes requests on to Anthropic. |
| [Linuxfile](Linuxfile) | A C compiler and vim, in a 23 MB download. |
