import { definitions, revisit } from "./entrance";
import { moneyDefinitions, pensionEnded } from "./fieldDefinitions";
import { fieldDisplay, isNegative, labels, moneyText, type Definition } from "./fieldDisplay";
import { hasAnswer, previewSnapshot, type Impact } from "./fieldSave";
import { calculateLifePlan, type ActualIncome, type LifePlanInput } from "./lifePlanMapping";
import { assetModel, incomeFigures, minimumText, pending, sourceOf, stepText, usable, type Fields } from "./moneyAmounts";
import { lifePlanInputFrom, readPlan, type ReadField, type ReadPlan } from "./readAdapter";
import type { Snapshot } from "./userData";

type Plan = ReturnType<typeof calculateLifePlan>;
export type MoneyKey = keyof ReturnType<typeof moneyDefinitions> | "monthly_living" | "current_income" |
  "current_assets" | "housing" | "education_abroad" | "values" | Extract<keyof Fields, `wish_${string}`>;
type Definitions = Record<MoneyKey, Definition>;
export const tapNote = "答えた数字や前提は、触るとその1つだけ直せます。計算で出た数字は、もとの項目を直すと変わります。";
export const wishKeys = ["housing","wish_car","wish_travel","wish_education","wish_oldage","wish_big"] as const;
const names = { housing: "住まい", wish_car: "車", wish_travel: "旅行", wish_education: "教育",
  wish_oldage: "老後のゆとり", wish_big: "大きなこと" };
const costs = {
  living: "monthly_living", rent: "housing", currentHome: "housing", prePurchaseRent: "housing",
  purchase: "housing", housing: "housing", car: "wish_car", travel: "wish_travel", education: "wish_education",
  retirement: "wish_oldage", big: "wish_big",
} as const;
type Cost = keyof typeof costs;
const costNames: Record<Cost, string> = {
  living: "続けたい暮らし", rent: "家賃", currentHome: "今の家の費用", prePurchaseRent: "買うまでの家賃",
  purchase: "家の総額", housing: names.housing, car: names.wish_car, travel: names.wish_travel,
  education: names.wish_education, retirement: names.wish_oldage, big: names.wish_big,
};

export function localMonth(now: Date) {
  return String(now.getFullYear()).padStart(4, "0") + "-" + String(now.getMonth() + 1).padStart(2, "0");
}

function step(plan: ReadPlan, month: string) {
  const f = plan.fields.next_step;
  const complete = f.month && f.text && !pending(f);
  const current = complete && f.month === month ? f.text : null;
  const other = complete && f.month !== month ?
    (f.month!.slice(0,4) === month.slice(0,4) ? "" : f.month!.slice(0,4) + "年") +
      Number(f.month!.slice(5)) + "月の一歩" : null;
  const legacy = !f.month && !f.text && !pending(f) ? plan.legacyDecideFirst : null;
  return { current, other, legacy, partial: !complete && !!(f.month || f.text || pending(f)) };
}

function wishes(f: Fields, defs: Definitions) {
  return wishKeys.filter(key => hasAnswer(f[key])).map(key => {
    const field = f[key];
    const display = fieldDisplay(field, defs[key]);
    const codes: readonly string[] = field.codes;
    const positive = !pending(field) && !isNegative(codes) && field.state !== "undecided";
    const choices = defs[key].options!.filter(o => codes.includes(o.code)).map(o => o.label);
    const budget = display.help.includes(labels.budget);
    const missing = field.marks.includes("amount_unreflected");
    const pair = field.marks.includes("two_car_total_unconfirmed");
    const early = field.key === "housing" && field.timing === "within_1y" &&
      (field.rentUntilPurchaseMonthlyYen ?? 0) > 0 && codes.some(c => ["buy","replace","second_home"].includes(c));
    const help = display.help.filter(v => v !== labels.negative && v !== labels.later);
    if (field.state === "unknown") help.push(labels.zeroUnknown);
    if (early) help.push(defs.housing.monthly!.rentUntilPurchaseMonthlyYen!.note!(field.timing)!);
    if (field.state === "undecided") help.push(labels.zeroUndecided);
    const zero = field.key === "housing" && codes.includes("stay_current") ? field.currentHomeMonthlyYen === 0 :
      field.key === "housing" && codes.includes("rent") ? field.rentMonthlyYen === 0 : field.budgetYen === 0;
    const excluded = !isNegative(codes) && (pending(field) || missing || budget || pair || early ||
      field.state === "undecided" || field.state === "unknown" || zero);
    const label = names[key];
    return { key, label, budget, excluded, help, badge: display.badge,
      answer: choices.join("、"),
      chip: positive && choices.length ? label + "・" + choices.join("、") + (budget || missing &&
        (codes.includes("rent") || codes.includes("stay_current")) ? "（金額はまだ）" : "") : "",
      words: [field.ownWords, field.legacyNote].filter((v): v is string => !!v),
      other: pending(field) || missing || pair || early,
    };
  });
}

