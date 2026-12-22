import assert from "node:assert";
import { readFileSync } from "node:fs";
import {
  answer, buildChange, classify, closeAction, conflicts, controls, enter, FieldClient, hints,
  expectedSnapshot, saveBasis, impactText, inspectDraft, numberError, numberFields, requestFrom, resolveUncertain, sendChange,
  startDraft, toggleCode, validDefinition, validateNumber, warnings, type Phase, type Services,
} from "../src/lib/fieldSave";
import { fieldDefinitions } from "../src/lib/fieldDefinitions";
import { type Definition, type Field } from "../src/lib/fieldDisplay";
import { type FieldStateRow } from "../src/lib/fieldStates";
import { NUMBER_SPECS, WISH_BUDGET_SPECS } from "../src/lib/format";
import { readPlan } from "../src/lib/readAdapter";
import { EMPTY_PROFILE, type Snapshot } from "../src/lib/userData";
import { SESSION_EXPIRED } from "../src/lib/submission";

const blank: Snapshot = { profile: null, profileVersion: null, plan: null, assumptions: {}, fieldStates: [] };
const row: FieldStateRow = { user_id: "s", field_key: "housing", version: 7, choice_codes: ["buy"],
  own_words: "希望", state: "confirmed", origin: "direct", confidence: null, updated_at: "", approved_at: null };
const snapshot: Snapshot = { profile: { ...EMPTY_PROFILE, age: 40 }, profileVersion: 4, plan: { id: "p", version: 8 },
  assumptions: { housingRent: { timingCode: "within_5y", rentUntilPurchaseYen: 500 },
    wantDetails: { house: { budgetYen: 1000, note: "一言" } } }, fieldStates: [row] };
const amount = { heading: "総額", unit: "総額", boundary: "", spec: WISH_BUDGET_SPECS.house,
  ranges: [{ label: "範囲", yen: 2000 }] };
const monthly = { ...amount, heading: "月額", spec: NUMBER_SPECS.monthlyYen };
const def: Definition = { key: "housing", heading: "住まい", description: "", calculated: true,
  kind: "wish", amount, words: true, unknown: true, undecided: true, remove: true,
  monthly: { rentMonthlyYen: monthly, currentHomeMonthlyYen: monthly, rentUntilPurchaseMonthlyYen: monthly } };
const home = readPlan(snapshot).fields.housing;
const initial = startDraft(home);
const change = (d = initial) => buildChange(home, def, d).change;
assert.equal(inspectDraft(home, def, initial).change, null);
assert.equal(change({ ...initial, codes: ["rent","buy"] }), null);
assert.equal(inspectDraft(home, def, enter(initial, "budgetYen", "1000")).change, null);
assert.equal(change({ ...initial, timing: "bad" as never }), null);
assert.equal(change({ ...initial, state: "auto" as never }), null);
assert.equal(change({ ...initial, codes: ["rent","rent"] }), null);
assert.equal(change({ ...initial, state: "unknown" }), null);
assert.equal(change({ ...initial, words: "　" }), null);
assert.equal(change({ ...initial, words: "字".repeat(501) }), null);
assert.equal(validDefinition({ ...def, options: [{ code: "old", label: "旧" }] }), false);
assert.deepEqual(toggleCode("housing", initial, "rent").codes, ["rent"]);
assert.deepEqual(toggleCode("housing", toggleCode("housing", initial, "rent"), "buy").codes, ["buy"]);
assert.deepEqual(toggleCode("housing", initial, "buy").codes, []);
assert.equal(toggleCode("housing", answer(initial, "unknown"), "buy").state, "confirmed");
for (const state of ["unknown","undecided","unset"] as const) {
  const d = answer(initial, state);
  assert.deepEqual(change(d), { state, origin: null, confidence: null, choice_codes: [],
    own_words: state === "unset" ? null : "希望" });
  assert.equal(warnings(home, def, d).join(""), {
    unset: "保存すると、この項目の答えは、書いた言葉も含めて消えます。ほかの答えはそのままです。以前の一言は残ります。",
    unknown: "保存すると、いま入っている値は消えます。書いた言葉は残ります。",
    undecided: "保存しても、以前入れていた金額は残ります。決めていない間は、計算に入りません。",
  }[state]);
}
assert.equal(change({ ...initial, codes: ["not_buy"] })?.value, undefined);
assert.equal(change({ ...initial, codes: [], words: "" }), null);
assert.deepEqual(numberFields(def, { ...initial, codes: [] }).map(x => x.slot), ["budgetYen"]);
assert.deepEqual(change({ ...initial, codes: [] })?.value, { budget_yen: 1000, timing_code: "within_5y",
  monthly_rent_yen: null, current_home_monthly_yen: null, rent_until_purchase_yen: null });
const rent = toggleCode("housing", initial, "rent");
assert.equal(warnings(home, def, rent).join(""), "保存すると、総額・月額・時期は消えます。");
assert.deepEqual(change(enter(rent, "rentMonthlyYen", "0"))?.value, { budget_yen: null, timing_code: null,
  monthly_rent_yen: 0, current_home_monthly_yen: null, rent_until_purchase_yen: null });
const stay = toggleCode("housing", initial, "stay_current");
assert.equal(change(stay)?.value, undefined);
assert.equal(warnings(home, def, stay).join(""), "");
for (const v of [null, 0, 123]) {
  const same = { ...home, codes: ["stay_current" as const], currentHomeMonthlyYen: v };
  const d = startDraft(same);
  assert.equal(buildChange(same, def, d).change?.value, undefined);
  assert.deepEqual(buildChange(same, def, enter(d, "currentHomeMonthlyYen", v === null ? null : String(v))).change?.value,
    { current_home_monthly_yen: v });
}
const later = enter(initial, "budgetYen", null);
assert.equal(warnings(home, def, later).join(""), "保存すると、以前入れていた金額は消えます。希望はそのまま残ります。");
assert.equal(change(enter(initial, "budgetYen", "")), null);
for (const timing of [null, "timing_undecided", "within_5y"] as const) {
  const result = change({ ...later, timing });
  assert.deepEqual(result?.value, { budget_yen: null, timing_code: timing, current_home_monthly_yen: null,
    monthly_rent_yen: null, rent_until_purchase_yen: 500 });
  assert.deepEqual(result?.choice_codes, ["buy"]);
  assert.equal(result?.own_words, "希望");
}
const range = enter(initial, "budgetYen", "2000", "範囲");
assert.equal(change(range)?.origin, "range");
assert.equal(change(enter(range, "rentUntilPurchaseMonthlyYen", "1"))?.origin, "direct");
assert.equal(change(enter(enter(initial, "budgetYen", "1"), "budgetYen", "2000", "範囲"))?.origin, "direct");
assert.equal(numberError("error", false, false), null);
assert.equal(numberError("error", true, false), "error");
assert.equal(numberError("error", false, true), "error");
assert.equal(closeAction(true, false, "cancel"), "warn");
assert.equal(closeAction(true, true, "background"), "warn");
assert.equal(closeAction(true, true, "cancel"), "close");
assert.equal(closeAction(true, true, "related"), "warn");
assert.equal(impactText(def, initial), null);
assert.equal(impactText(def, initial, () => "ageMissing"), hints.ageMissing);
assert.equal(impactText(def, initial, () => null), hints.choiceImpact);
assert.equal(impactText(def, initial, () => "保存すると、変わります。"), "保存すると、変わります。");

const fields = readPlan(blank).fields;
for (const key of ["wish_car","wish_big","wish_travel","housing","wish_oldage","wish_education"] as const) {
  const d = { ...startDraft(fields[key]), words: "希望" };
  for (const v of [null, "0", "123"]) {
    const result = buildChange(fields[key], { ...def, key }, enter(d, "budgetYen", v));
    assert.ok(result.change && !result.change.choice_codes?.length);
    assert.equal(warnings(fields[key], { ...def, key }, enter(d, "budgetYen", v)).join(""), "");
  }
}
const ageDef: Definition = { ...def, key: "age", kind: "number", amount: { ...amount, spec: "age" },
  unknown: false, undecided: false, words: false };
