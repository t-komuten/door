import assert from "node:assert";
import { readPlan, lifePlanInputFrom, displaySource, type ReadPlan } from "../src/lib/readAdapter";
import { FIELD_KEYS, originCategory, weakestOrigin, type FieldStateRow, type FieldKey } from "../src/lib/fieldStates";
import { calculateLifePlan } from "../src/lib/lifePlanMapping";
import type { Profile, Assumptions } from "../src/lib/types";

const cases = [
  ["family", "単身", ["alone"], null],
  ["family", "夫婦のみ", ["partner"], null],
  ["family", "夫婦＋子1人", ["partner", "children"], 1],
  ["family", "夫婦＋子2人", ["partner", "children"], 2],
  ["family", "夫婦＋子3人以上", ["partner", "children"], 3],
  ["family", "決めていない", [], null],
  ["region", "東京都心", ["tokyo_center"], null],
  ["region", "首都圏（東京近郊）", ["greater_tokyo"], null],
  ["region", "地方都市", ["regional_city"], null],
  ["region", "地方・郊外", ["rural_suburb"], null],
  ["region", "決めていない", [], null],
  ["work_style", "会社員", ["employee"], null],
  ["work_style", "会社員（管理職）", ["manager"], null],
  ["work_style", "会社員（役員）", ["executive"], null],
  ["work_style", "会社員＋副業・事業", ["side_business"], null],
  ["work_style", "自営業・フリーランス", ["freelance"], null],
  ["work_style", "経営者", ["business_owner"], null],
  ["work_style", "決めていない", [], null],
  ["housing", "買う", ["buy"], null],
  ["housing", "買い替える", ["replace"], null],
  ["housing", "二拠点で買う", ["second_home"], null],
  ["housing", "今の家に住み続ける", ["stay_current"], null],
  ["housing", "賃貸でいく", ["rent"], null],
  ["housing", "買わない", ["not_buy"], null],
  ["housing", "決めていない", [], null],
  ["housing", "どれも違う", null, null],
  ["housing", "買いたい", null, null],
  ["housing", "ある", null, null],
  ["wish_car", "今の車を維持", ["maintain"], null],
  ["wish_car", "買い替える", ["replace"], null],
  ["wish_car", "新たに買う", ["buy_new"], null],
  ["wish_car", "2台持ち", ["two_cars"], null],
  ["wish_car", "持たない（カーシェア等）", ["no_car"], null],
  ["wish_car", "持たない", ["no_car"], null],
  ["wish_car", "決めていない", [], null],
  ["wish_car", "どれも違う", null, null],
  ["wish_car", "持ちたい", null, null],
  ["wish_car", "ある", null, null],
  ["wish_travel", "年1回", ["yearly_1"], null],
  ["wish_travel", "年2〜3回", ["yearly_2_3"], null],
  ["wish_travel", "年4回以上", ["yearly_4_plus"], null],
  ["wish_travel", "数年に1回", ["every_few_years"], null],
  ["wish_travel", "行かない", ["no_travel"], null],
  ["wish_travel", "決めていない", [], null],
  ["wish_travel", "どれも違う", null, null],
  ["wish_travel", "年1回は行きたい", null, null],
  ["wish_travel", "たまにでいい", null, null],
  ["wish_travel", "ある", null, null],
  ["wish_education", "公立中心", ["public"], null],
  ["wish_education", "私立も視野", ["private_option"], null],
  ["wish_education", "大学まで応援", ["through_university"], null],
  ["wish_education", "大学院・専門まで応援", ["through_graduate"], null],
  ["wish_education", "子どもはいない", ["no_children"], null],
  ["wish_education", "対象なし", ["not_applicable"], null],
  ["wish_education", "決めていない", [], null],
  ["wish_education", "どれも違う", null, null],
  ["wish_education", "しっかりかけたい", null, null],
  ["wish_education", "ほどほどに", null, null],
  ["wish_education", "ある", null, null],
  ["wish_oldage", "今の水準で穏やかに", ["current_level"], null],
  ["wish_oldage", "趣味・旅行を楽しむ", ["hobbies_travel"], null],
  ["wish_oldage", "地方でゆっくり", ["rural_slow"], null],
  ["wish_oldage", "働きながら暮らす", ["keep_working"], null],
  ["wish_oldage", "家族の近くで暮らす", ["near_family"], null],
  ["wish_oldage", "決めていない", [], null],
  ["wish_oldage", "どれも違う", null, null],
  ["wish_oldage", "ゆとりを持ちたい", null, null],
  ["wish_oldage", "質素でいい", null, null],
  ["wish_oldage", "ある", null, null],
  ["wish_big", "特になし", ["nothing"], null],
  ["wish_big", "今はない", ["nothing"], null],
  ["wish_big", "車・家電などの買い替え", ["large_replacement"], null],
  ["wish_big", "趣味・推し活", ["hobby"], null],
  ["wish_big", "起業・事業への投資", ["business_investment"], null],
  ["wish_big", "資格・学び直し", ["learning"], null],
  ["wish_big", "決めていない", [], null],
  ["wish_big", "どれも違う", null, null],
  ["wish_big", "ある", null, null],
  ["timing_code", "1年以内", ["within_1y"], null],
  ["timing_code", "3年以内", ["within_3y"], null],
  ["timing_code", "5年以内", ["within_5y"], null],
  ["timing_code", "10年以内", ["within_10y"], null],
  ["timing_code", "決めていない", ["timing_undecided"], null],
  ["education_abroad", "留学させたい", ["want"], null],
  ["education_abroad", "本人が望めば応援", ["if_wished"], null],
  ["education_abroad", "考えていない", ["not_thinking"], null],
  ["education_abroad", "決めていない", [], null],
  ["education_abroad", "", [], null],
] as const;

