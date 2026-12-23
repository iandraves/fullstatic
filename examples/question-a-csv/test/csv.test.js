import assert from "node:assert/strict";
import { test } from "node:test";
import { columnNames, FileError, parse, readCSV, tableName } from "../lib/csv.js";

const read = (text) => readCSV(new TextEncoder().encode(text));
const types = (text) => read(text).columns.map((c) => c.type);

test("quotes, separators and line ends inside cells", () => {
  assert.deepEqual(parse('a,b\r\n"x, y","say ""hi"""\r\n"two\nlines",\n\nlast,1', ","), [
    ["a", "b"],
    ["x, y", 'say "hi"'],
    ["two\nlines", ""],
    ["last", "1"],
  ]);
  assert.throws(() => read('a,b\n1,2\n3,"open\n5,6\n'), /line 3 is never closed/);
});

test("the separator is found", () => {
  assert.equal(read("a;b\n1,5;2\n2,5;3\n").separator, ";");
  assert.equal(read("a\tb\n1, one\t2\n").separator, "\t");
  assert.equal(read("sep=|\na|b\n1|2\n").separator, "|");
  assert.equal(read("only\n1\n2\n").separator, ",");
  assert.equal(read('name,text\nx,"a;b;c"\ny,"d;e;f"\n').separator, ",");
});

test("numbers are numbers only when nothing is lost", () => {
  assert.deepEqual(types("i,n,zip,phone,big,date\n1,1.50,01234,+4930,12345678901234567890,2025-01-31\n-2,3,10115,+4940,1,2025-02-01T10:00\n"),
    ["integer", "number", "text", "text", "text", "date"]);
  const { rows, notes } = read("price,seen\n1.5,NA\n,4\n");
  assert.deepEqual(rows, [[1.5, null], [null, 4]]);
  assert.match(notes.join(), /seen: “NA” was read as null/);
  assert.deepEqual(read("name\nNA\nBob\n").rows, [["NA"], ["Bob"]], "in a column of text, NA is text");
});

test("1,234.50 and 1.234,50 are read, and it is said how", () => {
  assert.deepEqual(read('n\n"1,234.50"\n7\n').rows, [[1234.5], [7]]);
  const german = read("n;m\n1.234,50;1,234\n7;2,5\n");
  assert.deepEqual(german.rows, [[1234.5, 1.234], [7, 2.5]]);
  assert.match(german.notes.join(), /n: “1\.234,50” was read as 1234\.5\./);
  assert.deepEqual(types("n\tm\n1,234\tx\n"), ["text", "text"], "it could be either, so it stays as it is");
});

test("uneven rows lose nothing", () => {
  const { columns, rows, notes } = read("a,b\n1\n1,2,3\n,,\n1,2,\n");
  assert.deepEqual(columns.map((c) => c.name), ["a", "b", "column_3"]);
  assert.deepEqual(rows, [[1, null, null], [1, 2, 3], [1, 2, null]]);
  assert.equal(notes.length, 3);
  assert.deepEqual(read("a,b,\n1,2,\n").columns.map((c) => c.name), ["a", "b"], "a separator at the end of every line is not a column");
});

test("names can be written in SQL as they are", () => {
  assert.deepEqual(columnNames(["Unit price (€)", "Größe", "", "unit-price", "UNIT PRICE", "2024", "_id"]),
    ["Unit_price", "Größe", "column_3", "unit_price_2", "UNIT_PRICE_3", "_2024", "_id"]);
  assert.equal(tableName("Bank export 2025.csv"), "Bank_export_2025");
  assert.equal(tableName("order.csv"), "file_order");
  assert.equal(tableName("app_queries.csv"), "file_app_queries");
  assert.equal(tableName("_migrations.csv"), "file__migrations");
  assert.equal(tableName("….csv"), "file");
});

test("encodings, and files that are not CSV", () => {
  const latin = readCSV(Uint8Array.from([110, 10, 0x43, 0x61, 0x66, 0xe9, 10]));
  assert.deepEqual(latin.rows, [["Café"]]);
  assert.match(latin.notes.join(), /Windows-1252/);
  assert.deepEqual(readCSV(new Uint8Array([0xff, 0xfe, ...new Uint8Array(new Uint16Array([..."a,b\n1,é"].map((c) => c.charCodeAt(0))).buffer)])).rows, [[1, "é"]]);
  assert.deepEqual(read("\ufeffid,x\n1,2\n").columns[0].name, "id");
  assert.throws(() => readCSV(Uint8Array.from([0x50, 0x4b, 3, 4])), FileError);
  assert.throws(() => readCSV(Uint8Array.from([1, 0, 2, 0])), /not a text file/);
  assert.throws(() => read(" \n"), /empty/);
});
