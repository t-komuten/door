import {
  annualCashflowWithSeries, planYears,
  type AnnualCashflowInput, type AnnualConstraint, type AnnualCashflow,
} from "./annualCashflow";
import type { FIELD_CODE_RULES, FieldState } from "./fieldStates";

type Code<K extends keyof typeof FIELD_CODE_RULES> = typeof FIELD_CODE_RULES[K]["codes"][number];
type Timing = Code<"timing_code"> | null;
type Item<K extends keyof typeof FIELD_CODE_RULES> = {
  state: FieldState | "legacy";
  codes: readonly Code<K>[];
  confirmedWords?: boolean;
  budgetYen: number | null;
  timing: Timing;
};

export interface LifePlanInput extends Omit<AnnualCashflowInput, "recurring" | "oneTime"> {
  livingMonthlyYen: number | null;
  targetAssetsYen: number | null;
  housing?: Item<"housing"> & {
    rentMonthlyYen: number | null;
    currentHomeMonthlyYen: number | null;
    rentUntilPurchaseMonthlyYen: number | null;
  };
  car?: Item<"wish_car"> & { twoCarTotalConfirmed: boolean; carPaymentCode?: Code<"car_payment_code"> | null };
  travel?: Item<"wish_travel">;
  education?: Item<"wish_education">;
  retirement?: Item<"wish_oldage">;
  big?: Item<"wish_big">;
}

const years = { within_1y: 1, within_3y: 3, within_5y: 5, within_10y: 10, timing_undecided: null };
const timingYear = (timing: Timing) => timing == null ? null : years[timing];

export function usesCarPayment(codes: readonly string[], timing: Timing) {
  return !codes.includes("other") || timingYear(timing) !== null;
}

const negative = new Set(["not_buy", "no_car", "no_travel", "no_children", "not_applicable", "nothing"]);

function selected(item: Item<keyof typeof FIELD_CODE_RULES>) {
  const { state, codes } = item;
  return (state === "confirmed" || state === "auto" || state === "legacy")
    && codes.length > 0 && !codes.some(code => negative.has(code));
}

function confirmedWords(item: Item<keyof typeof FIELD_CODE_RULES>) {
  return item.state === "confirmed" && !item.codes.length && item.confirmedWords === true;
}

function positive(value: number | null): value is number {
  return value != null && Number.isFinite(value) && value > 0;
}