function row(field_key: FieldKey, choice_codes: string[] = [], state: FieldStateRow["state"] = "confirmed"): FieldStateRow {
  return { field_key, state, choice_codes, user_id: "synthetic", origin: "direct", confidence: "high",
    own_words: null, approved_at: null, version: 2, updated_at: "2026-01-01" };
}
function read(assumptions: unknown = {}, fieldStates: FieldStateRow[] = [], profile: Partial<Profile> = { age: 35 }) {
  return readPlan({ profile: { age: null, family_type: null, region: null, current_job_title: null,
    current_income_yen: null, current_assets_yen: null, monthly_saving_yen: null, ...profile },
    assumptions: assumptions as Assumptions, fieldStates });
}
const input = lifePlanInputFrom;
const calc = (p: ReadPlan) => calculateLifePlan(input(p));
function money(p: ReadPlan) {
  const { cashflow, expenses } = calc(p);
  return { cashflow, recurring: expenses?.recurring, oneTime: expenses?.oneTime };
}
const baseline = money(read());
const names = { housing: "house", wish_car: "car", wish_travel: "travel",
  wish_education: "education", wish_oldage: "oldage", wish_big: "big" } as const;
const keys = { ...names, housing: "housing", wish_oldage: "retirement" } as const;
const detail = { budgetYen: 200000, timing: "3年以内", note: "memo" };
const needs = ["needs_confirmation"];
const house = { wantDetails: { house: { ...detail, choice: "買う" } } };

assert.equal(cases.length, 88);
for (const [key, label, expected, children] of cases) {
  if (key === "timing_code") {
    const p = read({ wantDetails: { house: { choice: "買う", budgetYen: 100, timing: label } } });
    const f = p.fields.housing;
    assert.equal(f.timing, expected[0]);
    assert.equal(f.legacyTimingText, label);
    assert.equal(f.state, "legacy");
    assert.deepEqual(f.codes, ["buy"]);
    assert.deepEqual(f.marks, []);
    continue;
  }
  const state = !label ? null : label === "決めていない" ? "undecided" : "legacy";
  if (key === "family" || key === "region" || key === "work_style" || key === "education_abroad") {
    const p = read({ wantDetails: { education: { studyAbroadChoice: label } } }, [],
      { family_type: label, region: label, current_job_title: label });
    const f = p.fields[key];
    assert.deepEqual(f.codes, expected);
    assert.equal(f.state, state);
    assert.equal(f.legacyText, label || null);
    assert.deepEqual(f.marks, []);
    if (key === "family") assert.equal(p.fields.family.childCount, children);
    if (key === "work_style") assert.equal(p.currentJobTitle, null);
    if (key === "education_abroad" && label) {
      const old = read({ wantDetails: { education: { note: label } } });
      assert.deepEqual(old.fields.education_abroad, f);
      assert.equal(old.fields.wish_education.legacyNote, null);
    }
    continue;
  }
  const name = names[key];
  const p = read({ wantDetails: { [name]: { ...detail, choice: label } } });
  const f = p.fields[key];
  const mapped = input(p)[keys[key]]!;
  assert.equal(f.source, "legacy");
  assert.equal(f.state, state);
  assert.equal(f.legacyText, label);
  assert.deepEqual(f.codes, expected ?? []);
  assert.deepEqual(mapped.codes, expected ?? []);
  assert.equal(mapped.budgetYen, detail.budgetYen);
  assert.equal(f.budgetYen, detail.budgetYen);
  assert.equal(f.legacyNote, detail.note);
  assert.equal(f.timing, "within_3y");
  assert.equal(f.legacyTimingText, detail.timing);
  const code = expected?.[0] ?? "";
  const monthly = ["rent", "stay_current"].includes(code);
  assert.deepEqual(f.marks, !expected ? needs : monthly ? ["amount_unreflected"] :
    code === "two_cars" ? ["two_car_total_unconfirmed"] : []);
  if (!code || ["not_buy", "no_car", "no_travel", "no_children", "not_applicable", "nothing", "two_cars"].includes(code)) {
    assert.deepEqual(money(p), baseline, label);
  } else {
    const modern = read({ wantDetails: { [name]: { budgetYen: detail.budgetYen } },
      housingRent: name === "house" ? { timingCode: "within_3y" } : {},
      wishTiming: { [name]: "within_3y" } }, [row(key, [code])]);
    assert.deepEqual(calc(p), calc(modern), label);
    if (monthly) assert.deepEqual(money(p), baseline);
    else assert.ok(calc(p).cashflow.lifetimeYen! > 0);
  }
}

