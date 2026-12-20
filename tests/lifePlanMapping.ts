import assert from "node:assert";
import { calculateLifePlan, type LifePlanInput } from "../src/lib/lifePlanMapping";

const base: LifePlanInput = {
  age: 40, currentIncomeYen: 5_000_000, currentAssetsYen: 0, incomeAfter60: 1,
  incomeGrowthYenPerYear: null, livingMonthlyYen: 200_000, pensionMonthlyYen: 0,
  spouseIncomeYen: 0, targetAssetsYen: null,
};
const plan = (changes: Partial<LifePlanInput> = {}) => calculateLifePlan({ ...base, ...changes });
function check(changes: Partial<LifePlanInput>, lifetime: number, required: number) {
  const result = plan(changes);
  assert.equal(result.cashflow.lifetimeYen, lifetime);
  assert.equal(result.cashflow.requiredIncomeYen, required);
  return result;
}
const standard = check({}, 108_000_000, 6_171_429);
const home = {
  state: "confirmed", codes: ["buy"], budgetYen: 30_000_000, timing: "within_5y",
  rentMonthlyYen: null, currentHomeMonthlyYen: null, rentUntilPurchaseMonthlyYen: null,
} as const;
const rent = { ...home, codes: ["rent"], rentMonthlyYen: 100_000 } as const;
check({ housing: rent }, 162_000_000, 9_257_143);
assert.ok(check({ housing: { ...rent, rentMonthlyYen: null } }, 108_000_000, 6_171_429).expenses?.flags.rentMissing);
const stay = { ...home, codes: ["stay_current"], budgetYen: 5_000_000 } as const;
check({ housing: { ...stay, currentHomeMonthlyYen: 80_000 } }, 151_200_000, 8_640_000);
assert.ok(check({ housing: stay }, 108_000_000, 6_171_429).expenses?.flags.currentHomeCostMissing);

const purchase = check({ housing: home }, 138_000_000, 7_885_715);
assert.deepEqual(purchase.expenses?.oneTime, Array.from({ length: 21 }, (_, i) =>
  ({ key: "purchase", year: i + 5, yen: i === 20 ? 1_428_580 : 1_428_571 })));
assert.ok(purchase.expenses?.flags.interestExcluded && purchase.expenses.flags.postPurchaseCostsExcluded);
assert.deepEqual(plan({ housing: { ...home, codes: ["buy", "replace", "second_home"] } }), purchase);
const preRent = { ...home, rentUntilPurchaseMonthlyYen: 100_000 };
const before = check({ housing: preRent }, 142_800_000, 8_160_000);
assert.deepEqual(before.expenses?.recurring[1], { key: "prePurchaseRent", monthlyYen: 100_000, fromYear: 1, throughYear: 4 });
const pending = check({ housing: { ...preRent, timing: "timing_undecided" } }, 138_000_000, 7_885_715);
assert.ok(pending.expenses?.flags.prePurchaseRentTimingUnknown);
assert.deepEqual(pending.cashflow.unscheduled, [{ key: "purchase", yen: 30_000_000 }]);
const late = { ...home, timing: "within_10y" } as const;
assert.deepEqual(plan({ age: 60, housing: late }).expenses?.oneTime, [{ key: "purchase", year: 10, yen: 30_000_000 }]);

const car = { state: "confirmed", codes: ["maintain"], budgetYen: 3_000_000, timing: null, twoCarTotalConfirmed: false } as const;
const cars = check({ car }, 123_000_000, 7_028_572);
assert.deepEqual(cars.expenses?.oneTime.map(x => x.year), [5, 15, 25, 35, 45]);
const delayed = { ...car, timing: "within_10y" } as const;
assert.deepEqual(check({ car: delayed }, 120_000_000, 6_857_143).expenses?.oneTime.map(x => x.year), [10, 20, 30, 40]);
const pair = { ...car, codes: ["two_cars"] } as const;
assert.deepEqual(plan({ car: { ...pair, twoCarTotalConfirmed: true } }), cars);
assert.ok(check({ car: pair }, 108_000_000, 6_171_429).expenses?.flags.carBudgetNeedsConfirmation);
const education = { state: "confirmed", codes: ["public"], budgetYen: 10_000_000, timing: "within_1y" } as const;
assert.deepEqual(check({ education }, 118_000_000, 6_742_858).cashflow.unscheduled, [{ key: "education", yen: 10_000_000 }]);
const retirement = { ...education, codes: ["current_level"] } as const;
const retiredCost = check({ retirement }, 118_000_000, 6_742_858);
assert.equal(retiredCost.expenses?.oneTime[0].year, 26);
assert.deepEqual(plan({ retirement, targetAssetsYen: 90_000_000 }), { ...retiredCost, targetAssetsYen: 90_000_000 });
const big = { ...education, codes: ["learning"], timing: "within_5y", budgetYen: 14_000_000 } as const;
const early = check({ big }, 122_000_000, 7_428_572);
assert.equal(early.cashflow.bindingConstraint?.year, 5);
const unknown = check({ big: { ...big, timing: null } }, 122_000_000, 6_971_429);
assert.equal(unknown.cashflow.unscheduled[0].yen, big.budgetYen);
assert.equal(unknown.cashflow.timingEffectYen, 0);
const travel = { ...education, codes: ["yearly_1"], budgetYen: 100_000 } as const;
assert.equal(plan({ travel }).cashflow.lifetimeYen, 112_500_000);
assert.equal(plan({ travel: { ...travel, codes: ["other"], timing: "within_3y" } }).expenses?.oneTime[0].year, 3);
assert.deepEqual(plan({ housing: { ...home, codes: ["other"] } }).expenses?.oneTime, [{ key: "housing", year: 5, yen: 30_000_000 }]);

