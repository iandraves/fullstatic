// One person's desk: what waits for their signature, what they filed, and what their role may see.
import { listen } from "fullstatic/client";
import { signature } from "./signature.ts";

interface Expense {
  id: number;
  person_id: number;
  person: string;
  department: string;
  merchant: string;
  category: string;
  cents: number;
  status: string;
  flag: string | null;
  submitted_at: number;
  actions: string[]
}
interface Slip extends Expense { needs: string[]; signatures: { action: string; at: number; name: string }[] }
interface Me { id: number; name: string; role: string; title: string; department: string; can: string[] }

const app = document.getElementById("app")!;
const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const money = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const day = (at: number) => Date.now() - at < 6e4 ? "just now" : new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const STATUS: Record<string, string> = { submitted: "Waiting", countersign: "Needs finance", approved: "Approved", paid: "Paid", rejected: "Rejected" };
const LINE: Record<string, string> = { approve: "Approved", countersign: "Finance" };

async function api<T = any>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(path, body === undefined ? {} : { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error ?? `HTTP ${r.status}`);
  return data;
}

let me: Me | null = null, view = "", query = "", stop = () => {};
let rows: Expense[] = [], slip: Slip | null = null;

function note(text: string, ok = false) {
  document.querySelector(".note")?.remove();
  const n = Object.assign(document.createElement("div"), { className: ok ? "note ok" : "note", textContent: text });
  n.role = "status";
  document.body.append(n);
  setTimeout(() => n.remove(), 3500);
}

function tabs(): [string, string][] {
  const can = (p: string) => me!.can.includes(p), all: [string, string][] = [];
  if (can("expenses:approve") || can("expenses:pay")) all.push(["queue", "To sign"]);
  if (can("audit:read")) all.push(["audit", "Audit log"]);
  if (can("people:manage")) all.push(["people", "People"]);
  if (can("expenses:create")) all.push(["mine", "Mine"]);
  if (can("expenses:read-all")) all.push(["all", "All"], ["totals", "Totals"]);
  return all;
}

async function start() {
  stop();
  me = await api<Me | null>("/api/me");
  if (!me) return signIn();
  if (!tabs().some(([k]) => k === view)) view = tabs()[0]![0];
  frame();
  await show();
  stop = listen("/api/events", {
    expense: (e: Expense) => void changed(e),
    role: (r) => {
      if (r.id === me!.id) {
        note(`Your role is now ${r.role}.`, true);
        void start();
      } else if (view === "people") void show();
    },
    audit: () => { if (view === "audit") void show(); },
    books: () => { if (isList()) void show(); },
  });
}

function signIn() {
  app.innerHTML = `<form class="signin"><h1>Countersign</h1><input name="email" type="email" aria-label="Email" value="maya@example.com" required><input name="password" type="password" aria-label="Password" placeholder="Password: countersign" required><button class="primary">Sign in</button></form>`;
  app.querySelector("form")!.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api("/api/session", Object.fromEntries(new FormData(e.target as HTMLFormElement)));
      await start();
    } catch (err) { note((err as Error).message); }
  };
}

const isList = () => ["queue", "mine", "all"].includes(view);

function frame() {
  const categories = ["Travel", "Meals", "Lodging", "Supplies", "Equipment", "Software", "Events"];
  const all = tabs().map(([k, t]) => `<button data-view="${k}" ${k === view ? 'aria-current="page"' : ""}>${t}</button>`);
  app.innerHTML = `<header><div class="who"><b>${esc(me!.name)}</b><span>${esc(me!.role)}</span></div>${all.length > 1 ? `<nav>${all.join("")}</nav>` : ""}</header>
    ${view === "mine" ? `<form class="file"><input name="merchant" aria-label="Merchant" placeholder="Where?" required><input name="amount" type="number" min="0.01" step="0.01" aria-label="Amount in dollars" placeholder="Amount" required><select name="category" aria-label="Category">${categories.map((c) => `<option>${c}`).join("")}</select><button class="primary">File</button></form>` : ""}
    ${view === "queue" || view === "all" ? '<input class="find" type="search" placeholder="Search" aria-label="Search by person or merchant">' : ""}
    <main></main>`;
}

