import assert from "node:assert";
import { buildChange, inspectDraft, showTiming, startDraft, warnings } from "../src/lib/fieldSave";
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
// A4：代表値・範囲の出どころは維持し、範囲名の代わりに「およそ」を表示。
const approximate = display({ ...own, origin: "range" }).value;
assert.ok(approximate.includes("およそ年100円") && !approximate.includes("範囲"));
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

// 表示と編集が同じ時期だけを見せる。非表示の保存済み時期も肯定保存で維持する。
for (const [key, name, code, normalTiming] of [
  ["wish_travel", "travel", "yearly_1", false], ["wish_education", "education", "public", false],
  ["wish_oldage", "oldage", "current_level", false], ["wish_car", "car", "maintain", true],
  ["wish_big", "big", "learning", true], ["housing", "house", "buy", true],
] as const) {
  const config: Definition = { ...def, key, options: [{ code, label: "選択" }, { code: "other", label: "どれも違う" }],
    monthly: { rentMonthlyYen: amount, currentHomeMonthlyYen: amount, rentUntilPurchaseMonthlyYen: amount } };
  for (const choice of [code, "", "other"]) {
    for (const budgetYen of [null, 0, 100]) {
      for (const timing of [undefined, "within_3y", "timing_undecided"] as const) {
        const plan = fields({ wantDetails: { [name]: { budgetYen } },
          housingRent: { timingCode: timing }, wishTiming: { [name]: timing } },
          { ...row, field_key: key, choice_codes: choice ? [choice] : [] });
        const f = plan[key];
        const draft = startDraft(f);
        const visible = normalTiming || choice === "other";
        assert.equal(showTiming(config, draft), visible);
        const shown = fieldDisplay(f, config);
        assert.equal(shown.value.includes("3年以内"), visible && timing === "within_3y");
        assert.equal(shown.value.includes("決めていない"), visible && timing === "timing_undecided");
        const value = buildChange(f, config, draft).change?.value;
        assert.ok(value && "timing_code" in value && value.timing_code === (timing ?? null));
      }
    }
  }
}

for (const calculated of [true, false]) {
  const config: Definition = { ...def, key: "scene", kind: "text", calculated, options: undefined, byCode: undefined };
  const pending = { ...row, field_key: "scene" as const, state: "unconfirmed" as const, own_words: null };
  const needs = fields({ scene: "旧本文" }, { ...pending, choice_codes: ["bad"] }).scene;
  const filled = fields({ scene: "旧本文" }, pending).scene;
  const empty = fields({}, pending).scene;
  assert.deepEqual(fieldDisplay(needs, config).help, [calculated ? labels.needs :
    "以前の入力は、書いてあったまま残しています。答え直すと、いまの答えとして置かれます。"]);
  assert.deepEqual(fieldDisplay(filled, config).help, [calculated ? labels.pendingValue + labels.pendingHelp :
    "いま見えているのは以前の入力です。この項目を開いて決めるまで、いまの答えとしては置いていません。"]);
  assert.deepEqual(fieldDisplay(empty, config).help, [calculated ? labels.pendingHelp : "この項目を開いて決めるまで、いまの答えとしては置いていません。"]);
  for (const f of [filled, empty]) {
    assert.deepEqual(warnings(f, config, startDraft(f)), []);
  }
  assert.equal(inspectDraft(filled, config, startDraft(filled)).confirm, true);
  assert.equal(inspectDraft(needs, config, startDraft(needs)).confirm, false);
  assert.deepEqual(fieldDisplay(fields().income_after_60, { ...def, calculated }).help, [labels.after]);
  for (const f of [fields().pension_monthly, fields().spouse_income]) {
    assert.deepEqual(fieldDisplay(f, { ...def, calculated }).help, [labels.zero]);
  }
}
assert.deepEqual(display(fields({ spouseIncomeYen: 100 }).spouse_income).help, [labels.legacyHelp + labels.counted]);

