import assert from "node:assert/strict";
import { test } from "node:test";
import { choices, numberTicks, recall, store, suggest, time, timeTicks } from "../public/chart.js";
import { numberFormat } from "../public/format.js";

const answer = (columns, ...rows) => ({ columns, rows, total: rows.length });

test("the chart follows from the answer", () => {
  assert.deepEqual(suggest(answer(["month", "spent"], ["2025-01", 3], ["2025-02", 4])), { kind: "line", x: 0, y: 1 });
  assert.deepEqual(suggest(answer(["day", "spent"], ["2025-01-01", 3], ["2025-01-01", 4])), { kind: "points", x: 0, y: 1 });
  assert.deepEqual(suggest(answer(["n", "shop"], [3, "a"], [4, "b"])), { kind: "bars", x: 1, y: 0 });
  assert.deepEqual(suggest(answer(["id", "shop", "n"], [31, "a", 9], [12, "b", 9])), { kind: "bars", x: 1, y: 2 });
  assert.deepEqual(suggest(answer(["nr_of", "shop", "n"], [1, "a", 9], [2, "b", 7])), { kind: "bars", x: 1, y: 2 }, "not the column that counts the rows");
  assert.deepEqual(suggest(answer(["year", "n"], [2024, 9], [2025, 7])), { kind: "line", x: 0, y: 1 });
  assert.deepEqual(suggest(answer(["n"], [9], [7])), { kind: "bars", x: -1, y: 0 });
  assert.equal(suggest(answer(["n"], [9])), null, "one number is not a chart");
  assert.equal(suggest(answer(["a", "b"], ["x", "y"], ["z", null])), null);
  assert.equal(suggest(answer(["a"])), null);
});

test("a chosen chart comes back as long as its columns are there", () => {
  const a = answer(["shop", "n", "m"], ["a", 1, 2], ["b", 3, 4]);
  const chosen = store(a, { kind: "line", x: 0, y: 2 });
  assert.deepEqual(chosen, { kind: "line", x: "shop", y: "m" });
  assert.deepEqual(recall(a, chosen), { kind: "line", x: 0, y: 2 });
  assert.deepEqual(recall(answer(["m", "shop"], [1, "a"], [3, "b"]), chosen), { kind: "line", x: 1, y: 0 });
  assert.deepEqual(recall(answer(["shop", "n"], ["a", 1], ["b", 3]), chosen), { kind: "bars", x: 0, y: 1 });
  assert.deepEqual(recall(a, store(a, { kind: "bars", x: -1, y: 1 })), { kind: "bars", x: -1, y: 1 });
  assert.deepEqual(choices(a).y, [[1, "n"], [2, "m"]]);
});

test("axes have round numbers and whole months", () => {
  assert.deepEqual(numberTicks(0, 2320, 4), [0, 1000, 2000, 3000]);
  assert.deepEqual(numberTicks(-3, 7, 4), [-5, 0, 5, 10]);
  assert.deepEqual(numberTicks(0, 2, 4, true), [0, 1, 2]);
  assert.deepEqual(numberTicks(5, 5, 4), [0, 2, 4, 6]);
  assert.deepEqual(numberTicks(0.1, 0.3, 4), [0.1, 0.15, 0.2, 0.25, 0.3]);
  assert.deepEqual(timeTicks(time("2025-01"), time("2025-12"), 5).map((t) => t.label), ["2025-01", "2025-04", "2025-07", "2025-10"]);
  assert.deepEqual(timeTicks(time("2019-05-02"), time("2025-12-01"), 8).map((t) => t.label), ["2020", "2021", "2022", "2023", "2024", "2025"]);
  assert.equal(time("2025-03-01 10:00"), Date.UTC(2025, 2, 1, 10));
  assert.equal(time("2025-03-01T10:00:00+0200"), Date.UTC(2025, 2, 1, 8));
  assert.ok(Number.isNaN(time("2025-13-01")));
});

test("numbers of a column line up", () => {
  const write = (...values) => values.map(numberFormat(values));
  assert.deepEqual(write(12.5, 3, 298.79999999999995), ["12.5", "3.0", "298.8"]);
  assert.deepEqual(write(2024, 7), ["2024", "7"]);
  assert.deepEqual(write(1 / 3, 10), ["0.333333", "10.000000"]);
  assert.equal(numberFormat([1 / 3]).rounded, true);
  assert.deepEqual(write(1e-9, 1e21), ["1e-9", "1e+21"]);
});