/** What just happened to the open expense: it came in, or somebody signed it. */
type News = "" | "came" | "signed";

/** The open expense, as paper. The newest signature writes itself. */
function paper(e: Slip, news: News): string {
  const last = e.signatures.at(-1);
  const line = (label: string, name: string, at: number | null, isNew = false) =>
    `<div class="sign ${isNew ? "new" : ""}"><small>${label}</small>${name}<small>${at ? day(at) : ""}</small></div>`;
  const lines = e.needs.map((step) => {
    const by = e.signatures.find((s) => s.action === step);
    if (by) return line(LINE[step]!, signature(by.name), by.at, news !== "" && by === last);
    if (e.actions.includes(step)) return line(LINE[step]!, `<button class="here" data-act="${step}">Sign here</button>`, null);
    const before = ["approved", "paid"].includes(e.status) || (e.status === "countersign" && step === "approve");
    return line(LINE[step]!, before ? "<small>signed on paper</small>" : "<span></span>", null);
  });
  const stamp = e.status === "paid" ? "PAID" : e.status === "rejected" ? "REJECTED" : "";
  return `<article class="slip ${news}" data-id="${e.id}">
    <h2>${esc(e.merchant)}<span>#${e.id}</span></h2><p>${esc(e.category)}, ${day(e.submitted_at)}</p>
    <strong>${money(e.cents)}</strong>${stamp ? `<div class="stamp">${stamp}</div>` : ""}
    ${e.flag ? `<p class="flag">${esc(e.flag)}</p>` : ""}
    ${line("Filed", signature(e.person), e.submitted_at, news !== "" && !last)}${lines.join("")}
    ${e.actions.length ? `<div class="foot">${e.actions.includes("reject") ? '<button class="reject" data-act="reject">Reject</button>' : "<span></span>"}${e.actions.includes("pay") ? `<button class="pay" data-act="pay">Pay ${money(e.cents)}</button>` : ""}</div>` : ""}</article>`;
}

const row = (e: Expense) => `<button class="row" data-open="${e.id}"><b>${esc(e.merchant)}</b><span>${money(e.cents)}</span>
  <small class="${e.flag ? "flag" : ""}">${esc(e.flag ?? `${view === "mine" ? e.category : e.person}, ${day(e.submitted_at)}`)}</small><small>${STATUS[e.status]}</small></button>`;

function paint(news: News = "") {
  const main = app.querySelector("main")!;
  main.innerHTML = rows.map((e) => e.id === slip?.id ? paper(slip, news) : row(e)).join("")
    || `<p class="empty">${query ? "Nothing matches." : view === "queue" ? "Nothing waits for you." : "No expenses yet."}</p>`;
}

const open = async (id: number | undefined) => { slip = id ? await api<Slip>(`/api/expenses/${id}`) : null; };

