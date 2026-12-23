// Four people at once: each desk is a frame with cookies of its own. The steps send real requests as one of them.
import { inBrowser, listen, profileURL, restartServer } from "fullstatic/client";

const PEOPLE = ["maya", "theo", "priya", "sam"] as const;
type Person = (typeof PEOPLE)[number];
const $ = (id: string) => document.getElementById(id)!;
const stage = $("stage"), wire = $("wire"), facts = $("facts"), desks = $("desks");
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

function say(text: string, tone = "") {
  const line = Object.assign(document.createElement("div"), { className: tone, textContent: text });
  wire.append(line);
  wire.scrollTop = wire.scrollHeight;
  return line;
}

/** On a phone, one desk is in view. */
function look(who: Person) {
  for (const b of desks.children) b.setAttribute("aria-pressed", String((b as HTMLElement).dataset.who === who));
  for (const f of stage.querySelectorAll("iframe")) f.classList.toggle("on", f.title === who);
}

/** A real HTTP request, with the cookies of one of the four people. */
async function as(who: Person, method: string, path: string, body?: unknown, quiet = false) {
  const t = performance.now();
  const r = await fetch(profileURL(path, who), {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: body === undefined ? {} : { "content-type": "application/json" },
  });
  const data = await r.json().catch(() => null), ms = performance.now() - t;
  if (!quiet) {
    look(who);
    say(`${who} ${method} ${path}`, "dim");
    say(`  ${r.status} in ${ms.toFixed(1)} ms${data?.error ? `: ${data.error}` : ""}`, r.ok ? "" : "no");
  }
  return { ok: r.ok, status: r.status, data };
}

let filed: number | undefined;
const file = async () => {
  filed = (await as("maya", "POST", "/api/expenses", { merchant: "Harbor Conference", amount: 4800, category: "Events" })).data.id;
};

const moves: Record<string, () => Promise<unknown>> = {
  submit: file,
  async cheat() {
    if (!filed) await file();
    await as("maya", "POST", `/api/expenses/${filed}/approve`);
  },
  async sign() {
    if (!filed) { await file(); await pause(900); }
    const id = filed;
    filed = undefined;
    await as("theo", "POST", `/api/expenses/${id}/approve`);
    await pause(1900);
    await as("priya", "POST", `/api/expenses/${id}/countersign`);
    await pause(1300);
    await as("priya", "POST", `/api/expenses/${id}/pay`);
    await pause(900);
    look("maya");
  },
  async close() {
    say("priya $ python3 /srv/close.py", "dim");
    const r = await fetch(profileURL("/api/close", "priya"), { method: "POST" });
    const reader = r.body!.pipeThrough(new TextDecoderStream()).getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      for (const l of value.trimEnd().split("\n")) say(`  ${l}`, r.ok ? "" : "no");
    }
    if (!r.ok) return;
    const href = profileURL(`/reports/${new Date().toISOString().slice(0, 7)}`, "priya");
    say("  ").append(Object.assign(document.createElement("a"), { href, target: "_blank", textContent: "Open the report" }));
    wire.scrollTop = wire.scrollHeight;
  },
  async load() {
    const N = 5000, times: number[] = [], line = say("0 of 5,000", "dim"), t0 = performance.now();
    let next = 0, failed = 0;
    await Promise.all(Array.from({ length: 32 }, async () => {
      while (next < N) {
        const i = next++, t = performance.now();
        const r = await fetch(profileURL("/api/expenses?view=mine", PEOPLE[i % 3]!));
        await r.arrayBuffer();
        times.push(performance.now() - t);
        if (!r.ok) failed++;
        if (i % 250 === 0) line.textContent = `${i.toLocaleString()} of 5,000`;
      }
    }));
    const total = (performance.now() - t0) / 1000;
    times.sort((a, b) => a - b);
    line.textContent = `5,000 signed-in queries in ${total.toFixed(1)} s`;
    line.className = "";
    say(`  ${Math.round(N / total).toLocaleString()} per second, 32 at a time, median ${times[N / 2]!.toFixed(1)} ms${failed ? `, ${failed} failed` : ""}`, failed ? "no" : "");
  },
  async crash() {
    const count = async () => (await as("sam", "GET", "/api/summary", undefined, true)).data.total as number;
    const before = await count();
    say("Server process killed", "no");
    stage.classList.add("down");
    const ms = await restartServer(), after = await count();
    stage.classList.remove("down");
    say(`  Back in ${Math.round(ms)} ms with all ${after.toLocaleString()} expenses${after === before ? "" : ` (there were ${before.toLocaleString()})`}, and everyone still signed in`, after === before ? "" : "no");
  },
};

