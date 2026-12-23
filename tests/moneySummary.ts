import assert from "node:assert";
import { NUMBER_SPECS, parseNumberInput } from "../src/lib/format";
import { projectAssetsBreakdown } from "../src/lib/calc";
import { answer, controls, enter, inspectDraft, previewSnapshot, startDraft, type Draft } from "../src/lib/fieldSave";
import { canDiscuss } from "../src/lib/coachCheck";
import { approval, emptyConversation, materialsFor, opening, savedConversation } from "../src/lib/coachPlan";
import { FIELD_KEYS, FIELD_CODE_RULES, type FieldStateRow } from "../src/lib/fieldStates";
import { calculateLifePlan } from "../src/lib/lifePlanMapping";
import { incomeFigures, minimumText, usable } from "../src/lib/moneyAmounts";
import { localMonth, moneyImpact, moneySummary, offerSaving, type MoneyKey } from "../src/lib/moneySummary";
import { lifePlanInputFrom, readPlan } from "../src/lib/readAdapter";
import { EMPTY_PROFILE, type Snapshot } from "../src/lib/userData";

const month = "2026-01";
const view = (s: Snapshot) => moneySummary(s, month);
const row = (field_key: FieldStateRow["field_key"], choice_codes: string[] = [],
  state: FieldStateRow["state"] = "confirmed", own_words: string | null = null): FieldStateRow =>
  ({ user_id: "s", field_key, state, choice_codes, own_words, version: 1, approved_at: null,
    updated_at: "", confidence: null, origin: state === "auto" ? "standard" : state === "confirmed" ? "direct" : null });
const empty: Snapshot = { profile: null, profileVersion: null, assumptions: {}, plan: null, fieldStates: [] };
function sample(age: number | null = 40, assets: number | null = 0, current: number | null = 5000000): Snapshot {
  return { ...empty, profile: { ...EMPTY_PROFILE, age, current_assets_yen: assets, current_income_yen: current },
    assumptions: { monthlyLivingYen: 200000 }, fieldStates: [row("monthly_living"), row("age"), row("current_assets"),
      row("current_income"), row("income_after_60", ["keep"])] };
}
function withRow(s: Snapshot, ...rows: FieldStateRow[]) {
  return { ...s, fieldStates: [...s.fieldStates.filter(r => !rows.some(a => a.field_key === r.field_key)), ...rows] };
}
function preview(s: Snapshot, key: MoneyKey, edit: (d: Draft) => Draft) {
  const original = structuredClone(s);
  const m = view(s), field = m.f[key], def = m.defs[key];
  const d = edit(startDraft(field, def));
  const change = inspectDraft(field, def, d).change;
  const text = moneyImpact(key, month)?.(d, change, s);
  const after = change && previewSnapshot(s, key, change);
  assert.deepEqual(s, original);
  return { text, after, display: after && view(after) };
}
const remove = (d: Draft) => answer(d, "unset");
const number = (v: string) => (d: Draft) => enter(d, "value", v);

// 仕様変更に伴う更新：未回答時の挨拶。
assert.equal(view(empty).hello, "いまの計画です。");
assert.equal(view(empty).income, null);
assert.equal(view(sample(null)).assets.forecast?.text, "約0円");
assert.equal(view(sample(null)).total, null);
assert.equal(view({ ...sample(), assumptions: {} }).total, null);
assert.equal(view({ ...empty, assumptions: { monthlyLivingYen: 123 } }).income, null);
assert.equal(view({ ...sample(), assumptions: { monthlyLivingYen: 0 } }).total, null);
const wishes = withRow({ ...sample(), assumptions: { wantDetails: { travel: { budgetYen: 300000 } } } },
  row("wish_travel", ["yearly_1"], "confirmed", "  島へ  "));
for (const s of [wishes, withRow(wishes, row("monthly_living", [], "unknown")),
  withRow(sample(), row("monthly_living", [], "unconfirmed")), withRow(sample(), row("monthly_living", ["bad"]))]) {
  const m = view({ ...s, assumptions: { ...s.assumptions, ...wishes.assumptions },
    fieldStates: [...s.fieldStates.filter(r => r.field_key !== "wish_travel"), row("wish_travel", ["yearly_1"], "confirmed", "  島へ  ")] });
  assert.equal(m.total, null);
  assert.equal(m.income, null);
  assert.deepEqual(m.excluded, []);
  assert.deepEqual(m.wishes[0].words, ["  島へ  "]);
}
const legacy = view({ ...sample(), fieldStates: [] });
assert.equal(legacy.lifetimeSource, "出どころ：以前の入力");
assert.equal(legacy.income?.source, legacy.lifetimeSource);
assert.equal(view(sample()).income?.source, "出どころ：回答");
assert.equal(view({ ...sample(), fieldStates: [row("age")] }).income?.source, "出どころ：以前の入力を含む");
assert.ok(legacy.f.monthly_living.marks.includes("living_housing_unconfirmed"));

// 表示した円を読み戻し、計算側の同じ年の点との順序を照合する。
function shown(text: string) {
  const parsed = parseNumberInput(text.replace(/^約/, ""), NUMBER_SPECS.assetsYen);
  if (!parsed.ok || parsed.value === null) throw Error(text);
  return parsed.value;
}
for (const age of [26,40,50,51,54,55,56,57,58,59,60,61,62,63,64]) {
  for (const code of ["keep","seventy_percent","fifty_percent"]) {
    const s = withRow(sample(age), row("income_after_60",[code]));
    const raw = calculateLifePlan(lifePlanInputFrom(readPlan(s))).actual!;
    for (const current of [5000000, raw.requiredYen - 1, raw.requiredYen - 9999, raw.requiredYen - 100001]) {
      const fixture = withRow(sample(age,0,current), row("income_after_60",[code]));
      const m = view(fixture);
      const target = calculateLifePlan(lifePlanInputFrom(readPlan(fixture))).actual!.target!;
      const before = shown(m.income!.required!);
      const after = raw.stepped ? shown(m.income!.after.match(/約[^円]+円/)![0]) : before;
      assert.equal(Math.sign(before - current),Math.sign(raw.requiredYen - current));
      assert.equal(Math.sign(shown(m.income!.goal!) - before),Math.sign(target.actualYen - raw.requiredYen));
      assert.equal(m.grid!.length, target.grid.length);
      for (const point of target.grid) {
        const line = target.baseline.find(p => p.year === point.year)!.actualYen;
        const displayed = shown(m.grid!.find(p => p.year === point.year)!.text);
        const reference = age + point.year - 1 < 60 ? before : after;
        assert.ok(displayed >= point.actualYen);
        assert.equal(Math.sign(displayed - reference), Math.sign(point.actualYen - line));
        assert.equal(Math.sign(displayed - current), Math.sign(point.actualYen - current));
      }
      assert.equal(m.grid!.at(-1)!.text, m.income!.goal);
    }
  }
}
const age26 = view(sample(26));
assert.equal(age26.income!.required, "約520万円");
assert.equal(age26.grid!.find(p => p.year === 5)!.text, "約511万円");

