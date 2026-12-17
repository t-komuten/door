// 項目の意味づけと対象年の決定は呼び出し側で済ませる。年は1始まり、両端を含む。
type RecurringExpense = {
  key: string;
  fromYear: number;
  throughYear: number;
} & ({ monthlyYen: number } | { annualYen: number });

type Expense = { key: string; yen: number };
type OneTimeExpense = Expense & { year: number | null };

export interface AnnualCashflowInput {
  age: number | null;
  currentAssetsYen: number | null;
  currentIncomeYen: number | null;
  incomeAfter60: 1 | 0.7 | 0.5 | null;
  incomeGrowthYenPerYear: number | null;
  recurring: readonly RecurringExpense[];
  oneTime: readonly OneTimeExpense[];
  spouseIncomeYen: number;
  pensionMonthlyYen: number;
}

export interface AnnualCashflow {
  lifeYears: number | null;
  workingYears: number | null;
  lifetimeYen: number | null;
  items: (Expense & { kind: "yearly" | "once" })[];
  requiredIncomeYen: number | null;
  // 60歳以降から始める場合、基準額の切り上げ前に割合を適用する。
  requiredActualYen: number | null;
  bindingConstraint: { year: number; expenses: Expense[] } | null;
  lifetimeOnlyIncomeYen: number | null;
  timingEffectYen: number | null;
  usedProvisionalAfter60: boolean;
  currentAssetsMissing: boolean;
  unscheduled: Expense[];
  destination: "in10Years" | "age65" | "none" | null;
  requiredUpliftYen: number | null;
  continuedOutlook: "undetermined" | "growthProvided" | null;
  uncoveredShortfallYen: number | null;
}

function amount(yen: number): number {
  return Number.isFinite(yen) && yen > 0 ? yen : 0;
}

// 時期未定の一度きりの支出を累積制約に入れる年はここだけで決める。
function constraintYear(year: number | null, lifeYears: number): number {
  return year ?? lifeYears;
}

export function planYears(age: number) {
  return { lifeYears: Math.max(10, 85 - age), workingYears: Math.max(0, 65 - age) };
}

export interface AnnualConstraint {
  year: number;
  gapYen: number;
  takeHomePercent: number;
}

export function annualCashflow(input: AnnualCashflowInput): AnnualCashflow {
  return calculate(input);
}

export function annualCashflowWithSeries(input: AnnualCashflowInput) {
  const constraints: AnnualConstraint[] = [];
  const cashflow = calculate(input, constraints);
  return { cashflow, constraints };
}

