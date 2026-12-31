import assert from "node:assert";
import { fieldDefinitions, futureDefinitions, moneyDefinitions, order, questions } from "../src/lib/fieldDefinitions";
import { amountDefinition, amountHelp, fieldDisplay, labels, readNumber, ruleFor, sheetAmountExample, timingHelp, type Definition } from "../src/lib/fieldDisplay";
import { validDefinition } from "../src/lib/fieldSave";
import { readPlan } from "../src/lib/readAdapter";

const defs = fieldDefinitions(null);
// All editor examples must be accepted by that field's existing parser, including monthly housing slots.
const editors: Definition[] = [...Object.values(defs), ...Object.values(moneyDefinitions(40, "2030-01")), ...Object.values(futureDefinitions)];
for (const def of editors) {
  const amounts = def.amount ? [[], ...(def.options ?? []).map(o => [o.code])].map(c => amountDefinition(def, c)) : [];
  for (const config of [...amounts, ...Object.values(def.monthly ?? {})]) {
    const example = sheetAmountExample(def.key, config);
    if (config.spec === "age" || config.spec.kind !== "yen") {
      assert.equal(example, undefined);
      continue;
    }
    if (!example || !/^例：[0-9]+万円$/.test(example)) throw Error(def.key);
    const parsed = readNumber(example.slice(2), config.spec, false);
    assert.ok(parsed.ok && parsed.value !== null, def.key);
  }
}
assert.deepEqual(Object.keys(questions), [...order]);
assert.deepEqual(Object.keys(defs).sort(), [...order, "education_abroad", "values"].sort());
for (const def of Object.values(defs)) {
  assert.ok(validDefinition(def), def.key);
  assert.deepEqual(def.options?.map(o => o.code), ruleFor(def.key)?.codes);
  for (const option of def.options ?? []) assert.ok(option.label);
  const amounts = def.amount ? [[], ...(def.options ?? []).map(o => [o.code])].map(c => amountDefinition(def, c)) : [];
  for (const config of [...amounts, ...Object.values(def.monthly ?? {})]) {
    for (const { yen } of config.ranges ?? []) {
      assert.ok(config.spec !== "age" && yen >= config.spec.min && yen <= config.spec.max);
    }
  }
}
for (const [config, step, values] of [
  [defs.current_income.amount, 10, [350,500,700,900,1200,1800]],
  [defs.current_assets.amount, 50, [50,300,750,2000,4000,7500,12000]],
  [defs.monthly_living.amount, 1, [22,30,42,60,85,110]],
  [defs.housing.amount, 100, [2500,4000,6500,10000,14000,18000]],
  [defs.wish_car.amount, 50, [150,300,500,750,1100]],
  [amountDefinition(defs.wish_car, ["two_cars"]), 50, [300,550,850,1200,1800]],
  [defs.wish_education.amount, 100, [400,750,1500,2500,4000]],
  [defs.wish_oldage.amount, 100, [0,500,1000,3000,6000]],
  [defs.wish_big.amount, 50, [200,400,750,2000,4000]],
  ...Object.values(defs.housing.monthly!).map(a => [a, 1, [7,10,15,21,30]] as const),
] as const) {
  assert.equal(config?.step, step * 10000);
  assert.deepEqual(config?.ranges?.map(r => r.yen), values.map(n => n * 10000));
}
const cycle = "決めていなければ、今年を1年目として5年目から10年ごとに置きます。";
for (const key of order) {
  for (const codes of [[], ["maintain"], ["two_cars"], ["other"]])
    assert.equal(timingHelp(key, codes, "希望")?.includes(cycle) ?? false, key === "wish_car" && codes[0] !== "other");
}
assert.equal(timingHelp("wish_car", [], ""), null);
assert.equal(timingHelp("wish_car", ["no_car"], "希望"), null);
for (const codes of [[], ["other"], ["yearly_1"]]) {
  const total = codes[0] === "other";
  const a = amountDefinition(defs.wish_travel, codes);
  assert.equal(a.heading, total ? "その旅行は、全部でどれくらい？" : "旅行は、1年あたりどれくらい？");
  assert.equal(a.unit, total ? "" : "年");
  assert.equal(a.step, 100000);
  assert.ok(a.spec !== "age" && a.spec.max === 1e9 && a.spec.rangeLabel === "0円から10億円まで" + (total ? "" : "（1年分）"));
  assert.deepEqual(a.ranges, [30,50,100,150,300].map(n => ({ yen: n * 10000, label: (total ? "" : "年") + n + "万円" })));
  const f = readPlan({ profile: null, assumptions: { wantDetails: { travel: { budgetYen: 300000 } } },
    fieldStates: [{ user_id: "s", field_key: "wish_travel", version: 1, choice_codes: codes, origin: "range",
      state: "confirmed", own_words: "旅", confidence: null, approved_at: null, updated_at: "" }] }).fields.wish_travel;
  const bubble = fieldDisplay(f, defs.wish_travel).value;
  assert.equal(bubble.includes("年30万円"), !total);
  if (total) assert.equal(bubble.includes("年"), false);
}