for (const raw of [" 買う", "買う ", "unknown", "constructor"]) {
  const p = read({ wantDetails: { house: { ...detail, choice: raw } } });
  assert.equal(p.fields.housing.legacyText, raw);
  assert.deepEqual(p.fields.housing.marks, needs);
  assert.deepEqual(money(p), baseline);
}
for (const d of [{ budgetYen: 1 }, { timing: "3年以内" }, detail, { choice: "買う", budgetYen: 10, timing: "3年以内 " }]) {
  const p = read({ wantDetails: { house: d } });
  assert.deepEqual(p.fields.housing.marks, needs);
  assert.deepEqual(money(p), baseline);
  if ("choice" in d) {
    assert.deepEqual(p.fields.housing.codes, ["buy"]);
    assert.equal(p.fields.housing.legacyTimingText, d.timing);
    assert.equal(p.fields.housing.timing, null);
  }
}
const note = read({ wantDetails: { car: { note: "留学させたい" } } }).fields.wish_car;
assert.equal(note.source, "legacy");
assert.equal(note.legacyNote, "留学させたい");
assert.deepEqual(note.marks, []);
for (const d of [{}, { choice: "", timing: "", note: " " }]) {
  assert.equal(read({ wants: ["家"], wantDetails: { house: d } }).fields.housing.source, "absent");
}
assert.equal(read({ ...house, wants: [] }).fields.housing.source, "legacy");
const living = read({ monthlyLivingYen: 100 });
assert.deepEqual(living.fields.monthly_living.marks, ["living_housing_unconfirmed"]);
assert.ok(calc(living).cashflow.lifetimeYen! > baseline.cashflow.lifetimeYen!);
assert.deepEqual(read({ monthlyLivingYen: 100 }, [row("monthly_living")]).fields.monthly_living.marks, []);
assert.equal(input(read({}, [], { family_type: "単身", region: "東京都心" })).livingMonthlyYen, null);

const mixed = { ...house, housingRent: { timingCode: "within_5y", monthlyRentYen: 800,
  rentUntilPurchaseYen: 600, currentHomeMonthlyYen: 400 } };