// 足りる場合は図がなく、目標は円単位のまま。段のあとの必要額と直接比較する。
const enoughStep = withRow({ ...sample(52,0,5100000), assumptions: { monthlyLivingYen: 102000 } },
  row("income_after_60",["seventy_percent"]));
const enoughIncome = view(enoughStep).income!;
assert.equal(enoughIncome.chart, null);
assert.equal(enoughIncome.after, "60歳から64歳までは、その7割の約352万円で数えています。");
assert.equal(enoughIncome.goal, "357万円");
const enoughInput = lifePlanInputFrom(readPlan(enoughStep));
for (let age = 51; age <= 59; age++) {
  for (const incomeAfter60 of [0.5,0.7] as const) {
    for (const livingMonthlyYen of [50000,102000,200000]) {
      const input = { ...enoughInput, age, incomeAfter60, livingMonthlyYen };
      const required = calculateLifePlan(input).actual!.requiredYen;
      for (const currentIncomeYen of [required, required + 1, required + 50000]) {
        const a = calculateLifePlan({ ...input, currentIncomeYen }).actual!;
        assert.ok(a.stepped && a.target?.enough);
        const figures = incomeFigures(a, currentIncomeYen);
        assert.ok(a.target!.actualYen >= a.requiredAfter60Yen);
        assert.equal(Math.sign(shown(figures.goal!) - shown(figures.after60!)),
          Math.sign(a.target!.actualYen - a.requiredAfter60Yen));
      }
    }
  }
}

// 段の両側が10万円単位で同じ表示になる小額帯。図がないときも内訳に段の説明がある。
const smallStep = withRow({ ...sample(52,5000000,1), assumptions: {
  monthlyLivingYen: 8685, wantDetails: { education: { budgetYen: 3000000 } },
} }, row("income_after_60",["seventy_percent"]), row("wish_education",["public"]));
const smallInput = lifePlanInputFrom(readPlan(smallStep));
const smallActual = calculateLifePlan(smallInput).actual!;
assert.deepEqual([smallActual.requiredYen, smallActual.requiredAfter60Yen], [178791,125154]);
for (const current_income_yen of [1,null,0,500000]) {
  const i = view({ ...smallStep, profile: { ...smallStep.profile!, current_income_yen } }).income!;
  assert.equal(i.required, "約20万円");
  assert.equal(i.after, "60歳から64歳までは、その7割の約13万円で数えています。");
  if (current_income_yen === 1) {
    assert.ok(i.message.startsWith("必要な年収は約20万円です。" + i.after));
    assert.deepEqual(i.axis, ["0円","約20万円","約30万円"]);
  }
}
for (let age = 51; age <= 59; age++) {
  for (const incomeAfter60 of [0.5,0.7] as const) {
    for (let livingMonthlyYen = 7000; livingMonthlyYen < 37000; livingMonthlyYen += 30) {
      const actual = calculateLifePlan({ ...smallInput, age, incomeAfter60, livingMonthlyYen }).actual!;
      assert.ok(actual.stepped && actual.target && !actual.target.enough);
      const figures = incomeFigures(actual, smallInput.currentIncomeYen);
      const before = shown(figures.required!), after = shown(figures.after60!);
      assert.ok(before >= actual.requiredYen && after >= actual.requiredAfter60Yen);
      assert.ok(after < before);
    }
  }
}

const age64 = view(sample(64,3000000)).income!;
assert.equal(age64.required, "約6,780万円");
assert.equal(age64.goal, age64.required);
const oneYen = view(sample(64,46899999,5000001)).income!;
assert.equal(oneYen.required, "約510万円");
assert.equal(oneYen.goal, oneYen.required);
assert.ok(oneYen.pill.endsWith("今年 約+1円"));
for (const [age, current, assets] of [[51,1000000,44849944], [54,5000000,6000000],
  [55,5000000,18990906], [56,5000000,22041167], [59,5000000,28476915]]) {
  const income = (offset: number) => view(withRow(sample(age,assets + offset,current),
    row("income_after_60",["seventy_percent"]))).income!;
  const equal = income(0);
  const destination = Math.min(age + 9,64);
  assert.equal(equal.chart!.actualYen, equal.chart!.baseline[0].actualYen);
  assert.equal(equal.goal, equal.required);
  assert.ok(equal.message.endsWith("図は60歳で段になります。計算したラインの到達点は、" + destination +
    "歳の年の実際の年収で、60歳前の基準の必要な年収と同じ額です。"));
  const different = income(1000);
  assert.ok(different.chart!.actualYen !== different.chart!.baseline[0].actualYen);
  assert.ok(different.message.endsWith("図は60歳で段になります。計算したラインの到達点は、" + destination + "歳の年の実際の年収です。"));
}