const split = "買う年から、65歳になる前まで均等に割って置きます。";
const lump = "買う年に、まとめて置きます。";
const unscheduled = "時期が決まっていなくても、総額は生涯に必要なお金に入れています。";
for (const age of [null,18,62,64,65,76,85]) {
  const d = fieldDefinitions(age);
  for (const t of [null,"timing_undecided","within_1y","within_3y"] as const) {
    const scheduled = t === "within_1y" || t === "within_3y";
    const note = (codes: string[]) => amountDefinition(d.housing, codes).note!(t);
    assert.equal(note(["buy"]), (age === null ? "年齢を入れると、買う時期に合わせて生涯に必要なお金へ入れます。" :
      !scheduled ? unscheduled : age === 18 || (age === 62 && t === "within_1y") ? split : lump) +
      "住宅ローンの金利と、買ったあとの税金・修繕・管理費は含めていません。");
    const once = scheduled ? "選んだ時期に、一度きりの総額として置きます。" :
      "時期が決まっていなくても、一度きりの総額として生涯に必要なお金に入れています。";
    assert.equal(note([]), once);
    for (const key of ["housing","wish_education","wish_oldage","wish_big","wish_travel","wish_car"] as const)
      assert.equal(amountDefinition(d[key], ["other"]).note!(t), once + (key === "wish_car" ?
        "10年ごとの買い替えとしては数えません。" : key === "wish_travel" ? "毎年の旅行としては数えません。" : ""));
    assert.equal(d.wish_car.amount!.note!(t), scheduled ? "選んだ時期を最初に、10年ごとに置きます。" :
      "今年を1年目として5年目から、10年ごとに置きます。");
    assert.equal(amountHelp(amountDefinition(d.wish_car, ["two_cars"]), t), "入れた額をそのまま2台分として、10年ごとに置きます。");
    assert.equal(d.housing.monthly!.rentUntilPurchaseMonthlyYen!.note!(t), t === null ? labels.noTiming :
      !scheduled ? labels.laterTiming : t === "within_1y" ?
      "買うのが1年以内なので、それまでの家賃は計算に入れていません。入れた額は残ります。" : "買う時期までだけ、計算に入れます。");
  }
  for (const a of [d.housing.monthly!.currentHomeMonthlyYen!, d.housing.monthly!.rentMonthlyYen!, d.wish_travel.amount!])
    assert.equal(amountHelp(a, null).includes("年齢を入れると"), age === null);
  assert.equal(d.wish_oldage.amount!.note!(null), (age === null ? "年齢を入れると、65歳の年（すでに65歳以上なら今年）" :
    age < 65 ? "65歳の年" : "今年") + "に、一度きりの総額として置きます。");
}
console.log("fieldDefinitions tests passed");
