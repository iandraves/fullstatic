import { publish, sh, sql, subscribe } from "fullstatic/server";

export default {
  async fetch(request) {
    const { pathname } = new URL(request.url);

    if (pathname === "/api/notes" && request.method === "GET") {
      return Response.json(sql`select * from notes order by id desc limit 50`);
    }
    if (pathname === "/api/notes" && request.method === "POST") {
      const { text } = await request.json();
      if (!text?.trim()) return Response.json({ error: "Write something first." }, { status: 400 });
      const note = sql.one`insert into notes (text) values (${text.trim()}) returning *`;
      publish("note", note); // every open tab hears about it
      return Response.json(note, { status: 201 });
    }
    if (pathname === "/api/events") return subscribe("note");

    // A real shell, on a real Linux kernel, in the visitor's browser.
    if (pathname === "/api/linux") return Response.json({ kernel: await sh`uname -srm`.text() });

    return new Response("Not found", { status: 404 });
  },
};