for (const [age, assets] of [[40,20499999], [63,45799999], [64,46899999]]) {
  const i = view(sample(age, assets)).income!;
  assert.equal(i.goal, i.required);
  assert.equal(i.required, "約510万円");
  assert.ok(i.pill.endsWith(age === 64 ? "今年 約+2円" : "毎年 約+1円"));
  assert.ok(i.message.endsWith("必要な年収と同じ額です。"));
  assert.equal(i.message.includes("働く年は今年"), age === 64);
  assert.equal(i.pill.includes("万円 から、毎年 約+1万円"), false);
}
assert.equal(minimumText(1), "約1円");
assert.equal(minimumText(6171429,6100000),"約620万円");
assert.equal(view({ ...sample(40,5000001), assumptions:{ annualReturnRate:0, targetAssetsYen:5010000 } }).assets.forecast!.text,"約500万円");
assert.equal(minimumText(4999999,5000000), "約4,999,999円");
assert.equal(minimumText(4970000,5000000), "約497万円");
assert.equal(view(sample(65,47999999)).shortfall, "約1円");
for (const age of [50,51,54,55,56,59,60,62,63,64]) {
  for (const r of [row("income_after_60", ["keep"]), row("income_after_60", ["seventy_percent"]),
    row("income_after_60", ["fifty_percent"]), row("income_after_60", ["keep"], "auto"),
    row("income_after_60", [], "undecided"), row("income_after_60", [], "unset")]) {
    const s = withRow(sample(age), r);
    const m = view(s), i = m.income!;
    const calc = calculateLifePlan(lifePlanInputFrom(readPlan(s)));
    assert.deepEqual(i.chart, calc.actual!.target);
    assert.equal(i.heading, age >= 56 ? "計算したラインの64歳の年" : "計算したラインの10年目");
    const stepped = age >= 51 && age < 60 && !(r.state === "confirmed" && r.choice_codes[0] === "keep");
    assert.equal(i.message.includes("段になります"), stepped);
    assert.equal(i.pill.includes("基準では"), stepped);
    assert.equal(i.message.includes("より高く"), !stepped && age !== 64);
    assert.equal(m.assumptions!.rows.some(x => x.key === "income_after_60"), age < 60);
    const paid = view(withRow(sample(age,0,100000000), r)).income!;
    assert.equal(paid.chart, null);
    assert.equal(paid.goal, stepped ? r.choice_codes[0] === "fifty_percent" ? "5,000万円" : "7,000万円" : "1億円");
    assert.ok(!paid.message.includes("上がり"));
  }
}
for (const current of [null, 0, 5000000]) {
  const m = view(sample(54,500000000,current));
  assert.equal(m.income!.message, "入れている今の資産で、選んだ暮らしの支出をまかなえる計算です。");
  assert.equal(m.income!.required, null);
  assert.equal(m.income!.chart, null);
  assert.equal(m.income!.goal, current ? "500万円" : null);
  const normal = view(sample(54,0,current)).income!;
  assert.equal(!!normal.goal, !!current);
}
for (const age of [65,68,80,85,86]) {
  const m = view(sample(age));
  assert.equal(m.income, null);
  assert.ok(m.shortfall);
  assert.equal(m.assumptions!.rows.length, age >= 85 ? 1 : 2);
  const filled = view({ ...sample(age), assumptions: { monthlyLivingYen: 1, pensionMonthlyYen: 120, spouseIncomeYen: 1 } });
  const rows = filled.assumptions!.rows;
  assert.ok(rows[1].note.includes(age >= 85 ? "入っていません" : (85-age) + "年分"));
  assert.ok(rows[2].note.includes("入っていません"));
  assert.equal(filled.total, Math.max(10,85-age) * 12);
}
for (const state of ["unknown","unconfirmed","confirmed","auto","unset"] as const) {
  const m = view(withRow(sample(), row("current_assets", [], state)));
  assert.equal(usable(m.f.current_assets), lifePlanInputFrom(readPlan(withRow(sample(), row("current_assets", [], state)))).currentAssetsYen);
  assert.equal(!!m.assets.forecast, state === "confirmed" || state === "auto");
}
const goalOnly = { ...empty, assumptions: { targetAssetsYen: 123456 } };
assert.equal(view(goalOnly).assets.goal, 123456);
assert.equal(view(goalOnly).assets.forecast, null);
assert.ok(offerSaving(empty, goalOnly));
assert.equal(offerSaving(goalOnly,goalOnly), false);
assert.equal(offerSaving(empty, { ...goalOnly, profile: { ...EMPTY_PROFILE, monthly_saving_yen: 0 } }), false);
for (const annualReturnRate of [undefined,0,0.05,0.063,-0.1]) {
  for (const monthly_saving_yen of [null,0,1,41234]) {
    const s = { ...sample(), profile: { ...EMPTY_PROFILE, monthly_saving_yen, current_assets_yen: 999999 },
      assumptions: { annualReturnRate } };
    const a = view(s).assets;
    const forecast = a.forecast!;
    assert.deepEqual(forecast.raw, projectAssetsBreakdown({ years: 10, annualReturnRate: annualReturnRate ?? 0.05,
      currentAssetsYen: 999999, monthlySavingYen: monthly_saving_yen ?? 0, targetAssetsYen: 0, currentIncomeYen: 0 }));
    const { total, grown, gain } = forecast.shown;
    assert.equal(total, grown + forecast.raw.contributedYen + gain);
    assert.equal(Math.sign(gain), Math.sign(forecast.raw.contributionGainYen));
    assert.equal(a.rateText.includes("仮案"), annualReturnRate === undefined);
    assert.ok(forecast.text.startsWith("約"));
  }
}
const near = view({ ...sample(40,4999999), assumptions: { annualReturnRate: 0, targetAssetsYen: 5000000 } }).assets.forecast!;
assert.ok(near.comparison.includes("約1円"));
assert.equal(near.text, "約4,999,999円");
for (const date of [new Date(2026,0,1), new Date(2026,8,1), new Date(2026,11,31)])
  assert.equal(localMonth(date), ["2026-01","2026-09","2026-12"][[0,8,11].indexOf(date.getMonth())]);