function expenseRows(plan: Plan, f: Fields, defs: Definitions) {
  const { cashflow: c, expenses } = plan;
  const rows = (Object.keys(costs) as Cost[]).flatMap(key => {
    const items = c.items.filter(item => item.key === key);
    if (!items.length) return [];
    const recurring = expenses!.recurring.find(r => r.key === key);
    let label = costNames[key];
    if (recurring) {
      label += "（" + ("annualYen" in recurring ? "年" + moneyText(recurring.annualYen) + " × " + recurring.throughYear + "年" :
        recurring.throughYear + "年分") + "）";
    } else if (key === "car" && !f.wish_car.codes.includes("other")) {
      label += "（" + (f.wish_car.codes.includes("two_cars") ? "2台分の合計を、" : "") + "10年ごとに" + items.length + "回分）";
    }
    const note = key === "purchase" ? defs.housing.amount!.note!(f.housing.timing) : null;
    return [{ key, field: costs[key], label, yen: items.reduce((sum, item) => sum + item.yen, 0), note }];
  });
  return rows;
}

function timing(plan: Plan, age: number) {
  const { cashflow: c, expenses } = plan;
  const binding = c.bindingConstraint;
  const notes: string[] = [];
  if (binding && binding.year !== c.lifeYears) {
    const n = binding.year;
    const items = binding.expenses.filter(e => expenses!.oneTime.some(item =>
      item.year === n && item.key === e.key && item.yen === e.yen &&
      (item.key !== "purchase" || item.year >= c.workingYears! &&
        !expenses!.oneTime.some(other => other.key === item.key && other.year! < n))));
    const when = n === 1 ? "今年" : n + "年目";
    notes.push(when + "（" + (age + n - 1) + "歳の年）" + (n === 1 ? "" : "まで") +
      "の支出の積み重ねが、この数字を決めています。" +
      (items.length ? "その年には" + items.map(item => costNames[item.key as Cost]).join("・") + "が入っています。" : ""));
  }
  // 時期未定の購入は入口定義の補足で一度だけ伝える。
  const unscheduled = c.unscheduled.filter(e => e.key !== "purchase");
  if (unscheduled.length) notes.push("時期を決めていないもの（" +
    unscheduled.map(e => costNames[e.key as Cost]).join("・") + "）も、生涯に必要なお金に入れています。");
  if (c.unscheduled.length && c.requiredIncomeYen !== null && c.requiredIncomeYen > 0)
    notes.push("時期が決まると、必要な年収が変わることがあります。");
  return notes;
}

const noExpenses = "金額の入った支出がまだ無い";

function reasonForMissing(input: LifePlanInput, f: Fields, detail: boolean, emptyExpenses: boolean) {
  const age = input.age === null;
  const living = input.livingMonthlyYen === null;
  const field = f.monthly_living;
  if (age && living && !hasAnswer(field) && !hasAnswer(f.age))
    return "今の年齢と、これから続けたい暮らしが入ると、必要な年収が出ます。";
  const retired = input.age !== null && input.age >= 65;
  const first = retired ? "65歳まで働く前提の逆算なので、ここでは必要な年収を出していません。" :
    !age ? "" : detail ? "今の年齢が入ると、必要な年収が出ます。仮の年齢は置いていません。答えたことは、そのまま残っています。" :
    "今の年齢が入ると、必要な年収が出ます。答えていないものがあっても、計画はこのまま眺められます。";
  if (emptyExpenses) return retired && !detail ? first : noExpenses + "ので、必要な年収は出していません。";
  if (!living) return first + (retired ? "選んだ暮らしと、資産の見通しを置いています。" : "");
  const reason = pending(field) ? "この項目を開いて決めるまで、" : field.state === "unknown" ? "分からないままなので、" : "";
  if (reason) return first + "続けたい暮らしは" + reason + "必要な年収はまだ出していません。答えた希望は、そのまま残っています。";
  return first + (retired ? "答えた希望は、そのまま残っています。" :
    "これから続けたい暮らしが入ると、必要な年収が出ます。答えていないものがあっても、計画はこのまま眺められます。");
}

