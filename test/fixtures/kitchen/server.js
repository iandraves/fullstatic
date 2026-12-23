import { sql, sh, files, publish, subscribe, linux, terminal } from "fullstatic/server";
import { createAuth } from "fullstatic/auth";
import loads from "./loads.js";

let sent = 0; // chunks of /api/endless that the server has made

const auth = createAuth({ roles: { admin: ["*"], member: ["notes:read"] } });

export default {
  fetch: auth.guard(async (request) => {
    const url = new URL(request.url), at = `${request.method} ${url.pathname}`;
    if (url.pathname === "/api/terminal")
      return terminal(request, { command: "echo ready; while read -r l; do echo \"got $l\"; done" });
    switch (at) {
      case "GET /api/notes": return Response.json(sql`select * from notes order by id`);
      case "POST /api/notes": {
        const { text } = await request.json();
        const [note] = sql`insert into notes (text) values (${text}) returning *`;
        publish("notes", note);
        return Response.json(note, { status: 201 });
      }
      case "GET /api/events": return subscribe("notes");
      case "GET /api/linux":
        return Response.json({ kernel: await sh`uname -sm`.text(), python: await sh`python3 -c ${"print(6*7)"}`.text() });
      case "GET /api/python": return linux.fetch("/");
      case "GET /api/shared": {
        files.write("in.txt", "from the server\n");
        await sh`cat /data/in.txt > /data/out.txt; echo "from linux" >> /data/out.txt`;
        return new Response(files.text("out.txt"));
      }
      case "GET /api/lines": return new Response(new ReadableStream({
        async start(c) {
          for await (
            const l of sh`for i in 1 2 3; do echo $i; sleep 0.05; done`.lines()
          ) c.enqueue(new TextEncoder().encode(`${l}\n`));
          c.close();
        },
      }));
      case "POST /api/signup": return Response.json(await auth.signUp(await request.json()));
      case "POST /api/login": {
        const b = await request.json(), { user, cookie } = await auth.signIn(b.email, b.password);
        return Response.json(user, { headers: { "set-cookie": cookie } });
      }
      case "GET /api/me": return Response.json(await auth.user(request));
      case "DELETE /api/notes":
        await auth.require(request, "notes:delete");
        sql`delete from notes`;
        return Response.json({ deleted: sql.changes });
      case "POST /api/echo": return Response.json({ host: request.headers.get("host") ?? url.host, body: await request.text() });
      case "POST /api/sh": return Response.json(await sh`sh -c ${await request.text()}`.nothrow());
      case "GET /api/endless":
        sent = 0;
        return new Response(new ReadableStream({ pull(c) { sent++; c.enqueue(new Uint8Array(65536)); } }));
      case "GET /api/sent": return Response.json(sent);
      case "GET /loads": return new Response(loads, { headers: { "content-type": "text/html" } });
      case "GET /api/picture": return new Response('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"/>', { headers: { "content-type": "image/svg+xml" } });
      case "GET /api/script.js": return new Response('document.body.dataset.classic = "server script"', { headers: { "content-type": "text/javascript" } });
      case "GET /api/style.css": return new Response("#styled { color: rgb(4, 5, 6); }", { headers: { "content-type": "text/css" } });
      case "GET /report.csv": return new Response("a,b\n1,2\n", {
        headers: { "content-type": "text/csv", ...(url.search ? { "content-disposition": "attachment; filename*=UTF-8''s%C3%A4les.csv" } : {}) },
      });
      case "GET /old": return Response.redirect(new URL("/page?moved=1", url));
      case "GET /away": return new Response(null, { status: 302, headers: { location: "/page" } });
      case "POST /form": {
        const f = await request.formData();
        return new Response(`<title>form</title><p id=out>${f.get("x")}</p>`, { headers: { "content-type": "text/html" } });
      }
      case "GET /page":
        return new Response(
          `<!doctype html><head><title>page</title></head><a id=home href="/">home</a><p id=q>${url.search}</p>`,
          { headers: { "content-type": "text/html" } }
        );
    }
    return new Response("Not found", { status: 404 });
  }),
};
