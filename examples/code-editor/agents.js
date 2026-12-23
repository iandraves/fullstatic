// What Claude Code and opencode need from outside. Linux has no network in a browser, but this server can use fetch().

/** A package from npm, as a plain tar: the browser unpacks it, which is faster. */
export async function npm(request) {
  const { pathname } = new URL(request.url);
  if (!pathname.startsWith("/npm/")) return;
  const { dist } = await (await fetch(`https://registry.npmjs.org${pathname.slice(4)}/latest`)).json();
  return new Response((await fetch(dist.tarball)).body.pipeThrough(new DecompressionStream("gzip")));
}

// Only in memory: it is gone when the tab closes. Programs in Linux can use it, but not read it.
let key = "";

/** Sends the agent's questions to the model, with the key. */
export async function ask(request) {
  const { pathname, search } = new URL(request.url);
  if (pathname === "/api/key") {
    if (request.method === "POST") key = (await request.text()).trim();
    return new Response(key ? "set" : "missing");
  }
  if (!pathname.startsWith("/anthropic/")) return;
  if (!key) return Response.json({ type: "error", error: { type: "authentication_error", message: "There is no API key yet. Leave this program and start it again to enter one." } }, { status: 401 });
  const headers = { "x-api-key": key, "anthropic-dangerous-direct-browser-access": "true" };
  for (const name of ["content-type", "anthropic-version", "anthropic-beta"]) {
    if (request.headers.has(name)) headers[name] = request.headers.get(name);
  }
  const body = request.method === "GET" ? undefined : await request.arrayBuffer();
  const answer = await fetch(`https://api.anthropic.com${pathname.slice(10)}${search}`, { method: request.method, headers, body });
  if (answer.status === 401) key = "";
  return new Response(answer.body, {
    status: answer.status,
    headers: { "content-type": answer.headers.get("content-type") ?? "application/json" },
  });
}