function incomeModel(input: LifePlanInput, a: ActualIncome, funds: string[], sources: ReadField[], f: Fields) {
  const age = input.age!;
  const current = input.currentIncomeYen;
  const { target, stepped, destinationAge, requiredYen } = a;
  const short = age >= 56;
  const heading = short ? "65歳までの目標" : "10年後の目標";
  const zero = requiredYen === 0;
  const { required, goal, after60, grid } = incomeFigures(a, current);
  const rate = input.incomeAfter60 === 0.5 ? "5割" : "7割";
  const after = stepped && !zero ? "60歳から64歳までは、その" + rate + "の" +
    after60 + "で数えています。" : "";
  const note = zero ? "" : "選んだ暮らしと希望の時期から置いた概算です。" + (age >= 60 ?
    "65歳からは本人の収入なしで数えています。" : input.incomeAfter60 === 1 ?
    "60歳から64歳までも、60歳前と同じ年収で数えています。" :
    "60歳から64歳までの年収は、" + rate + (input.incomeAfter60 === null ? "（仮案）" : "") + "で数えています。");
  const definition = "選んだ暮らしと希望を、時期に合わせて年ごとの収支に並べたとき、貯えが一度もマイナスにならない、いちばん低い" +
    (age < 60 ? "60歳前の年収（額面）です。60歳から64歳までは「60歳以降の収入」の割合を当て、" :
      "今からの年収（額面）です。") + "65歳からは本人の収入なしで数えています。運用で育つ分は入れていません。";
  const covered = zero ? "入れている" + funds.join("・") + "で、選んだ暮らしの支出をまかなえる計算です。" : "";
  const noGoal = target ? "" : current === null ? "今の年収が入ると、前半の不足も含めた" + heading + "が出ます。仮の年収は置いていません。" + after :
    "今の年収が0円なので、" + heading + "は出していません。";
  let message = covered, pill = "";
  if (target?.enough) {
    pill = "今の年収で足りるので、無理に上げていません";
    if (!zero) message = "必要な年収（" + required + "）に、今の年収が届いています。" +
      (stepped ? "60歳からは" + rate + "で数えるので、" + destinationAge + "歳の年の目標はその額です。" : "");
  } else if (!zero && !target) {
    message = noGoal;
  } else if (target) {
    const start = "必要な年収は" + required + "です。";
    if (stepped) {
      message = start + after + "今の年収から60歳前の基準で毎年同じ幅で上げる置き方では、前半に必要な年収を下回る分を後で取り戻します。" +
        "60歳からは" + rate + "で数えるので、図は60歳で段になります。目標は、" + destinationAge + "歳の年の実際の年収" +
        (target.actualYen === requiredYen ? "で、60歳前の基準の必要な年収と同じ額です。" : "です。");
      pill = "60歳前の基準では、毎年 約+" + stepText(target.basisAnnualStepYen) + "の直線です";
    } else {
      message = start + (age === 64 ? "働く年は今年の1年なので、65歳までの目標は必要な年収と同じ額です。" :
        "今の年収から毎年同じ幅で上げる置き方では、" + (target.actualYen === requiredYen ?
          heading + "は必要な年収と同じ額です。" :
          "前半に必要な年収を下回る分を後で取り戻すので、" + heading + "は必要な年収より高くなります。"));
      pill = "今 " + moneyText(current) + " から、毎年 約+" + stepText(target.actualAnnualStepYen!);
    }
  }
  return { heading, required, goal, noGoal, grid, note, message, pill, after, definition, covered,
    chart: target && !target.enough ? target : null,
    shortNote: short && goal ? "働くのは65歳になるまでなので、10年後ではなく、64歳の年の年収として置いています。資産の見込みは10年後のままです。" : "",
    source: sourceOf(sources), targetSource: target ? sourceOf([...sources, f.current_income]) : null };
}