for (const code of ["not_buy", "stay_current", "rent", "buy", "undecided"]) {
  const rows = [code === "undecided" ? row("housing", [], "undecided") : row("housing", [code])];
  const p = read(mixed, rows);
  const f = p.fields.housing;
  assert.equal(f.legacyText, null);
  assert.equal(f.legacyTimingText, null);
  assert.equal(f.legacyNote, "memo");
  assert.equal(f.timing, "within_5y");
  assert.equal(f.budgetYen, detail.budgetYen);
  assert.equal(f.rentMonthlyYen, 800);
  assert.equal(f.rentUntilPurchaseMonthlyYen, 600);
  assert.equal(f.currentHomeMonthlyYen, 400);
  const clean = code === "buy" ? { ...house, housingRent: { timingCode: "within_5y", rentUntilPurchaseYen: 600 } }
    : code === "rent" ? { housingRent: { monthlyRentYen: 800 } }
    : code === "stay_current" ? { housingRent: { currentHomeMonthlyYen: 400 } } : {};
  assert.deepEqual(money(p), money(read(clean, rows)));
  if (code === "undecided" || code === "not_buy") assert.deepEqual(money(p), baseline);
  else assert.ok(calc(p).cashflow.lifetimeYen! > 0);
}
const two = read({ wantDetails: { car: detail } }, [row("wish_car", ["two_cars"])]);
assert.equal(two.fields.wish_car.twoCarTotalConfirmed, true);
assert.ok(calc(two).expenses!.oneTime.length > 0);
assert.equal(calc(two).expenses!.oneTime.length, 25);
assert.ok(calc(two).expenses!.oneTime.every(x => x.yen === detail.budgetYen / 5));
assert.equal(calc(two).cashflow.lifetimeYen, 5 * detail.budgetYen);
assert.equal(two.fields.wish_car.carPaymentCode, null);
for (const carPaymentCode of ["cash","loan_3y","loan_5y","loan_7y",null]) {
  const p = read({ carPaymentCode, wantDetails: { car: detail } }, [row("wish_car",["maintain"])]);
  assert.equal(input(p).car?.carPaymentCode, carPaymentCode);
  assert.equal(calc(p).cashflow.lifetimeYen, 5 * detail.budgetYen);
}
for (const p of [read({ carPaymentCode: "cash" }), read({ carPaymentCode: "loan_3y" }, [row("wish_car")]),
  ...["bad",true,5,{}].map(carPaymentCode => read({ carPaymentCode, wantDetails: { car: detail } },
    [row("wish_car",["maintain"])]))]) {
  assert.ok(p.fields.wish_car.marks.includes("needs_confirmation"));
  assert.deepEqual(money(p), baseline);
}
assert.equal(two.fields.wish_car.timing, null);
const edu = { wantDetails: { education: { studyAbroadChoice: "留学させたい", note: "考えていない" } } };
const eduRows = [row("wish_education", ["no_children"])];
assert.deepEqual(read(edu, eduRows).fields.education_abroad.codes, ["want"]);
assert.equal(read(edu, eduRows).fields.wish_education.legacyNote, "考えていない");
assert.deepEqual(read(edu, [...eduRows, row("education_abroad", ["if_wished"])]).fields.education_abroad.codes, ["if_wished"]);
assert.equal(read({ wantDetails: { education: { note: "考えていない " } } }).fields.wish_education.legacyNote, "考えていない ");

const badTiming = { ...house, housingRent: { timingCode: "invalid" } };
for (const state of [null, "unconfirmed", "confirmed", "auto", "undecided", "unset", "unknown"] as const) {
  const rows = state ? [{ ...row("housing", state === "confirmed" || state === "auto" ? ["rent"] : [], state),
    own_words: state === "unknown" ? "later" : null }] : [];
  const p = read(badTiming, rows);
  const f = p.fields.housing;
  const legacy = !state || state === "unconfirmed";
  const removed = state === "unset" || state === "unknown";
  assert.equal(f.state, state ?? "legacy");
  assert.equal(f.legacyText, legacy ? "買う" : null);
  assert.equal(f.legacyTimingText, legacy ? detail.timing : null);
  assert.equal(f.legacyNote, removed ? null : detail.note);
  assert.equal(f.budgetYen, removed ? null : detail.budgetYen);
  assert.equal(f.timing, null);
  assert.deepEqual(f.codes, legacy ? ["buy"] : rows[0].choice_codes);
  assert.deepEqual(f.unreadableCodes, removed ? [] : [{ slot: "timing", code: "invalid" }]);
  assert.deepEqual(f.marks, removed ? [] : state === "confirmed" || state === "auto" ? [...needs, "amount_unreflected"] : needs);
  assert.deepEqual(input(p).housing!.codes, []);
  assert.deepEqual(money(p), baseline);
  if (state === "unknown") assert.equal(f.ownWords, "later");
}
const malformed = read(house, [row("housing", ["buy", "bad2", "bad1"])]);
assert.deepEqual(malformed.fields.housing.codes, ["buy"]);
assert.deepEqual(malformed.fields.housing.unreadableCodes, ["bad2", "bad1"].map(code => ({ slot: "choice", code })));
assert.equal(malformed.fields.housing.legacyText, null);
assert.deepEqual(malformed.fields.housing.marks, needs);
assert.deepEqual(money(malformed), baseline);
const onlyTiming = read({ wishTiming: { car: "bad" } }).fields.wish_car;
assert.equal(onlyTiming.source, "legacy");
assert.deepEqual(onlyTiming.marks, needs);
assert.deepEqual(onlyTiming.unreadableCodes, [{ slot: "timing", code: "bad" }]);
const route = read({ routePlan: { jobContentCode: "x", usableTimeCode: "y",
  exclusionCodes: ["z", "no_dip", "z"], directionCodes: ["stay", "w"] } }).fields.route;
