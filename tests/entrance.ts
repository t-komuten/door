import assert from "node:assert";
import { askOne, begin, budgetPrompt, choose, copy, EntranceSave, followups, pending, progress,
  revisit, sequence, skip, skipLabel, step, type Session } from "../src/lib/entrance";
import { fieldDefinitions, order, type Question } from "../src/lib/fieldDefinitions";
import { enter, FieldClient, startDraft, type Services } from "../src/lib/fieldSave";
import type { FieldStateRow } from "../src/lib/fieldStates";
import { readPlan } from "../src/lib/readAdapter";
import { EMPTY_PROFILE, type Snapshot } from "../src/lib/userData";

const empty: Snapshot = { profile: null, profileVersion: null, assumptions: {}, plan: null, fieldStates: [] };
const fields = readPlan(empty).fields;
const row = (field_key: FieldStateRow["field_key"], choice_codes: string[] = []): FieldStateRow => ({
  field_key, choice_codes, state: "confirmed", version: 1, user_id: "s", origin: "direct",
  own_words: null, confidence: null, updated_at: "", approved_at: null,
});
const full: Snapshot = { ...empty, fieldStates: order.map(k => row(k)) };
assert.deepEqual(sequence(fields, "resume"), order);
assert.deepEqual(sequence(readPlan(full).fields, "review"), order);
assert.equal(begin(empty, "resume", -1).key, "age");
assert.equal(progress(begin(empty, "review", 500)), 13);
assert.equal(progress(begin(empty, "review", NaN)), 1);
let allSkipped = begin(empty, "resume");
for (const key of order) {
  assert.equal(allSkipped.key, key);
  allSkipped = skip(allSkipped);
}
assert.equal(allSkipped.key, null);
assert.equal(allSkipped.snapshot, empty);
assert.equal(revisit(fields).banner, copy.first);
assert.equal(revisit(fields).completion, "飛ばしたものは、あとから1つずつで大丈夫です。");
assert.equal(revisit(readPlan(full).fields).banner, null);
assert.equal(revisit(readPlan(full).fields).completion, "答えたものは残っています。答えた吹き出しを触ると、その1つだけ直せます。");
assert.equal(revisit(readPlan(full).fields).one, null);
assert.equal(askOne(allSkipped).key, "age");
assert.equal(skip(askOne(allSkipped)).key, null);
const rent = { ...empty, fieldStates: [row("housing", ["rent"])] };
const priority = readPlan(rent).fields;
assert.equal(revisit(priority).banner, copy.resume);
assert.equal(revisit(priority).completion, "答えたものは残っています。飛ばしたものは、あとから1つずつで大丈夫です。");
for (const k of ["age","monthly_living","current_income","housing","current_assets","family"] as const) {
  assert.equal(revisit(priority).one, k);
  priority[k].state = k === "housing" ? "undecided" : "confirmed";
}
for (const state of ["unknown","auto","unconfirmed","confirmed","legacy","undecided","unset",null] as const) {
  assert.equal(revisit({ ...fields, age: { ...fields.age, state } }).missing.includes("age"), !state || state === "unset");
}
const mixed: Snapshot = { ...empty, assumptions: { monthlyLivingYen: 1, wantDetails: {
  car: { choice: "2台持ち", budgetYen: 100 }, travel: { choice: "どれも違う" } } },
  profile: { ...EMPTY_PROFILE, age: 64 }, fieldStates: [row("region", ["bad"]), row("education_abroad", ["want"])] };