for (const nextStep of [{month,text:"今"}, {month:"2025-12",text:"前"}, {month:"2026-02",text:"先"},
  {month:"不正", text:"未"}, {text:"途中"}, {month}]) {
  const { step } = view({ ...empty, assumptions: { nextStep, decideFirst: "旧" } });
  assert.equal(step.legacy, null);
  assert.equal(step.current, nextStep.text === "今" ? "今" : null);
  assert.equal(step.other, nextStep.text === "前" ? "2025年12月の一歩" : nextStep.text === "先" ? "2月の一歩" : null);
}
assert.equal(view({ ...empty, assumptions: { decideFirst: "旧" } }).step.legacy, "旧");

const home = withRow({ ...sample(), assumptions: { monthlyLivingYen: 200000,
  wantDetails: { house: { budgetYen: 30000000 } },
  housingRent: { timingCode: "within_3y" as const, rentUntilPurchaseYen: 12345 } } }, row("housing",["buy"]));
for (const budgetYen of [30000000,"不正" as never]) {
  const s = { ...home, assumptions: { ...home.assumptions, wantDetails: { house: { budgetYen } } } };
  for (const edit of [(d: Draft) => ({ ...d, codes: ["not_buy"] }), (d: Draft) => answer(d,"undecided")]) {
    const p = preview(s, "housing", edit);
    assert.equal(p.after?.assumptions.wantDetails?.house?.budgetYen, budgetYen);
    assert.equal(p.after?.assumptions.housingRent?.timingCode, "within_3y");
    assert.equal(p.display?.total, view(sample()).total);
    assert.ok(p.text?.includes(p.display!.income!.required!));
  }
}
const stay = (d: Draft) => ({ ...d, codes: ["stay_current"] });
for (const n of [null,0,12345]) {
  const p = preview(home,"housing",d => n === null ? stay(d) : enter(stay(d),"currentHomeMonthlyYen",String(n)));
  assert.equal(p.display?.total,108000000 + 540 * (n ?? 0));
  assert.equal(p.display?.f.housing.marks.includes("amount_unreflected"), n === null);
  assert.equal(p.after?.assumptions.wantDetails?.house?.budgetYen,30000000);
  if (n) {
    const cleared = preview(p.after!, "housing", d => enter(d,"currentHomeMonthlyYen",null));
    assert.equal(cleared.display?.total,108000000);
    assert.equal(cleared.after?.assumptions.housingRent?.currentHomeMonthlyYen,undefined);
  }
}
for (const timingCode of ["timing_undecided","within_1y","within_3y","within_10y"] as const) {
  const m = view({ ...home, profile: sample(62).profile, assumptions: { ...home.assumptions,
    housingRent: { timingCode, rentUntilPurchaseYen: 12345 } } });
  assert.equal(m.expenses.reduce((sum,r) => sum + r.yen,0),m.total);
  assert.ok(m.expenses.find(r => r.key === "purchase")?.note?.includes(timingCode === "timing_undecided" ?
    "決まっていなくても" : timingCode === "within_1y" ? "均等" : "まとめて"));
  assert.equal(m.excluded.length, timingCode === "within_1y" || timingCode === "timing_undecided" ? 1 : 0);
}
const later = preview(home, "housing", d => enter({ ...d, timing: null }, "budgetYen", null));
assert.ok(later.display?.f.housing.marks.includes("budget_later"));
assert.equal(later.display?.f.housing.marks.includes("needs_confirmation"),false);
assert.ok(preview(home,"housing", d => ({ ...d, codes: ["rent"] })).display?.f.housing.marks.includes("amount_unreflected"));
for (const key of ["wish_travel","wish_car","housing"] as const) {
  const p = preview(sample(), key, d => enter({ ...d, codes: ["other"], timing: "within_1y" }, "budgetYen","50000000"));
  assert.equal(p.display?.total,158000000);
  assert.ok(p.display?.timing[0].includes("今年（40歳の年）"));
  assert.ok(p.display?.timing[0].includes("その年には"));
  assert.ok(p.text?.includes(p.display!.income!.required!));
  const removed = preview(p.after!, key, remove);
  assert.equal(removed.display?.total,108000000);
}
const words = preview(sample(),"wish_travel",d => enter({ ...d, words: "  一周  " }, "budgetYen","50000"));
assert.equal(words.display?.total,108000000 + 45 * 50000);
assert.equal(words.display?.wishes[0].chip,"");
assert.deepEqual(words.display?.wishes[0].words,["  一周  "]);
const pair = { ...sample(), assumptions: { monthlyLivingYen: 200000,
  wantDetails: { car: { choice: "2台持ち", budgetYen: 123456 } } } };
assert.equal(view(pair).total,108000000);
assert.equal(preview(pair, "wish_car", d => enter(d, "budgetYen", "1000000")).display?.total,113000000);
for (const choice of [undefined,"どれも違う"]) {
  const m = view({ ...pair, assumptions: { ...pair.assumptions, wantDetails: { car: { choice, budgetYen: 1 } } } });
  assert.equal(m.total,108000000);
  assert.ok(m.f.wish_car.marks.includes("needs_confirmation"));
}
const yearly = { ...sample(), assumptions: { monthlyLivingYen: 200000, pensionMonthlyYen: 300000 } };
assert.equal(view(yearly).timing.length,1);
assert.equal(view(yearly).timing[0].includes("その年には"),false);
assert.deepEqual(view(sample()).timing,[]);
for (const key of ["pension_monthly","spouse_income"] as const) {
  const p = preview(sample(), key, number("200000"));
  const unknown = preview(p.after!, key, d => answer(d,"unknown"));
  assert.equal(unknown.display?.income?.required,view(sample()).income?.required);
  assert.ok(unknown.text?.includes(unknown.display!.income!.required!));
  assert.equal(preview(sample(85), key, number("1")).text,"none");
  assert.equal(preview(sample(), key, number("0")).display?.assumptions?.rows.find(r => r.key === key)?.note,"");
}
assert.equal(preview(sample(),"monthly_living",remove).display?.income,null);
assert.equal(preview(sample(),"monthly_living",remove).text,"保存すると、必要な年収は出なくなります。続けたい暮らしが入っていないためです。");
assert.equal(preview(sample(),"current_income",number("9000000")).text,"保存すると、計算したラインの10年目は約650万円から900万円になります。");
assert.equal(preview(sample(65),"current_income",number("1")).text,"none");
assert.ok(preview(sample(65),"current_assets",number("50000000")).text?.startsWith("保存すると、足りなくなる計算ではなくなります。"));
const both = preview(sample(),"current_assets",number("10000000"));
assert.equal(both.text, "保存すると、必要な年収は約620万円から" + both.display!.income!.required +
  "になります。保存すると、10年後の見込みは約0円から" + both.display!.assets.forecast!.text + "になります。");
