// Reads a CSV file: its encoding, its separator, its rows, and the type of every column.
// Whatever is not kept exactly as it stands in the file is listed in `notes`.

const SEPARATORS = [",", ";", "\t", "|"];
export const SEPARATOR_NAMES = { ",": "comma", ";": "semicolon", "\t": "tab", "|": "bar" };
const MAX_COLUMNS = 2000; // SQLite's limit

/** An error that is meant to be read by the person who dropped the file. */
export class FileError extends Error {}

/** @param {Uint8Array} bytes */
export function readCSV(bytes) {
  const notes = [];
  let text = decode(bytes, notes);
  if (!text.trim()) throw new FileError("This file is empty.");

  // Excel's own way to name the separator.
  const hint = /^sep=(.)\r?\n/i.exec(text);
  if (hint) text = text.slice(hint[0].length);
  const separator = hint?.[1] ?? findSeparator(text);

  let records = parse(text, separator);
  const header = records.shift();
  if (!header) throw new FileError("This file is empty.");

  // Spreadsheets leave separators behind: rows of nothing, and empty cells at the end of a line.
  const blank = (cell) => !cell?.trim();
  const found = records.length;
  records = records.filter((r) => !r.every(blank));
  const count = (n) => (n === 1 ? "1 row" : `${n} rows`);
  if (records.length < found) notes.push(`${count(found - records.length)} without any value left out.`);
  while (header.length > 1 && blank(header.at(-1)) && records.every((r) => blank(r[header.length - 1]))) header.pop();
  for (const r of records) while (r.length > header.length && blank(r.at(-1))) r.pop();

  // A row may still be longer or shorter than the header. Nothing is dropped: the table gets as wide as the widest row.
  let width = header.length;
  for (const r of records) if (r.length > width) width = r.length;
  if (width > MAX_COLUMNS) throw new FileError(`This file has ${width} columns. The most that fit in a table are ${MAX_COLUMNS}.`);
  const longer = records.filter((r) => r.length > header.length).length;
  const shorter = records.filter((r) => r.length < header.length).length;
  if (longer) notes.push(`${count(longer)} longer than the header, so columns were added.`);
  if (shorter) notes.push(`${count(shorter)} shorter than the header. The missing cells are null.`);

  const labels = Array.from({ length: width }, (_, i) => (header[i] ?? "").trim());
  const names = columnNames(labels);
  const columns = labels.map((label, i) => {
    const { type, convert, note } = columnType(records, i, separator);
    if (note) notes.push(`${names[i]}: ${note}`);
    for (const r of records) r[i] = convert(r[i]);
    return { name: names[i], label: label || names[i], type, quoted: RESERVED.has(names[i].toLowerCase()) };
  });
  return { separator, columns, rows: records, notes };
}

// --- Text

function decode(bytes, notes) {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3)
    throw new FileError("This is a spreadsheet or a zip archive, not a CSV file. Save it as CSV first.");
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  if (bytes.subarray(0, 4096).includes(0)) throw new FileError("This is not a text file.");
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    notes.push("The file is not UTF-8. It was read as Windows-1252.");
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** The separator that splits the first rows most evenly. */
function findSeparator(text) {
  let best = ",", bestScore = 0;
  for (const separator of SEPARATORS) {
    const sample = parse(text, separator, 50);
    const width = sample[0]?.length ?? 1;
    if (width < 2) continue;
    const even = sample.filter((r) => r.length === width).length / sample.length;
    const score = even + Math.min(width, 100) / 1000; // evenness first, then the number of columns
    if (score > bestScore) [best, bestScore] = [separator, score];
  }
  return best;
}

/** Splits text into rows of strings, as in RFC 4180. Blank lines are skipped. With `limit`, only the first rows. */
export function parse(text, separator, limit = Infinity) {
  const rows = [], end = text.length, sep = separator.charCodeAt(0), LF = 10, CR = 13, QUOTE = 34;
  let row = [], at = 0;
  while (at <= end && rows.length < limit) {
    let value;
    if (text.charCodeAt(at) === QUOTE) {
      const start = at;
      let from = at + 1;
      value = "";
      for (;;) {
        const quote = text.indexOf('"', from);
        if (quote < 0) {
          if (limit < Infinity) return rows; // only guessing the separator
          const line = text.slice(0, start).split(/\r\n|\r|\n/).length;
          throw new FileError(`The quote that opens in line ${line} is never closed.`);
        }
        value += text.slice(from, quote);
        from = quote + 1;
        if (text.charCodeAt(from) !== QUOTE) break;
        value += '"';
        from++;
      }
      at = from;
    }
    // The rest of the cell, up to the separator or the end of the line.
    let stop = at;
    while (stop < end) {
      const c = text.charCodeAt(stop);
      if (c === sep || c === LF || c === CR) break;
      stop++;
    }
    const plain = text.slice(at, stop);
    row.push(value === undefined ? plain : value + plain);
    if (stop < end && text.charCodeAt(stop) === sep) {
      at = stop + 1;
      continue;
    }
    if (row.length > 1 || row[0] !== "") rows.push(row);
    row = [];
    if (stop >= end) break;
    at = text.charCodeAt(stop) === CR && text.charCodeAt(stop + 1) === LF ? stop + 2 : stop + 1;
  }
  return rows;
}

