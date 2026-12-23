// An app that deploys other apps.
import { sites } from "fullstatic/server";

export default {
  async fetch(request) {
    const url = new URL(request.url), [, api, op, name] = url.pathname.split("/");
    if (api !== "api") return new Response(`host: ${url.pathname}`);
    const body = request.method === "POST" ? await request.json() : {}, log = [];
    try {
      const r = await {
        deploy: () => sites.deploy(name, body.files, { note: body.note, onLog: (l) => log.push(l) }),
        list: () => sites.list(), versions: () => sites.versions(name), files: () => sites.files(name, body.version),
        rollback: () => sites.rollback(name, body.version), remove: () => sites.remove(name),
      }[op]();
      return Response.json({ result: r ?? null, log });
    } catch (e) { return Response.json({ error: e.message, log }, { status: 400 }); }
  },
};