let turn = 0;
async function show() {
  const mine = ++turn, main = app.querySelector("main")!;
  let html = "";
  try {
    if (isList()) {
      const found = await api<Expense[]>(`/api/expenses?view=${view}&q=${encodeURIComponent(query)}`);
      if (mine !== turn) return;
      rows = found;
      await open(rows.find((e) => e.id === slip?.id)?.id ?? rows[0]?.id);
      if (mine === turn) paint();
      return;
    }
    if (view === "people") {
      const { roles, people } = await api("/api/people");
      html = people.map((p: any) => `<div class="row"><b>${esc(p.name)}</b><select data-person="${p.id}" aria-label="Role of ${esc(p.name)}" ${p.id === me!.id ? "disabled" : ""}>${roles.map((r: string) => `<option ${r === p.role ? "selected" : ""}>${r}`).join("")}</select><small>${esc(p.title)}, ${esc(p.department)}</small></div>`).join("");
    } else if (view === "audit") {
      html = (await api("/api/audit")).map((a: any) => `<div class="row log ${a.allowed ? "" : "refused"}"><span>${new Date(a.at).toLocaleTimeString("en-GB")}</span><span>${esc(a.person)}</span><span>${esc(a.action)}${a.target ? ` #${esc(a.target)}` : ""}${a.detail ? `  ${esc(a.detail)}` : ""}</span><span>${a.allowed ? "allowed" : "refused"}</span></div>`).join("");
    } else {
      const s = await api("/api/summary"), top = Math.max(...s.months.map((m: any) => m.cents)), most = s.departments[0].cents;
      html = `<div class="totals"><h2>Spending by month, from ${s.total.toLocaleString()} expenses</h2><div class="months">${s.months.map((m: any) => `<i style="height:${(m.cents / top) * 100}%" title="${m.month}: ${money(m.cents)}"></i>`).join("")}</div>
        <h2>By department, last 12 months</h2>${s.departments.map((d: any) => `<div class="dept"><span>${esc(d.department)}</span><i style="width:${(d.cents / most) * 100}%"></i><span>${money(d.cents).replace(/\.\d+$/, "")}</span></div>`).join("")}</div>`;
    }
  } catch (e) { html = `<p class="empty">${esc((e as Error).message)}</p>`; }
  if (mine === turn) main.innerHTML = html;
}

/** An expense is new, or somebody signed one. Changes are shown one after another. */
let line = Promise.resolve();
const changed = (e: Expense) => (line = line.then(() => change(e)).catch(() => {}));
async function change(e: Expense) {
  if (!isList() || (view === "mine" && e.person_id !== me!.id)) return;
  const now = await api<Slip>(`/api/expenses/${e.id}`), at = rows.findIndex((r) => r.id === e.id);
  if (at >= 0) rows[at] = now;
  else if (query || (view === "queue" && !now.actions.length)) return;
  else rows.unshift(now);
  const shown = slip?.id === e.id;
  if (shown || at < 0) slip = now;
  paint(at < 0 ? "came" : shown ? "signed" : "");
  if (at < 0) app.querySelector("main")!.scrollTop = 0;
  if (view !== "queue" || now.actions.length) return;
  // Signed and done here: let the ink dry, then pass it on.
  if (shown) {
    await wait(1000);
    app.querySelector(".slip")?.classList.add("leaving");
    await wait(250);
  }
  rows = rows.filter((r) => r.id !== e.id);
  if (shown) await open(rows[0]?.id);
  paint();
}

app.addEventListener("click", async (e) => {
  const at = (e.target as Element).closest<HTMLButtonElement>("[data-view], [data-open], [data-act]");
  if (!at) return;
  const { view: tab, open: id, act } = at.dataset;
  try {
    if (tab) {
      view = tab; query = ""; slip = null;
      frame();
      await show();
    } else if (id) {
      await open(Number(id));
      paint();
    } else {
      at.disabled = true;
      await api(`/api/expenses/${slip!.id}/${act}`, {});
    }
  } catch (err) { note((err as Error).message); at.disabled = false; }
});
app.addEventListener("input", (e) => {
  const find = e.target as HTMLInputElement;
  if (find.className === "find") { query = find.value; void show(); }
});
app.addEventListener("submit", async (e) => {
  const form = e.target as HTMLFormElement;
  if (form.className !== "file") return;
  e.preventDefault();
  try {
    await api("/api/expenses", Object.fromEntries(new FormData(form)));
    form.reset();
  } catch (err) { note((err as Error).message); }
});
app.addEventListener("change", async (e) => {
  const s = e.target as HTMLSelectElement;
  if (s.dataset.person) try {
    await api(`/api/people/${s.dataset.person}/role`, { role: s.value });
  } catch (err) { note((err as Error).message); void show(); }
});

void start();
