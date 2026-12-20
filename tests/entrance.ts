import assert from "node:assert";
import { readFileSync } from "node:fs";
import { adjust, askOne, begin, budgetPrompt, choose, copy, draftText, EntranceSave, entranceView, followups, pending, progress, prompt,
  revisit, sequence, skip, skipLabel, step, type Session } from "../src/lib/entrance";
import { entranceTopic } from "../src/lib/coachPlan";
import { optionsFor } from "../src/lib/fieldDisplay";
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
assert.equal(begin({ ...empty, fieldStates: [row("age"), row("family", ["alone"])] }, "resume").key, "region");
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
// 相談は表示された確定回答だけを使う。状態や保存前の数字を送らない。
const context = (s: Session) => entranceTopic(s, entranceView(s)).entrance;
assert.deepEqual(context(allSkipped), {question_key:null, question_heading:null, help:null, why:null, answers:[]});
const populated: Snapshot = { ...empty, profile: { ...EMPTY_PROFILE, age: 40, current_income_yen: 4200000 },
  fieldStates: [row("age"), {...row("family", ["alone"]),own_words:"合成メモ"},
    {...row("current_income"),origin:"range"}] };
const shown = begin(populated, "review", 5);
const answers = context(shown).answers;
assert.deepEqual(answers.map(a=>a.key), ["age","family","current_income"]);
assert.equal(answers[0].text, "40歳");
assert.ok(answers[1].text.includes("合成メモ"));
assert.ok(answers[2].text.includes("420"));
assert.deepEqual(context(begin(populated, "review", 5, true)).answers, []);
assert.deepEqual(context(begin(populated, "review", 0)).answers, [answers[0]]);
for (const state of ["unconfirmed","auto","unknown","undecided","unset"] as const) {
  const snap = {...populated,fieldStates:[{...row("age"),state}]};
  assert.deepEqual(context(begin(snap,"review",1)).answers, []);
}
const invalid = {...populated,fieldStates:[row("family",["invalid"])]};
assert.deepEqual(context(begin(invalid,"review",2)).answers, []);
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
  const review = begin(mixed, "review", order.indexOf(k));
  assert.equal(entranceView(review).review, true);
  assert.equal(step(review).save, false);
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
  ["housing","not_buy",[]], ["wish_car","maintain",["timing","budgetYen","payment"]], ["wish_car","no_car",[]],
  ["wish_travel","yearly_1",["budgetYen"]], ["wish_oldage","current_level",["budgetYen"]],
  ["wish_education","public",["abroad","budgetYen"]], ["wish_education","no_children",[]],
  ["wish_big","learning",["timing","budgetYen"]],
] as const) {
  assert.deepEqual(followups(k, draft(k, code)), parts);
  assert.deepEqual(followups(k, draft(k, "undecided")), []);
  assert.deepEqual(followups(k, draft(k, "other")), k === "wish_car" ? ["timing","budgetYen","payment"] : ["timing","budgetYen"]);
  const words = { ...draft(k), words: "希望100万円" };
  assert.deepEqual(followups(k, words), k === "wish_car" ? ["timing","budgetYen","payment"] : ["housing","wish_big"].includes(k) ?
    ["timing","budgetYen"] : ["budgetYen"]);
  const s = begin(empty, "review", order.indexOf(k));
  for (const raw of [null,"0","1万円"]) {
    const change = pending({ ...s, draft: enter(words, "budgetYen", raw) }).change;
    assert.deepEqual(change?.choice_codes, []);
    assert.deepEqual(change?.value, { budget_yen: raw === null ? null : raw === "0" ? 0 : 10000, timing_code: null,
      ...(k === "wish_car" && { car_payment_code: null }),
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

const defs = fieldDefinitions(null);
for (const key of order.slice(7))
  assert.deepEqual(optionsFor(defs[key]).slice(-2).map(o => o.label), ["決めていない", "どれも違う"]);
assert.equal(defs.wish_car.description,
  "車を持つ場合は、次に買う車の予算を聞きます。2台持ちなら、2台分の合計です。今の車を維持する場合も、次の買い替えの目安で大丈夫です。");
const car = optionsFor(defs.wish_car);
assert.deepEqual(car.slice(-3).map(c => c.label), ["持たない（カーシェア等）","決めていない","どれも違う"]);
assert.equal(adjust("age", defs.age.amount!, "", 1), null);
assert.equal(adjust("age", defs.age.amount!, "18", -1), null);
assert.equal(adjust("age", defs.age.amount!, "85", 1), null);
assert.equal(adjust("current_income", defs.current_income.amount!, "読めない", 1), null);
assert.equal(adjust("current_income", defs.current_income.amount!, "", 1), "10万円");
for (const code of ["maintain", "two_cars", "", "other"]) {
  const s = begin(empty, "review", 8);
  const choice = code ? draft("wish_car", code) : { ...s.draft, words: "車" };
  const t = step(s, choice).next;
  assert.equal(prompt(t, defs)?.description?.includes("5年目"), code !== "other");
  assert.equal(progress(t), 9);
  const amount = step(t, { ...choice, timing: "within_3y" }).next;
  assert.equal(progress(amount), 9);
  const payment = step(amount, enter(amount.draft, "budgetYen", null)).next;
  assert.equal(progress(payment), 9);
  assert.equal(prompt(payment, defs)?.heading, "車のお金は、どう払う形で置きますか？");
  assert.equal(prompt(payment, defs)?.description, "選ばなければ5年ローンの仮案で置きます。金利は含めていません。");
  assert.equal(step(payment).save, true);
  assert.deepEqual(pending(payment).change?.value, { budget_yen: null, timing_code: "within_3y", car_payment_code: null });
  for (const timing of [null, "timing_undecided"] as const) {
    const d = { ...payment.draft, timing, carPaymentCode: "loan_7y" as const };
    const next = { ...payment, draft: d };
    const question = prompt(next, defs);
    assert.equal(question?.heading, "車のお金は、どう払う形で置きますか？");
    assert.equal(question?.description, code === "other" ? "時期が決まれば、選んだ支払い方を使います。" :
      "選ばなければ5年ローンの仮案で置きます。金利は含めていません。");
    assert.equal(draftText(d, defs.wish_car).includes("7年ローン"), code !== "other");
    assert.deepEqual(pending(next).change?.value, { budget_yen: null, timing_code: timing, car_payment_code: "loan_7y" });
  }
  assert.equal(prompt(amount, defs)?.description?.endsWith("決めていなければ、予算はあとで大丈夫です。"), true);
}
const home = step(begin(empty, "review", 7), draft("housing", "buy")).next;
const price = step(home, { ...home.draft, timing: "within_1y" }).next;
const monthly = step(price, enter(price.draft, "budgetYen", null)).next;
assert.deepEqual([home.part,price.part,monthly.part], ["timing","budgetYen","rentUntilPurchaseMonthlyYen"]);
assert.equal(prompt(monthly, defs)?.description, "買うのが1年以内なので、それまでの家賃は計算に入れていません。入れた額は残ります。");
assert.equal(progress(monthly), 8);
assert.equal(pending(monthly).change?.state, "confirmed");

// 旧入口は到達不能。未回答の再訪も見直しと単問を独立して選べる。
const source = (path: string) => readFileSync("src/" + path, "utf8");
const app = source("App.tsx");
assert.ok(app.includes("<EntranceQuestions") && app.includes("revisit(readPlan("));
assert.ok(app.includes("startKey={entrance.question}") && app.includes("single={!!entrance.question}"));
assert.equal(/Onboarding|onbStep|onboarded|finishOnboarding|入力に戻る|結果を見る/.test(app), false);
const component = source("components/EntranceQuestions.tsx");
// 束7Cの契約変更。「聞いてみる」は非表示から2チップ必須へ。他の禁止条件は維持。
assert.ok(component.includes("聞いてみる") && component.includes('[questions[key].help, "なぜ聞くの？"]'));
assert.equal(/準備中|書類で確かめる|href=|navigate\(/.test(component), false);
assert.ok(component.includes("optionsFor(def).map("));
assert.ok(source("components/FieldEditSheet.tsx").includes("optionsFor(def).map("));
const amountUI = component.slice(component.indexOf("{direct ?"), component.indexOf("function Values("));
const [direct, ranges] = amountUI.split("</> : <>");
assert.ok(direct.includes("{clear}") && ranges.includes("{clear}"));
assert.ok(component.includes('submit(enter(draft, slot, null))'));
assert.equal(skipLabel("wish_travel", "budgetYen"), "予算はあとで");
const display = [component, source("components/FieldEditSheet.tsx"), source("components/FieldStatus.tsx"),
  source("lib/entrance.ts"), source("lib/fieldDisplay.ts"), source("lib/fieldDefinitions.ts"),
  source("lib/fieldSave.ts").replace(/const reasons = [\s\S]+?\n\]\);/, "")].join("\n").replace(/\/\/[^\n]*/g, "");
assert.equal(/早い時期ほど|0円として|置かないことにした|月々|聞かなければ|生涯の分|空にして|前の金額|計算には効かせていません/.test(display), false);
assert.equal(/選択コード|オブジェクト|配列で指定|正本|\bRPC\b|jsonb|スロット/.test(display), false);
assert.equal(/>[^<{}]*(?:two_cars|needs_confirmation|budget_later|wish_|timing_code|unknown|confirmed)[^<{}]*</.test(component), false);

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
  return { calls, client, save: new EntranceSave(client) };
}

// ヘッダーの両方がシートと同じ離脱条件を使う。
for (const callback of ["onLeave", "onSummary"])
  assert.ok(component.includes("disabled={!ui.cancel} onClick={() => save.leave(s, " + callback + ")}"));

async function reenter(reason: "saved" | "conflict" | "uncertain", failRead: boolean) {
  const car = begin(empty, "review", 8);
  const request = step(car, draft("wish_car", "no_car")).next;
  const saved = { ...empty, fieldStates: [row("wish_car", ["no_car"])] };
  let loads = 0, sent = 0, exits = 0;
  const results: Snapshot[] = [];
  const { client, save } = mock({
    rpc: async () => ++sent === 1 && reason !== "saved" ?
      error(reason === "conflict" ? "項目の更新が競合しました" : "未知") : success,
    load: async () => ++loads === 1 && failRead ? { ok: false, message: "" } :
      { ok: true, data: results.shift() ?? (reason === "saved" || sent > 1 ? saved : empty) },
  });
  let current = request;
  const exit = () => { exits++; };
  const update = (s: Session) => {
    current = s;
    if (s.phase.kind === "saving" || s.phase.kind === "loading") {
      assert.equal(entranceView(s).ui.cancel, false);
      save.leave(s, exit);
    }
  };
  await save.run(request, update);
  if (reason !== "saved" && failRead) await save.run(current, update, "reload");
  assert.equal(current.phase.kind, failRead ? "loadFailed" : reason);
  if (reason === "saved") {
    assert.equal(entranceView(current).ui.cancel, false);
    save.leave(current, exit);
    assert.equal(exits, 0);
    await save.run(current, update, "reload");
    assert.equal(current.snapshot, saved);
    assert.equal(sent, 1);
  }
  save.leave(current, exit);
  assert.equal(exits, 1);

  const again = new EntranceSave(client);
  if (reason !== "saved") {
    const before = loads;
    await again.run(request, update);
    assert.equal(loads, before + 1);
    assert.equal(current.phase.kind, "compare");
    assert.equal(sent, 1);
    await again.run(current, update);
    assert.equal(current.snapshot, saved);
  }
  // 同じクライアントを使い続け、入口とシートの保存がどちらも再取得まで進む。
  const next = begin(saved, "resume", 1);
  const family = { ...saved, fieldStates: [...saved.fieldStates, row("family", ["alone"])] };
  const travel = { ...family, fieldStates: [...family.fieldStates, row("wish_travel", ["no_travel"])] };
  results.push(family, travel);
  await again.run(step(next, draft("family", "alone")).next, update);
  assert.equal(current.snapshot, family);
  const sheet = pending({ ...begin(family, "review", 9), draft: draft("wish_travel", "no_travel") });
  assert.equal((await client.save(family, sheet.key, sheet.change!)).kind, "success");
  assert.equal(client.latest, travel);
}

async function check() {
  await reenter("saved", true);
  for (const reason of ["conflict", "uncertain"] as const) {
    await reenter(reason, false);
    await reenter(reason, true);
  }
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

  const unchanged = mock();
  await unchanged.save.run(begin(mixed, "review"), () => {});
  assert.deepEqual(unchanged.calls, []);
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
  let loads = 0;
  const recover = mock({ load: async () => ++loads === 1 ? { ok: false, message: "" } : { ok: true, data: fresh } });
  await recover.save.run(request, update);
  assert.equal(await recover.save.run(state, update), null);
  await recover.save.run(state, update, "reload");
  assert.equal(state.snapshot, fresh);
  assert.deepEqual(recover.calls, ["age"]);
  const conflict = mock({ rpc: async () => error("項目の更新が競合しました"), load: async () => ({ ok: true, data: fresh }) });
  await conflict.save.run(request, update);
  await conflict.save.run(state, update, "reload");
  assert.equal(state.phase.kind, "compare");
  assert.equal(state.draft.numbers.value.raw, "18");
  assert.equal(state.snapshot.profile?.age, 19);
  await conflict.save.run(state, update, "keep");
  assert.equal(state.key, "region");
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