assert.deepEqual(route.unreadableCodes, [
  { slot: "job_content", code: "x" }, { slot: "usable_time", code: "y" },
  { slot: "exclusion", code: "z" }, { slot: "exclusion", code: "z" }, { slot: "direction", code: "w" },
]);
assert.deepEqual(route.exclusionCodes, ["no_dip"]);
assert.deepEqual(route.directionCodes, ["stay"]);
assert.deepEqual(route.marks, needs);
const nonString = read({ routePlan: { directionCodes: [42, {}], usableTimeCode: false } }).fields.route;
assert.deepEqual(nonString.unreadableCodes, []);
assert.deepEqual(nonString.marks, needs);
assert.equal(input(read({}, [row("income_after_60", ["keep", "bad"])])).incomeAfter60, null);
for (const timingCode of [null, 1, {}]) {
  const p = read({ ...house, housingRent: { timingCode } });
  assert.equal(p.fields.housing.timing, null);
  assert.deepEqual(p.fields.housing.unreadableCodes, []);
  assert.deepEqual(p.fields.housing.marks, needs);
  assert.deepEqual(money(p), baseline);
}
const newTiming = read(mixed).fields.housing;
assert.equal(newTiming.timing, "within_5y");
assert.equal(newTiming.legacyTimingText, "3年以内");
const emptyKeys = read({ importantValues: [], housingRent: {}, nextStep: {}, routePlan: {} });
assert.equal(emptyKeys.fields.values.source, "absent");
assert.equal(emptyKeys.fields.route.source, "absent");
assert.equal(emptyKeys.fields.next_step.source, "absent");
assert.equal(emptyKeys.fields.housing.source, "absent");

const previous = { ...house, monthlyLivingYen: 900, pensionMonthlyYen: 1, spouseIncomeYen: 2 };
for (const state of ["unset", "unknown", "unconfirmed"] as const) {
  const p = read(previous, [row("housing", [], state), row("monthly_living", [], state),
    row("pension_monthly", [], state), row("spouse_income", [], state)]);
  assert.deepEqual(money(p), baseline);
  const pending = state === "unconfirmed";
  assert.equal(p.fields.monthly_living.value, pending ? 900 : null);
  assert.equal(p.fields.pension_monthly.value, pending ? 1 : null);
  assert.deepEqual(p.fields.spouse_income.marks, ["zero_for_calculation"]);
  assert.deepEqual(p.fields.housing.codes, pending ? ["buy"] : []);
  assert.equal(p.fields.housing.timing, pending ? "within_3y" : null);
  assert.equal(input(p).livingMonthlyYen, null);
  assert.equal(input(p).pensionMonthlyYen, 0);
}
assert.ok(calc(read(previous)).cashflow.lifetimeYen! > 0);
for (const n of [undefined, null, 0, 100] as const) {
  const rent = n === undefined ? {} : { currentHomeMonthlyYen: n, monthlyRentYen: n, rentUntilPurchaseYen: n };
  const a = { housingRent: rent, pensionMonthlyYen: n, spouseIncomeYen: n,
    wantDetails: { house: { budgetYen: 10 }, car: { choice: "新たに買う", budgetYen: n } } };
  for (const code of ["stay_current", "rent", "buy"]) {
    const p = read(a, [row("housing", [code])]);
    const h = input(p).housing!;
    assert.equal(h.currentHomeMonthlyYen, n ?? null);
    assert.equal(h.rentMonthlyYen, n ?? null);
    assert.equal(h.rentUntilPurchaseMonthlyYen, n ?? null);
    assert.deepEqual(p.fields.housing.marks, (code === "buy" ? n === 100 : n == null) ? ["amount_unreflected"] : []);
    assert.deepEqual(p.fields.wish_car.marks, n == null ? ["budget_later"] : []);
    for (const f of [p.fields.pension_monthly, p.fields.spouse_income]) {
      assert.equal(f.value, n ?? null);
      assert.deepEqual(f.marks, n == null ? ["zero_for_calculation"] : []);
    }
    assert.equal(input(p).pensionMonthlyYen, n ?? 0);
    assert.equal(input(p).spouseIncomeYen, n ?? 0);
  }
}
assert.equal(read({ annualReturnRate: 0.05 }).fields.annual_return_rate.value, 0.05);
assert.equal(read().fields.annual_return_rate.value, null);
for (const [code, rate] of [["keep", 1], ["seventy_percent", 0.7], ["fifty_percent", 0.5]] as const) {
  assert.equal(input(read({}, [row("income_after_60", [code])])).incomeAfter60, rate);
}
for (const state of [null, "unset", "unknown", "undecided", "unconfirmed", "auto"] as const) {
  const p = read({ monthlyLivingYen: 100 }, state ? [row("income_after_60", state === "auto" ? ["keep"] : [], state)] : []);
  assert.equal(input(p).incomeAfter60, null);
  assert.equal(p.fields.income_after_60.state, state);
  assert.ok(calc(p).cashflow.usedProvisionalAfter60);
}
for (const current_job_title of ["設計担当", "会社員"]) {
  const p = read({}, [row("work_style", ["manager"])], { current_job_title });
  assert.equal(p.currentJobTitle, current_job_title === "会社員" ? null : current_job_title);
  assert.deepEqual(p.fields.work_style.codes, ["manager"]);
  assert.equal(p.fields.work_style.legacyText, null);
}
const free = read({}, [], { current_job_title: "設計担当" });
assert.equal(free.currentJobTitle, "設計担当");
assert.equal(free.fields.work_style.source, "absent");