function calculate(input: AnnualCashflowInput, constraints?: AnnualConstraint[]): AnnualCashflow {
  const { age, currentAssetsYen, currentIncomeYen, incomeAfter60 } = input;
  const currentAssetsMissing = currentAssetsYen == null;
  if (age == null || !Number.isSafeInteger(age) || age < 0) {
    return {
      lifeYears: null, workingYears: null, lifetimeYen: null, items: [],
      requiredIncomeYen: null, requiredActualYen: null, bindingConstraint: null, lifetimeOnlyIncomeYen: null,
      timingEffectYen: null, usedProvisionalAfter60: false, currentAssetsMissing,
      unscheduled: [], destination: null, requiredUpliftYen: null, continuedOutlook: null,
      uncoveredShortfallYen: null,
    };
  }

  const { lifeYears, workingYears } = planYears(age);
  const expenses = Array.from({ length: lifeYears }, (): Expense[] => []);
  const items: AnnualCashflow["items"] = [];
  const unscheduled: Expense[] = [];
  for (const item of input.recurring) {
    const yen = "monthlyYen" in item ? amount(item.monthlyYen) * 12 : amount(item.annualYen);
    const first = Math.max(1, item.fromYear);
    const last = Math.min(lifeYears, item.throughYear);
    if (!yen || !Number.isInteger(first) || !Number.isInteger(last) || first > last) continue;
    for (let t = first; t <= last; t++) expenses[t - 1].push({ key: item.key, yen });
    items.push({ key: item.key, kind: "yearly", yen: yen * (last - first + 1) });
  }
  for (const item of input.oneTime) {
    const expense = { key: item.key, yen: amount(item.yen) };
    const year = constraintYear(item.year, lifeYears);
    if (!expense.yen || !Number.isInteger(year) || year < 1 || year > lifeYears) continue;
    expenses[year - 1].push(expense);
    items.push({ ...expense, kind: "once" });
    if (item.year == null) unscheduled.push(expense);
  }

  // 0.7 × c_t を整数の百分率で積算し、ちょうど整数円の解で切り上げ誤差を出さない。
  const after60Percent = { 1: 70, 0.7: 49, 0.5: 35 }[incomeAfter60 ?? 0.7];
  const pensionAnnualYen = amount(input.pensionMonthlyYen) * 12;
  const spouseIncomeYen = amount(input.spouseIncomeYen);
  let lifetimeYen = 0;
  let availableYen = amount(currentAssetsYen ?? 0);
  let cumulativePercent = 0;
  let maxIncome = 0;
  let finalIncome = 0;
  let maxActual = 0;
  let bindingConstraint: AnnualCashflow["bindingConstraint"] = null;
  let uncoveredShortfallYen = 0;
  for (let t = 1; t <= lifeYears; t++) {
    const yearAge = age + t - 1;
    const yearExpenses = expenses[t - 1];
    for (const expense of yearExpenses) lifetimeYen += expense.yen;
    if (t <= workingYears) availableYen += spouseIncomeYen;
    if (yearAge >= 65 && yearAge < 85) availableYen += pensionAnnualYen;
    const takeHomePercent = yearAge < 60 ? 70 : yearAge < 65 ? after60Percent : 0;

    const gap = Math.max(0, lifetimeYen - availableYen);
    cumulativePercent += takeHomePercent;
    constraints?.push({ year: t, gapYen: gap, takeHomePercent });
    if (cumulativePercent === 0) {
      // 各年の不足は累積額。重ねて足さず、全ての年を満たす不足額を残す。
      uncoveredShortfallYen = Math.max(uncoveredShortfallYen, gap);
      continue;
    }
    finalIncome = gap * 100 / cumulativePercent;
    if (finalIncome > maxIncome) {
      maxIncome = finalIncome;
      // 全就労年が60歳以降なら分母の f と分子の f が約分できる。
      maxActual = age < 60 ? finalIncome : gap * 100 / (70 * Math.min(t, workingYears));
      bindingConstraint = { year: t, expenses: yearExpenses };
    }
  }

  const canCalculateIncome = workingYears > 0 && lifetimeYen > 0;
  const requiredIncomeYen = canCalculateIncome ? Math.ceil(maxIncome) : null;
  const requiredActualYen = canCalculateIncome ? Math.ceil(maxActual) : null;
  const current = amount(currentIncomeYen ?? 0);
  const currentBasis = age < 60 ? current : current * 70 / after60Percent;
  const lifetimeOnlyIncomeYen = canCalculateIncome ? Math.ceil(finalIncome) : null;
  return {
    lifeYears, workingYears, lifetimeYen, items, requiredIncomeYen, requiredActualYen, bindingConstraint,
    lifetimeOnlyIncomeYen,
    timingEffectYen: requiredIncomeYen == null || lifetimeOnlyIncomeYen == null
      ? null : requiredIncomeYen - lifetimeOnlyIncomeYen,
    usedProvisionalAfter60: workingYears > 0 && incomeAfter60 == null,
    currentAssetsMissing, unscheduled,
    destination: workingYears === 0 ? "none" : workingYears < 10 ? "age65" : "in10Years",
    requiredUpliftYen: requiredIncomeYen == null || currentIncomeYen == null
      ? null : current >= requiredActualYen! ? 0 : Math.ceil(requiredIncomeYen - currentBasis),
    // 伸びの入力有無だけを区別し、見込みの線や目標年収は計算しない。
    continuedOutlook: workingYears === 0 ? null
      : input.incomeGrowthYenPerYear == null ? "undetermined" : "growthProvided",
    uncoveredShortfallYen,
  };
}
