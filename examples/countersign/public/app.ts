import { listen } from "fullstatic/client";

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
interface Me { id: number; name: string; role: string; title: string; department: string; can: string[] }

const app = document.getElementById("app")!;
const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const money = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const ago = (at: number) => {
  const s = (Date.now() - at) / 1000;
  return s < 60
    ? "just now"
    : s < 3600
    ? `${Math.floor(s / 60)} min ago`
    : s < 86400
    ? `${Math.floor(s / 3600)} h ago`
    : new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: s > 3e7 ? "numeric" : undefined });
};
const STATUS: Record<string, string> = {
  submitted: "Waiting",
  countersign: "Countersign",
  approved: "Approved",
  paid: "Paid",
  rejected: "Rejected",
};
const VERB: Record<string, string> = { approve: "Approve", countersign: "Countersign", pay: "Pay", reject: "Reject" };

async function api<T = any>(path: string, body?: unknown, method = body === undefined ? "GET" : "POST"): Promise<T> {
  const r = await fetch(
    path,
    {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: body === undefined ? {} : { "content-type": "application/json" },
    }
  );
  const data = await r.json();
  if (!r.ok) throw new Error(data.error ?? `HTTP ${r.status}`);
  return data;
}

let me: Me | null = null, view = "", query = "", stop = () => {};

function toast(text: string, ok = false) {
  document.querySelector(".toast")?.remove();
  const t = Object.assign(document.createElement("div"), { className: `toast ${ok ? "ok" : ""}`, textContent: text });
  t.role = "status";
  document.body.append(t); setTimeout(() => t.remove(), 3500);
}

const tabs = (): [string, string][] => [
  ...(
    me!.can.includes("expenses:approve")
      ? [["queue", "To approve"]]
      : me!.can.includes("expenses:pay")
      ? [["queue", "To sign and pay"]]
      : []
  ) as [string, string][],
  ...(me!.can.includes("audit:read") ? [["audit", "Audit log"]] : []) as [string, string][],
  ...(me!.can.includes("people:manage") ? [["people", "People"]] : []) as [string, string][],
  ...(me!.can.includes("expenses:create") ? [["mine", "Mine"]] : []) as [string, string][],
  ...(me!.can.includes("expenses:read-all") ? [["all", "All"], ["totals", "Totals"]] : []) as [string, string][],
];

async function start() {
  stop();
  me = await api<Me | null>("/api/me");
  if (!me) return signIn();
  document.documentElement.style.setProperty("--mine", `var(--c${((me.id - 1) % 4) + 1})`);
  if (!tabs().some(([k]) => k === view)) view = tabs()[0]![0];
  frame(); await show();
  stop = listen("/api/events", {
    expense: (e: Expense) => onExpense(e),
    role: (r) => {
      if (r.id === me!.id) {
        toast(`You are now ${r.role === "admin" || r.role === "employee" ? "an" : "a"} ${r.role}.`, true);
        void start();
      } else if (view === "people") void show();
    },
    audit: () => { if (view === "audit") void show(); },
    books: () => { if (["all", "queue"].includes(view)) void show(); },
  });
}

function signIn() {
  document.documentElement.style.setProperty("--mine", "var(--c1)");
  app.innerHTML = `<form class="signin"><h1>Countersign</h1><input name="email" type="email" aria-label="Email" value="maya@example.com" required><input name="password" type="password" aria-label="Password" placeholder="Password: countersign" required><button class="primary">Sign in</button></form>`;
  app.querySelector("form")!.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api("/api/session", Object.fromEntries(new FormData(e.target as HTMLFormElement)));
      await start();
    } catch (err) { toast((err as Error).message); }
  };
}

function frame() {
  app.innerHTML = `<header><div class="who"><b>${esc(me!.name)}</b><span>Role: ${esc(me!.role)}, ${esc(me!.department)}</span></div><nav>${tabs().map(([k, t]) => `<button data-view="${k}" ${k === view ? 'aria-current="page"' : ""}>${t}</button>`).join("")}</nav></header><div id="tools"></div><main></main>`;
  app.querySelectorAll<HTMLButtonElement>("nav button").forEach((b) => {
    b.onclick = () => { view = b.dataset.view!; query = ""; frame(); void show(); };
  });
  const tools = document.getElementById("tools")!;
  if (view === "mine") {
    tools.innerHTML = `<form class="form"><input name="merchant" aria-label="Merchant" placeholder="Where did you spend it?" required><input name="amount" type="number" min="0.01" step="0.01" aria-label="Amount in dollars" placeholder="Amount" required><select name="category" aria-label="Category">${["Travel", "Meals", "Lodging", "Supplies", "Equipment", "Software", "Events"].map((c) => `<option>${c}`).join("")}</select><button class="primary">Submit</button></form>`;
    tools.querySelector("form")!.onsubmit = async (e) => {
      e.preventDefault();
      const f = e.target as HTMLFormElement;
      try {
        await api("/api/expenses", Object.fromEntries(new FormData(f)));
        f.reset();
      } catch (err) { toast((err as Error).message); }
    };
  } else if (["queue", "all"].includes(view)) {
    tools.innerHTML = `<div class="bar"><input type="search" placeholder="Search by person or merchant" aria-label="Search"></div>`;
    tools.querySelector("input")!.oninput = (e) => { query = (e.target as HTMLInputElement).value; void show(); };
  }
}