// 住み続ける月額だけを主表示にする。残る総額、購入前家賃、時期は前の値。
for (const currentHomeMonthlyYen of [undefined, 0, 500]) {
  for (const old of ["none", "budget", "timing", "rent", "all"]) {
    const budget = old === "budget" || old === "all", timing = old === "timing" || old === "all";
    const rent = old === "rent" || old === "all";
    const f = fields({ housingRent: { currentHomeMonthlyYen, timingCode: timing ? "within_5y" : undefined,
      rentUntilPurchaseYen: rent ? 300 : undefined }, wantDetails: { house: { budgetYen: budget ? 200 : undefined } } },
      { ...row, field_key: "housing", choice_codes: ["stay_current"], own_words: null }).housing;
    const result = fieldDisplay(f, { ...def, key: "housing", options: [{ code: "stay_current", label: "今の家に住み続ける" }],
      amount: { ...amount, unit: "総額" }, monthly: { currentHomeMonthlyYen: { ...amount, unit: "月額" },
        rentUntilPurchaseMonthlyYen: { ...amount, unit: "月額" }, rentMonthlyYen: { ...amount, unit: "月額" } } });
    assert.equal(result.value, "今の家に住み続ける" +
      (currentHomeMonthlyYen === undefined ? "" : "・月額" + currentHomeMonthlyYen + "円"));
    assert.equal(result.included, currentHomeMonthlyYen !== undefined);
    assert.deepEqual(result.previous, [...(budget ? ["以前入れていた金額 総額200円"] : []),
      ...(rent ? ["以前入れていた金額 月額300円"] : []), ...(timing ? ["5年以内"] : [])]);
    assert.deepEqual(result.help, [...(old === "none" ? [] : ["以前入れていた金額と時期は残していますが、計算には入れていません。"]),
      ...(currentHomeMonthlyYen === undefined ? [labels.stay] : [])]);
  }
}
for (const state of ["unset", "unknown"] as const) {
  const result = display(fields(travel, { ...row, state, own_words: null, origin: null }).wish_travel);
  assert.deepEqual([result.badge, result.value, result.previous, result.help, result.included],
    [state === "unset" ? "まだ答えていない" : "分からない", "", [], [], false]);
}
const undecided = display(fields({ wantDetails: { travel: { choice: "決めていない", budgetYen: 100 } } }).wish_travel);
assert.deepEqual([undecided.badge, undecided.value, undecided.previous, undecided.help, undecided.included],
  ["決めていない", "", ["以前入れていた金額 年100円"], [labels.legacyUndecided, labels.later], false]);
console.log("fieldDisplay tests passed");

// 言葉だけの住まいは読み取りの印を変えず、表示だけで予算の案内を補う。
for (const timingCode of [undefined, "within_3y"] as const) {
  const h = fields({ housingRent: { timingCode } }, { ...row, field_key: "housing" }).housing;
  const count = (f: typeof h) => display(f).help.filter(s => s === labels.budget).length;
  assert.equal(count(h), 1);
  assert.deepEqual(h.marks, []);
  assert.equal(count({ ...h, marks: ["budget_later"] }), 1);
  for (const state of ["unconfirmed","auto","legacy","undecided","unset","unknown",null] as const)
    assert.equal(count({ ...h, state }), 0);
  for (const budgetYen of [0, 1]) assert.equal(count({ ...h, budgetYen }), 0);
  for (const ownWords of ["　", "", null]) assert.equal(count({ ...h, ownWords }), 0);
  assert.equal(count({ ...h, marks: ["needs_confirmation"] }), 0);
  for (const code of ["rent","stay_current","other"] as const) {
    const coded = fields({}, { ...row, field_key: "housing", choice_codes: [code] }).housing;
    assert.equal(count(coded), code === "other" ? 1 : 0);
    assert.equal(count({ ...coded, marks: [] }), 0);
  }
}
