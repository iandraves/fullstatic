import { files, publish, sh, sql, subscribe } from "fullstatic/server";
import { AuthError, createAuth, type User } from "fullstatic/auth";

type Permission = "expenses:create" | "expenses:approve" | "expenses:countersign" | "expenses:pay" | "expenses:read-all" | "books:close" | "people:manage" | "audit:read";

const auth = createAuth<Permission>({
  roles: {
    admin: ["people:manage", "audit:read", "expenses:read-all"],
    finance: ["expenses:create", "expenses:countersign", "expenses:pay", "expenses:read-all", "books:close"],
    manager: ["expenses:create", "expenses:approve"],
    employee: ["expenses:create"],
  },
  onLog: (entry) => publish("audit", entry),
});

/** Above this, a manager's approval needs finance to countersign. */
const LIMIT = 100_000;

// The four people of the demo. Their password is "countersign", hashed ahead of time to keep the first visit quick.
if (!sql.value`select count(*) from users`) {
  const password = "pbkdf2$210000$f8d9b1f8f2305f23f9ebf483ea71fde5$3b7b44574ffcd8f405ad36100c89321bd094069462a33e3edd83a84df141f87b";
  const people = [
    [1, "maya", "employee"],
    [2, "theo", "manager"],
    [3, "priya", "finance"],
    [4, "sam", "admin"],
  ] as const;
  for (const [id, email, role] of people) {
    sql`insert into users (id, email, name, role, password) select id, ${`${email}@example.com`}, name, ${role}, ${password} from people where id = ${id}`;
  }
}

interface Expense {
  id: number;
  person_id: number;
  person: string;
  department: string;
  merchant: string;
  category: string;
  cents: number;
  note: string;
  status: string;
  flag: string | null;
  submitted_at: number
}

const SELECT = sql.raw("select e.*, p.name as person, p.department from expenses e join people p on p.id = e.person_id");
const departmentOf = (user: User): string => sql.value`select department from people where id = ${user.id}`;
const expense = (id: number) => sql.one<Expense>`${SELECT} where e.id = ${id}`;

/** What a user may see: everything, their department's, or their own. */
function visible(user: User, e: Expense): boolean {
  if (auth.can(user, "expenses:read-all") || e.person_id === user.id) return true;
  return auth.can(user, "expenses:approve") && e.department === departmentOf(user);
}

/** What this user may do to this expense right now. The buttons come from this, and so do the checks. */
function actions(user: User, e: Expense): string[] {
  const own = e.person_id === user.id;
  if (e.status === "submitted" && auth.can(user, "expenses:approve") && !own && e.department === departmentOf(user))
    return ["approve", "reject"];
  if (e.status === "countersign" && auth.can(user, "expenses:countersign") && !own) return ["countersign", "reject"];
  if (e.status === "approved" && auth.can(user, "expenses:pay") && !own) return ["pay"];
  return [];
}

const NEXT: Record<string, (e: Expense) => string> = {
  approve: (e) => (
    e.cents > LIMIT ? "countersign" : "approved"
  ), countersign: () => "approved", pay: () => "paid", reject: () => "rejected",
};
const PERMISSION: Record<string, Permission> = {
  approve: "expenses:approve",
  reject: "expenses:approve",
  countersign: "expenses:countersign",
  pay: "expenses:pay",
};

function act(user: User, id: number, action: string): Expense {
  const e = expense(id);
  if (!e) throw new AuthError(400, `There is no expense #${id}.`);
  if (!Object.hasOwn(NEXT, action)) throw new AuthError(400, `There is no action "${action}".`);
  const name = `expenses:${action}`;
  if (!actions(user, e).includes(action)) {
    if (e.person_id === user.id) auth.deny(user, name, id, "You cannot sign your own expense.");
    if (!auth.can(user, PERMISSION[action]!)) auth.deny(user, name, id);
    if (action === "approve" && e.department !== departmentOf(user))
      auth.deny(user, name, id, `Only ${e.department} managers can approve this.`);
    throw new AuthError(
      409,
      `This expense is ${e.status}, so it cannot be ${action === "pay" ? "paid" : `${action}ed`.replace("ee", "e")} now.`
    );
  }
  sql.tx(() => {
    sql`update expenses set status = ${NEXT[action]!(e)} where id = ${id}`;
    sql`insert into signatures (expense_id, person_id, action, at) values (${id}, ${user.id}, ${action}, ${Date.now()})`;
    auth.log(user, name, id);
  });
  const now = expense(id)!;
  publish("expense", now);
  return now;
}

