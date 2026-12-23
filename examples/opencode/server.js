// Linux has no network in a browser, but it can reach this server as http://app, and the server can use fetch().
import { terminal } from "fullstatic/server";

const PASS = ["content-type", "x-api-key", "anthropic-version", "anthropic-beta"];

export default {
  async fetch(request) {
    const { pathname, search } = new URL(request.url);

    // opencode has been running since the build. This shows it, or starts it again if it was closed.
    if (pathname === "/api/terminal") return terminal(request, { command: "tmux new-session -A -s main opencode" });

    // Its questions to the model, with the key that was entered in opencode
    if (pathname.startsWith("/anthropic/")) {
      const headers = { "anthropic-dangerous-direct-browser-access": "true" };
      for (const name of PASS) if (request.headers.has(name)) headers[name] = request.headers.get(name);
      const body = request.method === "GET" ? undefined : await request.arrayBuffer();
      const answer = await fetch(`https://api.anthropic.com${pathname.slice(10)}${search}`, { method: request.method, headers, body });
      return new Response(answer.body, {
        status: answer.status,
        headers: { "content-type": answer.headers.get("content-type") ?? "application/json" },
      });
    }
    return new Response("Not found", { status: 404 });
  },
};
