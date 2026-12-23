import assert from "node:assert/strict";
import { test } from "node:test";
import { shape } from "../lib/shape.js";
import { pieces } from "../public/sql.js";

test("the coloured query is the query, letter by letter", () => {
  const colours = (text) => {
    assert.equal(pieces(text).map((p) => p[1]).join(""), text);
    return pieces(text).filter((p) => p[0]).map((p) => p.join(" "));
  };
  assert.deepEqual(colours("select sum(a1) from t -- done"), ["word select", "call sum", "word from", "comment -- done"]);
  assert.deepEqual(colours("SELECT 'it''s', \"from\", 1.5 where x in (2)"), ["word SELECT", "string 'it''s'", "number 1.5", "word where", "word in", "number 2"]);
  assert.deepEqual(colours("select 'open /* not a comment"), ["word select", "string 'open /* not a comment"]);
  assert.deepEqual(colours("/* open\nselect"), ["comment /* open\nselect"]);
  assert.deepEqual(colours("käse_1\n\n"), []);
});

test("the picture of a column", () => {
  assert.deepEqual(shape("integer", [1, 2, 2, 5, null]), { bars: [0.5, 1, 0, 0, 0.5], step: 1 });
  assert.equal(shape("number", [0.1, 940]).step, 100);
  assert.equal(shape("number", [-0.55, 0.9]).step, 0.2);
  assert.equal(shape("date", ["2025-01-01", "2025-12-30T10:00"]).unit, "month");
  assert.equal(shape("date", ["2025-01-01", "2025-01-30"]).unit, "day");
  assert.equal(shape("date", ["1999-01-01", "2025-01-30"]).unit, "year");
  assert.deepEqual(shape("text", ["a", "b", "a", null]), { bars: [1, 0.5] });
  assert.equal(shape("text", ["a", "b"]), null, "all are different");
  assert.equal(shape("integer", [7, 7]), null);
  assert.equal(shape("number", []), null);
});