function list(user: User, q: URLSearchParams) {
  const view = q.get("view") ?? "mine";
  const before = Number(q.get("before")) || Number.MAX_SAFE_INTEGER;
  const find = `%${q.get("q") ?? ""}%`;
  let rows: Expense[];
  if (view === "queue") {
    // Whatever waits for this user's signature.
    if (auth.can(user, "expenses:approve"))
      rows = sql<Expense>`${SELECT} where e.status = 'submitted' and p.department = ${departmentOf(user)} and e.person_id != ${user.id} and e.submitted_at < ${before} and (e.merchant like ${find} or p.name like ${find}) order by e.submitted_at desc limit 50`;
    else if (
      auth.can(user, "expenses:pay")
    ) rows = sql<Expense>`${SELECT} where e.status in ('countersign', 'approved') and e.submitted_at < ${before} and (e.merchant like ${find} or p.name like ${find}) order by e.status = 'approved', e.submitted_at desc limit 50`;
    else rows = [];
  } else if (view === "all") {
    if (!auth.can(user, "expenses:read-all")) auth.deny(user, "expenses:read-all");
    rows = sql<Expense>`${SELECT} where e.submitted_at < ${before} and (e.merchant like ${find} or p.name like ${find}) order by e.submitted_at desc limit 50`;
  } else rows = sql<Expense>`${SELECT} where e.person_id = ${user.id} and e.submitted_at < ${before} and (e.merchant like ${find} or p.name like ${find}) order by e.submitted_at desc limit 50`;
  return rows.map((e) => ({ ...e, actions: actions(user, e) }));
}

async function close(user: User): Promise<Response> {
  const month = new Date().toISOString().slice(0, 7), since = Date.now() - 30 * 864e5;
  const rows = sql`select e.id, p.name person, p.department, e.merchant, e.category, e.cents, e.status, e.submitted_at from expenses e join people p on p.id = e.person_id where e.submitted_at > ${since}`;
  const columns = Object.keys(rows[0]);
  files.write(
    "close/expenses.csv",
    [columns.join(","), ...rows.map((r) => columns.map((c) => JSON.stringify(r[c]).replaceAll('\\"', '""')).join(","))].join("\n")
  );
  auth.log(user, "books:close", month);
  const enc = new TextEncoder();
  return new Response(new ReadableStream({
    async start(c) {
      try {
        for await (const line of sh`python3 /srv/close.py ${month}`.lines()) c.enqueue(enc.encode(`${line}\n`));
        const found = files.json<{ id: number; flag: string }[]>(`reports/${month}.json`);
        sql.tx(() => { for (const f of found) sql`update expenses set flag = ${f.flag} where id = ${f.id}`; });
        publish("books", { month, found: found.length });
      } catch (e) { c.enqueue(enc.encode(`${(e as Error).message}\n`)); }
      c.close();
    },
  }), { headers: { "content-type": "text/plain; charset=utf-8" } });
}