for (const [scene, tenYears, primary, secondary] of [
  ["", " ", null, null], ["a", "", "scene", null], [" ", "b", "story_ten_years", null],
  ["a", "a", "scene", null], ["a", "b", "scene", "story_ten_years"],
]) {
  assert.deepEqual(read({ scene, story: { tenYears } }).tenYears, { primary, secondary });
}
const long = "a".repeat(501) + "@example.invalid ";
const decisions = { earn: "a", use: "b", time: "c", goal: "d" };
const words = read({ decisions, decideFirst: "later", scene: long, monthlyLivingYen: 2 });
assert.equal(words.fields.scene.text, long);
assert.equal(input(words).livingMonthlyYen, 2);
assert.equal(words.legacyDecideFirst, "later");
assert.deepEqual(words.legacyDecisions, decisions);
assert.equal(words.fields.next_step.source, "absent");
assert.equal(words.fields.next_step.month, null);
const extra = read({ nextStep: { month: "2025-13", text: "step" }, importantValues: ["x", 4, "y"],
  incomeGrowthYenPerYear: -200, chatSentence: "chat", routePlan: { upliftYen: 0, directionWords: "go" } });
assert.equal(extra.fields.next_step.month, "2025-13");
assert.deepEqual(extra.fields.next_step.marks, needs);
assert.deepEqual(extra.fields.values.items, ["x", "y"]);
assert.deepEqual(extra.fields.values.marks, needs);
assert.equal(extra.fields.route.upliftYen, 0);
assert.equal(extra.fields.chat_sentence.text, "chat");
assert.equal(input(extra).incomeGrowthYenPerYear, -200);

const milestones = { 1: { incomeYen: 789 }, 7: { incomeYen: 999 } };
for (const manual of [true, false, undefined]) {
  const p = read({ milestones, milestonesManual: { 1: { income: manual } } });
  assert.equal(p.fields.milestone_1_income.manual, manual ?? null);
  assert.equal(p.fields.milestone_1_income.value, 789);
  assert.equal(p.fields.milestone_1_income.displayable, manual === true);
  assert.equal(p.fields.milestone_3_income.source, "absent");
  assert.equal(Object.keys(p.fields).length, 39);
}
assert.ok(read({ milestones }, [row("milestone_1_income")]).fields.milestone_1_income.displayable);
for (const pending of [true, false]) {
  const p = read({ milestones, targetIncomeYen: 123 }, pending ? [row("target_income", [], "unconfirmed")] : [],
    { current_income_yen: 456 });
  assert.equal(p.fields.milestone_1_income.displayable, !pending);
}