function assumptions(input: LifePlanInput, plan: Plan, f: Fields, defs: Definitions) {
  const age = input.age!;
  const retired = age >= 65;
  const years = plan.cashflow.lifeYears!;
  const rows: { key: MoneyKey; label: string; value: string; note: string; badge: string | null }[] = [];
  for (const key of ["current_assets","pension_monthly","spouse_income"] as const) {
    const field = f[key];
    const n = usable(field);
    const label = defs[key].shortName ?? defs[key].heading;
    const spouse = key === "spouse_income", pension = key === "pension_monthly";
    if ((spouse && retired || pension && age >= 85) && field.value === null) continue;
    const alone = spouse && n === null && !hasAnswer(field) && f.family.codes.includes("alone") && !pending(f.family);
    let note = "";
    if (alone || n === 0) note = "";
    else if (spouse && retired) note = "働く年数のあいだだけ足すので、この計算には入っていません。";
    else if (pension && age >= 85) note = pensionEnded;
    else if (n === null) note = label + "は" + (pending(field) ? "、" + labels.zeroPending :
      field.state === "unknown" ? labels.zeroUnknown : labels.zero);
    else if (pension) {
      const start = Math.max(age,65);
      note = "年金は、" + start + "歳から84歳までの" + (85 - start) + "年分、月" + moneyText(n) + "で置いています。";
    } else note = spouse ? "配偶者の手取りは、働く年数のあいだ、入れた額をそのまま足しています。" :
      "今の資産は、全部を計画に使えるものとして、最初に一度だけ置いています。";
    rows.push({ key, label, note, value: alone ? "入れていません" : (n && pension ? "月" : "") + moneyText(n),
      badge: alone ? null : fieldDisplay(field, defs[key]).badge });
  }
  if (age < 60) {
    const field = f.income_after_60;
    const value = input.incomeAfter60 === null ? field.state === "undecided" ?
      "決めていない（計算は7割の仮案）" : "7割（仮案）" : fieldDisplay(field, defs.income_after_60).value;
    rows.push({ key: "income_after_60", label: defs.income_after_60.shortName!, value, note: "", badge: null });
  }
  const fixed = plan.expenses!.recurring.filter(r => r.key !== "prePurchaseRent").map(r => costNames[r.key as Cost]);
  const text = (retired ? "前提：本人の収入はなしで数えています。" : "前提：65歳まで働き、本人の手取りは年収の7割で置いています。") +
    (fixed.length ? fixed.join("・") + "は、毎年同じ額が続くものとして置いています。" : "") +
    (retired ? "物価の上がり方は入れていません。運用で育つ分は、資産の見込みだけに使います。" :
      "物価の上がり方や、会社の昇給制度、市場の相場は入れていません。運用で育つ分は、必要な年収には入れていません（資産の見込みだけに使います）。");
  const living = input.livingMonthlyYen ? age + "歳から" + (age + years) + "歳になるまでの" + years +
    "年、月" + moneyText(input.livingMonthlyYen) + "の暮らしが続く前提の概算です。" : "";
  return { rows, text, living };
}

export function moneySummary(snapshot: Snapshot, month: string) {
  const plan = readPlan(snapshot);
  const f = plan.fields;
  const input = lifePlanInputFrom(plan);
  const result = calculateLifePlan(input);
  const { age, livingMonthlyYen } = input;
  const defs: Definitions = { ...definitions(plan), ...moneyDefinitions(age, month) };
  const wishesView = wishes(f, defs);
  const assets = assetModel(f);
  const { cashflow: c, actual } = result;
  const retired = age !== null && age >= 65;
  const total = age !== null && livingMonthlyYen !== null && c.lifetimeYen ? c.lifetimeYen : null;
  const emptyExpenses = livingMonthlyYen !== null && c.lifetimeYen === 0;
  const showCurrentIncome = !retired || f.current_income.value !== null;
  const expenses = total ? expenseRows(result, f, defs) : [];
  const sources = [f.age, ...new Set(expenses.map(row => f[row.field]))];
  const funds = (["current_assets","pension_monthly","spouse_income"] as const)
    .filter(k => (usable(f[k]) ?? 0) > 0 && !(k === "spouse_income" && retired || k === "pension_monthly" && age! >= 85));
  // 正の額があっても、他の年の制約で必要額が決まる場合がある。
  // 材料だけを1つずつ除き、同じ計算で実額の必要年収が変わるかを見る。
  const effective = total && actual ? funds.filter(key => {
    const fields = { ...f, [key]: { ...f[key], value: null } };
    const without = calculateLifePlan(lifePlanInputFrom({ ...plan, fields }));
    return without.actual?.requiredYen !== actual.requiredYen;
  }) : [];
  const income = total && actual ? incomeModel(input, actual, funds.map(k => defs[k].shortName ?? defs[k].heading),
    [...sources, ...effective.map(k => f[k]), ...(age! < 60 && input.incomeAfter60 !== null ? [f.income_after_60] : [])], f) : null;
  const shortfall = retired && total && c.uncoveredShortfallYen ? minimumText(c.uncoveredShortfallYen) : null;
  const status = revisit(f);
  const banner = !showCurrentIncome && status.one === "current_income" ? { ...status, one: null } : status;
  const answered = !!banner.answered || Object.keys(defs).some(k => hasAnswer(f[k as MoneyKey])) || !!plan.legacyDecideFirst;
  const values = f.values.items;
  return { f, defs, assets, income, grid: income?.grid, total, expenses, retired, shortfall, banner, age, livingMonthlyYen, values,
    hello: answered ? "チャットで答えた、あなたの計画です。" : "あなたの計画です。",
    intro: livingMonthlyYen !== null ? "選んだ暮らしを、ここに置いています。" : "答えたことが、ここに並びます。",
    step: step(plan, month), wishes: wishesView, excluded: total ? wishesView.filter(w => w.excluded) : [],
    lifetimeSource: total ? sourceOf(sources) : null,
    workingYears: c.workingYears, assumptions: total ? assumptions(input, result, f, defs) : null,
    timing: total ? timing(result, age!) : [],
    showCurrentIncome, emptyExpenses,
    reason: reasonForMissing(input, f, false, emptyExpenses),
    detailReason: reasonForMissing(input, f, true, emptyExpenses),
    shortage: shortfall ? "いま置いている分では、最大で" + shortfall + "足りなくなる計算です。差は消さずに置いています。" : "",
  };
}
export type MoneySummary = ReturnType<typeof moneySummary>;

