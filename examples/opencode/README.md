# opencode in a tab

[opencode](https://opencode.ai) in a Linux that runs in your browser.

```sh
npm run dev examples/opencode        # in the root of this repository, after `npm ci` and `npm run build`
```

Enter an Anthropic API key above the terminal. Anthropic charges its use to that key's account. It is only kept in memory, and [server.js](server.js) sends it to `api.anthropic.com` and nowhere else.

opencode's own server takes seconds to start. The [Linuxfile](Linuxfile) starts it while you build, lets it answer once, and saves the machine while it runs. The browser resumes it from there.

The files in `/work` start again with each visit. Put what you want to keep in `/data`. The built site is about 190 MB.
