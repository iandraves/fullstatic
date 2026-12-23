// The short code samples on the page. test/site.test.mjs runs them.
export const SAMPLES = [
  {
    title: "A server is one function",
    text: "sql is SQLite, on the visitor's device. Values are always safe.",
    code: `import { sql } from "fullstatic/server";

export default {
  fetch: () => Response.json(
    sql\`select * from notes\`),
};`,
    gives: "GET /  200 in 0.2 ms\n[{\"id\":1,\"text\":\"Buy milk\"}]",
  },
  {
    title: "Use any Linux program",
    text: "This one shrinks a photo that never leaves the device.",
    code: `import { sh } from "fullstatic/server";

const photo = await request.arrayBuffer();

return new Response(
  sh\`magick - -resize 800 webp:-\`
    .input(photo).stream());`,
    gives: "photo.jpg   3000 px, 556 KB\nphoto.webp   800 px,  53 KB",
  },
  {
    title: "Describe the machine",
    text: "The Linuxfile works like a Dockerfile. The build saves the machine while it runs, so visitors never wait for it to boot.",
    code: `FROM alpine
RUN apk add --no-cache python3 git
COPY jobs/ /srv/
CMD python3 /srv/worker.py`,
    lang: "dockerfile",
    gives: "✓ Linux is ready\n  37 MB, loaded in the background",
  },
  {
    title: "Keep every page up to date",
    text: "Pages hear about changes at once, in all tabs. There is no socket to look after.",
    code: `// on the server
publish("note", { text: "Buy milk" });

// in the page
listen("/api/events", {
  note: ({ text }) => list.append(text),
});`,
    gives: "tab 1  Buy milk\ntab 2  Buy milk",
  },
];
