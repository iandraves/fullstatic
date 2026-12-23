import { inBrowser, profileURL, restartServer, toggleInspector } from "fullstatic/client";

const PEOPLE = ["maya", "theo", "priya", "sam"] as const;
type Person = (typeof PEOPLE)[number];
const wire = document.getElementById("wire")!, facts = document.getElementById("facts")!;

function note(text: string, tone = "say", html = false) {
  const line = document.createElement("div"); line.className = tone;
  if (html) line.innerHTML = text; else line.textContent = text;
  wire.append(line); wire.scrollTop = wire.scrollHeight; return line;
}

/** A real HTTP request, with the cookies of one of the four people. */
async function as(who: Person, method: string, path: string, body?: unknown, quiet = false) {
  const t = performance.now();
  const r = await fetch(
    profileURL(path, who),
    { method, body: body && JSON.stringify(body), headers: body ? { "content-type": "application/json" } : {} }
  );
  const data = await r.json().catch(() => null), ms = performance.now() - t;
  if (!quiet) {
    note(`${who} ${method} ${path}`, "dim");
    note(`  ${r.status}${data?.error ? ` ${data.error}` : ""}  ${ms.toFixed(1)} ms`, r.ok ? "ok" : "no");
  }
  return { ok: r.ok, status: r.status, data };
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

let filed: number | undefined;
const file = async () => {
  filed = (
    await as("maya", "POST", "/api/expenses", { merchant: "Harbor Conference", amount: 4800, category: "Events" })
  ).data.id;
};

const moves: Record<string, () => Promise<unknown>> = {
  submit: file,
  async cheat() {
    if (!filed) await file();
    await as("maya", "POST", `/api/expenses/${filed}/approve`);
    note("The server refused, and Sam's audit log has it.");
  },
  async sign() {
    if (!filed) { await file(); await pause(600); }
    const id = filed; filed = undefined;
    await as("theo", "POST", `/api/expenses/${id}/approve`); await pause(700);
    await as("priya", "POST", `/api/expenses/${id}/countersign`); await pause(700);
    await as("priya", "POST", `/api/expenses/${id}/pay`);
  },
  async close() {
    note("priya $ python3 /srv/close.py", "dim");
    const r = await fetch(profileURL("/api/close", "priya"), { method: "POST" });
    const reader = r.body!.pipeThrough(new TextDecoderStream()).getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      for (const l of value.trimEnd().split("\n")) note(`  ${l}`, r.ok ? "ok" : "no");
    }
    if (r.ok)
      note(
        `<a href="${profileURL(`/reports/${new Date().toISOString().slice(0, 7)}`, "priya")}" target="_blank">Open the report</a>`,
        "say",
        true
      );
  },
  async load() {
    const N = 5000, times: number[] = [], line = note("0 of 5,000", "dim"), t0 = performance.now();
    let next = 0, failed = 0;
    await Promise.all(Array.from({ length: 32 }, async () => {
      while (next < N) {
        const i = next++;
        const t = performance.now();
        const r = await fetch(profileURL("/api/expenses?view=mine", PEOPLE[i % 3]!));
        await r.arrayBuffer(); times.push(performance.now() - t); if (!r.ok) failed++;
        if (i % 250 === 0) line.textContent = `${i.toLocaleString()} of 5,000`;
      }
    }));
    const total = performance.now() - t0; times.sort((a, b) => a - b);
    line.textContent = `5,000 signed-in queries in ${(total / 1000).toFixed(1)} s`; line.className = "ok";
    note(
      `  ${Math.round(N / (total / 1000)).toLocaleString()} per second, 32 at a time, median ${times[N / 2]!.toFixed(1)} ms${failed ? `, ${failed} failed` : ""}`,
      failed ? "no" : "ok"
    );
  },
  async crash() {
    const count = async () => (await as("sam", "GET", "/api/summary", undefined, true)).data.total as number;
    const before = await count();
    note("Server process killed", "no");
    const ms = await restartServer(), after = await count();
    note(
      `  Back in ${Math.round(ms)} ms with all ${after.toLocaleString()} expenses${after === before ? "" : ` (there were ${before.toLocaleString()})`}, and everyone still signed in`,
      after === before ? "ok" : "no"
    );
  },
};
for (const b of document.querySelectorAll<HTMLButtonElement>("[data-move]")) {
  b.onclick = async () => {
    b.disabled = true;
    try { await moves[b.dataset.move!]!(); } catch (e) { note((e as Error).message, "no"); } b.disabled = false;
  };
}
if (!inBrowser)
  for (const e of [document.querySelector("[data-move=crash]")!, document.getElementById("look")!]) e.setAttribute("hidden", "");
document.getElementById("look")!.onclick = () => toggleInspector("requests");

// Four sign-ins with real passwords, then four windows.
await Promise.all(PEOPLE.map(async (who, i) => {
  const { data } = await as(who, "GET", "/api/me", undefined, true);
  if (!data) await as(who, "POST", "/api/session", { email: `${who}@example.com`, password: "countersign" }, true);
  const f = document.createElement("iframe");
  f.style.order = String(i); f.title = who; f.src = profileURL("/app", who);
  document.getElementById("stage")!.append(f);
}));

(async function status() {
  if (!inBrowser) { facts.textContent = "Served by Node: the same app, unchanged."; return; }
  try {
    const s = await (await fetch("/__fullstatic/status")).json();
    const linux = s.linux.state === "running"
      ? `Linux resumed in ${Math.round(s.linux.startMs)} ms`
      : s.linux.state === "failed"
      ? "Linux needs a newer browser"
      : "Linux loading";
    const base = new URL("./", (top ?? window).location.href).pathname;
    const offline = await caches.match(`${base}_fullstatic/offline-ready`);
    facts.textContent = `Server up in ${Math.round(s.bootMs)} ms. ${linux}.${offline ? " Works offline now." : ""}`;
    if (s.linux.state !== "starting" && offline) return;
  } catch { /* the app is restarting */ }
  setTimeout(status, 700);
})();