const routes: [method: string, path: RegExp, handler: (r: {
  request: Request;
  url: URL;
  id: string;
  action: string
}) => Response | Promise<Response>][] = [
  ["GET", /^\/api\/me$/, async ({ request }) => {
    const user = await auth.user(request);
    return Response.json(
      user && {
        ...user,
        ...sql.one`select title, department from people where id = ${user.id}`,
        can: (
          [
            "expenses:create", "expenses:approve", "expenses:pay", "expenses:read-all", "books:close",
            "people:manage", "audit:read",
          ] as const
        ).filter((p) => auth.can(user, p)),
      }
    );
  }],
  ["POST", /^\/api\/session$/, async ({ request }) => {
    const { email, password } = await request.json(), { user, cookie } = await auth.signIn(email, password);
    return Response.json(user, { headers: { "set-cookie": cookie } });
  }],
  [
    "DELETE",
    /^\/api\/session$/,
    async ({ request }) => Response.json({}, { headers: { "set-cookie": await auth.signOut(request) } }),
  ],

  ["GET", /^\/api\/expenses$/, async ({ request, url }) => Response.json(list(await auth.require(request), url.searchParams))],
  ["POST", /^\/api\/expenses$/, async ({ request }) => {
    const user = await auth.require(request, "expenses:create");
    const b = await request.json();
    const cents = Math.round(Number(b.amount) * 100);
    if (!(cents > 0 && cents < 1e9)) throw new AuthError(400, "Enter an amount above zero.");
    if (!b.merchant?.trim()) throw new AuthError(400, "Say where you spent it.");
    const { id } = sql.one`insert into expenses (person_id, merchant, category, cents, note, status, submitted_at) values (${user.id}, ${b.merchant.trim()}, ${b.category || "Travel"}, ${cents}, ${b.note ?? ""}, 'submitted', ${Date.now()}) returning id`!;
    auth.log(user, "expenses:create", id);
    const e = expense(id)!;
    publish("expense", e);
    return Response.json(e, { status: 201 });
  }],
  ["GET", /^\/api\/expenses\/(?<id>\d+)$/, async ({ request, id }) => {
    const user = await auth.require(request), e = expense(Number(id));
    if (!e || !visible(user, e)) auth.deny(user, "expenses:read", id, "You cannot see this expense.");
    return Response.json(
      {
        ...e,
        actions: actions(user, e),
        needs: e.cents > LIMIT ? ["approve", "countersign"] : ["approve"],
        signatures: sql`select s.action, s.at, p.name from signatures s join people p on p.id = s.person_id where s.expense_id = ${id} order by s.at`,
      }
    );
  }],
  [
    "POST",
    /^\/api\/expenses\/(?<id>\d+)\/(?<action>\w+)$/,
    async ({ request, id, action }) => Response.json(act(await auth.require(request), Number(id), action)),
  ],

  ["GET", /^\/api\/summary$/, async ({ request }) => {
    await auth.require(request, "expenses:read-all");
    const since = Date.now() - 365 * 864e5;
    return Response.json({
      months: sql`select strftime('%Y-%m', submitted_at / 1000, 'unixepoch') as month, sum(cents) as cents from expenses where status != 'rejected' and submitted_at > ${since} group by 1 order by 1`,
      departments: sql`select p.department, sum(e.cents) as cents, count(*) as n from expenses e join people p on p.id = e.person_id where e.status != 'rejected' and e.submitted_at > ${since} group by 1 order by 2 desc`,
      waiting: sql`select status, count(*) as n, sum(cents) as cents from expenses where status in ('submitted', 'countersign', 'approved') group by 1`,
      total: sql.value`select count(*) from expenses`,
    });
  }],
  ["POST", /^\/api\/close$/, async ({ request }) => close(await auth.require(request, "books:close"))],
  ["GET", /^\/reports\/(?<id>[\d-]+)$/, async ({ request, id }) => {
    await auth.require(request, "books:close", id);
    return files.exists(`reports/${id}.html`)
      ? new Response(files.text(`reports/${id}.html`), { headers: { "content-type": "text/html; charset=utf-8" } })
      : new Response("No report yet", { status: 404 });
  }],

  ["GET", /^\/api\/people$/, async ({ request }) => {
    await auth.require(request, "people:manage");
    return Response.json(
      {
        roles: auth.roles,
        people: sql`select u.id, u.name, u.email, u.role, p.title, p.department from users u join people p on p.id = u.id order by u.id`,
      }
    );
  }],
  ["POST", /^\/api\/people\/(?<id>\d+)\/role$/, async ({ request, id }) => {
    const user = await auth.require(request, "people:manage", id), { role } = await request.json();
    if (Number(id) === user.id) auth.deny(user, "people:manage", id, "You cannot change your own role.");
    auth.setRole(Number(id), role);
    auth.log(user, "people:manage", id, true, `role → ${role}`);
    publish("role", { id: Number(id), role });
    return Response.json({ id: Number(id), role });
  }],
  ["GET", /^\/api\/audit$/, async ({ request }) => {
    await auth.require(request, "audit:read");
    return Response.json(
      sql`select a.*, coalesce(p.name, 'Someone') as person from audit a left join people p on p.id = a.user_id order by a.id desc limit 100`
    );
  }],

  ["GET", /^\/api\/events$/, async ({ request }) => {
    const user = await auth.require(request), id = user.id;
    // The filter runs for every event, so a changed role changes what a stream carries at once.
    return subscribe(["expense", "role", "books", "audit"], {
      filter: (topic, data) => {
        const now = sql.one<User>`select id, email, name, role from users where id = ${id}`!;
        return topic === "expense"
          ? visible(now, data)
          : topic === "role"
          ? data.id === id || auth.can(now, "people:manage")
          : auth.can(now, topic === "audit" ? "audit:read" : "books:close");
      },
    });
  }],
];

export default {
  fetch: auth.guard(async (request) => {
    const url = new URL(request.url);
    for (const [method, path, handler] of routes) {
      const m = method === request.method && path.exec(url.pathname);
      if (m) return handler({ request, url, id: m.groups?.id ?? "", action: m.groups?.action ?? "" });
    }
    return Response.json({ error: "Not found" }, { status: 404 });
  }),
};
