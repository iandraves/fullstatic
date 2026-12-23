// Linux has no network in a browser. It can reach this server as http://app, and the server sends its requests on.
import { terminal } from "fullstatic/server";

// Only in memory: it is gone when the tab closes. Programs in Linux can use it, but not read it.
let key = "";

export default {
  async fetch(request) {
    const { pathname, search } = new URL(request.url);

    if (pathname === "/api/terminal") return terminal(request, { command: "opencode --server http://127.0.0.1:4096" });

    if (pathname === "/api/key") {
      key = (await request.text()).trim();
      return new Response(null, { status: 204 });
    }

    if (pathname.startsWith("/anthropic/")) {
      if (!key) return refuse("Enter your API key above the terminal, then try again.");
      const headers = { "x-api-key": key, "anthropic-dangerous-direct-browser-access": "true" };
      for (const name of ["content-type", "anthropic-version", "anthropic-beta"]) {
        if (request.headers.has(name)) headers[name] = request.headers.get(name);
      }
      const body = request.method === "GET" ? undefined : await request.arrayBuffer();
      const url = `https://api.anthropic.com${pathname.slice("/anthropic".length)}${search}`;
      const answer = await fetch(url, { method: request.method, headers, body });
      return new Response(answer.body, {
        status: answer.status,
        headers: { "content-type": answer.headers.get("content-type") ?? "application/json" },
      });
    }

    return new Response("Not found", { status: 404 });
  },
};

const refuse = (message) =>
  Response.json({ type: "error", error: { type: "authentication_error", message } }, { status: 401 });