function mapExpenses(input: LifePlanInput, age: number) {
  const { lifeYears, workingYears } = planYears(age);
  const clamp = (year: number) => Math.min(lifeYears, Math.max(1, year));
  const recurring: AnnualCashflowInput["recurring"][number][] = [];
  const oneTime: AnnualCashflowInput["oneTime"][number][] = [];
  const car = { purchases: 0, paymentClamped: false };
  const flags = {
    constantThrough85: true, pensionFrom65For20Years: true, ownIncomeEndsAt65: true,
    takeHomePercent: 70, spouseIncomeUnscaled: true,
    interestExcluded: false, postPurchaseCostsExcluded: false,
    rentMissing: false, currentHomeCostMissing: false,
    prePurchaseRentTimingUnknown: false, carBudgetNeedsConfirmation: false,
  };

  function once(key: string, yen: number | null, year: number | null) {
    if (positive(yen)) oneTime.push({ key, yen, year: year == null ? null : clamp(year) });
  }
  function monthly(key: string, monthlyYen: number | null, throughYear = lifeYears) {
    if (positive(monthlyYen) && throughYear >= 1) {
      recurring.push({ key, monthlyYen, fromYear: 1, throughYear: clamp(throughYear) });
    }
  }

  monthly("living", input.livingMonthlyYen);
  const home = input.housing;
  if (home && confirmedWords(home)) {
    once("housing", home.budgetYen, timingYear(home.timing));
  } else if (home && selected(home)) {
    const { codes, budgetYen, rentMonthlyYen, currentHomeMonthlyYen, rentUntilPurchaseMonthlyYen } = home;
    const purchaseYear = timingYear(home.timing);
    if (codes.includes("rent")) {
      flags.rentMissing = !positive(rentMonthlyYen);
      monthly("rent", rentMonthlyYen);
    } else if (codes.includes("stay_current")) {
      flags.currentHomeCostMissing = !positive(currentHomeMonthlyYen);
      monthly("currentHome", currentHomeMonthlyYen);
    } else if (codes.includes("other")) {
      once("housing", budgetYen, purchaseYear);
    } else {
      flags.interestExcluded = flags.postPurchaseCostsExcluded = true;
      if (purchaseYear == null) {
        flags.prePurchaseRentTimingUnknown = positive(rentUntilPurchaseMonthlyYen);
        once("purchase", budgetYen, null);
      } else {
        const first = clamp(purchaseYear);
        monthly("prePurchaseRent", rentUntilPurchaseMonthlyYen, first - 1);
        if (positive(budgetYen)) {
          const last = Math.max(first, workingYears);
          const installment = Math.floor(budgetYen / (last - first + 1));
          for (let t = first; t < last; t++) once("purchase", installment, t);
          once("purchase", budgetYen - installment * (last - first), last);
        }
      }
    }
  }

  for (const key of ["car", "travel", "education", "retirement", "big"] as const) {
    const item = input[key];
    if (!item || (!selected(item) && !confirmedWords(item)) || !positive(item.budgetYen)) continue;
    const codes: readonly string[] = item.codes;
    const yen = item.budgetYen;
    if (key === "car") {
      if (codes.includes("two_cars") && !input.car?.twoCarTotalConfirmed) {
        flags.carBudgetNeedsConfirmation = true;
        continue;
      }
      const other = codes.includes("other");
      const scheduled = timingYear(item.timing);
      if (!usesCarPayment(codes, item.timing)) {
        car.purchases = 1;
        once(key, yen, null);
        continue;
      }
      const term = { cash: 1, loan_3y: 3, loan_5y: 5, loan_7y: 7 }[input.car?.carPaymentCode ?? "loan_5y"];
      const installment = Math.floor(yen / term);
      for (let first = clamp(scheduled ?? 5); first <= lifeYears; first += 10) {
        car.purchases++;
        const last = clamp(first + term - 1);
        // 名目最終年の端数と期間外の残債を、最後の支払いにまとめる。
        if (last < first + term - 1) car.paymentClamped = true;
        for (let t = first; t < last; t++) once(key, installment, t);
        once(key, yen - installment * (last - first), last);
        if (other) break;
      }
    } else if (codes.includes("other") || key === "big") {
      once(key, yen, timingYear(item.timing));
    } else if (key === "travel") {
      recurring.push({ key, annualYen: yen, fromYear: 1, throughYear: lifeYears });
    } else {
      once(key, yen, key === "education" ? null : 66 - age);
    }
  }
  return { recurring, oneTime, flags, car };
}

type ActualPoint = { year: number; actualYen: number };
export interface ActualIncome {
  requiredYen: number;
  requiredAfter60Yen: number;
  destinationAge: number;
  stepped: boolean;
  fundingConstraint: { year: number; horizonYears: number } | null;
  target: null | {
    actualYen: number;
    enough: boolean;
    basisAnnualStepYen: number;
    actualAnnualStepYen: number | null;
    points: ActualPoint[];
    grid: ActualPoint[];
    baseline: ActualPoint[];
  };
}