assert.deepEqual(plan({ big: { ...big, state: "auto" } }), early);
assert.deepEqual(plan({ housing: { ...home, state: "auto" } }), purchase);
const legacyRent = { ...rent, state: "legacy" } as const;
assert.deepEqual(plan({ housing: legacyRent }), plan({ housing: rent }));
assert.ok(check({ housing: { ...legacyRent, rentMonthlyYen: null } }, 108_000_000, 6_171_429).expenses?.flags.rentMissing);
assert.deepEqual(plan({ car: { ...car, state: "legacy" } }), cars);
assert.deepEqual(plan({ car: { ...pair, state: "legacy" } }), plan({ car: pair }));
for (const state of ["auto", "legacy"] as const) {
  assert.deepEqual(plan({
    housing: { ...rent, state, codes: ["not_buy"] },
    big: { ...big, state, codes: ["nothing"] },
  }), standard);
}
for (const state of ["undecided", "unset", "unknown", "unconfirmed"] as const) {
  assert.deepEqual(plan({ housing: { ...rent, state }, big: { ...big, state } }), standard);
}
for (const budgetYen of [null, 0, -1, Infinity, NaN]) assert.deepEqual(plan({ car: { ...car, budgetYen } }), standard);
for (const code of ["no_children", "not_applicable"] as const) {
  assert.deepEqual(plan({
    housing: { ...rent, codes: ["not_buy"] }, car: { ...car, codes: ["no_car"] },
    education: { ...education, codes: [code] }, travel: { ...travel, codes: ["no_travel"] },
    big: { ...big, codes: ["nothing"] },
  }), standard);
}
const missing = calculateLifePlan(Object.freeze({ ...base, age: null, housing: Object.freeze(home) }));
assert.equal(missing.reason, "ageMissing");
assert.equal(missing.expenses, null);
assert.equal(missing.cashflow.lifetimeYen, null);
assert.equal(missing.cashflow.requiredIncomeYen, null);
assert.equal(missing.calculatedTarget, null);
assert.equal(home.budgetYen, 30_000_000);
const older = plan({ age: 68 });
assert.equal(older.cashflow.lifetimeYen, 40_800_000);
assert.equal(older.cashflow.uncoveredShortfallYen, 40_800_000);
assert.equal(older.cashflow.requiredIncomeYen, null);
assert.equal(older.calculatedTarget, null);
assert.equal(older.reason, "retired");
const oldest = plan({ age: 80, housing: late, car: delayed, retirement, education, big: { ...big, timing: "within_10y" } });
assert.deepEqual(oldest.expenses?.oneTime.map(x => x.year), [10, 10, null, 1, 10]);
assert.equal(oldest.cashflow.lifetimeYen, 91_000_000);

assert.equal(standard.calculatedTarget?.grossYen, 6_428_572);
assert.deepEqual(standard.calculatedTarget?.line, [1, 3, 5, 10].map(year =>
  ({ year, grossYen: 5_000_000 + 1_428_572 * year / 10 })));
