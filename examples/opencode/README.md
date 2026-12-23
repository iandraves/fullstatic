# opencode in a tab

[opencode](https://opencode.ai), a coding agent, in a Linux that runs in your browser. It takes half a minute to start in a browser, so it starts [while you build](Linuxfile) and is saved while it runs. Visitors see it after three seconds.

**[Open it](https://iandraves.github.io/fullstatic/opencode/)** (a 157 MB download), or run it from the root of this repository:

```sh
npm ci && npm run build
npm run dev examples/opencode
```

Type `/connect` to enter an Anthropic API key. Anthropic charges its use to that key's account. The key stays in the tab, and [server.js](server.js) sends it to `api.anthropic.com` and nowhere else.

It works in `/data`, which is kept between visits. Everything else starts again each time.