function solveLine(cashflow: AnnualCashflow, constraints: AnnualConstraint[], input: LifePlanInput) {
  const { currentIncomeYen: current, age } = input;
  const tenth = (input.incomeAfter60 ?? 0.7) * 10;
  const { workingYears, lifetimeYen } = cashflow;
  const h = Math.min(10, workingYears ?? 0);
  const destinationAge = (age ?? 0) + h - 1;
  const after = age !== null && age >= 60;
  const stepped = !after && destinationAge >= 60 && tenth < 10;
  const actual: ActualIncome | null = cashflow.requiredActualYen === null ? null : {
    requiredYen: cashflow.requiredActualYen,
    requiredAfter60Yen: after ? cashflow.requiredActualYen : Math.ceil(cashflow.requiredActualYen * tenth / 10),
    destinationAge, stepped, fundingConstraint: null, target: null,
  };
  const unavailable = (reason: "ageMissing" | "retired" | "incomeMissing" | "incomeInvalid" | "noExpenses" | "earlyConstraint") =>
    ({ calculatedTarget: null, reason, actual });
  if (workingYears == null || age === null) return unavailable("ageMissing");
  if (!workingYears) return unavailable("retired");
  if (current == null) return unavailable("incomeMissing");
  if (!positive(current)) return unavailable("incomeInvalid");
  if (!lifetimeYen || !actual) return unavailable("noExpenses");

  // 60歳以降は C/f と Y/f を代入し、両方の重みから f を約分。
  // 実額の下限を先に解き、基準額の整数化による1円のずれを避ける。
  const toBasis = (n: number) => after ? n * 10 / tenth : n;
  let currentWeight = 0;
  let targetWeight = 0;
  let minimum = current;
  let earlyMax = -Infinity, lateMax = -Infinity;
  let earlyYear = 0;
  let bindingYear: number | null = null;
  // 各年末で C×現在側の重み + Y×到達側の重み >= 累積不足×100×h。
  // 年ごとに丸めず、最大の下限にだけ切り上げを適用する。
  for (const { year, gapYen, takeHomePercent } of constraints) {
    const step = Math.min(year, h);
    const weight = after && takeHomePercent ? 70 : takeHomePercent;
    currentWeight += weight * (h - step);
    targetWeight += weight * step;
    const lowerBound = (gapYen * 100 * h - current * currentWeight) / targetWeight;
    if (year >= h) lateMax = Math.max(lateMax, lowerBound);
    else if (lowerBound > earlyMax) {
      earlyMax = lowerBound;
      earlyYear = year;
    }
    if (lowerBound > minimum) {
      minimum = lowerBound;
      bindingYear = year;
    }
  }
  const enough = current >= actual.requiredYen;
  // 同値なら後半だけでも同じ目標が決まる。最初の bindingYear だけでは判別できない。
  if (!enough && earlyYear && earlyMax > current && earlyMax > lateMax) {
    actual.fundingConstraint = { year: earlyYear, horizonYears: h };
    return unavailable("earlyConstraint");
  }
  // calculatedTarget は基準尺度（grossYen は切り上げた整数、line は端数可）。実額は actual を使う。
  const start = enough ? Math.ceil(toBasis(current)) : toBasis(current);
  const grossYen = enough ? start : Math.ceil(toBasis(minimum));
  const years = [1, 3, 5, h].filter((year, index, all) => year <= h && all.indexOf(year) === index);
  const line = years.map(year => ({ year, grossYen: start + (grossYen - start) * year / h }));

  const end = Math.ceil(minimum);
  // 足りる場合も必要額と同じく、実額の端数を切り上げる。
  const point = (year: number): ActualPoint => {
    const scale = stepped && age + year - 1 >= 60 ? tenth : 10;
    const yen = (current * (h - year) + end * year) * scale / (10 * h);
    return { year, actualYen: Math.ceil(yen) };
  };
  const crosses = !after && destinationAge >= 60;
  const plot = [...new Set([0, ...years, ...(crosses ? [60 - age, 61 - age] : [])])].sort((a,b) => a-b);
  actual.target = {
    actualYen: point(h).actualYen, enough,
    basisAnnualStepYen: toBasis(end - current) / h,
    actualAnnualStepYen: stepped ? null : (end - current) / h,
    grid: years.map(point), points: plot.map(point),
    baseline: plot.map(year => ({ year, actualYen: age + year - 1 >= 60 ?
      actual.requiredAfter60Yen : actual.requiredYen })),
  };
  return { actual, calculatedTarget: { grossYen, bindingYear, line, destination: cashflow.destination }, reason: null };
}

export function calculateLifePlan(input: LifePlanInput) {
  const { age, targetAssetsYen } = input;
  const expenses = age != null && Number.isSafeInteger(age) && age >= 0 ? mapExpenses(input, age) : null;
  const { cashflow, constraints } = annualCashflowWithSeries({
    ...input, recurring: expenses?.recurring ?? [], oneTime: expenses?.oneTime ?? [],
  });
  return { cashflow, constraints, expenses, targetAssetsYen, ...solveLine(cashflow, constraints, input) };
}