const row = (e: Expense, fresh = false) => `<div class="row ${fresh ? "new" : ""}" data-id="${e.id}">
  <div class="what"><b>${esc(e.merchant)}</b><small class="${e.flag ? "flag" : ""}">${e.flag ? esc(e.flag) : `${view === "mine" ? "" : `${esc(e.person)}, `}${esc(e.category)}, ${ago(e.submitted_at)}`}</small></div>
  <div class="amount num">${money(e.cents)}</div>
  <div class="side">${e.actions?.length ? e.actions.map((a) => `<button class="act ${a}" data-act="${a}">${VERB[a]}</button>`).join("") : `<span class="chip ${e.status}">${STATUS[e.status]}</span>`}</div></div>`;

let turn = 0;
async function show() {
  const mine = ++turn, main = app.querySelector("main")!;
  let html = "";
  try {
    if (["queue", "mine", "all"].includes(view)) {
      const rows = await api<Expense[]>(`/api/expenses?view=${view}&q=${encodeURIComponent(query)}`);
      html = rows.map((e) => row(e)).join("")
        || `<p class="empty">${query ? "Nothing matches." : view === "queue" ? "Nothing waits for your signature." : "No expenses yet."}</p>`;
    } else if (view === "people") {
      const { roles, people } = await api("/api/people");
      html = people.map(
        (p: any) => `<div class="row"><div class="what"><b>${esc(p.name)}</b><small>${esc(p.title)}, ${esc(p.department)}</small></div><span></span><select data-person="${p.id}" aria-label="Role of ${esc(p.name)}" ${p.id === me!.id ? "disabled" : ""}>${roles.map((r: string) => `<option ${r === p.role ? "selected" : ""}>${r}`).join("")}</select></div>`
      ).join("");
    } else if (view === "audit") {
      const rows = await api("/api/audit");
      html = rows.map(
        (a: any) => `<div class="row"><div class="what"><b>${esc(a.person)}: ${esc(a.action)}${a.target ? ` #${esc(a.target)}` : ""}</b><small>${esc(a.detail || ago(a.at))}</small></div><span></span><div class="side"><span class="chip ${a.allowed ? "approved" : "rejected"}">${a.allowed ? "Allowed" : "Refused"}</span></div></div>`
      ).join("");
    } else {
      const s = await api("/api/summary");
      const top = Math.max(...s.months.map((m: any) => m.cents));
      const most = s.departments[0].cents;
      html = `<div class="bars"><h2>Spending by month, from ${s.total.toLocaleString()} expenses</h2><div class="month">${s.months.map((m: any) => `<i style="height:${(m.cents / top) * 100}%" title="${m.month}: ${money(m.cents)}"></i>`).join("")}</div><h2>By department, last 12 months</h2>${s.departments.map((d: any) => `<div class="dept"><span>${esc(d.department)}</span><i style="width:${(d.cents / most) * 100}%"></i><span class="num">${money(d.cents).replace(/\.\d+$/, "")}</span></div>`).join("")}</div>`;
    }
  } catch (e) { html = `<p class="empty">${esc((e as Error).message)}</p>`; }
  if (mine === turn) main.innerHTML = html;
}

async function onExpense(e: Expense) {
  if (!["queue", "mine", "all"].includes(view) || (view === "mine" && e.person_id !== me!.id)) return;
  const main = app.querySelector("main")!;
  const now = await api<Expense>(`/api/expenses/${e.id}`);
  const old = main.querySelector(`[data-id="${e.id}"]`);
  if (view === "queue" && !now.actions.length) { old?.remove(); return; }
  main.querySelector(".empty")?.remove();
  if (old) old.outerHTML = row(now, true);
  else if (!query) { main.insertAdjacentHTML("afterbegin", row(now, true)); main.scrollTop = 0; }
}

app.addEventListener("click", async (e) => {
  const b = (e.target as Element).closest<HTMLButtonElement>("[data-act]");
  if (!b) return;
  b.disabled = true;
  try {
    await api(`/api/expenses/${b.closest<HTMLElement>("[data-id]")!.dataset.id}/${b.dataset.act}`, {});
  } catch (err) { toast((err as Error).message); b.disabled = false; }
});
app.addEventListener("change", async (e) => {
  const s = e.target as HTMLSelectElement;
  if (s.dataset.person) try {
    await api(`/api/people/${s.dataset.person}/role`, { role: s.value });
  } catch (err) { toast((err as Error).message); void show(); }
});

void start();