assert.ok(preview(both.after!, "current_assets", remove).text?.endsWith("保存すると、10年後の見込みは出なくなります。"));
const rate = preview(both.after!,"annual_return_rate",number("0"));
assert.equal(preview(rate.after!, "annual_return_rate", remove).display?.assets.rateText,"年5%（仮案）");
for (const edit of [(d: Draft) => d, number(""), number("1."), number("31")])
  assert.equal(preview(sample(),"annual_return_rate",edit).text,"none");
assert.equal(preview(empty, "monthly_saving",number("123")).text,"none");
assert.ok(preview(sample(), "monthly_living",number("200001")).text?.includes("のままです。"));
assert.ok(preview(withRow(sample(),row("monthly_living",[],"unconfirmed")), "monthly_living",d=>({ ...d, living: "excludes" })).text?.includes("約620万円"));
for (const key of ["target_assets","values","education_abroad","next_step"] as const)
  assert.equal(moneyImpact(key,month),undefined);
for (const kind of ["saving","uncertain","conflict","loading","loadFailed"] as const)
  assert.equal(controls(kind === "loading" || kind === "loadFailed" ? { kind, reason: "saved" } : { kind }, "年金", true).close,false);

// X がゼロのときも、今の年収の編集では目標だけを説明する。
for (const age of [40, 59, 64]) {
  const covered = sample(age, 500000000);
  const heading = age < 56 ? "計算したラインの10年目" : "計算したラインの64歳の年";
  assert.equal(preview(covered, "current_income", remove).text,
    "保存すると、" + heading + "は出なくなります。今の年収を外すためです。");
  assert.equal(preview(covered, "current_income", number("0")).text,
    "保存すると、" + heading + "は出なくなります。今の年収が0円になるためです。");
  assert.equal(preview(covered, "current_income", number("6000000")).text,
    "保存すると、" + heading + "は600万円になります。");
}
const coveredStep = withRow(sample(54, 500000000), row("income_after_60", ["seventy_percent"]));
assert.equal(preview(coveredStep, "current_income", number("6000000")).text,
  "保存すると、計算したラインの10年目は420万円になります。");

const noSpending = preview(sample(), "monthly_living", number("0"));
assert.equal(noSpending.display!.detailReason, "金額の入った支出がまだ無いので、必要な年収は出していません。");
assert.equal(noSpending.text, "保存すると、必要な年収は出なくなります。金額の入った支出が無くなるためです。");
assert.equal(noSpending.display!.total, null);
assert.equal(noSpending.display!.income, null);
assert.equal(view({ ...sample(null), assumptions: { monthlyLivingYen: 0 } }).emptyExpenses, false);
assert.equal(view({ ...sample(), assumptions: {} }).emptyExpenses, false);

// 今年の支出だけで必要な年収が決まる。旧年金の有無で出どころは変わらない。
const firstYear = withRow({ ...sample(), assumptions: { monthlyLivingYen: 0, pensionMonthlyYen: 100000,
  wantDetails: { big: { budgetYen: 30000000 } }, wishTiming: { big: "within_1y" } } }, row("wish_big", ["learning"]));
const firstYearView = view(firstYear);
assert.equal(firstYearView.f.pension_monthly.state, "legacy");
assert.equal(firstYearView.income!.source, "出どころ：回答");
assert.equal(firstYearView.income!.targetSource, null);
assert.equal(firstYearView.timing[0], "今年（40歳の年）の支出の積み重ねが、必要な年収を決めています。その年には大きなことが入っています。");
const thirdYear = view({ ...firstYear, assumptions: { ...firstYear.assumptions, wishTiming: { big: "within_3y" } } });
assert.ok(thirdYear.timing[0].startsWith("3年目（42歳の年）までの支出の積み重ねが、必要な年収を決めています。"));
for (const key of ["current_assets", "spouse_income", "pension_monthly"] as const) {
  const amount = key === "pension_monthly" ? 100000 : 1000000;
  const s = sample(40, key === "current_assets" ? amount : 0);
  s.fieldStates = s.fieldStates.filter(r => r.field_key !== key);
  if (key === "spouse_income") s.assumptions.spouseIncomeYen = amount;
  if (key === "pension_monthly") s.assumptions.pensionMonthlyYen = amount;
  assert.equal(view(s).income!.source, "出どころ：以前の入力を含む");
  // 他の確定した材料だけで全額まかなえる場合、この旧入力は必要額を変えない。
  const funded = key === "current_assets" ?
    withRow({ ...s, assumptions: { ...s.assumptions, spouseIncomeYen: 10000000 } }, row("spouse_income")) :
    { ...s, profile: { ...s.profile!, current_assets_yen: 500000000 } };
  assert.equal(view(funded).income!.source, "出どころ：回答");
  assert.equal(view(funded).income!.targetSource, "出どころ：回答");
}
for (const age of [56, 59, 60, 64]) {
  for (const current of [null, 0]) {
    assert.equal(view(sample(age, 0, current)).income!.shortNote, "");
    assert.equal(view(sample(age, 500000000, current)).income!.shortNote, "");
  }
  assert.ok(view(sample(age)).income!.shortNote.includes("64歳の年の年収として置いています"));
}
for (const age of [65, 85]) {
  const s = sample(age);
  assert.equal(preview(s, "monthly_living", remove).text, "保存すると、いま出ている計算は出なくなります。続けたい暮らしが入っていないためです。");
  assert.equal(preview(s, "monthly_living", number("0")).text, "保存すると、いま出ている計算は出なくなります。金額の入った支出が無くなるためです。");
  assert.equal(preview(s, "current_income", remove).text, "none");
  const zeros = view({ ...s, assumptions: { monthlyLivingYen: 1, spouseIncomeYen: 0, pensionMonthlyYen: 0 } });
  for (const key of ["pension_monthly","spouse_income"]) {
    const r = zeros.assumptions!.rows.find(r => r.key === key)!;
    assert.equal(r.value, "0円");
    assert.equal(r.note, "");
  }
}