assert.equal(standard.cashflow.continuedOutlook, "undetermined");
assert.equal(early.calculatedTarget?.grossYen, 13_095_239);
assert.equal(early.calculatedTarget?.bindingYear, 5);
assert.equal(plan({ currentIncomeYen: 8_000_000 }).calculatedTarget?.grossYen, 8_000_000);
for (const currentIncomeYen of [null, 0, -1]) {
  const result = check({ currentIncomeYen }, 108_000_000, 6_171_429);
  assert.equal(result.calculatedTarget, null);
  assert.equal(result.reason, currentIncomeYen == null ? "incomeMissing" : "incomeInvalid");
}
assert.equal(plan({ livingMonthlyYen: 0 }).reason, "noExpenses");
assert.equal(plan({ age: 53, incomeAfter60: 0.7 }).calculatedTarget?.grossYen, 14_394_793);
for (const incomeAfter60 of [0.7, null] as const) {
  const result = plan({ age: 58, incomeAfter60 });
  assert.equal(result.calculatedTarget?.grossYen, 27_219_513);
  assert.equal(result.calculatedTarget?.destination, "age65");
  assert.deepEqual(result.calculatedTarget?.line.map(x => x.year), [1, 3, 5, 7]);
  assert.equal(result.cashflow.usedProvisionalAfter60, incomeAfter60 == null);
}

// 独立に毎年の入出金を積み上げ、途中の赤字も検出する。
function minimumBalance(age: number, goal: number, yearFive = 0) {
  const h = Math.min(10, 65 - age);
  let balance = 0;
  let minimum = Infinity;
  for (let t = 1; t <= 85 - age; t++) {
    const yearAge = age + t - 1;
    const gross = 5_000_000 * h + (goal - 5_000_000) * Math.min(t, h);
    balance += gross * (yearAge >= 65 ? 0 : yearAge >= 60 && age === 58 ? 49 : 70);
    balance -= (2_400_000 + (t === 5 ? yearFive : 0)) * h * 100;
    minimum = Math.min(minimum, balance);
  }
  return minimum / (100 * h);
}
for (const [result, cost] of [[standard, 0], [early, big.budgetYen]] as const) {
  const goal = result.calculatedTarget!.grossYen;
  assert.ok(minimumBalance(40, goal, cost) >= 0);
  assert.ok(minimumBalance(40, goal - 1, cost) < 0);
}
assert.equal(minimumBalance(58, 27_219_512), -0.4);
assert.equal(minimumBalance(58, 27_219_513), 1.65);

const funded = plan({ currentAssetsYen: 1_000_000, spouseIncomeYen: 200_000, pensionMonthlyYen: 50_000 });
// 初期資産100万円、配偶者収入500万円、年金1,200万円を一度ずつ控除。
assert.equal(funded.cashflow.requiredIncomeYen, Math.ceil(90_000_000 / 17.5));
assert.equal(funded.calculatedTarget?.grossYen, Math.ceil((900_000_000 - 7 * 22_500_000) / (7 * 20.5)));
assert.ok(plan({ currentAssetsYen: null }).cashflow.currentAssetsMissing);

{
  const words = { state: "confirmed", codes: [], confirmedWords: true, budgetYen: 100, timing: "within_3y" } as const;
  for (const age of [40, 76, 80, 85]) {
    const result = plan({ age, travel: words, livingMonthlyYen: null });
    assert.equal(result.cashflow.lifetimeYen, age === 40 ? 4500 : 1000);
    assert.deepEqual(result, plan({ age, travel: { ...words, codes: ["yearly_1"] }, livingMonthlyYen: null }));
    assert.equal(plan({ age, retirement: words }).expenses?.oneTime[0].year, age === 40 ? 26 : 1);
  }
  for (const timing of [null, "timing_undecided", "within_3y"] as const) {
    const item = { ...words, timing };
    const years = plan({ car: { ...item, twoCarTotalConfirmed: true } }).expenses?.oneTime;
    assert.deepEqual(years?.map(x => x.year), timing === "within_3y" ? [3,13,23,33,43] : [5,15,25,35,45]);
    assert.ok(years?.every(x => x.yen === 100));
    const result = plan({ housing: { ...home, ...item }, big: item, education: item });
    const year = timing === "within_3y" ? 3 : null;
    assert.deepEqual(result.expenses?.oneTime, [{ key: "housing", yen: 100, year },
      { key: "education", yen: 100, year: null }, { key: "big", yen: 100, year }]);
    assert.deepEqual(result.cashflow.unscheduled.map(x => x.key), year ? ["education"] : ["housing","education","big"]);
  }
  for (const state of ["auto", "legacy", "unconfirmed", "undecided"] as const) {
    assert.deepEqual(plan({ travel: { ...words, state } }), standard);
  }
  assert.deepEqual(plan({ travel: { ...words, confirmedWords: false } }), standard);
}