assert.equal(validDefinition({ ...ageDef, unknown: true }), false);
assert.equal(validDefinition({ ...ageDef, undecided: true }), false);
assert.equal(validDefinition({ ...ageDef, key: "family", kind: "choice", undecided: true }), false);
const oldAge = readPlan(snapshot).fields.age;
assert.equal(startDraft({ ...oldAge, value: 100 }).numbers.value.raw, "100");
assert.equal(inspectDraft(oldAge, ageDef, enter(startDraft(oldAge), "value", "100")).change, null);
for (const state of ["legacy","auto","unconfirmed","confirmed"] as const) {
  const f = { ...oldAge, state };
  const result = inspectDraft(f, ageDef, startDraft(f));
  assert.equal(!!result.change, state !== "confirmed");
  if (result.change) assert.equal(result.change.origin, "direct");
}
const living = readPlan({ ...blank, assumptions: { monthlyLivingYen: 1000 } }).fields.monthly_living;
const livingDef: Definition = { ...ageDef, key: "monthly_living", amount: monthly, unknown: true };
const draft = startDraft(living);
assert.equal(inspectDraft(living, livingDef, draft).change, null);
assert.ok(inspectDraft(living, livingDef, { ...draft, living: "excludes" }).change);
assert.equal(inspectDraft(living, livingDef, { ...draft, living: "includes" }).change, null);
assert.ok(inspectDraft(living, livingDef, enter({ ...draft, living: "includes" }, "value", "900")).change);
assert.ok(inspectDraft(living, livingDef, answer(draft, "unknown")).change);
assert.ok(inspectDraft(living, livingDef, answer(draft, "unset")).change);
const pair = readPlan({ ...blank, assumptions: { wantDetails: { car: { choice: "2台持ち", budgetYen: 1000 } } } }).fields.wish_car;
const carDef = { ...def, key: pair.key };
assert.equal(inspectDraft(pair, carDef, startDraft(pair)).change, null);
assert.equal(inspectDraft(pair, carDef, { ...startDraft(pair), words: "追記" }).change, null);
assert.ok(inspectDraft(pair, carDef, enter(startDraft(pair), "budgetYen", "2000")).change);
assert.equal(buildChange(pair, carDef, { ...startDraft(pair), codes: ["maintain","replace"] }).change, null);
const bad: Field = { ...home, marks: ["needs_confirmation"] };
assert.deepEqual(startDraft(bad).codes, []);
assert.equal(inspectDraft(bad, def, startDraft(bad)).confirm, false);
const legacyText = "旧".repeat(501);
assert.equal(startDraft({ ...fields.scene, text: legacyText }).text, legacyText);
const valuesDef: Definition = { ...ageDef, key: "values", kind: "values", itemActions: { add: "+", remove: "-" } };
for (const items of [[], ["  "], ["字".repeat(201)], Array(11).fill("字")])
  assert.equal(buildChange(fields.values, valuesDef, { ...startDraft(fields.values), items }).change, null);
assert.ok(buildChange(fields.values, valuesDef, { ...startDraft(fields.values), items: ["字".repeat(200)] }).change);

for (const key of ["income_after_60","education_abroad"] as const) {
  const definition: Definition = { ...def, key, kind: "choice", words: false };
  assert.deepEqual(buildChange(fields[key], definition, answer(startDraft(fields[key]), "undecided")).change,
    { state: "undecided", choice_codes: [], origin: null, confidence: null, own_words: null });
}
// 警告は連結後の全文で検査する。欠落・重複・付け間違いも検出する。
assert.equal(warnings(fields.housing, def, answer(startDraft(fields.housing), "undecided")).join(""),
  "決めていない間は、計算に入りません。");
assert.equal(warnings(home, def, toggleCode("housing", initial, "not_buy")).join(""),
  "保存しても、以前入れていた金額は残ります。計算には入りません。");
assert.equal(warnings(home, def, { ...initial, codes: [] }).join(""), "保存すると、月額は消えます。");
assert.equal(warnings(oldAge, ageDef, answer(startDraft(oldAge), "unset")).join(""),
  "保存すると、入れた年齢は消えます。年齢がない間は、必要な年収は出ません。ほかの答えはそのままです。");
const education = readPlan({ ...blank, fieldStates: [{ ...row, field_key: "wish_education", choice_codes: ["public"] }] }).fields.wish_education;
assert.equal(warnings(education, { ...def, key: education.key }, answer(startDraft(education), "unset")).join(""),
  "保存すると、この項目の答えは、書いた言葉も含めて消えます。ほかの答えはそのままです。留学は別の行のまま残ります。");
for (const [key, code] of [["income_after_60","keep"], ["education_abroad","want"]] as const) {
  const f = readPlan({ ...blank, fieldStates: [{ ...row, field_key: key, choice_codes: [code], own_words: null }] }).fields[key];
  const definition: Definition = { ...def, key, kind: "choice", words: false };
  assert.equal(warnings(f, definition, answer(startDraft(f), "undecided")).join(""),
    "保存すると、いま選んでいる答えは消えます。");
  assert.deepEqual(warnings(fields[key], definition, answer(startDraft(fields[key]), "undecided")), []);
}
const familyDef: Definition = { ...def, key: "family", kind: "choice", undecided: false, calculated: false };
const family = readPlan({ ...blank, assumptions: { familyChildCount: 2 },
  fieldStates: [{ ...row, field_key: "family", choice_codes: ["partner", "children"] }] }).fields.family;
for (const codes of [["partner"], ["alone"], ["other"], []]) {
  const d = { ...startDraft(family), codes };
  assert.deepEqual(buildChange(family, familyDef, d).change?.value, { child_count: null });
  assert.equal(warnings(family, familyDef, d).join(""), "この内容で保存すると、入れていた子どもの数は消えます。");
  assert.deepEqual(warnings(family, familyDef, toggleCode("family", d, "children")), []);
  assert.deepEqual(warnings({ ...family, childCount: null }, familyDef, d), []);
}
assert.equal(validDefinition(def), true);
assert.equal(validDefinition({ ...def, monthly: undefined }), false);
for (const slot of ["rentMonthlyYen", "currentHomeMonthlyYen", "rentUntilPurchaseMonthlyYen"] as const)
  assert.equal(validDefinition({ ...def, monthly: { ...def.monthly, [slot]: undefined } }), false);
for (const key of ["wish_education", "wish_car", "wish_big", "wish_oldage", "wish_travel"] as const)
  assert.equal(validDefinition({ ...def, key, monthly: undefined }), true);