// --- Types

const INTEGER = /^-?(0|[1-9]\d*)$/;
const DECIMAL = /^-?(0|[1-9]\d*)?\.\d+([eE][+-]?\d+)?$|^-?[1-9]\d*[eE][+-]\d+$/;
const POINT = /^-?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/; // 1,234.50
const COMMA = /^-?(\d{1,3}(\.\d{3})+|\d+)(,\d+)?$/; // 1.234,50
const MISSING = /^(na|n\/a|nan|null|none|-|–|—)$/i;
const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

/**
 * A column is numeric only if every cell is a number that survives the trip: 007 and +49 stay text, and so do whole
 * numbers with more digits than a computer keeps exactly.
 */
function columnType(rows, i, separator) {
  let filled = 0, missing, integers = true, numbers = true, dates = true, point = true, comma = true, grouped;
  for (const r of rows) {
    const cell = r[i]?.trim();
    if (!cell) continue;
    if (MISSING.test(cell)) {
      missing ??= cell;
      continue;
    }
    filled++;
    const whole = INTEGER.test(cell);
    if (whole ? !Number.isSafeInteger(Number(cell)) : !DECIMAL.test(cell)) numbers = false;
    if (!whole) integers = false;
    if (dates && !DATE.test(cell)) dates = false;
    if (/^-?0\d/.test(cell)) point = comma = false;
    if (point && !POINT.test(cell)) point = false;
    if (comma && !COMMA.test(cell)) comma = false;
    if (cell.includes(",")) {
      grouped ??= cell;
      if (cell.length > 15 && cell.replace(/\D/g, "").length > 15) point = comma = false;
    }
    if (!numbers && !dates && !point && !comma) break;
  }

  const empty = (cell) => !cell || !cell.trim();
  const asText = (cell) => (empty(cell) ? null : cell);
  if (!filled) return { type: "text", convert: asText };

  const numeric = (type, clean, notes) => ({
    type,
    convert: (cell) => (empty(cell) || MISSING.test(cell.trim()) ? null : Number(clean(cell.trim()))),
    note: [...notes, ...(missing ? [`“${missing}” was read as null.`] : [])].join(" "),
  });
  if (numbers) return numeric(integers ? "integer" : "number", (c) => c, []);
  if (dates && !missing) return { type: "date", convert: (cell) => (empty(cell) ? null : cell.trim()) };

  // 1,234 is a thousand in one country and a little more than one in another. Convert it only when it is clear.
  if (grouped && point && comma) [point, comma] = [separator === ",", separator === ";"];
  if (grouped && (point || comma)) {
    const clean = point ? (c) => c.replaceAll(",", "") : (c) => c.replaceAll(".", "").replace(",", ".");
    return numeric("number", clean, [`“${grouped}” was read as ${Number(clean(grouped))}.`]);
  }
  return { type: "text", convert: asText };
}

// --- Names

/** Words that SQLite does not take as a name without quotes. Every column says whether its name is one. */
export const RESERVED = new Set(
  `add all alter and as autoincrement between case cast check collate commit constraint create current_date current_time
  current_timestamp default deferrable delete distinct drop else escape except exists foreign from group having in index
  insert intersect into is isnull join limit not nothing notnull null on or order primary raise references returning
  select set table then to transaction union unique update using values when where true false`.split(/\s+/),
);

/** "Unit price (€)" becomes Unit_price: a name that can be written in SQL as it is. */
function identifier(text) {
  const OTHER = "[^\\p{L}\\p{M}\\p{N}_]+";
  const name = text.normalize("NFC")
    .replace(new RegExp(`^${OTHER}|${OTHER}$`, "gu"), "")
    .replace(new RegExp(OTHER, "gu"), "_");
  return /^\p{N}/u.test(name) ? `_${name}` : name;
}

export function columnNames(labels) {
  const taken = new Set();
  return labels.map((label, i) => {
    const base = identifier(label) || `column_${i + 1}`;
    let name = base;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base}_${n}`;
    taken.add(name.toLowerCase());
    return name;
  });
}

/** "Bank export 2025.csv" becomes Bank_export_2025. */
export function tableName(file) {
  const name = identifier(file.replace(/\.(csv|tsv|tab|txt)$/i, "")) || "file";
  return RESERVED.has(name.toLowerCase()) || /^(app_|sqlite_|pragma_|_migrations$)/i.test(name) ? `file_${name}` : name;
}