// 同じ住まいの金額を数えたまま、未反映の家賃だけを案内する。
for (const timingCode of ["within_1y","timing_undecided",undefined] as const) {
  const m = view({ ...home, assumptions: { ...home.assumptions, housingRent: { timingCode, rentUntilPurchaseYen:1000 } } });
  assert.deepEqual(m.excluded.map(w => w.label),["買うまでの家賃"]);
  assert.equal(m.total,138000000);
}
const redundant = { ...sample(40,500000000), assumptions:{monthlyLivingYen:200000,spouseIncomeYen:100000000} };
redundant.fieldStates = redundant.fieldStates.filter(r => r.field_key !== "current_assets");
for (const s of [redundant,withRow(redundant,row("current_assets")),withRow(redundant,row("spouse_income"))]) {
  assert.equal(view(s).income!.source,"出どころ：以前の入力を含む");
  assert.equal(view(s).income!.targetSource,"出どころ：以前の入力を含む");
}
const question = "この時期のお金をどう用意するかの問い";
const low = sample(40,0,2000000);
// まかなえる場合にも表示されていた目標が、年収以外の編集で問いに替わる。
const fundedByAssets = sample(40,110000000,2000000);
const fundedBySpouse = withRow({ ...low, assumptions: { ...low.assumptions, spouseIncomeYen: 10000000 } },
  row("spouse_income"));
for (const s of [fundedByAssets, fundedBySpouse]) {
  const before = view(s).income!;
  assert.ok(before.covered && before.pill);
  assert.equal(before.goal,"200万円");
}
const switchToQuestion = "保存すると、計算したラインの10年目は出なくなり、" + question + "が出ます。今年（40歳の年）の支出についての問いです。";
const assetsToQuestion = "保存すると、必要な年収は約620万円になります。" + switchToQuestion;
assert.equal(preview(fundedByAssets,"current_assets",number("0")).text,
  assetsToQuestion + "保存すると、10年後の見込みは約1億7,920万円から約0円になります。");
assert.equal(preview(fundedByAssets,"current_assets",remove).text,
  assetsToQuestion + "保存すると、10年後の見込みは出なくなります。");
assert.equal(preview(fundedBySpouse,"wish_big",d =>
  enter({ ...d, codes:["learning"], timing:"within_1y" },"budgetYen","30000000")).text,
  "保存すると、必要な年収は約3,200万円になります。" + switchToQuestion);
for (const s of [low,sample()]) {
  assert.equal(preview(s,"current_assets",number("110000000")).text,
    "保存すると、入れている今の資産で、選んだ暮らしの支出をまかなえる計算です。保存すると、10年後の見込みは約0円から約1億7,920万円になります。");
}
assert.equal(preview(fundedByAssets,"current_assets",number("120000000")).text,
  "保存しても、入れている今の資産で、選んだ暮らしの支出をまかなえる計算です。保存すると、10年後の見込みは約1億7,920万円から約1億9,550万円になります。");
assert.equal(view(low).income!.message,
  "必要な年収は約620万円です。今の年収から毎年同じ幅で上げる置き方では、今年（40歳の年）の支出の積み重ねが傾きを決めます。まず、この時期のお金をどう用意するかを見ます。");
assert.equal(preview(sample(),"current_income",number("2000000")).text,
  "保存しても、必要な年収は約620万円のままです。保存すると、計算したラインの10年目は出なくなり、" + question + "が出ます。今年（40歳の年）の支出についての問いです。");
assert.equal(preview(low,"current_income",number("5000000")).text,
  "保存すると、" + question + "の代わりに、計算したラインの10年目は約650万円になります。");
assert.equal(preview(low,"current_income",number("1500000")).text,
  "保存しても、必要な年収は約620万円のままです。保存すると、計算したラインの10年目の代わりに、" + question + "が出ます。今年（40歳の年）の支出についての問いです。");
for (const [s, label] of [[low,question],[sample(),"計算したラインの10年目"]] as const) {
  assert.equal(preview(s,"current_income",remove).text,"保存すると、" + label + "は出なくなります。今の年収を外すためです。");
  assert.equal(preview(s,"current_income",number("0")).text,"保存すると、" + label + "は出なくなります。今の年収が0円になるためです。");
}
const added = preview(sample(),"wish_car",d => enter({...d,codes:["maintain"],timing:"within_1y",carPaymentCode:"cash"},"budgetYen","3000000"));
assert.equal(added.text,"保存すると、必要な年収は約620万円から約780万円になります。保存すると、計算したラインの10年目は出なくなり、" +
  question + "が出ます。今年（40歳の年）の支出についての問いです。");
assert.equal(preview(added.after!,"wish_car",d => ({...d,carPaymentCode:null})).text,
  "保存すると、必要な年収は約780万円から約710万円になります。保存すると、" + question + "の代わりに、計算したラインの10年目は約750万円になります。");
assert.equal(preview(low,"monthly_living",number("201000")).text,"保存すると、必要な年収は約620万円から約630万円になります。");
assert.equal(preview(low,"current_assets",number("500000000")).text,
  "保存すると、入れている今の資産で、選んだ暮らしの支出をまかなえる計算です。保存すると、10年後の見込みは約0円から約8億1,440万円になります。");
assert.equal(preview(coveredStep,"monthly_living",remove).text,
  "保存すると、いま出ている計算は出なくなります。続けたい暮らしが入っていないためです。");
assert.equal(preview({...sample(),assumptions:{}},"monthly_living",number("0")).text,
  "保存しても、必要な年収はまだ出ません。金額の入った支出がまだ無いためです。");
