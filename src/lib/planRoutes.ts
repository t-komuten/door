import type { FieldCode } from "./fieldStates";
import type { calculateLifePlan, LifePlanInput } from "./lifePlanMapping";
import { incomeFigures, minimumText } from "./moneyAmounts";

export type Route = FieldCode<"route">;
export const starts = { internal: 1, combo: 1, transfer: 3, independent: 5 } as const;
export type Additional = keyof typeof starts;
type Plan = ReturnType<typeof calculateLifePlan>;
type Point = { year: number; actualYen: number };
export type Estimate =
  | { kind: "unavailable"; reason: "outside" | "early"; year: number }
  | { kind: "reaches" }
  | { kind: "uplift"; required: number; bindingYear: number; difference: number; offered: number };

export function planRoutes(plan: Plan, input: LifePlanInput, selected?: Route, edited: number | null = null) {
  const { age, currentIncomeYen: current, incomeGrowthYenPerYear: growth } = input;
  const { actual, constraints, cashflow, reason } = plan;
  if (!actual?.target || age === null || !current || input.livingMonthlyYen === null)
    return { kind: "unavailable" as const, reason: reason ?? "noExpenses" };
  const { target } = actual;
  if (growth === null) return { kind: "undetermined" as const, enough: target.enough };
  const years = cashflow.workingYears!;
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
    if (start > years) return { kind: "unavailable", reason: "outside", year: start };
    if (reaches) return { kind: "reaches" };
    let sum = 0, max = 0, bindingYear = 0;
    for (const { year, p, missing } of gaps) {
      if (year >= start) sum += p;
      if (missing <= 0) continue;
      if (sum === 0) return { kind: "unavailable", reason: "early", year };
      const lower = missing / sum;
      if (lower > max) { max = lower; bindingYear = year; }
    }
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
    plot.map(t => point(t, t >= start ? amount : 0)) : [];
  return { kind: reaches ? "reaches" as const : "uplift" as const, enough: target.enough,
    estimates, continued, chosen, option, h };
}

export type Routes = ReturnType<typeof planRoutes>;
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