assert.deepEqual(revisit(readPlan(mixed).fields).review, ["region","monthly_living","wish_car","wish_travel"]);
for (const k of ["age","region","monthly_living","wish_car","wish_travel"] as const) {
  assert.equal(revisit(readPlan(mixed).fields).missing.includes(k), false);
  assert.equal(step(begin(mixed, "review", order.indexOf(k))).save, false);
}
const draft = (key: Question, ...codes: string[]) => codes.reduce((d,c) => choose(key,d,c), startDraft(fields[key]));
const family = { ...draft("family", "partner", "children"), childCount: 3 as const };
assert.deepEqual(family.codes, ["partner","children"]);
assert.equal(choose("family", family, "children").childCount, null);
assert.deepEqual(choose("family", family, "alone").codes, ["alone"]);
assert.deepEqual(draft("wish_travel", "other","yearly_1","yearly_4_plus").codes, ["yearly_1","yearly_4_plus"]);
assert.deepEqual(draft("wish_car", "maintain","two_cars").codes, ["two_cars"]);
assert.equal(budgetPrompt("wish_travel", draft("wish_travel","yearly_1","yearly_4_plus"),
  fieldDefinitions(18).wish_travel.amount!).heading, "選んだこと（2つ）にあわせて、だいたいいくらくらい見込みますか？");
for (const [k, code, parts] of [
  ["housing","buy",["timing","budgetYen","rentUntilPurchaseMonthlyYen"]],
  ["housing","rent",["rentMonthlyYen"]], ["housing","stay_current",["currentHomeMonthlyYen"]],
  ["housing","not_buy",[]], ["wish_car","maintain",["timing","budgetYen"]], ["wish_car","no_car",[]],
  ["wish_travel","yearly_1",["budgetYen"]], ["wish_oldage","current_level",["budgetYen"]],
  ["wish_education","public",["abroad","budgetYen"]], ["wish_education","no_children",[]],
  ["wish_big","learning",["timing","budgetYen"]],
] as const) {
  assert.deepEqual(followups(k, draft(k, code)), parts);
  assert.deepEqual(followups(k, draft(k, "undecided")), []);
  assert.deepEqual(followups(k, draft(k, "other")), ["timing","budgetYen"]);
  const words = { ...draft(k), words: "希望100万円" };
  assert.deepEqual(followups(k, words), ["housing","wish_car","wish_big"].includes(k) ?
    ["timing","budgetYen"] : ["budgetYen"]);
  const s = begin(empty, "review", order.indexOf(k));
  for (const raw of [null,"0","1万円"]) {
    const change = pending({ ...s, draft: enter(words, "budgetYen", raw) }).change;
    assert.deepEqual(change?.choice_codes, []);
    assert.deepEqual(change?.value, { budget_yen: raw === null ? null : raw === "0" ? 0 : 10000, timing_code: null,
      ...(k === "housing" && { monthly_rent_yen: null, current_home_monthly_yen: null, rent_until_purchase_yen: null }) });
  }
}
for (const [code, slot, field] of [["rent","rentMonthlyYen","monthly_rent_yen"],
  ["stay_current","currentHomeMonthlyYen","current_home_monthly_yen"],
  ["buy","rentUntilPurchaseMonthlyYen","rent_until_purchase_yen"]] as const) {
  const home = begin(empty, "resume", 7);
  const d = enter(draft("housing", code), slot, null);
  const value = pending({ ...home, draft: d }).change?.value;
  assert.ok(value && Object.hasOwn(value, field) && Reflect.get(value, field) === null);
  assert.equal(skipLabel("housing", slot), "入れずに進む");
}
assert.equal(skipLabel("housing", "timing"), null);
assert.equal(skipLabel("age", "question"), "入れずに進む");

const success = { data: { field_version: 1, plan_version: null, profile_version: null }, error: null };
const error = (message: string) => ({ data: null, error: { message } });
function mock(overrides: Partial<Services> = {}) {
  const calls: string[] = [];
  let latest = empty;
  const client = new FieldClient({
    submit: async send => send(), current: () => true, publish: () => {},
    rpc: async (_, args) => {
      const k = args.p_field_key;
      calls.push(k);
      latest = { ...latest, fieldStates: [...latest.fieldStates, row(k, args.p_change.choice_codes)] };
      return success;
    },
    load: async () => ({ ok: true, data: latest }), ...overrides,
  });
  return { calls, save: new EntranceSave(client) };
}

