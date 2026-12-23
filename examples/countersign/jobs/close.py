"""Month-end close: read a month of expenses, look for trouble, write the report.

A normal Python program. It reads /data/close/expenses.csv, prints its progress,
and leaves a report and its findings in /data/reports.
"""
import collections, csv, html, json, math, os, statistics, sys

month = sys.argv[1]
out = "/data/reports"
os.makedirs(out, exist_ok=True)


def say(text):
    print(text, flush=True)


rows = list(csv.DictReader(open("/data/close/expenses.csv")))
for r in rows:
    r["cents"] = int(r["cents"])
    r["at"] = int(r["submitted_at"])
say(f"Read {len(rows):,} expenses for {month}")

findings = []

# The same person, merchant and amount within two days is probably one receipt sent twice.
seen = {}
for r in sorted(rows, key=lambda r: r["at"]):
    key = (r["person"], r["merchant"], r["cents"])
    if key in seen and r["at"] - seen[key]["at"] < 2 * 86_400_000:
        findings.append((r["id"], f"Possible duplicate of #{seen[key]['id']}"))
    seen[key] = r
say(f"Checked for duplicates: {len(findings)} found")

# Amounts far outside what this kind of purchase usually costs.
by_category = collections.defaultdict(list)
for r in rows:
    by_category[r["category"]].append(math.log(r["cents"]))
usual = {c: (statistics.fmean(v), statistics.pstdev(v) or 1) for c, v in by_category.items() if len(v) > 20}
unusual = 0
for r in rows:
    if r["category"] in usual:
        mean, spread = usual[r["category"]]
        if (math.log(r["cents"]) - mean) / spread > 2.4:
            unusual += 1
            findings.append((r["id"], f"Unusually large for {r['category']}"))
say(f"Checked amounts against their category: {unusual} unusual")

# Benford's law: in honest books about 30% of amounts start with a 1 and under 5% with a 9.
digits = collections.Counter(int(str(r["cents"])[0]) for r in rows)
expected = {d: math.log10(1 + 1 / d) for d in range(1, 10)}
mad = sum(abs(digits[d] / max(len(rows), 1) - expected[d]) for d in expected) / 9
say(f"First-digit test: mean deviation {mad:.3f}, {'close to' if mad < 0.02 else 'some way from'} what Benford's law predicts")

totals = collections.Counter()
for r in rows:
    if r["status"] != "rejected":
        totals[r["department"]] += r["cents"]
grand = sum(totals.values())


def money(cents):
    return f"${cents / 100:,.2f}"


names = {r["id"]: r for r in rows}
table = "".join(f"<tr><td>{html.escape(d)}<td>{money(c)}<td>{c / grand:.0%}" for d, c in totals.most_common())
issues = "".join(
    f"<tr><td>#{i}<td>{html.escape(names[i]['person'])}<td>{html.escape(names[i]['merchant'])}<td>{money(names[i]['cents'])}<td>{html.escape(why)}" for i, why in findings
)
with open(f"{out}/{month}.html", "w") as f:
    f.write(f"""<!doctype html><meta charset="utf-8"><title>Close {month}</title>
<style>body{{font:15px/1.5 system-ui;margin:40px auto;max-width:820px;padding:0 20px;color:#14213d;background:#fff}}h1{{font-size:28px;letter-spacing:-.02em;margin:0}}h2{{font-size:16px;margin:32px 0 8px}}
table{{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}}td{{border-top:1px solid #d9dee5;padding:6px 12px 6px 0}}p{{color:#56617a}}</style>
<h1>Month-end close, {month}</h1><p>{len(rows):,} expenses, {money(grand)} in total. Written by Python {sys.version.split()[0]} on {os.uname().sysname} {os.uname().release}.</p>
<h2>Spending by department</h2><table>{table}</table><h2>{len(findings)} to look at</h2><table>{issues}</table>""")
json.dump([{"id": int(i), "flag": why} for i, why in findings], open(f"{out}/{month}.json", "w"))
say(f"Total {money(grand)}. Report written")