say("Requests and their answers show up here.", "dim");
const steps = [...document.querySelectorAll<HTMLButtonElement>("[data-move]")];
const suggest = (next?: Element | null) => steps.forEach((b) => b.classList.toggle("next", b === next));
suggest(steps[0]);
for (const b of steps) {
  b.onclick = async () => {
    b.disabled = true;
    try { await moves[b.dataset.move!]!(); } catch (e) { say((e as Error).message, "no"); }
    b.disabled = false;
    suggest(b.nextElementSibling);
    b.nextElementSibling?.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
  };
}
if (!inBrowser) steps.at(-1)!.hidden = true;

// Four sign-ins with real passwords, then four desks.
await Promise.all(PEOPLE.map(async (who, i) => {
  const { data } = await as(who, "GET", "/api/me", undefined, true);
  if (!data) await as(who, "POST", "/api/session", { email: `${who}@example.com`, password: "countersign" }, true);
  const f = Object.assign(document.createElement("iframe"), { title: who, className: who, src: profileURL("/app", who) });
  f.style.order = String(i);
  stage.append(f);
}));
for (const who of PEOPLE) {
  const b = Object.assign(document.createElement("button"), { textContent: who[0]!.toUpperCase() + who.slice(1), onclick: () => look(who) });
  b.dataset.who = who;
  desks.append(b);
}
look("maya");

// Maya's expenses fly to the desk where they go next. Sam may see all of them, so his events say when.
const DESK: Record<string, Person> = { submitted: "theo", countersign: "priya", approved: "priya", paid: "maya", rejected: "maya" };
const at = new Map<number, Person>();
listen(profileURL("/api/events", "sam"), {
  async expense(e: { id: number; person_id: number; merchant: string; cents: number; status: string }) {
    const from = at.get(e.id) ?? "maya", to = DESK[e.status]!;
    at.set(e.id, to);
    if (e.person_id !== 1 || from === to || innerWidth <= 860 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const box = (who: Person) => stage.querySelector<HTMLElement>(`iframe.${who}`)!;
    const spot = (who: Person) => `translate(${box(who).offsetLeft + box(who).offsetWidth / 2 - 130}px, 120px)`;
    const slip = Object.assign(document.createElement("div"), { className: "flying" });
    slip.append(e.merchant, Object.assign(document.createElement("span"), { textContent: `$${(e.cents / 100).toLocaleString("en-US")}` }));
    const move = slip.animate(
      [{ transform: spot(from), opacity: 0 }, { opacity: 1, offset: 0.2 }, { opacity: 1, offset: 0.8 }, { transform: spot(to), opacity: 0 }],
      { duration: 620, delay: e.status === "submitted" ? 0 : 700, easing: "cubic-bezier(.5, 0, .2, 1)", fill: "both" }
    );
    stage.append(slip);
    await move.finished;
    slip.remove();
  },
});

(async function status() {
  if (!inBrowser) { facts.textContent = "Served by Node: the same app, unchanged."; return; }
  try {
    const s = await (await fetch("/__fullstatic/status")).json();
    const linux = s.linux.state === "running" ? "Linux ready" : s.linux.state === "failed" ? "Linux needs a newer browser" : "Linux loading";
    const base = new URL("./", (top ?? window).location.href).pathname;
    const offline = await caches.match(`${base}_fullstatic/offline-ready`);
    facts.textContent = `Server up in ${Math.round(s.bootMs)} ms. ${linux}.${offline ? " Works offline." : ""}`;
    if (s.linux.state !== "starting" && offline) return;
  } catch { /* the app is restarting */ }
  setTimeout(status, 700);
})();