// 職種に働き方と同じ文字が来ても、旧ラベルからの働き方だけを保持する。
const withTitle = read({},[row("current_job_title")],{current_job_title:"経営者",legacy_work_style:"会社員"});
assert.equal(withTitle.currentJobTitle,"経営者");
assert.deepEqual(withTitle.fields.work_style.codes,["employee"]);
assert.equal(read({},[row("current_job_title")],{current_job_title:"会社員"}).fields.work_style.state,null);
const empty = readPlan({ profile: null, assumptions: null, fieldStates: [] });
assert.equal(Object.keys(empty.fields).length, 39);
assert.ok(!("housing" in input(empty)));
assert.equal(input(empty).age, null);
assert.equal(input(empty).currentAssetsYen, null);
assert.ok(calc(empty).cashflow.currentAssetsMissing);
for (const k of FIELD_KEYS) {
  assert.equal(empty.fields[k].source, "absent");
  assert.equal(displaySource(empty.fields[k]), null);
  assert.deepEqual(empty.fields[k].unreadableCodes, []);
}
for (const state of ["unknown", "undecided"] as const) {
  const p = read({}, FIELD_KEYS.map(k => row(k, [], state)));
  assert.ok(Object.values(p.fields).every(f => f.state === state));
  assert.equal(calc(p).expenses, null);
}
const noAge = read({ monthlyLivingYen: 5, wantDetails: { house: { choice: "賃貸でいく" },
  car: { choice: "2台持ち", budgetYen: 1 }, big: { choice: "ある" } } }, [], {});
assert.equal(calc(noAge).expenses, null);
assert.deepEqual(noAge.fields.monthly_living.marks, ["living_housing_unconfirmed"]);
assert.deepEqual(noAge.fields.housing.marks, ["amount_unreflected"]);
assert.deepEqual(noAge.fields.wish_car.marks, ["two_car_total_unconfirmed"]);
assert.deepEqual(noAge.fields.wish_big.marks, needs);
for (const age of [35, 58, 65, 90, 20.5]) {
  const p = read({ monthlyLivingYen: 1 }, [], { age, current_income_yen: 10000000 });
  assert.equal(input(p).age, age);
  assert.equal(input(p).currentIncomeYen, 10000000);
  if (age === 35 || age === 58) assert.equal(calc(p).calculatedTarget?.grossYen, 10000000);
}
for (const value of ["100", NaN, Infinity]) {
  const f = read({ monthlyLivingYen: value }).fields.monthly_living;
  assert.equal(f.value, null);
  assert.deepEqual(f.marks, needs);
}
const invalid = read({ familyChildCount: 4, scene: 5 });
assert.equal(invalid.fields.family.childCount, null);
assert.deepEqual(invalid.fields.family.marks, needs);
assert.equal(invalid.fields.scene.text, null);
assert.deepEqual(invalid.fields.scene.marks, needs);
function freeze<T>(value: T): T {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}
const frozen = freeze({ profile: null, assumptions: { extra: { future: null },
  wantDetails: { car: { unknown: true, budgetYen: 0 }, future: null }, housingRent: { currentHomeMonthlyYen: null } },
  fieldStates: [row("wish_car", ["maintain"])] });
const before = JSON.stringify(frozen);
calc(readPlan(frozen));
assert.equal(JSON.stringify(frozen), before);
const auto = read({ monthlyLivingYen: 2 }, [{ ...row("monthly_living", [], "auto"), origin: "standard" }]);
assert.equal(auto.fields.monthly_living.state, "auto");
assert.equal(living.fields.monthly_living.state, "legacy");
assert.equal(input(auto).livingMonthlyYen, 2);
const categories = [auto, living].map(p => originCategory(displaySource(p.fields.monthly_living)!));
assert.deepEqual(categories, ["推定", "以前の入力"]);
assert.equal(weakestOrigin(categories), "以前の入力");