for (const age of [40,56,64]) {
  const label = age === 40 ? "計算したラインの10年目" : "計算したラインの64歳の年";
  assert.equal(view(sample(age,0,null)).income!.noGoal,"今の年収が入ると、" + label +
    "か、この時期のお金をどう用意するかの問いが出ます。仮の年収は置いていません。");
  assert.equal(view(sample(age,500000000,null)).income!.noGoal,"今の年収が入ると、" + label + "が出ます。仮の年収は置いていません。");
  assert.equal(view(sample(age,0,0)).income!.noGoal,"今の年収が0円なので、" + label + "は出していません。");
}
assert.equal(view(coveredStep).income!.message,
  "入れている今の資産で、選んだ暮らしの支出をまかなえる計算です。60歳からは7割で数えるので、63歳の年の計算したラインはその額です。");
const steppedEarly = view(withRow({ ...sample(54), assumptions:firstYear.assumptions },
  row("income_after_60",["seventy_percent"]), row("wish_big",["learning"])));
assert.ok(steppedEarly.income!.message.includes("今の年収から60歳前の基準で毎年同じ幅で上げる置き方では、今年（54歳の年）"));
assert.equal(steppedEarly.income!.goal,null);
assert.equal(thirdYear.income!.funding!.when,"3年目（42歳の年）まで");

for (const codes of [["public"],["other"]]) {
  const m = view(withRow({ ...sample(), assumptions:{ monthlyLivingYen:200000,
    wantDetails:{education:{budgetYen:10000000}} } },row("wish_education",codes)));
  assert.deepEqual(m.timing,["時期を決めていないもの（教育）も、生涯に必要なお金に入れています。",
    ...(codes[0] === "other" ? ["時期が決まると、必要な年収が変わることがあります。"] : [])]);
}
for (const annualReturnRate of [-0.1,0,0.05]) {
  for (const current_assets_yen of [0,1,4999999,5000000,5000001,5050000]) {
    for (const monthly_saving_yen of [null,0,12345]) {
      const s = { ...empty, profile: { ...EMPTY_PROFILE,current_assets_yen,monthly_saving_yen },
        assumptions: { annualReturnRate } };
      const {raw,rows} = view(s).assets.forecast!;
      assert.equal(rows.length, monthly_saving_yen === null ? 1 : 3);
      assert.equal(rows[0][0],annualReturnRate < 0 ? "今の資産が減ったあとの額" : "今の資産が育った額");
      for (const offset of [-100001,-9999,-1,0,1,9999,100001]) {
        const goal = Math.max(0,raw.totalYen + offset);
        const a = view({...s,assumptions:{annualReturnRate,targetAssetsYen:goal}}).assets.forecast!;
        assert.equal(Math.sign(shown(a.text)-goal),Math.sign(raw.totalYen-goal));
        assert.equal(Math.sign(a.shown.gain),Math.sign(raw.contributionGainYen));
        if (offset === 1) assert.ok(a.comparison.includes("約1円"));
      }
    }
  }
}

// 年収を直しても問いが残る場合、傾きを決める年は変わり得る。
const fifth = withRow({...sample(),assumptions:{ monthlyLivingYen:200000,
  wantDetails:{big:{budgetYen:14000000}},wishTiming:{big:"within_5y"} }},row("wish_big",["learning"]));
assert.equal(view(fifth).income!.funding!.when,"5年目（44歳の年）まで");
const earlier = preview(fifth,"wish_big",d => ({ ...d, timing:"within_3y" }));
assert.equal(earlier.display!.income!.funding!.when,"3年目（42歳の年）まで");
assert.equal(earlier.text,"保存すると、必要な年収は約750万円から約1,010万円になります。" +
  "保存すると、計算したラインの10年目の代わりに、" + question + "が出ます。3年目（42歳の年）までの支出についての問いです。");
assert.equal(preview(fifth,"wish_big",d => enter(d,"budgetYen","15000000")).text,
  "保存すると、必要な年収は約750万円から約780万円になります。");
const newYear = preview(fifth,"current_income",number("500000"));
assert.equal(newYear.display!.income!.funding!.when,"今年（40歳の年）");
assert.ok(newYear.text!.endsWith("今年（40歳の年）の支出についての問いです。"));
assert.equal(preview(sample(40,0,null),"current_income",number("5000000")).text,"保存すると、計算したラインの10年目は約650万円になります。");
assert.ok(preview(sample(40,0,0),"current_income",number("2000000")).text!.includes(question));
assert.equal(preview(sample(40,0,null),"current_income",number("0")).text,
  "保存すると、今の年収が0円なので、計算したラインの10年目は出していません。");
const combined = withRow({...home,assumptions:{...home.assumptions,
  wantDetails:{house:{budgetYen:30000000},big:{budgetYen:100000000},education:{budgetYen:50000}},
  wishTiming:{big:"within_5y"}}},row("wish_big",["learning"]),row("wish_education",["public"]));
assert.deepEqual(view(combined).income!.funding!.edits.map(e=>e.key),["current_assets","monthly_living","housing","wish_big"]);

