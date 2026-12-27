import { test } from "node:test";
import assert from "node:assert/strict";
import { editHeight, formatHeight, heightChanged, heightDraft, parseHeight, switchHeightUnit } from "../src/lib/height.ts";

const none = { value: null, unit: null };
const type = (feet, inches) => editHeight(heightDraft(none), { feet, inches });

test("blank profile starts in ft/in and saves total inches", () => {
  assert.equal(heightDraft(none).unit, "ft");
  assert.deepEqual(parseHeight(type("5", "5"), none), { ok: true, value: 65, unit: "ft" });
  assert.deepEqual(parseHeight(heightDraft(none), none), { ok: true, value: null, unit: "ft" });
  assert.deepEqual(parseHeight(type("6", ""), none), { ok: true, value: 72, unit: "ft" });
});

test("switching units converts and does not drift", () => {
  const stored = { value: 165, unit: "cm" };
  const ft = switchHeightUnit(heightDraft(stored), "ft");
  assert.deepEqual([ft.feet, ft.inches], ["5", "5"]);
  assert.equal(switchHeightUnit(ft, "in").value, "65");
  assert.equal(switchHeightUnit(ft, "cm").value, "165");
  assert.equal(heightChanged(ft, stored), false);
});

test("an untouched height is saved exactly as stored", () => {
  const stored = { value: 65.25, unit: "in" };
  assert.deepEqual(parseHeight(heightDraft(stored), stored), { ok: true, value: 65.25, unit: "in" });
});

test("bad input is rejected", () => {
  for (const [feet, inches] of [["5", "12"], ["5.5", "0"], ["1", "0"], ["10", "0"], ["x", "1"]]) {
    assert.equal(parseHeight(type(feet, inches), none).ok, false, `${feet} ${inches}`);
  }
});

test("only a different height counts as changed", () => {
  const stored = { value: 65, unit: "in" };
  assert.equal(heightChanged(editHeight(heightDraft(stored), { value: "66" }), stored), true);
  assert.equal(heightChanged(editHeight(heightDraft(stored), { value: "65" }), stored), false);
  assert.equal(heightChanged(editHeight(heightDraft(stored), { value: "" }), stored), true);
});

test("display", () => {
  assert.equal(formatHeight(65, "ft"), "5 ft 5 in");
  assert.equal(formatHeight(65, "in"), "65 in (5 ft 5 in)");
  assert.equal(formatHeight(165, "cm"), "165 cm (5 ft 5 in)");
  assert.equal(formatHeight(71.96, "ft"), "6 ft 0 in");
});

test("boundary heights survive a unit switch", () => {
  for (const stored of [{ value: 50, unit: "cm" }, { value: 274, unit: "cm" }, { value: 108, unit: "in" }, { value: 20, unit: "in" }]) {
    for (const unit of ["ft", "in", "cm"]) {
      const parsed = parseHeight(switchHeightUnit(heightDraft(stored), unit), stored);
      assert.equal(parsed.ok, true, `${stored.value} ${stored.unit} -> ${unit}`);
      // and the saved result loads and saves again
      assert.equal(parseHeight(heightDraft(parsed), parsed).ok, true);
      const retyped = switchHeightUnit(heightDraft(parsed), unit === "cm" ? "in" : "cm");
      assert.equal(parseHeight(retyped, parsed).ok, true);
    }
  }
  for (const value of ["49.9", "274.4"]) {
    const draft = editHeight(switchHeightUnit(heightDraft(none), "cm"), { value });
    assert.equal(parseHeight(draft, none).ok, false, value);
  }
});

test("unreadable input is kept when switching units, never cleared", () => {
  const stored = { value: 65, unit: "in" };
  const bad = editHeight(heightDraft(stored), { value: "65,5" });
  const switched = switchHeightUnit(bad, "cm");
  assert.equal(switched.value, "65,5");
  assert.equal(parseHeight(switched, stored).ok, false);
  // a box the person emptied can still be switched
  assert.equal(switchHeightUnit(editHeight(heightDraft(stored), { value: "" }), "cm").unit, "cm");
});
