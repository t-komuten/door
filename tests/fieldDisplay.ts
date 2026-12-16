import assert from "node:assert";
import { FIELD_STATES, type FieldStateRow } from "../src/lib/fieldStates";
import { readPlan } from "../src/lib/readAdapter";
import { amountDefinition, combinedSource, fieldDisplay, labels, moneyText, rangeLabel,
  readNumber, type Definition, type Field } from "../src/lib/fieldDisplay";
import { NUMBER_SPECS, WISH_BUDGET_SPECS } from "../src/lib/format";

const amount = { heading: "年の予算", unit: "年額", boundary: "毎年", spec: WISH_BUDGET_SPECS.travel };
const def: Definition = {
  key: "wish_travel", kind: "wish", heading: "旅行", description: "", calculated: true, amount,
  options: [{ code: "other", label: "どれも違う" }, { code: "yearly_1", label: "年1回" }],
  noCode: { heading: "年間", unit: "年", ranges: [{ label: "範囲", yen: 100 }] },
  byCode: { other: { heading: "合計", unit: "総額", boundary: "一度きり", ranges: [] } },
};
const yearly = amountDefinition(def, []), once = amountDefinition(def, ["other"]);
assert.deepEqual([yearly.heading, yearly.unit, yearly.boundary, rangeLabel(yearly, 100)], ["年間","年","毎年","範囲"]);
assert.deepEqual([once.heading, once.unit, once.boundary, rangeLabel(once, 100)], ["合計","総額","一度きり",null]);
assert.equal(rangeLabel({ ...yearly, ranges: [...yearly.ranges!, ...yearly.ranges!] }, 100), null);
assert.equal(moneyText(null), "");
assert.equal(moneyText(0), "0円");
assert.equal(moneyText(100000000), "1億円");
assert.equal(moneyText(100500000), "1億50万円");
assert.equal(moneyText(120000000), "1億2,000万円");
assert.equal(moneyText(123456789), "123,456,789円");
assert.equal(moneyText(10000, true), "約1万円");
for (const saved of [true, false]) {
  const result = readNumber("読めない", amount.spec, saved);
  assert.ok(!result.ok && result.message.endsWith("保存してある値は、そのままです。") === saved);
}
assert.deepEqual(readNumber("4.5%", NUMBER_SPECS.annualReturnPercent, false), { ok: true, value: .045 });
const row: FieldStateRow = { user_id: "s", field_key: "wish_travel", state: "confirmed", origin: "direct",
  confidence: null, choice_codes: [], own_words: "旅", version: 1, updated_at: "", approved_at: null };
function fields(assumptions = {}, ...fieldStates: FieldStateRow[]) {
  return readPlan({ profile: null, assumptions, fieldStates }).fields;
}
const display = (f: Field) => fieldDisplay(f, { ...def, key: f.key });
const travel = { wantDetails: { travel: { budgetYen: 100 } } };
const own = fields(travel, row).wish_travel;
assert.equal(display(own).badge, null);
assert.ok(display(own).included);
assert.equal(display({ ...own, origin: "range" }).origin, "回答（範囲から）");
assert.ok(display({ ...own, origin: "range" }).value.includes("範囲"));
assert.equal(display(fields().wish_travel).badge, labels.empty);
assert.equal(display(fields({}, row).wish_travel).help[0], labels.budget);
assert.equal(display({ ...own, state: "auto" }).badge, labels.auto);
assert.ok(display({ ...own, state: "auto" }).value.includes("約"));
const bad = fields({ wantDetails: { travel: { choice: "以前の答え", timing: "春", budgetYen: 50 } } }).wish_travel;
assert.ok(display(bad).help.join().includes("以前の答え"));
assert.ok(display(bad).help.join().includes("春"));
const hidden = display(fields(travel, { ...row, choice_codes: ["yearly_1","secret_code"] }).wish_travel);
assert.equal(hidden.badge, labels.pending);
assert.equal(/secret_code|yearly_1|needs_confirmation|1回|100円/.test(JSON.stringify([hidden.value, hidden.help])), false);
assert.equal(hidden.previous.length, 1);
for (const state of FIELD_STATES) {
  const f = fields({}, { ...row, field_key: "income_after_60", state, choice_codes: ["keep"] }).income_after_60;
  const v = fieldDisplay(f, { ...def, options: [{ code: "keep", label: "保つ" }] });
  assert.equal(v.badge, state === "confirmed" ? null : labels.auto);
  assert.equal(v.value.includes("保つ"), state === "confirmed");
  assert.equal(display({ ...f, marks: ["needs_confirmation"] }).badge, labels.auto);
}
const pension = fields().pension_monthly;
for (const [state, expected] of [[null,labels.zero], ["unknown",labels.zeroUnknown], ["unset",labels.zeroRemoved],
  ["undecided",labels.zeroUndecided], ["unconfirmed",labels.zeroPending]] as const) {
  const result = display({ ...pension, state, value: state === "unconfirmed" ? 100 : null });
  assert.deepEqual(result.help, [expected]);
  assert.equal(result.included, false);
}
const living = fields({ monthlyLivingYen: 1 }).monthly_living;
assert.equal(display(living).badge, labels.legacy);
assert.ok(display(living).included && display(living).help.includes(labels.living));
const pair = display(fields({ wantDetails: { car: { choice: "2台持ち", budgetYen: 10 } } }).wish_car);
assert.ok(pair.help.includes(labels.pair) && !pair.included && !pair.value.includes("10円"));
for (const state of ["unconfirmed", "undecided", "confirmed"] as const) {
  const f = fields({ wantDetails: { travel: { choice: "年1回", budgetYen: 10 } } },
    { ...row, state, choice_codes: state === "confirmed" ? ["no_travel"] : [] }).wish_travel;
  const v = display(f);
  assert.ok(!v.included && !v.value.includes("10円") && v.previous[0].includes("10円"));
  assert.equal(v.badge, state === "unconfirmed" ? labels.pending : state === "undecided" ? labels.undecided : null);
}
for (const [code, timingCode, expected] of [["buy", undefined, labels.noTiming],
  ["buy","timing_undecided", labels.laterTiming], ["stay_current", undefined, labels.stay], ["rent", undefined, labels.rent]] as const) {
  const h = fields({ housingRent: { rentUntilPurchaseYen: 10, timingCode } },
    { ...row, field_key: "housing", choice_codes: [code] }).housing;
  assert.ok(display(h).help.includes(expected));
}
const actual = { ...own, origin: "document_actual" as const };
assert.equal(combinedSource([]), "未確認");
assert.equal(combinedSource([pension]), "未確認");
assert.equal(combinedSource([pension, fields().current_income]), "未確認");
assert.equal(combinedSource([actual]), "実績");
assert.equal(combinedSource([actual, own]), "回答を含む");
assert.equal(combinedSource([own, { ...own, origin: "derived" }]), "推定を含む");
assert.equal(combinedSource([actual, living]), "以前の入力を含む");
assert.equal(combinedSource([living, pension]), "未確認を含む");
console.log("fieldDisplay tests passed");