type Preview = Exclude<ReturnType<Impact>, null | "ageMissing">;
function compare(label: string, before: string | null, after: string): Preview {
  return before === after ? `保存しても、${label}は${after}のままです。` :
    `保存すると、${label}は${before ? before + "から" : ""}${after}になります。`;
}
function incomePreview(a: MoneySummary, b: MoneySummary): Preview {
  if (b.retired) {
    if (!b.total) return "none";
    if (!b.shortfall) return a.shortfall ? "保存すると、足りなくなる計算ではなくなります。" : "none";
    return a.shortfall === b.shortfall ? `保存しても、最大で${b.shortfall}足りなくなる計算のままです。` :
      `保存すると、最大で${b.shortfall}足りなくなる計算になります。`;
  }
  if (!b.income) {
    if (b.emptyExpenses) return `保存しても、必要な年収はまだ出ません。${noExpenses}ためです。`;
    const why = b.reason.split("。")[0];
    return `保存しても、必要な年収はまだ出ません。${why ? why + "。" : ""}`;
  }
  if (b.income.covered) return b.income.covered === a.income?.covered ?
    `保存しても、${b.income.covered}` : `保存すると、${b.income.covered}`;
  return compare("必要な年収", a.income?.required ?? null, b.income.required!);
}
export function moneyImpact(key: MoneyKey, month: string): Impact | undefined {
  if (["target_assets","values","next_step","education_abroad"].includes(key)) return undefined;
  return (_, change, basis) => {
    if (!change || !basis) return "none";
    const updated = previewSnapshot(basis, key, change);
    if (!updated) return "none";
    const a = moneySummary(basis, month), b = moneySummary(updated, month);
    if ((key === "pension_monthly" && b.age !== null && b.age >= 85) ||
        (key === "spouse_income" && b.retired)) return "none";
    if (key === "current_income") {
      if (!b.income) return "none";
      const { heading, goal, covered, noGoal } = b.income;
      if (goal) return compare(heading, covered ? null : a.income?.goal ?? null, goal);
      return a.income?.goal || covered ? `保存すると、${noGoal}` : "none";
    }
    const projection = key === "monthly_saving" || key === "annual_return_rate";
    const first = projection ? "none" : incomePreview(a, b);
    if (!projection && key !== "current_assets") return first;
    const before = a.assets.forecast?.text ?? null, after = b.assets.forecast?.text;
    const second = after ? compare("10年後の見込み", before, after) :
      before ? "保存すると、10年後の見込みは出なくなります。" : "none";
    if (second === "none") return first;
    if (first === "none") return second;
    return (first + second) as Preview;
  };
}

export function offerSaving(before: Snapshot, saved: Snapshot) {
  const previous = readPlan(before).fields;
  const next = readPlan(saved).fields;
  return usable(previous.target_assets) === null && usable(next.target_assets) !== null &&
    !hasAnswer(next.monthly_saving);
}