async function check() {
  for (const skipAge of [false,true]) {
    const { save, calls } = mock();
    let s = begin(empty, "resume");
    const codes = ["","alone","tokyo_center","employee","","","","rent","no_car","no_travel","no_children","current_level","nothing"];
    for (const [i,k] of order.entries()) {
      assert.equal(s.key, k);
      if (!i && skipAge) { s = skip(s); continue; }
      const d = codes[i] ? draft(k, codes[i]) : enter(s.draft,"value", i ? "10万円" : "18");
      let action = step(s, d);
      while (!action.save) {
        const current = action.next;
        assert.equal(progress(current), i + 1);
        action = step(current, enter(d, current.part === "budgetYen" ? "budgetYen" : "rentMonthlyYen", null));
      }
      await save.run(action.next, next => { s = next; });
    }
    assert.deepEqual(calls, order.slice(+skipAge));
    assert.deepEqual(revisit(readPlan(s.snapshot).fields).missing, skipAge ? ["age"] : []);
    assert.equal(s.key, null);
  }

  const age = begin(empty, "resume");
  const request = step(age, enter(age.draft, "value", "18")).next;
  let state = request;
  const update = (s: Session) => { state = s; };
  const fresh = { ...empty, profile: { ...EMPTY_PROFILE, age: 19 }, fieldStates: [row("age"),row("family",["alone"])] };
  const test = mock({ load: async () => ({ ok: true, data: fresh }) });
  await Promise.all([test.save.run(request, update), test.save.run(request, update)]);
  assert.deepEqual(test.calls, ["age"]);
  assert.equal(state.snapshot, fresh);
  assert.equal(state.key, "region");

  for (const [kind, message] of [["rejected","年齢が範囲外です"], ["conflict","項目の更新が競合しました"],
    ["uncertain","未知"], ["expired","ログインが必要です"], ["loadFailed",""]] as const) {
    const { save } = mock({ rpc: async () => message ? error(message) : success,
      load: async () => ({ ok: false, message: "" }) });
    await save.run(request, update);
    assert.equal(state.phase.kind, kind);
    assert.equal(state.key, "age");
    assert.equal(state.draft.numbers.value.raw, "18");
  }
  const sent: string[] = [];
  const edu = row("wish_education", ["public"]);
  const abroad = row("education_abroad", ["want"]);
  const education = mock({
    rpc: async (_, args) => {
      sent.push(args.p_field_key);
      return sent.length === 3 ? error("この項目に値は指定できません") : success;
    },
    load: async () => {
      sent.push("load");
      return { ok: true, data: { ...empty, fieldStates: sent.length === 2 ? [edu] : [edu, abroad] } };
    },
  });
  const q = step(begin(empty, "resume", 10), draft("wish_education", "public")).next;
  const budget = step(q, q.draft, choose("education_abroad", startDraft(fields.education_abroad), "want")).next;
  assert.equal(progress(budget), 11);
  await education.save.run(step(budget, enter(budget.draft,"budgetYen", null)).next, update);
  assert.equal(state.partial, true);
  assert.equal(state.phase.kind, "rejected");
  assert.deepEqual(state.snapshot.fieldStates, [edu]);
  assert.deepEqual(state.abroad?.codes, ["want"]);
  await education.save.run(state, update);
  assert.deepEqual(sent, ["wish_education","load","education_abroad","education_abroad","load"]);
  assert.equal(state.key, "wish_oldage");
  const skipped = mock();
  await skipped.save.run(step(q, q.draft, null).next, update);
  assert.deepEqual(skipped.calls, ["wish_education"]);
  const done = begin(empty, "review", 13);
  await skipped.save.run(done, update);
  assert.deepEqual(skipped.calls, ["wish_education"]);
  await skipped.save.run({ ...done, draft: { ...done.draft, items: ["休日"], text: "家族" } }, update);
  assert.deepEqual(skipped.calls, ["wish_education","values"]);
  console.log("entrance tests passed");
}
check().catch(e => { console.error(e); process.exitCode = 1; });
