# Third-party software

fullstatic's own code is MIT ([LICENSE](LICENSE)). It builds on:

| Software | License | Where it is |
| --- | --- | --- |
| [unkernel](https://github.com/pithings/unkernel): the Linux kernel compiled to WebAssembly, with its JIT and SDK | SDK: MIT. Kernel, BusyBox: GPL-2.0 | npm dependency; copied into sites whose app has a `Linuxfile` |
| [SQLite Wasm](https://github.com/sqlite/sqlite-wasm) | Apache-2.0; SQLite is in the public domain | bundled in `dist/browser` |
| [xterm.js](https://github.com/xtermjs/xterm.js) | MIT | bundled in the inspector |
| [esbuild](https://github.com/evanw/esbuild) | MIT | npm dependency, at build time only |
| [Alpine Linux](https://alpinelinux.org) | per package | downloaded when a `Linuxfile` is built |
| [opencode](https://github.com/anomalyco/opencode) | MIT, [text](examples/opencode/public/opencode-license.txt) | only in the opencode example, downloaded when it is built |

`fullstatic build` writes the full license texts, and where to get the kernel's source, to `_fullstatic/LICENSES.txt` in the site. Keep that file when you publish a site that has a `Linuxfile`: the GPL asks for it. The GPL covers the kernel and the GPL programs in the image. Your app's code runs on top of them, as on any Linux machine.

If you add packages with `RUN apk add`, you distribute them too, under their own licenses.
