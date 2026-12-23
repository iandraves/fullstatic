// The SQL on the page: its colours, and the query that shows what is in a column.

const WORDS = new Set(
  `all and as asc between by case cast collate cross current_date current_time current_timestamp desc distinct else end escape
  except exists filter following from full glob group having in inner intersect is isnull join left like limit materialized
  natural not notnull null nulls offset on or order outer over partition preceding range recursive regexp right rows select
  then unbounded union using values when where window with`.split(/\s+/),
);
const TOKEN = /(?<comment>--[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|(?<string>'(?:[^']|'')*(?:'|$))|(?<name>"(?:[^"]|"")*(?:"|$)|`[^`]*(?:`|$)|\[[^\]]*(?:\]|$))|(?<number>(?<![\p{L}\p{N}_.])\d+(?:\.\d+)?(?:e[+-]?\d+)?)|(?<word>[\p{L}_][\p{L}\p{M}\p{N}_$]*)/giu;

/** The text in pieces of one colour: [kind, text]. The kind is "" where there is none. */
export function pieces(text) {
  const found = [];
  let from = 0;
  for (const m of text.matchAll(TOKEN)) {
    const { comment, string, number, word } = m.groups;
    const end = m.index + m[0].length;
    const kind = comment ? "comment" : string ? "string" : number ? "number"
      : word && /^\s*\(/.test(text.slice(end, end + 20)) && !/^(in|as|and|or|on|over|values|from|join|filter|exists|not|when|then|by|select|where)$/i.test(word) ? "call"
      : word && WORDS.has(word.toLowerCase()) ? "word" : "";
    if (!kind) continue;
    if (m.index > from) found.push(["", text.slice(from, m.index)]);
    found.push([kind, m[0]]);
    from = end;
  }
  if (from < text.length) found.push(["", text.slice(from)]);
  return found;
}

/** A query that shows how the values of a column are spread: { title, sql, chart }. */
export function look(table, column) {
  const name = column.quoted ? `"${column.name}"` : column.name;
  const { step, unit } = column.shape ?? {};
  const rows = column.name.toLowerCase() === "rows" ? "count" : "rows";
  const query = (value, as, order) => `select ${value}${as ? ` as ${as}` : ""},\n       count(*) as ${rows}\nfrom ${table}\nwhere ${name} is not null\ngroup by 1\norder by ${order}`;
  if (unit) {
    const as = unit === column.name.toLowerCase() ? name : unit;
    return {
      title: `Rows by ${unit}`,
      sql: query(unit === "day" ? `date(${name})` : `strftime('${unit === "month" ? "%Y-%m" : "%Y"}', ${name})`, as, "1"),
      chart: { kind: "line", x: as.replaceAll('"', ""), y: rows },
    };
  }
  const title = `Rows by ${column.name}`, chart = { kind: "bars", x: column.name, y: rows };
  if (!step) return { title, sql: `${query(name, "", "2 desc, 1")}\nlimit 20`, chart };
  const digits = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
  const from = step === 1 && column.type === "integer" ? name : digits ? `round(floor(${name} / ${step}) * ${step}, ${digits})` : `floor(${name} / ${step === 1 ? "1" : `${step}.0`})${step === 1 ? "" : ` * ${step}`}`;
  return { title, sql: query(from, from === name ? "" : name, "1"), chart };
}
