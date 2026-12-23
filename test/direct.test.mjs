// Everything in browser.test.mjs once more, in a browser that refuses service workers.
process.env.FULLSTATIC_DIRECT = "1";
await import("./browser.test.mjs");
