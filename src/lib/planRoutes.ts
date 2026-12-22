import type { FieldCode } from "./fieldStates";
import type { calculateLifePlan, LifePlanInput } from "./lifePlanMapping";
import { incomeFigures, minimumText } from "./moneyAmounts";

export type Route = FieldCode<"route">;
export const starts = { internal: 1, combo: 1, transfer: 3, independent: 5 } as const;
export type Additional = keyof typeof starts;
type Plan = ReturnType<typeof calculateLifePlan>;
type Point = { year: number; actualYen: number };
export type Estimate =
  | { kind: "unavailable"; reason: "outside"; year: number }
  | { kind: "unavailable"; reason: "early"; year: number; remaining?: { yen: number; year: number } }
  | { kind: "reaches" }
  | { kind: "uplift"; required: number; bindingYear: number; difference: number; offered: number };

function outside(key: Additional, years: number) {
  const year = starts[key];
  return year > years ? { kind: "unavailable" as const, reason: "outside" as const, year } : null;
}

// 全額の何分の一が効くかを三分の一単位で数え、逆算の途中で円や割合を丸めない。
function upliftThirds(year: number, start: number) {
  return Math.min(3, Math.max(0, year - start + 1));
}

export function planRoutes(plan: Plan, input: LifePlanInput, selected?: Route, edited: number | null = null) {
  const { age, currentIncomeYen: current, incomeGrowthYenPerYear: growth } = input;
  const { actual, constraints, cashflow, reason } = plan;
  if (input.livingMonthlyYen === null && cashflow.lifetimeYen && (actual?.target || reason === "earlyConstraint"))
    return { kind: "unavailable" as const, reason: "livingMissing" as const };
  if (!actual?.target || age === null || !current)
    return { kind: "unavailable" as const, reason: reason ?? "noExpenses" };
  const { target } = actual;
  const years = cashflow.workingYears!;
  if (growth === null) return { kind: "undetermined" as const, enough: target.enough, workingYears: years };
  const h = Math.min(10, years);
  const basis = (t: number) => Math.max(0, current + growth * Math.min(t, h));
  // 60歳以降から始める場合は初めから実額。重みの割合と二重に掛けない。
  const weight = (p: number) => age >= 60 && p ? 70 : p;
  const point = (year: number, extra: number): Point => {
    const tenth = age < 60 && age + year - 1 >= 60 ? (input.incomeAfter60 ?? 0.7) * 10 : 10;
    return { year, actualYen: Math.ceil((basis(year) + extra) * tenth / 10) };
  };
  let accumulated = 0;
  const gaps = constraints.map(({ year, takeHomePercent, gapYen }) => {
    const p = weight(takeHomePercent);
    accumulated += p * basis(year);
    return { year, p, missing: gapYen * 100 - accumulated };
  });
  const reaches = gaps.every(row => row.missing <= 0);
  function estimate(key: Additional): Estimate {
    const start = starts[key];
    const unavailable = outside(key, years);
    if (unavailable) return unavailable;
    if (reaches) return { kind: "reaches" };
    const placed = selected === key && edited !== null && edited > 0 ? edited : null;
    let weightedThirds = 0, max = 0, bindingYear = 0;
    let earlyYear = 0, residual = 0, residualYear = 0;
    for (const { year, p, missing } of gaps) {
      weightedThirds += p * upliftThirds(year, start);
      if (missing <= 0) continue;
      if (!weightedThirds && !earlyYear) earlyYear = year;
      if (earlyYear) {
        // 解なしの場合は年額でなく手取り累積の残り。最大になる最初の年を採る。
        if (placed === null) return { kind: "unavailable", reason: "early", year: earlyYear };
        const left = missing * 3 - weightedThirds * placed;
        if (left > residual) { residual = left; residualYear = year; }
        continue;
      }
      const lower = missing * 3 / weightedThirds;
      if (lower > max) { max = lower; bindingYear = year; }
    }
    if (earlyYear) return { kind: "unavailable", reason: "early", year: earlyYear,
      remaining: { yen: Math.ceil(residual / (100 * 3)), year: residualYear } };
    const required = Math.ceil(max);
    const offered = selected === key && edited !== null ? edited : required;
    return { kind: "uplift", required, bindingYear, offered, difference: Math.max(0, required - offered) };
  }
  const estimates = { internal: estimate("internal"), combo: estimate("combo"),
    transfer: estimate("transfer"), independent: estimate("independent") };
  const path = selected && selected !== "baseline" && selected !== "check" ? selected : null;
  const option = path && estimates[path];
  const start = path ? starts[path] : 1;
  const amount = option?.kind === "uplift" ? option.offered : edited;
  const plot = Array.from({ length: h + 1 }, (_, year) => year);
  const continued = plot.map(t => point(t, 0));
  const chosen = path && amount !== null && amount > 0 && start <= years ?
    plot.map(t => point(t, amount * upliftThirds(t, start) / 3)) : [];
  return { kind: reaches ? "reaches" as const : "uplift" as const, enough: target.enough,
    estimates, continued, chosen, option, h };
}

export type Routes = ReturnType<typeof planRoutes>;
// 伸びが未判定でも、効き始めが働く年数の外かどうかは分かる。
export function routeEstimate(routes: Routes, key: Additional) {
  return routes.kind === "undetermined" ? outside(key, routes.workingYears) : routes.estimates?.[key] ?? null;
}

export function routeFigures(plan: Plan, input: LifePlanInput, routes: Routes) {
  if (!plan.actual?.target || routes.kind === "unavailable" || routes.kind === "undetermined") return null;
  const { target } = plan.actual;
  const extra = routes.continued.concat(routes.chosen);
  const figures = incomeFigures(plan.actual, input.currentIncomeYen, extra);
  const values = Object.values(routes.estimates).flatMap(e => e.kind === "uplift" ? [e.required, e.offered] : []);
  const upliftText = (yen: number) => minimumText(yen, ...values.filter(n => n !== yen));
  const rows = target.grid.map(p => ({
    year: p.year, age: input.age! + p.year - 1, line: figures.text(p.actualYen),
    continued: figures.text(routes.continued[p.year].actualYen),
    chosen: routes.chosen.length ? figures.text(routes.chosen[p.year].actualYen) : null,
  }));
  return { rows, figures, upliftText };
}