// 破損した状態行でも、表示用の保存値と計算に使える値を区別する。
const badChoice = [{ slot: "choice", code: "bad" }];
for (const state of ["confirmed", "auto"] as const) {
  const p = read({ monthlyLivingYen: 200000, pensionMonthlyYen: 50000, spouseIncomeYen: 3000000 },
    [row("monthly_living", ["bad"], state), row("pension_monthly", ["bad"], state),
      row("spouse_income", ["bad"], state)]);
  assert.equal(p.fields.monthly_living.value, 200000);
  assert.deepEqual(p.fields.monthly_living.marks, needs);
  assert.deepEqual(p.fields.monthly_living.unreadableCodes, badChoice);
  assert.equal(input(p).livingMonthlyYen, null);
  assert.equal(input(p).pensionMonthlyYen, 0);
  assert.equal(input(p).spouseIncomeYen, 0);
  for (const f of [p.fields.pension_monthly, p.fields.spouse_income]) {
    assert.deepEqual(f.marks, [...needs, "zero_for_calculation"]);
    assert.deepEqual(f.unreadableCodes, badChoice);
  }
  assert.deepEqual(money(p), baseline);
}
assert.equal(input(read({}, [row("age", ["bad"])])).age, null);
for (const k of ["current_income", "target_income"] as const) {
  const p = read({ milestones, targetIncomeYen: 123 }, [row(k, ["bad"])], { current_income_yen: 456 });
  assert.equal(p.fields.milestone_1_income.displayable, false);
}

for (const state of ["unconfirmed", "undecided", "unset", "unknown"] as const) {
  const removed = state === "unset" || state === "unknown";
  const pending = state === "unconfirmed";
  const p = read({ ...house, scene: "saved" }, [
    row("housing", ["rent", "bad"], state), row("region", ["rural_suburb", "bad"], state),
    row("scene", ["bad", 123 as unknown as string], state), row("age", ["bad"], state),
  ], { age: 35, region: "東京都心" });
  const h = p.fields.housing;
  assert.deepEqual(h.codes, pending ? ["buy"] : []);
  assert.equal(h.legacyText, pending ? "買う" : null);
  assert.equal(h.budgetYen, removed ? null : detail.budgetYen);
  assert.deepEqual(p.fields.region.codes, pending ? ["tokyo_center"] : []);
  assert.equal(p.fields.scene.text, pending ? "saved" : null);
  assert.equal(p.fields.age.value, pending ? 35 : null);
  for (const f of [h, p.fields.region, p.fields.scene, p.fields.age]) {
    assert.deepEqual(f.unreadableCodes, removed ? [] : badChoice);
    assert.deepEqual(f.marks, removed ? [] : needs);
  }
}
console.log("readAdapter tests passed (88 labels, 39 fields)");

// コードなしの確定は本人の言葉があるときだけ。空にした許可外コードでは代用できない。
for (const key of Object.keys(names) as (keyof typeof names)[]) {
  const name = names[key];
  const words = { ...row(key), own_words: "自分で決めた希望" };
  const budget = { wantDetails: { [name]: { budgetYen: 100 } } };
  const timed = name === "house" ? { housingRent: { timingCode: "within_3y" } }
    : { wishTiming: { [name]: "within_3y" } };
  const p = read({ ...budget, ...timed }, [words]);
  assert.deepEqual(p.fields[key].codes, []);
  assert.deepEqual(input(p)[keys[key]]?.codes, []);
  assert.equal(input(p)[keys[key]]?.confirmedWords, true);
  assert.deepEqual(p.fields[key].marks, []);
  assert.equal(calc(p).cashflow.lifetimeYen, name === "travel" ? 5000 : name === "car" ? 500 : 100);
  assert.deepEqual(read({}, [words]).fields[key].marks, name === "house" ? [] : ["budget_later"]);
  assert.deepEqual(read({ wantDetails: { [name]: { budgetYen: 0 } } }, [words]).fields[key].marks, []);
  assert.equal(read(timed, [words]).fields[key].marks.includes("needs_confirmation"), false);
  for (const excluded of [
    read(budget), read(budget, [row(key)]), read(budget, [{ ...words, own_words: "　" }]),
    read(budget, [{ ...words, state: "unconfirmed" }]), read(budget, [{ ...words, state: "auto" }]),
    read(budget, [{ ...words, choice_codes: ["invalid"] }]),
    ...["どれも違う", "ある"].map(choice => read({ wantDetails: { [name]: { choice, budgetYen: 100 } } })),
  ]) {
    assert.ok(excluded.fields[key].marks.includes("needs_confirmation"));
    assert.deepEqual(money(excluded), baseline);
  }
  const other = calc(read({ ...budget, ...timed }, [row(key, ["other"])]));
  assert.deepEqual(other.expenses?.oneTime, name === "car" ?
    [3,4,5,6,7].map(year => ({ key: "car", yen: 20, year })) : [{ key: keys[key], yen: 100, year: 3 }]);
}
assert.deepEqual(money(read(mixed, [{ ...row("housing"), own_words: "家" }])), baseline);
