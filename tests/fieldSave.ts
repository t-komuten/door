import assert from "node:assert";
import { readFileSync } from "node:fs";
import {
  answer, buildChange, classify, closeAction, conflicts, controls, enter, FieldClient, hints,
  impactText, inspectDraft, numberError, numberFields, requestFrom, resolveUncertain, sendChange,
  startDraft, toggleCode, validDefinition, validateNumber, warnings, type Phase, type Services,
} from "../src/lib/fieldSave";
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
  assert.ok(warnings(home, def, d).join().includes(
    state === "unset" ? hints.note : state === "unknown" ? hints.words : hints.kept));
}
assert.equal(change({ ...initial, codes: ["not_buy"] })?.value, undefined);
assert.equal(change({ ...initial, codes: [], words: "" }), null);
assert.deepEqual(numberFields(def, { ...initial, codes: [] }).map(x => x.slot), ["budgetYen"]);
assert.deepEqual(change({ ...initial, codes: [] })?.value, { budget_yen: 1000, timing_code: "within_5y",
  monthly_rent_yen: null, current_home_monthly_yen: null, rent_until_purchase_yen: null });
const rent = toggleCode("housing", initial, "rent");
assert.ok(warnings(home, def, rent).join().includes("時期"));
assert.deepEqual(change(enter(rent, "rentMonthlyYen", "0"))?.value, { budget_yen: null, timing_code: null,
  monthly_rent_yen: 0, current_home_monthly_yen: null, rent_until_purchase_yen: null });
const stay = toggleCode("housing", initial, "stay_current");
assert.equal(change(stay)?.value, undefined);
assert.equal(warnings(home, def, stay).includes(hints.negative), false);
for (const v of [null, 0, 123]) {
  const same = { ...home, codes: ["stay_current" as const], currentHomeMonthlyYen: v };
  const d = startDraft(same);
  assert.equal(buildChange(same, def, d).change?.value, undefined);
  assert.deepEqual(buildChange(same, def, enter(d, "currentHomeMonthlyYen", v === null ? null : String(v))).change?.value,
    { current_home_monthly_yen: v });
}
const later = enter(initial, "budgetYen", null);
assert.ok(warnings(home, def, later).includes(hints.budget));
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
    assert.equal(warnings(fields[key], { ...def, key }, d).join().includes("入りません"), false);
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
const sql = readFileSync("supabase/migrations/0010_stay_current_housing_cost.sql", "utf8");
const sqlConflicts = [...sql.matchAll(/raise exception '([^']+競合しました)'/g)].map(m => m[1]);
assert.deepEqual(sqlConflicts.sort(), [...conflicts].sort());
const fail = (message: string) => ({ error: { message }, data: null });
for (const message of conflicts) {
  assert.equal(classify(fail(message)).kind, "conflict");
  assert.equal(classify(fail(message + "。")).kind, "uncertain");
}
assert.equal(classify(fail("ログインが必要です")).kind, "expired");
assert.deepEqual(classify(fail("値が必要です")), { kind: "rejected", reason: "値が必要です。" });
assert.equal(classify(fail("TypeError")).kind, "uncertain");
assert.equal(classify(fail("秘密です")).kind, "uncertain");
for (const [, message] of sql.matchAll(/raise exception '([^']+)'/g)) {
  if (!conflicts.includes(message) && message !== "ログインが必要です")
    assert.equal(classify(fail(message)).kind, "rejected", message);
}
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

for (const [phase, editable, cancel, reload, close] of [
  [{ kind: "clean" }, true,true,false,false], [{ kind: "dirty" }, true,true,false,false],
  [{ kind: "rejected", reason: "理由" }, true,true,false,false], [{ kind: "before" }, true,true,false,false],
  [{ kind: "saving" }, false,false,false,false], [{ kind: "loading", reason: "saved" }, false,false,false,false],
  [{ kind: "success" }, false,false,false,true], [{ kind: "same" }, false,false,false,true],
  [{ kind: "conflict" }, false,true,true,false], [{ kind: "uncertain" }, false,true,true,false],
  [{ kind: "unchanged" }, true,true,false,false], [{ kind: "compare" }, false,true,false,false],
  [{ kind: "loadFailed", reason: "saved" }, false,false,true,false],
  [{ kind: "loadFailed", reason: "uncertain" }, false,true,true,false],
  [{ kind: "expired" }, false,true,false,false],
] as [Phase,boolean,boolean,boolean,boolean][]) {
  const ui = controls(phase, "試験", true);
  assert.deepEqual([ui.editable,ui.cancel,!!ui.reload,ui.close], [editable,cancel,reload,close], phase.kind);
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
  assert.equal(model.error, hints.select);
  assert.equal(model.repairCodes, true);
}
assert.deepEqual(classify(fail("選択コードまたは組み合わせが不正です")), { kind: "rejected", reason: hints.select });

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
      assert.deepEqual(results.map(r => r.kind), ["success", concurrent ? "conflict" : "success"]);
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
    assert.equal(requests[1].p_expected_plan_version, 9);
  }
}

async function clientTests() {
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
assert.equal(/FieldEditSheet|FieldStatus|fieldSave|fieldDisplay/.test(readFileSync("src/App.tsx", "utf8")), false);
clientTests().then(() => console.log("fieldSave tests passed"), e => { console.error(e); process.exitCode = 1; });