const previous = readFileSync("supabase/migrations/0011_car_payment.sql", "utf8");
const migration = readFileSync("supabase/migrations/0012_provisional_plan.sql", "utf8");
for (const match of previous.matchAll(/create or replace function [^{]+?returns [^\n]+/g))
  assert.ok(migration.includes(match[0]));
assert.deepEqual([...migration.matchAll(/create or replace function public.(\w+)/g)].map(m=>m[1]),
  ["door7_codes","door7_check_plan","door8_change","door8_value"]);
// 冒頭の移行時検査は保存 RPC の例外ではない。再定義された door7_codes から照合する。
const firstFunction = migration.indexOf("create or replace function public.door7_codes(");
assert.ok(firstFunction >= 0);
const sql = migration.slice(firstFunction);
const sqlConflicts = [...sql.matchAll(/raise exception '([^']+競合しました)'/g)].map(m => m[1]);
assert.deepEqual(sqlConflicts.sort(), [...conflicts].sort());
const fail = (message: string) => ({ error: { message }, data: null });
for (const message of conflicts) {
  assert.equal(classify(fail(message)).kind, "conflict");
  assert.equal(classify(fail(message + "。")).kind, "uncertain");
}
assert.equal(classify(fail("ログインが必要です")).kind, "expired");
assert.deepEqual(classify(fail("値が必要です")), { kind: "rejected", reason: "数字を入れてから保存してください。" });
assert.equal(classify(fail("TypeError")).kind, "uncertain");
assert.equal(classify(fail("秘密です")).kind, "uncertain");
const expectedReasons = new Map([
  ["選択コードは配列で指定してください", "選んだ内容のままでは保存できません。選び直してください。"],
  ["選択コードまたは組み合わせが不正です", "選んだ内容のままでは保存できません。選び直してください。"],
  ["文章の形式・長さ・空白を確認してください", "書いた文章を保存できませんでした。空白だけになっていないか、長さを見直してください。"],
  ["連絡先を含む文章は保存できません", "電話番号やメールアドレスのような連絡先は、ここには書けません。連絡先を消してから保存してください。"],
  ["計画の保存先がオブジェクトではありません", "この内容では保存できませんでした。内容を見直して、もう一度お試しください。"],
  ["計画の金額・利率または形式が不正です", "金額を保存できませんでした。数字を見直してください。"],
  ["計画の項目の形式が不正です", "この内容では保存できませんでした。内容を見直して、もう一度お試しください。"],
  ["年収の増減は数値で指定してください", "年収の増減は、数字で入れてください。"],
  ["年収の増減が範囲外または整数ではありません", "年収の増減を保存できませんでした。数字を見直してください。"],
  ["子どもの人数が不正です", "子どもの数は、1人、2人、3人以上から選んでください。"],
  ["家賃または上乗せ額が範囲外または整数ではありません", "金額を保存できませんでした。数字を見直してください。"],
  ["一歩の年月または本文が不正です", "年月と、書いた内容を見直してください。"],
  ["大事にしたいことは配列で指定してください", "この内容では保存できませんでした。内容を見直して、もう一度お試しください。"],
  ["大事にしたいことの件数が不正です", "大事にしたいことは、1件から10件までです。"],
  ["節目の手修正印が不正です", "この内容では保存できませんでした。内容を見直して、もう一度お試しください。"],
  ["項目・状態または保存形式が不正です", "この内容では保存できませんでした。内容を見直して、もう一度お試しください。"],
  ["出どころまたは確度が不正です", "この内容では保存できませんでした。内容を見直して、もう一度お試しください。"],
  ["この項目または出どころでは自動保存できません", "この内容では保存できませんでした。内容を見直して、もう一度お試しください。"],
  ["否定の選択は本人の確定が必要です", "選んだ内容のままでは保存できません。選び直してください。"],
  ["状態または否定の選択と値が一致しません", "選んだ内容のままでは保存できません。選び直してください。"],
  ["この項目に値は指定できません", "この内容では保存できませんでした。内容を見直して、もう一度お試しください。"],
  ["子どもが未選択です", "子どもの数を入れるには、「子ども」を選んでください。"],
  ["今の家の月額は住み続ける場合のみ指定できます", "選んだ内容のままでは保存できません。選び直してください。"],
  ["住まいの選択と家賃が一致しません", "選んだ内容のままでは保存できません。選び直してください。"],
  ["方向と条件は配列で指定してください", "この内容では保存できませんでした。内容を見直して、もう一度お試しください。"],
  ["未対応の項目です", "この内容では保存できませんでした。内容を見直して、もう一度お試しください。"],
  ["値に未対応のキーがあります", "この内容では保存できませんでした。内容を見直して、もう一度お試しください。"],
  ["この項目に別の言葉は保存できません", "この項目には、言葉を足せません。言葉を消してから保存してください。"],
  ["値が必要です", "数字を入れてから保存してください。"],
  ["選択または言葉が必要です", "どれかを選ぶか、言葉で書いてください。"],
  ["年齢または金額が範囲外または整数ではありません", "数字を保存できませんでした。年齢は18歳から85歳の間で、金額は数字を見直してください。"],
  ["年齢が範囲外です", "年齢は18歳から85歳の間で入れてください。"],
  ["保存する値の形式または範囲が不正です", "この内容では保存できませんでした。内容を見直して、もう一度お試しください。"],
]);
assert.equal(expectedReasons.size, 33);
for (const [message, reason] of expectedReasons) {
  assert.deepEqual(classify(fail(message)), { kind: "rejected", reason });
  assert.deepEqual(classify(fail(message + "。")), { kind: "rejected", reason });
}
const messages = [...sql.matchAll(/raise exception '([^']+)'/g)].map(m => m[1]);
assert.equal(messages.filter(m => m.startsWith("選択コード")).length, 2);
for (const old of previous.slice(previous.indexOf("create or replace")).matchAll(/raise exception '([^']+)'/g))
  assert.ok(messages.includes(old[1]));
for (const message of messages) {
  if (!conflicts.includes(message) && message !== "ログインが必要です")
    assert.deepEqual(classify(fail(message)), { kind: "rejected", reason: expectedReasons.get(message) }, message);
}
// 0007 の定義を引き続き使う補助関数だけを対象にする。
const helpers = readFileSync("supabase/migrations/0007_field_save_rpc.sql", "utf8");
const reasons7 = ["text", "put"].flatMap(name => {
  const start = helpers.indexOf("create function public.door7_" + name + "(");
  const end = helpers.indexOf("end $$;", start);
  assert.ok(start >= 0 && end > start);
  return [...helpers.slice(start, end).matchAll(/raise exception '([^']+)'/g)].map(m => m[1]);
});
assert.equal(reasons7.length, 3);
for (const reason of reasons7) {
  const expected = expectedReasons.get(reason);
  assert.deepEqual(classify(fail(reason)), { kind: "rejected", reason: expected });
}
assert.deepEqual(classify(fail("選択または言葉が必要です")), { kind: "rejected", reason: "どれかを選ぶか、言葉で書いてください。" });
assert.equal(classify(fail("選択コードの未知のエラー")).kind, "uncertain");
const ok = { error: null, data: { field_version: 8, profile_version: null, plan_version: null } };
for (const data of [null, [], [ok.data], {}, { ...ok.data, field_version: "1" }, { ...ok.data, field_version: 0 },
  { ...ok.data, profile_version: 1.2 }, { ...ok.data, plan_version: 2 ** 53 }]) {
  assert.equal(classify({ error: null, data }).kind, "uncertain");
}
const args = requestFrom(snapshot, "housing", change(range)!);
assert.deepEqual([args.p_expected_field_version, args.p_expected_profile_version, args.p_expected_plan_version], [7,4,8]);
const emptyArgs = requestFrom(blank, "age", { state: "confirmed", origin: "direct", value: { age: 30 } });
assert.deepEqual([emptyArgs.p_expected_field_version, emptyArgs.p_expected_profile_version, emptyArgs.p_expected_plan_version], [null,null,null]);
assert.equal(resolveUncertain(home, home, args.p_change), "unchanged");
assert.equal(resolveUncertain(home, { ...home, version: 8 }, args.p_change), "compare");
assert.equal(resolveUncertain(home, { ...home, version: 8, budgetYen: 2000, origin: "range" }, args.p_change), "same");
const current = { ...home, version: 8, budgetYen: 333, timing: null, legacyNote: "別", currentHomeMonthlyYen: 45 };
assert.equal(resolveUncertain(home, { ...current, codes: ["stay_current"] }, change(stay)!), "same");
assert.equal(resolveUncertain(home, { ...current, codes: ["stay_current"] },
  change(enter(stay, "currentHomeMonthlyYen", null))!), "compare");
assert.equal(resolveUncertain(home, { ...current, codes: ["not_buy"] }, change({ ...initial, codes: ["not_buy"] })!), "same");
assert.equal(resolveUncertain(home, { ...current, state: "undecided", origin: null, codes: [] },
  change(answer(initial,"undecided"))!), "same");

// 全状態・再取得理由・未保存有無で、文言と操作の組み合わせを固定する。
const retrySave = "もう一度保存する";
const loadLatest = "最新の内容を読み込む";
const readAgain = "もう一度読み込む";
const retryReadHelp = "最新の内容を読み込めませんでした。直した内容は、この画面に残っています。通信を確かめて、もう一度読み込んでください。";
const loadingHelp = "最新の内容を読み込んでいます…";
const inactive = { close: false, editable: false, cancel: false, reload: null, retry: null, compare: false };
const editable = { ...inactive, editable: true, cancel: true };
const reloadable = { ...inactive, cancel: true, reload: loadLatest };
const failedRead = { ...inactive, cancel: true, reload: readAgain };
const phases: [Phase, string, Omit<ReturnType<typeof controls>, "message">][] = [
  [{ kind: "clean" }, "", editable],
  [{ kind: "dirty" }, "", editable],
  [{ kind: "stale" }, "", inactive],
  [{ kind: "saving" }, "保存しています…", inactive],
  [{ kind: "success" }, "試験を保存しました", { ...inactive, close: true }],
  [{ kind: "same" }, "いま保存されている内容は、直した内容と同じです。", { ...inactive, close: true }],
  [{ kind: "rejected", reason: "理由。" }, "理由。　直した内容は、この画面に残っています。", editable],
  [{ kind: "before" }, "保存できませんでした。直した内容は、この画面に残っています。", { ...editable, retry: retrySave }],
  [{ kind: "unchanged" }, "保存されていませんでした。直した内容は、この画面に残っています。", { ...editable, retry: retrySave }],
  [{ kind: "conflict" }, "この項目は、別の画面で先に保存されていました。直した内容は、この画面に残っています。最新の内容を読み込んで、見比べてください。", reloadable],
  [{ kind: "uncertain" }, "保存できたか確かめられませんでした。直した内容は、この画面に残っています。最新の内容を読み込んで確かめてください。", reloadable],
  // 仕様変更に伴う更新：保存内容を見比べる案内。
  [{ kind: "compare" }, "いま保存されている内容を読み込みました。直した内容も残っています。見比べて、どちらにするか選んでください。",
    { ...inactive, cancel: true, compare: true }],
  [{ kind: "expired" }, "ログインが切れました。もう一度ログインリンクを開いてください。", { ...inactive, cancel: true }],
  [{ kind: "loading", reason: "conflict" }, loadingHelp, inactive],
  [{ kind: "loading", reason: "uncertain" }, loadingHelp, inactive],
  [{ kind: "loading", reason: "saved" }, loadingHelp, inactive],
  [{ kind: "loadFailed", reason: "conflict" }, retryReadHelp, failedRead],
  [{ kind: "loadFailed", reason: "uncertain" }, retryReadHelp, failedRead],
  [{ kind: "loadFailed", reason: "saved" }, "保存はできました。ただ、最新の表示を読み込めませんでした。読み込めるまで、入力と保存は止めています。",
    { ...inactive, reload: readAgain }],
];
for (const [phase, text, buttons] of phases) {
  for (const dirty of [false, true]) {
    const message = phase.kind === "expired" && dirty
      ? "ログインが切れました。直していた内容は保存されていません。もう一度ログインリンクを開いてください。" : text;
    assert.deepEqual(controls(phase, "試験", dirty), { ...buttons, message }, phase.kind);
  }
  assert.equal(expectedSnapshot(blank, phase, null), blank);
  assert.equal(expectedSnapshot(blank, phase, snapshot),
    phase.kind === "compare" || phase.kind === "unchanged" ? snapshot : blank);
}

// PR #23: 空欄は操作後だけ、保存済みの範囲外の値は最初から表示する。
for (const [field, config] of [
  [fields.age, ageDef.amount!], [fields.current_income, { ...amount, spec: NUMBER_SPECS.annualIncomeYen }],
] as const) {
  const entry = startDraft(field).numbers.value;
  const parsed = validateNumber(config, entry, false, true);
  if (parsed.ok) throw Error("empty required number");
  assert.equal(numberError(parsed.message, false, false, entry), null);
  assert.equal(numberError(parsed.message, true, false, entry), hints.empty);
  assert.equal(numberError(parsed.message, false, true, entry), hints.empty);
  const cleared = enter(startDraft(field), "value", "").numbers.value;
  assert.equal(numberError(parsed.message, false, false, cleared), null);
}
{
  const entry = startDraft({ ...oldAge, value: 100 }).numbers.value;
  const parsed = validateNumber(ageDef.amount!, entry, true, true);
  if (parsed.ok) throw Error("out-of-range legacy age");
  assert.equal(numberError(parsed.message, false, false, entry), parsed.message);
  assert.equal(numberError(parsed.message, false, false, { ...entry, method: "direct" }), null);
}

// 単一・排他違反は選び直す。内部のコードや検査用語を表示しない。
for (const [field, definition] of [
  [{ ...pair, codes: ["maintain", "replace"] }, carDef],
  [{ ...home, codes: ["buy", "rent"] }, def],
] as const) {
  const model = inspectDraft(field, definition, startDraft(field));
  assert.equal(model.change, null);
  assert.equal(model.error, hints.reselect);
  assert.equal(model.repairCodes, true);
}
assert.deepEqual(classify(fail("選択コードまたは組み合わせが不正です")), { kind: "rejected", reason: hints.reselect });

const sheetSource = readFileSync("src/components/FieldEditSheet.tsx", "utf8");
const endChips = sheetSource.indexOf("{!choices && fallbackChips");
for (const input of ["<NumberEditor ", "<textarea aria-label={def.heading}", "＋言葉で足す"]) {
  const index = sheetSource.indexOf(input);
  assert.ok(index >= 0 && index < endChips, input);
}
assert.ok(endChips < sheetSource.indexOf("{def.remove &&"));

for (const field of [fields.monthly_living, { ...fields.monthly_living, state: "unset" as const }]) {
  assert.deepEqual(warnings(field, livingDef, answer(startDraft(field), "unknown")), []);
}
const zeroLiving = { ...living, value: 0 };
assert.deepEqual(warnings(zeroLiving, livingDef, answer(startDraft(zeroLiving), "unknown")), [hints.unknown]);
const wordsOnly = { ...fields.housing, ownWords: "希望", state: "confirmed" as const };
assert.deepEqual(warnings(wordsOnly, def, answer(startDraft(wordsOnly), "unknown")), [hints.words]);

const milestoneDef: Definition = { ...livingDef, key: "milestone_1_income", amount, unknown: false, remove: false };
for (const incomeYen of [0, 1000]) {
  const f = readPlan({ ...blank, assumptions: { milestones: { 1: { incomeYen } } } }).fields.milestone_1_income;
  assert.equal(f.displayable, false);
  const initialMilestone = startDraft(f);
  assert.equal(initialMilestone.numbers.value.raw, null);
  const model = inspectDraft(f, milestoneDef, initialMilestone);
  assert.equal(model.confirm, false);
  assert.equal(model.change, null);
  assert.ok(inspectDraft(f, milestoneDef, enter(initialMilestone, "value", "0")).change);
  const visible = { ...f, displayable: true };
  assert.ok(inspectDraft(visible, milestoneDef, startDraft(visible)).change);
}

const refreshed: Snapshot = { ...snapshot, fieldStates: [{ ...row, version: 8 },
  { ...row, field_key: "age", choice_codes: [], version: 8 }] };
const base: Services = {
  current: () => true, submit: async send => send(), rpc: async () => ok,
  load: async () => ({ ok: true, data: refreshed }), publish: () => {},
};
function deferred<T>() {
  let release!: (v: T) => void;
  const promise = new Promise<T>(resolve => { release = resolve; });
  return { promise, release };
}
// PR #23: 共有版だけ追随する。別画面が後続項目を先に保存したら、元の項目版で競合させる。
async function sharedVersionTests() {
  const change = { state: "confirmed", origin: "direct", value: { yen: 0 } } as const;
  for (const [first, second] of [
    ["monthly_living", "pension_monthly"], ["current_income", "current_assets"],
  ] as const) {
    const profile = first === "current_income";
    for (const concurrent of [false, true]) {
      const start: Snapshot = { ...snapshot, plan: { id: "p", version: 7 },
        fieldStates: [{ ...row, field_key: second, choice_codes: [], own_words: null, version: 3 }] };
      const next: Snapshot = { ...start, plan: { id: "p", version: profile ? 7 : 8 },
        profileVersion: profile ? 5 : 4,
        fieldStates: [{ ...row, field_key: first, choice_codes: [], version: 1 },
          { ...start.fieldStates[0], version: concurrent ? 4 : 3 }] };
      const sent: Parameters<Services["rpc"]>[1][] = [];
      const client = new FieldClient({ ...base, rpc: async (_, request) => {
        sent.push(request);
        if (request.p_field_key === second && request.p_expected_field_version !== next.fieldStates[1].version)
          return fail(conflicts[2]);
        return { error: null, data: { field_version: request.p_field_key === first ? 1 : 4,
          plan_version: profile ? null : 7 + sent.length, profile_version: profile ? 4 + sent.length : null } };
      }, load: async () => ({ ok: true, data: sent.length === 1 ? next : {
        ...next, plan: { id: "p", version: profile ? 7 : 9 }, profileVersion: profile ? 6 : 4,
        fieldStates: [next.fieldStates[0], { ...next.fieldStates[1], version: 4 }],
      } }) });
      const results = await Promise.all([client.save(start, first, change), client.save(start, second, change)]);
      assert.deepEqual(results.map(r => r.kind), ["success", concurrent ? "compare" : "success"]);
      if (concurrent) {
        assert.equal(sent.length, 1); // 項目版の変化が既に見えているので RPC 前に見比べる。
        continue;
      }
      assert.deepEqual(sent.map(r => [r.p_field_key, r.p_expected_plan_version, r.p_expected_profile_version,
        r.p_expected_field_version]), [[first, 7, 4, null], [second, profile ? 7 : 8, profile ? 5 : 4, 3]]);
      assert.deepEqual(sent[1].p_change, change);
    }
  }

  // 先行項目の競合・結果不明・再読込失敗は後続に転用しない。入力を保持して明示的に再試行する。
  for (const reason of ["conflict", "uncertain", "loadFailed"] as const) {
    const requests: Parameters<Services["rpc"]>[1][] = [];
    let reads = 0;
    const client = new FieldClient({ ...base, rpc: async (_, request) => {
      requests.push(request);
      if (request.p_field_key === "housing" && reason !== "loadFailed")
        return fail(reason === "conflict" ? conflicts[1] : "offline");
      return ok;
    }, load: async () => {
      if (++reads === 1 && reason === "loadFailed") return { ok: false, message: "offline" };
      return { ok: true, data: { ...refreshed, plan: { id: "p", version: 9 } } };
    } });
    const first = client.save(snapshot, "housing", args.p_change);
    const second = client.save(snapshot, "age", emptyArgs.p_change);
    assert.equal((await first).kind, reason);
    const unsent = await second;
    assert.equal(unsent.kind, "before");
    const ui = controls(unsent, "年齢", true);
    assert.ok(ui.editable && ui.retry && !ui.close && !ui.reload);
    await client.reload();
    assert.equal(requests.length, 1);
    assert.equal((await client.save(snapshot, "age", emptyArgs.p_change)).kind, "success");
    assert.equal(requests.length, 2);
    assert.deepEqual(requests[1].p_change, emptyArgs.p_change);
    assert.equal(requests[1].p_expected_field_version, null);
    assert.equal(requests[1].p_expected_plan_version, 8); // 年齢のプロフィール版は同じ。計画版も下書き正本のまま。
  }
}


// 第二レビュー: 共有版だけを進めてよい条件。null は比較時だけ 0 とみなす。
type Request = Parameters<Services["rpc"]>[1];
const direct = { state: "confirmed", origin: "direct", value: { yen: 500 } } as const;
const plan7: Snapshot = { ...blank, plan: { id: "p", version: 7 }, assumptions: { pensionMonthlyYen: 10 } };
const plan8: Snapshot = { ...plan7, plan: { id: "p", version: 8 }, assumptions: { pensionMonthlyYen: 20 } };
const updated = (field_key: Request["p_field_key"], version = 1): FieldStateRow =>
  ({ ...row, field_key, version, choice_codes: [], own_words: null });
const saved = (field_version = 1, plan_version: number | null = null, profile_version: number | null = null) =>
  ({ error: null, data: { field_version, plan_version, profile_version } });

async function checkSharedWrites() {
  // A1/A2: 先行項目の種類にかかわらず、後続の計画側だけに入った旧経路の変更を守る。
  // A3: 先行競合で未送信になった後続を、再取得後に明示的に再試行する。
  for (const scenario of ["A1", "A2", "A3"] as const) {
    const first = scenario === "A2" ? "current_income" : "monthly_living";
    const external: Snapshot = { ...plan8, fieldStates: [updated(first)],
      plan: { id: "p", version: scenario === "A1" ? 9 : 8 },
      ...(scenario === "A2" && { profileVersion: 1, profile: { ...EMPTY_PROFILE, current_income_yen: 500 } }) };
    const sent: Request[] = [];
    let reads = 0;
    const client = new FieldClient({ ...base, rpc: async (_, r) => {
      sent.push(r);
      if (r.p_field_key === first) {
        if (scenario === "A3") return fail(conflicts[1]);
        return scenario === "A1" ? saved(1, 8) : saved(1, null, 1);
      }
      return saved(1, 10);
    }, load: async () => {
      reads++;
      return { ok: true, data: sent.length === 1 ? external : { ...external, plan: { id: "p", version: 10 },
        assumptions: { pensionMonthlyYen: 500 }, fieldStates: [...external.fieldStates, updated("pension_monthly")] } };
    } });
    const lead = client.save(plan7, first, direct);
    const next = () => client.save(plan7, "pension_monthly", direct);
    const queued = next();
    assert.equal((await lead).kind, scenario === "A3" ? "conflict" : "success");
    let result = await queued;
    if (scenario === "A3") {
      assert.equal(result.kind, "before");
      assert.equal((await client.reload()).kind, "compare");
      result = await next();
    }
    assert.equal(result.kind, "compare", scenario);
    assert.equal(sent.length, 1);
    assert.equal(reads, 2);
    assert.equal(client.latest?.assumptions.pensionMonthlyYen, 20);
    const chosen = expectedSnapshot(plan7, result, client.latest);
    assert.equal((await client.save(chosen, "pension_monthly", direct)).kind, "success");
    assert.equal(sent[1].p_expected_plan_version, external.plan!.version);
    assert.equal(sent[1].p_expected_field_version, null);
  }
  // 部分投影では見落とす削除対象の予算。読み直し失敗後も下書きと競合の理由を保持。
  for (const state of ["unset", "unknown"] as const) {
    let reads = 0;
    const newer: Snapshot = { ...snapshot, plan: { id: "p", version: 9 },
      assumptions: { ...snapshot.assumptions, wantDetails: { house: { budgetYen: 0, note: "一言" } } } };
    const client = new FieldClient({ ...base, rpc: async () => { throw Error("unexpected send"); },
      load: async () => ++reads === 1 ? { ok: false, message: "offline" } : { ok: true, data: newer } });
    client.latest = newer;
    const phase = await client.save(snapshot, "housing", { state });
    assert.deepEqual(phase, { kind: "loadFailed", reason: "conflict" });
    assert.equal(expectedSnapshot(snapshot, phase, client.latest), snapshot);
    assert.equal((await client.reload()).kind, "compare");
  }

  // 対象外の変更を挟んだ3件。行なしから作成、2件目と3件目は直前の共有版へ。
  {
    const sent: Request[] = [];
    const client = new FieldClient({ ...base, rpc: async (_, r) => {
      sent.push(r);
      return saved(1, sent.length);
    }, load: async () => ({ ok: true, data: { ...blank, plan: { id: "p", version: sent.length + 1 },
      assumptions: { scene: "別項目" }, fieldStates: sent.map(r => updated(r.p_field_key)) } }) });
    const results = await Promise.all((["monthly_living", "pension_monthly", "spouse_income"] as const)
      .map(key => client.save(blank, key, direct)));
    assert.deepEqual(results.map(r => r.kind), ["success", "success", "success"]);
    assert.deepEqual(sent.map(r => [r.p_expected_plan_version, r.p_expected_field_version]),
      [[null,null], [2,null], [3,null]]);
  }
  const newerProfile: Snapshot = { ...plan7, profileVersion: 5, profile: { ...EMPTY_PROFILE, age: 40 } };
  const changedProfile: Snapshot = { ...newerProfile, profileVersion: 6, profile: { ...EMPTY_PROFILE, age: 41 } };
  for (const [draft, latest, key] of [
    [plan8, plan7, "pension_monthly"], [changedProfile, newerProfile, "age"],
    [plan7, plan8, "region"], [plan8, plan7, "work_style"], [blank, changedProfile, "income_after_60"],
    [changedProfile, blank, "education_abroad"], [newerProfile, plan8, "current_income"],
    [plan7, newerProfile, "monthly_living"],
  ] as const) {
    const sent: Request[] = [];
    const client = new FieldClient({ ...base, rpc: async (_, r) => { sent.push(r); return saved(); },
      load: async () => ({ ok: true, data: { ...draft, fieldStates: [updated(key)] } }) });
    client.latest = latest;
    assert.equal((await client.save(draft, key, { state: "unset" })).kind, "success");
    assert.deepEqual(sent[0], requestFrom(draft, key, { state: "unset" }));
  }
  assert.equal(saveBasis(newerProfile, changedProfile, readPlan(newerProfile).fields.age), null);
  assert.equal(saveBasis(blank, newerProfile, fields.current_assets), newerProfile);
  assert.equal(saveBasis(blank, newerProfile, fields.monthly_saving), newerProfile);
  // 共有版が同じなら送信時の項目版照合に任せる。
  const client = new FieldClient({ ...base, rpc: async (_, r) =>
    r.p_expected_field_version === null ? fail(conflicts[2]) : saved() });
  client.latest = { ...plan7, fieldStates: [updated("pension_monthly")] };
  assert.equal((await client.save(plan7, "pension_monthly", direct)).kind, "conflict");
}

// 同じ項目版であっても比較する情報を固定する。節目の表示可否だけは対象外。
for (const delta of [
  { source: "legacy" }, { state: "auto" }, { origin: "range" }, { confidence: "high" }, { version: 6 },
  { ownWords: "別" }, { legacyText: "旧" }, { marks: ["needs_confirmation"] },
  { unreadableCodes: [{ slot: "choice", code: "bad" }] }, { codes: ["replace"] },
  { timing: null }, { currentHomeMonthlyYen: 0 }, { rentMonthlyYen: 0 },
  { rentUntilPurchaseMonthlyYen: null }, { budgetYen: null },
] as const) {
  assert.equal(saveBasis(snapshot, { ...snapshot, plan: { id: "p", version: 9 } }, { ...home, ...delta }), null);
}
const milestone = fields.milestone_1_income;
assert.equal(saveBasis(blank, plan7, { ...milestone, manual: true }), null);
assert.equal(saveBasis(blank, plan7, { ...milestone, displayable: true }), plan7);

async function checkAbandoned() {
  for (const cause of ["conflict", "uncertain"] as const) {
    for (const key of ["region", "pension_monthly"] as const) {
      for (const scenario of ["same", "untouched", "changed", "failedRead"] as const) {
        const abandonedKey = scenario === "same" ? key : "monthly_living";
        const start: Snapshot = { ...plan7, fieldStates: [{ ...updated(key, 3),
          choice_codes: key === "region" ? ["regional_city"] : [] }] };
        const current: Snapshot = { ...plan8, assumptions: { pensionMonthlyYen: 10 },
          fieldStates: structuredClone(start.fieldStates) };
        // 通信断でも先行の変更が保存されたケース。別項目だけなら計画版8へ追随できる。
        if (cause === "uncertain" && abandonedKey !== key)
          current.fieldStates.push({ ...updated(abandonedKey), state: "unset", origin: null });
        if (scenario === "changed") {
          if (key === "region") current.fieldStates[0].choice_codes = ["rural_suburb"];
          else current.assumptions.pensionMonthlyYen = 0;
        }
        const sent: Request[] = [];
        let reads = 0;
        const client = new FieldClient({ ...base, rpc: async (_, r) => {
          sent.push(r);
          return sent.length === 1 ? fail(cause === "conflict" ? conflicts[2] : "offline") : saved(4);
        }, load: async () => {
          if (++reads === 1 && scenario === "failedRead") return { ok: false, message: "offline" };
          return { ok: true, data: sent.length === 1 ? current : { ...current, fieldStates: [updated(key, 4)] } };
        } });
        assert.equal((await client.save(start, abandonedKey, { state: "unset" })).kind, cause);
        client.abandon(abandonedKey);
        const retry = () => client.save(start, key, { state: "unset" });
        if (scenario === "failedRead") {
          assert.equal((await retry()).kind, "before");
          assert.equal(sent.length, 1);
        }
        const compare = scenario === "same" || scenario === "changed";
        assert.equal((await retry()).kind, compare ? "compare" : "success");
        assert.equal(sent.length, compare ? 1 : 2);
        assert.equal(reads, compare ? 1 : scenario === "failedRead" ? 3 : 2);
        if (!compare) {
          assert.equal(sent[1].p_expected_field_version, 3);
          assert.equal(sent[1].p_expected_plan_version, key === "region" ? 7 : 8);
        }
      }
    }
    // 項目版がどちらも null の旧値でも、葉の変化を無視しない。
    let calls = 0;
    const client = new FieldClient({ ...base, rpc: async () => {
      calls++;
      return fail(cause === "conflict" ? conflicts[1] : "offline");
    }, load: async () => ({ ok: true, data: plan8 }) });
    await client.save(plan7, "monthly_living", direct);
    client.abandon("monthly_living");
    assert.equal((await client.save(plan7, "pension_monthly", direct)).kind, "compare");
    assert.equal(calls, 1);
  }
}

async function clientTests() {
  await checkSharedWrites();
  await checkAbandoned();
  await sharedVersionTests();
  for (const [message, kind] of [[SESSION_EXPIRED, "expired"], ["offline","before"]]) {
    const result = await sendChange({ ...base, submit: async () => { throw Error(message); } }, args);
    assert.equal(result.kind, kind);
  }
  assert.equal((await sendChange({ ...base, rpc: async () => { throw Error(); } }, args)).kind, "uncertain");
  for (const sent of [false,true]) {
    let timeout!: () => void;
    const gate = deferred<void>();
    let calls = 0;
    const saving = sendChange({ ...base, timer: (expire, ms) => {
      assert.equal(ms, 15000); timeout = expire; return () => {};
    }, submit: async send => { if (!sent) await gate.promise; return send(); },
      rpc: async () => { calls++; await gate.promise; return ok; } }, args);
    timeout();
    assert.equal((await saving).kind, sent ? "uncertain" : "before");
    gate.release();
    await Promise.resolve();
    assert.equal(calls, sent ? 1 : 0);
  }
  {
    const calls: string[] = [];
    const hold = deferred<void>();
    const client = new FieldClient({ ...base, rpc: async (name, a) => {
      assert.equal(name, "apply_field_change");
      calls.push(a.p_field_key);
      await hold.promise;
      return ok;
    }, publish: (s, p) => { assert.equal(s, refreshed); assert.equal(p.fields.housing.budgetYen, 1000); calls.push("read"); } });
    const first = client.save(snapshot, "housing", args.p_change);
    const duplicate = client.save(snapshot, "housing", args.p_change);
    const second = client.save(snapshot, "age", emptyArgs.p_change);
    assert.equal((await duplicate).kind, "stale");
    assert.deepEqual(calls, ["housing"]);
    hold.release();
    await Promise.all([first, second]);
    assert.deepEqual(calls, ["housing","read","age","read"]);
  }
  for (const [reply, kind, outcome] of [[fail(conflicts[0]),"conflict","compare"],
    [fail("offline"),"uncertain","unchanged"]] as const) {
    let calls = 0;
    const client = new FieldClient({ ...base, rpc: async () => { calls++; return reply; },
      load: async () => ({ ok: true, data: snapshot }) });
    assert.equal((await client.save(snapshot,"housing",args.p_change)).kind, kind);
    assert.equal((await client.reload()).kind, outcome);
    assert.equal(calls, 1);
  }
  {
    let calls = 0, reads = 0, published = 0;
    const client = new FieldClient({ ...base, rpc: async () => { calls++; return ok; },
      load: async () => ++reads === 1 ? { ok: false, message: "offline" } : { ok: true, data: refreshed },
      publish: () => published++ });
    const phase = await client.save(snapshot,"housing",args.p_change);
    assert.deepEqual(phase, { kind: "loadFailed", reason: "saved" });
    assert.ok(controls(phase, "試験", true).message.startsWith("保存はできました。"));
    await client.save(snapshot, "age", emptyArgs.p_change);
    assert.equal(calls, 1);
    assert.equal(published, 0);
    assert.equal((await client.reload()).kind, "success");
    assert.equal(published, 1);
  }
  for (const stale of [true,false]) {
    const loading = deferred<void>(), gate = deferred<void>();
    let timeout!: () => void, current = true;
    const client = new FieldClient({ ...base, current: () => current,
      timer: expire => { timeout = expire; return () => {}; },
      load: async () => { loading.release(); await gate.promise; return { ok: true, data: snapshot }; },
      publish: () => { throw Error("late"); } });
    const saving = client.save(snapshot, "housing", args.p_change);
    await loading.promise;
    if (stale) { current = false; gate.release(); } else timeout();
    assert.equal((await saving).kind, stale ? "stale" : "loadFailed");
    gate.release();
    assert.equal(client.latest, null);
  }
  {
    let transmissions = 0;
    const client = new FieldClient({ ...base, rpc: async () => { transmissions++; return fail("offline"); } });
    assert.equal((await client.save(snapshot, "housing", args.p_change)).kind, "uncertain");
    client.abandon("housing");
    assert.equal((await client.save(snapshot, "housing", args.p_change)).kind, "compare");
    assert.equal(transmissions, 1);
  }
  {
    const client = new FieldClient({ ...base, load: async () => ({ ok: true, data: snapshot }) });
    assert.deepEqual(await client.save(snapshot, "housing", args.p_change), { kind: "loadFailed", reason: "saved" });
    assert.equal(client.latest, null);
  }
  let active = true;
  assert.equal((await sendChange({ ...base, current: () => active,
    rpc: async () => { active = false; return ok; } }, args)).kind, "stale");
}
for (const path of ["src/lib/fieldSave.ts", "src/lib/fieldDisplay.ts", "src/components/FieldEditSheet.tsx",
  "src/components/FieldStatus.tsx", "src/lib/userData.ts"]) {
  assert.equal(/\.(insert|update|upsert)\(|\.from\([^)]+\)\.delete\(|save_own_plan|field_candidate|\.functions\.invoke|localStorage/.test(
    readFileSync(path, "utf8")), false);
}
const app = readFileSync("src/App.tsx", "utf8");
assert.ok(app.includes("new FieldClient(") && app.includes("submit: guard(userId, generation)"));
assert.ok(app.includes("reloadSnapshot(db, userId)") && app.includes("previous?.client === client"));
assert.equal(/save_own_plan|saveProfile|saveAssump|LatestSerialSaver|\.(insert|upsert|update)\(/.test(app), false);
clientTests().then(() => console.log("fieldSave tests passed"), e => { console.error(e); process.exitCode = 1; });

for (const [draft, error] of [
  [{ ...initial, codes: [], words: "" }, "どれかを選ぶか、言葉で書いてください。"],
  [{ ...initial, codes: ["rent","buy"] }, "選んだ内容のままでは保存できません。選び直してください。"],
  [{ ...initial, timing: "bad" as never }, "選んだ内容のままでは保存できません。選び直してください。"],
  [{ ...initial, words: "　" }, "空白だけでは保存できません。"],
  [{ ...initial, words: "字".repeat(501) }, "500文字までで書いてください。"],
] as [typeof initial, string][]) assert.equal(buildChange(home, def, draft).error, error);
for (const [items, error] of [
  [[], "1つ以上書いてください。"], [Array(11).fill("値"), "大事にしたいことは10件までです。"],
  [["　"], "空白だけの行は保存できません。"], [["字".repeat(201)], "1件は200文字までで書いてください。"],
] as [string[], string][]) assert.equal(buildChange(fields.values, valuesDef, { ...startDraft(fields.values), items }).error, error);
assert.equal(buildChange(family, familyDef, { ...startDraft(family), childCount: 4 as never }).error,
  "子どもの数は、1人、2人、3人以上から選んでください。");
assert.equal(buildChange(pair, carDef, startDraft(pair)).error, "2台分の合計を入れてください。");
assert.equal(buildChange(fields.next_step, { ...def, key: "next_step", kind: "next_step", byCode: undefined,
  options: undefined, undecided: false, monthLabel: "年月" }, { ...startDraft(fields.next_step), text: "一歩" }).error,
  "年月を選んでください。");
for (const remove of [true, false]) {
  const age = { ...ageDef, remove };
  const msg = (f: typeof oldAge) => buildChange(f, age, enter(startDraft(f), "value", "")).error;
  assert.equal(msg(fields.age), "数字を入れてください。");
  assert.equal(msg(oldAge), remove ?
    "年齢を入れないでおくときは、下の「年齢を入れないでおく」からできます。外すと、入れた年齢は消えます。" : "数字を入れてください。");
  assert.equal(buildChange(home, { ...def, remove }, enter(initial, "budgetYen", "")).error,
    "金額を入れないときは、「予算はあとで」を選んでください。");
  assert.equal(buildChange(living, { ...livingDef, remove }, enter(draft, "value", "")).error, remove ?
    "この答えを外すときは、下の「この答えを外す」からできます。外すと、入れていた金額も消えます。" : "数字を入れてください。");
}

// 実定義の質問文を、消失警告・保存通知の主語に使わない。
const actual = fieldDefinitions(40);
const notice = (def: Definition) => controls({ kind: "success" }, def, true).message;
assert.equal(actual.education_abroad.heading, "留学は、どう考えていますか？");
assert.equal(notice(actual.education_abroad), "留学を保存しました");
assert.equal(notice(actual.housing), "これからの家を保存しました");
for (const item of Object.values(actual)) assert.equal(/[？?]/.test(notice(item)), false);

const housing = actual.housing;
const forms = [...housing.options!.map(o => o.code), "words", "undecided"];
const buying = (code: string) => ["buy", "replace", "second_home"].includes(code);
const total = (code: string) => buying(code) || code === "other" || code === "words";
for (const from of forms) {
  const source = readPlan({ ...blank, fieldStates: [{ ...row,
    state: from === "undecided" ? "undecided" : "confirmed",
    choice_codes: from === "words" || from === "undecided" ? [] : [from],
    own_words: from === "words" ? "希望" : null }],
    assumptions: {
      wantDetails: total(from) ? { house: { budgetYen: 10000000 } } : {},
      housingRent: { timingCode: total(from) ? "within_5y" : undefined,
        monthlyRentYen: from === "rent" ? 100000 : undefined,
        currentHomeMonthlyYen: from === "stay_current" ? 80000 : undefined,
        rentUntilPurchaseYen: buying(from) ? 90000 : undefined },
    } }).fields.housing;
  for (const to of forms) {
    const d = { ...startDraft(source), state: to === "undecided" ? "undecided" as const : "confirmed" as const,
      codes: to === "words" || to === "undecided" ? [] : [to], words: to === "words" ? "希望" : "" };
    const previous = from !== "not_buy" && from !== "undecided";
    const lost = to === "stay_current" || from === to ? "" :
      from === "rent" ? "家賃" : from === "stay_current" ? "今の家の費用" :
      total(from) && to === "rent" ? (buying(from) ? "家の総額・買うまでの家賃・時期" : "家の総額・時期") :
      buying(from) && !buying(to) ? "買うまでの家賃" : "";
    const expected = to === "undecided" ? [(previous ? hints.kept : "") + hints.later] :
      to === "not_buy" ? (previous ? [hints.kept + hints.negative] : []) :
      lost ? ["保存すると、" + lost + "は消えます。"] : [];
    assert.deepEqual(warnings(source, housing, d), expected, from + " → " + to);
  }
}

for (const [code, slot, leaf] of [
  ["buy", "budgetYen", "budget_yen"], ["buy", "rentUntilPurchaseMonthlyYen", "rent_until_purchase_yen"],
  ["rent", "rentMonthlyYen", "monthly_rent_yen"], ["stay_current", "currentHomeMonthlyYen", "current_home_monthly_yen"],
] as const) {
  const save = (raw: string | null) => buildChange(home, housing, enter({ ...initial, codes: [code] }, slot, raw));
  for (const raw of ["", "　"]) {
    assert.deepEqual(save(raw), { change: null, error: slot === "budgetYen" ?
      "金額を入れないときは、「予算はあとで」を選んでください。" : "金額を入れないときは、「入れずに進む」を選んでください。" });
  }
  for (const raw of [null, "0"]) {
    const value = save(raw).change?.value;
    assert.ok(value && Object.hasOwn(value, leaf) && Reflect.get(value, leaf) === (raw === null ? null : 0));
  }
}
for (const raw of ["", "　", null]) {
  const d = enter(startDraft(pair), "budgetYen", raw);
  assert.deepEqual(buildChange(pair, actual.wish_car, d), { change: null, error: "2台分の合計を入れてください。" });
}

import { previewSnapshot } from "../src/lib/fieldSave";
import { moneyDefinitions } from "../src/lib/fieldDefinitions";
import { provisionalPlaceholder } from "../src/lib/fieldDisplay";

{
  const defs = moneyDefinitions(40, "2026-01");
  for (const d of Object.values(fieldDefinitions(40))) {
    const f = fields[d.key];
    assert.deepEqual(startDraft(f), startDraft(f, d));
    assert.equal(validDefinition({ ...d, initialMonth: "2026-01" }), false);
    if (d.amount) assert.equal(provisionalPlaceholder(f, d.amount), undefined);
  }
  for (const d of Object.values(defs)) {
    assert.ok(validDefinition(d));
    const message = controls({ kind: "success" }, d, true).message;
    assert.equal(message, d.shortName + "を保存しました");
    assert.equal(/[？任意]/.test(message), false);
  }
  for (const month of ["2026-13","2026-1","2026-00","2026-01-01",""])
    assert.equal(validDefinition({ ...defs.next_step, initialMonth: month }), false);
  assert.equal(validDefinition({ ...defs.next_step, key: "scene" }), false);
  for (const state of [null, "unknown", "unset", "unconfirmed"] as const) {
    const f = { ...fields.next_step, state };
    const d = startDraft(f, defs.next_step);
    assert.equal(d.month, "2026-01");
    assert.equal(startDraft(f).month, "");
    const model = inspectDraft(f, defs.next_step, d);
    assert.equal(model.dirty, false);
    assert.equal(model.change, null);
    assert.equal(closeAction(model.dirty, false, "cancel"), "close");
    assert.deepEqual(inspectDraft(f, defs.next_step, { ...d, state: "confirmed", text: "書く" }).change?.value,
      { month: "2026-01", text: "書く" });
  }
  for (const nextStep of [{ month: "2026-01", text: "今" }, { month: "2025-12", text: "前" },
    { month: "2027-03", text: "先" }, { month: "不正", text: "旧" }, { text: "文" }, { month: "2024-10" }]) {
    const f = readPlan({ ...blank, assumptions: { nextStep } }).fields.next_step;
    assert.deepEqual(startDraft(f, defs.next_step), startDraft(f));
  }
  for (const key of ["pension_monthly", "spouse_income"] as const) {
    const f = fields[key];
    const result = inspectDraft(f, defs[key], answer(startDraft(f), "unknown"));
    assert.equal(result.change?.state, "unknown");
    assert.equal(result.change?.value, undefined);
  }
  const rate = defs.annual_return_rate;
  for (const state of [null, "unset"] as const) {
    const f = { ...fields.annual_return_rate, state };
    const d = startDraft(f, rate);
    const model = inspectDraft(f, rate, d);
    assert.equal(model.dirty, false);
    assert.equal(model.change, null);
    assert.equal(closeAction(model.dirty, false, "cancel"), "close");
    assert.equal(d.numbers.value.raw, null);
    assert.equal(provisionalPlaceholder(f, rate.amount!), "年5%（仮案）");
    const save = inspectDraft(f, rate, enter(d, "value", "5")).change;
    assert.deepEqual(save?.value, { rate: 0.05 });
    assert.equal(save?.origin, "direct");
  }
  for (const state of ["confirmed", "legacy", "unconfirmed"] as const) {
    for (const value of [0, -0.03, 0.05]) {
      for (const marks of [[], ["needs_confirmation"]] as const) {
        const f = { ...fields.annual_return_rate, value, state, marks };
        const d = startDraft(f, rate);
        assert.equal(d.numbers.value.raw, value * 100 + "%");
        assert.equal(provisionalPlaceholder(f, rate.amount!), undefined);
        assert.equal(inspectDraft(f, rate, enter(d, "value", "")).change, null);
      }
    }
  }
  assert.equal(impactText(def, initial, () => "none"), null);
  assert.equal(impactText(def, initial, () => "保存しても、同じです。"), "保存しても、同じです。");
  assert.ok(sheetSource.includes("impactText(def, d, impact, model.change, expected.current)"));
  assert.ok(sheetSource.includes('}</button>}\n          </>}\n          {preview &&'));
  assert.ok(sheetSource.indexOf("{preview &&") < sheetSource.indexOf("{model.warning.map"));
  assert.equal(sheetSource.split('className="fe-impact"').length, 2);

  const wish = { budget_yen: 72, timing_code: "within_3y" } as const;
  for (const sql of [previous, migration]) {
    for (const [key, path] of [["current_assets","current_assets_yen"], ["current_income","current_income_yen"],
      ["monthly_saving","monthly_saving_yen"]] as const) {
      assert.ok(sql.includes(path + "=case when k='" + key + "' then n"));
      assert.equal(previewSnapshot(blank, key, { state: "confirmed", value: { yen: 12 } })?.profile?.[path], 12);
    }
    for (const [key,path] of [["monthly_living","monthlyLivingYen"], ["pension_monthly","pensionMonthlyYen"],
      ["spouse_income","spouseIncomeYen"], ["annual_return_rate","annualReturnRate"]] as const) {
      assert.ok(sql.includes("when '" + key + "' then '" + path + "'"));
      const value = key === "annual_return_rate" ? { rate: 0.2 } : { yen: 1 };
      assert.equal(previewSnapshot(blank, key, { state: "confirmed", value })?.assumptions[path], value.rate ?? 1);
    }
    assert.ok(sql.includes("state_only boolean") && sql.includes("'education_abroad','income_after_60'"));
    assert.deepEqual(previewSnapshot(blank, "income_after_60", { state: "confirmed", choice_codes: ["keep"] })?.assumptions, {});
    assert.ok(sql.includes("case when k='housing' then 'house' else substr(k,6) end"));
    assert.ok(sql.includes("array['wantDetails',key_name,'budgetYen'],v->'budget_yen'"));
    assert.ok(sql.includes("array['wishTiming',key_name],v->'timing_code'"));
    assert.ok(sql.includes("public.door7_put(a,'{carPaymentCode}',v->'car_payment_code')"));
    assert.ok(sql.includes("jsonb_build_object('car_payment_code',a->'carPaymentCode')"));
    assert.deepEqual(previewSnapshot(blank, "wish_car", { state: "confirmed", choice_codes: ["maintain"],
      value: { ...wish, car_payment_code: "loan_3y" } })?.assumptions,
      { wantDetails: { car: { budgetYen: 72 } }, wishTiming: { car: "within_3y" }, carPaymentCode: "loan_3y" });
    for (const key of ["wish_car","wish_travel","wish_education","wish_oldage","wish_big"] as const) {
      const name = key.slice(5);
      assert.deepEqual(previewSnapshot(blank, key, { state: "confirmed", value: wish })?.assumptions,
        { wantDetails: { [name]: { budgetYen: 72 } }, wishTiming: { [name]: "within_3y" } });
    }
    for (const [path, leaf] of [["timingCode","timing_code"], ["monthlyRentYen","monthly_rent_yen"],
      ["currentHomeMonthlyYen","current_home_monthly_yen"], ["rentUntilPurchaseYen","rent_until_purchase_yen"]])
      assert.ok(sql.includes("'{housingRent," + path + "}',v->'" + leaf + "'"));
  }
  for (const [leaf,path] of [["first_year_code","firstYearCode"],["first_year_words","firstYearWords"]]) {
    assert.ok(migration.includes("('"+leaf+"','"+path+"')"));
    assert.ok(migration.includes("'"+leaf+"',r->'"+path+"'"));
  }
  assert.ok(migration.includes("'{nextStep,reason}',v->'reason'"));
  assert.deepEqual(previewSnapshot(blank, "housing", { state: "confirmed", value: { ...wish,
    monthly_rent_yen: 1, current_home_monthly_yen: 2, rent_until_purchase_yen: 3 } })?.assumptions,
    { wantDetails: { house: { budgetYen: 72 } }, housingRent: { timingCode: "within_3y",
      monthlyRentYen: 1, currentHomeMonthlyYen: 2, rentUntilPurchaseYen: 3 } });
  for (const key of ["age", "target_assets", "values", "education_abroad", "next_step"] as const)
    assert.equal(previewSnapshot(blank, key, { state: "unset" }), null);
  for (const broken of [null, "壊れた値", [], 1])
    assert.equal(previewSnapshot({ ...blank, assumptions: { wantDetails: broken as never } }, "wish_car",
      { state: "confirmed", value: wish }), null);
}
for (const housingRent of ["bad", [], null]) {
  assert.equal(previewSnapshot({ ...blank, assumptions: { housingRent: housingRent as never } }, "housing",
    { state: "undecided" }), null);
}
assert.deepEqual(previewSnapshot(blank, "wish_travel", { state: "confirmed", choice_codes: ["yearly_1"],
  value: { budget_yen: null, timing_code: null } })?.assumptions, {});

// 支払い方の変更だけでも未保存・競合・結果不明を識別する。
{
  const s: Snapshot = { ...snapshot, fieldStates: [{ ...row, field_key: "wish_car", choice_codes: ["maintain"] }],
    assumptions: { carPaymentCode: "cash", wantDetails: { car: { budgetYen: 123, note: "旧" } },
      wishTiming: { car: "within_1y" } } };
  const f = readPlan(s).fields.wish_car;
  const d = startDraft(f);
  assert.equal(d.carPaymentCode, "cash");
  assert.equal(inspectDraft(f,actual.wish_car,d).dirty,false);
  const def = actual.wish_car;
  for (const carPaymentCode of ["cash","loan_3y","loan_5y","loan_7y",null] as const) {
    const draft = { ...d, carPaymentCode };
    const built = buildChange(f,def,draft).change!;
    assert.deepEqual(built.value,{ budget_yen:123, timing_code:"within_1y", car_payment_code:carPaymentCode });
    assert.equal(inspectDraft(f,def,draft).dirty,carPaymentCode !== "cash");
    const saved = previewSnapshot(s,"wish_car",built)!;
    assert.equal(saved.assumptions.carPaymentCode,carPaymentCode ?? undefined);
    assert.equal(Object.hasOwn(saved.assumptions,"carPaymentCode"),carPaymentCode !== null);
    assert.equal(saved.assumptions.wantDetails!.car!.note,"旧");
    const next = readPlan(saved).fields.wish_car;
    assert.equal(startDraft(next).carPaymentCode,carPaymentCode);
    assert.equal(resolveUncertain(f,{...next,version:8},built),"same");
    if (carPaymentCode !== "cash") {
      assert.equal(resolveUncertain(f,{...f,version:8},built),"compare");
      assert.equal(saveBasis(s,{...saved,plan:{id:"p",version:9}},f),null);
    }
  }
  assert.equal(buildChange(f,def,{...d,carPaymentCode:"bad" as never}).change,null);
  assert.equal(buildChange(home,housing,{...initial,carPaymentCode:"cash"}).change,null);
  const change = buildChange(f,def,d).change!;
  assert.equal(previewSnapshot(s,"wish_travel",change),null);
  for (const draft of [{...d,codes:["no_car"]},answer(d,"undecided")]) {
    const hidden = buildChange(f,def,draft).change!;
    assert.equal(hidden.value,undefined);
    const after = previewSnapshot(s,"wish_car",hidden)!;
    assert.deepEqual(after.assumptions,s.assumptions);
    const field = readPlan(after).fields.wish_car;
    assert.equal(resolveUncertain(f,{...field,version:8},hidden),"same");
    assert.equal(resolveUncertain(f,{...field,version:8,carPaymentCode:null},hidden),"compare");
  }
  for (const state of ["unset","unknown"] as const) {
    const clear = buildChange(f,{ ...def,unknown:true },answer(d,state)).change!;
    assert.equal(clear.value,undefined);
    assert.deepEqual(previewSnapshot(s,"wish_car",clear)!.assumptions,{wantDetails:{car:{note:"旧"}}});
  }
  assert.deepEqual(previewSnapshot(s,"wish_car",{ state:"confirmed", choice_codes:["maintain"] })!.assumptions,
    {wantDetails:{car:{note:"旧"}}});
}
