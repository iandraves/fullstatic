# Claude Code in a tab

[Claude Code](https://claude.com/claude-code) in a Linux that runs in your browser.

```sh
npm run dev examples/claude-code     # in the root of this repository, after `npm ci` and `npm run build`
```

The first build downloads Claude Code from Anthropic. Then enter an Anthropic API key above the terminal. Anthropic charges its use to that key's account.

Linux has no network in a browser, so Claude Code sends its requests to `http://app/anthropic`. That is [server.js](server.js), which adds the key and sends them to `api.anthropic.com`. The key is only kept in memory. Programs in Linux can use it through that address, but not read it.

The files in `/work` start again with each visit. Put what you want to keep in `/data`.

The built site is about 190 MB and contains Claude Code, which is not open source. Run it for yourself, and do not publish it.