// 保存を省略する形を、RPC が実際に残す葉・消す葉から組み立てた表示と比較する。
const savedView = (s: Snapshot) => {
  const { total,income,assets,expenses,wishes,assumptions } = view(s);
  return {total,income,assets,expenses,wishes,assumptions};
};
for (const [key, cleared] of [
  ["current_income", {profile:{...sample().profile!,current_income_yen:null}}],
  ["current_assets", {profile:{...sample().profile!,current_assets_yen:null}}],
  ["monthly_living", {assumptions:{}}],
] as const) {
  const p = preview(sample(),key,remove);
  assert.deepEqual(savedView(p.after!),savedView(withRow({...sample(),...cleared},row(key,[],"unset"))));
}
for (const [key,leaf] of [["spouse_income","spouseIncomeYen"],["pension_monthly","pensionMonthlyYen"]] as const) {
  for (const state of ["unknown","unset"] as const) {
    const s = withRow({...sample(),assumptions:{...sample().assumptions,[leaf]:12000}},row(key));
    assert.deepEqual(savedView(preview(s,key,d=>answer(d,state)).after!),savedView(withRow(sample(),row(key,[],state))));
  }
}
for (const code of ["stay_current","not_buy"]) {
  const p = preview(home,"housing",d=>({...d,codes:[code]}));
  assert.deepEqual(savedView(p.after!),savedView(withRow(home,row("housing",[code]))));
}
for (const state of ["undecided","unset"] as const) {
  const p = preview(added.after!,"wish_car",d=>answer(d,state));
  assert.deepEqual(savedView(p.after!),savedView(withRow(state==="unset"?sample():added.after!,row("wish_car",[],state))));
}
// 束7B。話題の範囲、表示と送信の分離、カードの保存内容を固定する。
{
  const choice = ["family","region","work_style","housing","wish_car","wish_travel","wish_education",
    "education_abroad","wish_oldage","wish_big","income_after_60"] as const;
  const amount = ["current_income","current_assets","monthly_saving","monthly_living","target_income",
    "target_assets","pension_monthly","spouse_income"] as const;
  assert.deepEqual(FIELD_KEYS.filter(canDiscuss).sort(), [...choice,...amount,"next_step"].sort());
  const s = sample();
  const old = structuredClone(s);
  const m = view(s);
  for (const field_key of choice) {
    for (const code of FIELD_CODE_RULES[field_key].codes) {
      const model = approval(s,m,month,{kind:"choice", field_key, choice_codes:[code]});
      assert.ok(model.candidate && model.candidate !== code, code);
      assert.deepEqual(model.change?.choice_codes,[code],field_key);
      assert.equal(model.change?.origin,"chat");
      assert.equal(model.change?.state,"confirmed");
    }
  }
  for (const field_key of amount) {
    for (const yen of [0,345678]) {
      const model = approval(s,m,month,{kind:"amount",field_key,yen});
      assert.deepEqual(model.change?.value,{yen},field_key);
      assert.equal(model.change?.origin,"chat");
      assert.equal(model.change?.state,"confirmed");
    }
  }
  assert.deepEqual(s,old);
  const car = withRow({...s,assumptions:{...s.assumptions,carPaymentCode:"cash",
    wantDetails:{car:{budgetYen:2000000}},wishTiming:{car:"within_3y"}}},row("wish_car",["maintain"],"confirmed","本人の言葉"));
  const c = approval(car,view(car),month,{kind:"choice",field_key:"wish_car",choice_codes:["replace"]});
  assert.deepEqual(c.change?.value,{budget_yen:2000000,timing_code:"within_3y",car_payment_code:"cash"});
  assert.equal(c.change?.own_words,"本人の言葉");
  const noAge = sample(null,null);
  const materials = materialsFor(noAge,view(noAge));
  assert.deepEqual(materials.numbers,{current_income_yen:5000000});
  assert.equal(approval(noAge,view(noAge),month,{kind:"amount",field_key:"monthly_living",yen:350000}).required,null);
  // 文言裁定。単一の不足だけ入力先を示し、年齢と暮らしの両方が無い時や逆算対象外は絞らない。
  // 2026-12-23 IA裁定：4タブへの移設で旧まとめは「これから」、一歩は「ホーム」。表示先のみ更新。
  // IA2 裁定8：誘導先の名称だけを更新し、数字不足と暮らし不足の分岐は維持する。
  const generic = "話を始めるには、計画の数字が要ります。計画で計画を入れると、ここで話せるようになります。";
  assert.equal(emptyConversation(view(empty)),generic);
  assert.equal(emptyConversation(view(sample(null,null,null))),
    "話を始めるには、年齢が要ります。「いまの私」タブの「今の年齢」で入れると、ここで話せるようになります。");
  assert.equal(emptyConversation(view({...sample(45,null,null),assumptions:{}})),
    // 2026-12-23 IA裁定：4タブへの移設で旧まとめは「これから」、一歩は「ホーム」。表示先のみ更新。
    "話を始めるには、続けたい暮らしが要ります。これからの「続けたい暮らし」で入れると、ここで話せるようになります。");
  assert.equal(emptyConversation(view({...sample(65,null,null),assumptions:{}})),generic);
  // 実画面裁定 F3・空状態の約束。もう一方だけが入った計画に、不足した1項目だけを足す。
  const ageOnly = {...empty,profile:{...EMPTY_PROFILE,age:45},fieldStates:[row("age")]};
  const livingOnly = {...empty,assumptions:{monthlyLivingYen:200000},fieldStates:[row("monthly_living")]};
  for (const [before,added] of [[ageOnly,livingOnly],[livingOnly,ageOnly]] as const) {
    assert.deepEqual(materialsFor(before,view(before)).numberChips,[]);
    const after = {...before,profile:before.profile ?? added.profile,
      assumptions:{...before.assumptions,...added.assumptions},fieldStates:[...before.fieldStates,...added.fieldStates]};
    const ready = materialsFor(after,view(after));
    assert.deepEqual(ready.numberChips.map(chip=>chip.key),["required_income_yen"]);
    assert.ok(ready.numbers.required_income_yen > 0);
  }
  const living = (yen:number) => approval(s,m,month,{kind:"amount",field_key:"monthly_living",yen}).required;
  assert.equal(living(200000),null);
  assert.equal(living(0),null);
  const beforeYen = m.result.actual!.requiredYen;
  const afterYen = view({...s,assumptions:{monthlyLivingYen:200001}}).result.actual!.requiredYen;
  assert.ok(beforeYen !== afterYen && minimumText(beforeYen) === minimumText(afterYen));
  assert.deepEqual(living(200001),{before:minimumText(beforeYen,afterYen),after:minimumText(afterYen,beforeYen)});
  const blank = materialsFor(empty,view(empty));
  assert.deepEqual(blank.numbers,{});
  assert.deepEqual(blank.words,{});
  assert.ok(opening({topic:"living"},view(empty),blank).text.includes("まだ置いていません"));
  assert.ok(!opening({topic:"target_income"},view(noAge),materials).text.includes("万円"));
  assert.deepEqual(savedConversation(m),{changes:[],sentence:null});
}
console.log("moneySummary tests passed");
