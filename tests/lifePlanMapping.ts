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
const yearsOfFive = (first: number) => [first,first+1,first+2,first+3,first+4];
assert.deepEqual(cars.expenses?.oneTime.map(x => x.year), [...[5,15,25,35].flatMap(yearsOfFive),45]);
assert.deepEqual(cars.expenses?.car, { purchases: 5, paymentClamped: true });
assert.deepEqual(plan({car: {...car, carPaymentCode:"cash"}}).expenses?.oneTime.map(x => x.year), [5,15,25,35,45]);
const delayed = { ...car, timing: "within_10y" } as const;
assert.deepEqual(check({ car: delayed }, 120_000_000, 6_857_143).expenses?.oneTime.map(x => x.year), [10,20,30,40].flatMap(yearsOfFive));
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
assert.equal(early.calculatedTarget, null);
assert.equal(early.actual?.target, null);
assert.equal(early.reason, "earlyConstraint");
assert.deepEqual(early.actual?.fundingConstraint, { year: 5, horizonYears: 10 });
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
  // 旧端点は独立した収支の境界確認にのみ使い、計算結果として外へ返さない。
  const goal = result === early ? 13_095_239 : result.calculatedTarget!.grossYen;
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
    const starts = timing === "within_3y" ? [3,13,23,33,43] : [5,15,25,35,45];
    assert.deepEqual(years, starts.flatMap(yearsOfFive).filter(year => year <= 45).map(year =>
      ({ key: "car", year, yen: year < 45 ? 20 : timing === "within_3y" ? 60 : 100 })));
    const cash = plan({ car: { ...item, twoCarTotalConfirmed: true, carPaymentCode: "cash" } });
    assert.deepEqual(cash.expenses?.oneTime, starts.map(year => ({ key: "car", year, yen: 100 })));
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

// 実額面。境界年、直線と基準線、65歳までの短い期間を同じ入力で比較。
const boundary51 = plan({ age: 51, livingMonthlyYen: 50000, incomeAfter60: 0.7, currentIncomeYen: 2331429 }).actual!;
assert.equal(boundary51.requiredYen, 2331429);
assert.equal(boundary51.requiredAfter60Yen, 1632001);
assert.equal(boundary51.target!.enough, true);
assert.equal(boundary51.target!.actualYen, boundary51.requiredAfter60Yen);
assert.equal(boundary51.target!.grid.at(-1)!.actualYen, boundary51.requiredAfter60Yen);

const enough62 = plan({ age: 62, incomeAfter60: 0.7, currentIncomeYen: 5100000, livingMonthlyYen: 10000 });
assert.equal(enough62.actual!.target!.enough, true);
assert.equal(enough62.actual!.target!.actualYen, 5100000);
assert.equal(enough62.calculatedTarget!.grossYen, 7285715);
assert.ok(enough62.calculatedTarget!.line.every(p => p.grossYen === 7285715));

for (const age of [40, 50, 51, 54, 55, 56, 59, 60, 61, 62, 63, 64, 65]) {
  for (const incomeAfter60 of [1, 0.7, 0.5, null] as const) {
    const f = incomeAfter60 ?? 0.7;
    const h = Math.min(10, 65 - age);
    const changes = { age, incomeAfter60 };
    const result = plan(changes);
    if (!h) {
      assert.equal(result.actual, null);
      continue;
    }
    const a = result.actual!;
    const t = a.target!;
    const stepped = age > 50 && age < 60 && f < 1;
    assert.equal(a.destinationAge, age + h - 1);
    assert.equal(a.stepped, stepped);
    assert.equal(t.enough, false);
    assert.equal(t.points[0].actualYen, base.currentIncomeYen);
    assert.deepEqual(t.grid.map(p => p.year), [...new Set([1,3,5,h].filter(n => n <= h))]);
    assert.deepEqual(t.grid, t.points.filter(p => t.grid.some(g => p.year === g.year)));
    assert.equal(t.grid.at(-1)!.actualYen, t.actualYen);
    assert.equal(t.actualAnnualStepYen, stepped ? null : (t.actualYen - 5000000) / h);
    assert.equal(t.basisAnnualStepYen, age < 60 ? (result.calculatedTarget!.grossYen - 5000000) / h :
      (t.actualYen - 5000000) * 10 / (f * 10) / h);
    if (age >= 51 && age < 60) {
      for (const year of [60 - age, 61 - age]) {
        assert.ok(t.points.some(p => p.year === year));
        assert.equal(t.baseline.find(p => p.year === year)?.actualYen,
          year === 60 - age ? a.requiredYen : Math.ceil(a.requiredYen * (f * 10) / 10));
      }
      assert.equal(t.actualYen, Math.ceil(result.calculatedTarget!.grossYen * (f * 10) / 10));
    }
    for (const currentIncomeYen of [null, 0]) {
      const missing = plan({ ...changes, currentIncomeYen }).actual!;
      assert.equal(missing.target, null);
      assert.equal(missing.requiredYen, a.requiredYen);
    }
    for (const currentAssetsYen of [0, 500000000]) {
      const currentIncomeYen = 100000001;
      const paid = plan({ ...changes, currentAssetsYen, currentIncomeYen }).actual!;
      assert.equal(paid.requiredYen === 0, !!currentAssetsYen);
      assert.equal(paid.target!.enough, true);
      assert.equal(paid.target!.actualYen, stepped ? Math.ceil(currentIncomeYen * (f * 10) / 10) : currentIncomeYen);
    }
    if (age >= 60) {
      const cost = (85 - age) * 2400000;
      assert.equal(result.cashflow.requiredIncomeYen, Math.ceil(cost * 100 / (h * (f * 10) * 7)));
      assert.equal(a.requiredYen, Math.ceil(cost * 100 / (h * 70)));
      for (const currentIncomeYen of [5000000, a.requiredYen - 1, a.requiredYen, a.requiredYen + 1]) {
        const r = plan({ ...changes, currentIncomeYen });
        const keep = plan({ age, currentIncomeYen, incomeAfter60: 1 }).actual!;
        // 基準尺度の幅だけは f で変わる。実額の幅と全ての点は変わらない。
        const { basisAnnualStepYen, ...amounts } = r.actual!.target!;
        const { basisAnnualStepYen: keepStep, ...expected } = keep.target!;
        assert.equal(r.actual!.requiredYen, keep.requiredYen);
        assert.deepEqual(amounts, expected);
        assert.ok(Math.abs(basisAnnualStepYen * f - keepStep) < 1e-7);
        assert.equal(r.actual!.target!.enough, currentIncomeYen >= a.requiredYen);
        assert.equal(r.cashflow.requiredUpliftYen, currentIncomeYen >= a.requiredYen ? 0 :
          Math.ceil(r.cashflow.requiredIncomeYen! - currentIncomeYen * 70 / (7 * (f * 10))));
      }
    }
  }
}

for (const [age, currentAssetsYen] of [[40,20499999], [63,45799999], [64,46899999]]) {
  const a = plan({ age, currentAssetsYen }).actual!;
  assert.equal(a.requiredYen, age === 64 ? 5000002 : 5000001);
  assert.equal(a.target!.actualYen, a.requiredYen);
  assert.equal(a.target!.enough, false);
}

const nowCar = { ...car, timing: "within_1y" } as const;
for (const [carPaymentCode, term] of [["cash",1],["loan_3y",3],["loan_5y",5],["loan_7y",7],[null,5]] as const) {
  const item = { ...nowCar, carPaymentCode };
  const cash = term === 1;
  const r = check({ car: item }, 123000000, cash ? 7714286 : 7028572);
  assert.equal(r.actual!.requiredYen, cash ? 7714286 : 7028572);
  assert.deepEqual(r.actual!.fundingConstraint, cash ? { year: 1, horizonYears: 10 } : null);
  assert.equal(r.cashflow.requiredUpliftYen, cash ? 2714286 : 2028572);
  assert.equal(r.calculatedTarget?.grossYen ?? null, cash ? null : 7473868);
  assert.equal(r.actual!.target?.actualYen ?? null, cash ? null : 7473868);
  assert.deepEqual(r.expenses!.car, { purchases: 5, paymentClamped: term === 7 });
  for (const budgetYen of [1,2,103,3000001]) {
    const other = { ...item, codes: ["other"], budgetYen } as const;
    const paid = plan({ car: other }).expenses!;
    assert.deepEqual(paid.car, { purchases: 1, paymentClamped: false });
    const n = Math.floor(budgetYen / term);
    assert.deepEqual(paid.oneTime, Array.from({ length: term }, (_, i) =>
      ({ key: "car", year: i+1, yen: i === term-1 ? budgetYen-n*i : n })).filter(x => x.yen > 0));
    for (const timing of [null,"timing_undecided"] as const) {
      assert.deepEqual(plan({ car: { ...other, timing } }).expenses!.oneTime, [{ key: "car", year: null, yen: budgetYen }]);
    }
    const end = plan({ age: 80, car: { ...other, timing: "within_10y" } }).expenses!;
    assert.equal(end.car.paymentClamped, !cash);
    assert.deepEqual(end.oneTime, [{ key: "car", year: 10, yen: budgetYen }]);
    const repeated = plan({ car: { ...item, budgetYen } }).expenses!.oneTime;
    assert.equal(repeated.reduce((sum,x) => sum+x.yen,0), budgetYen*5);
    assert.equal(new Set(repeated.map(x => x.year)).size, repeated.length);
    assert.ok(repeated.every(x => x.yen > 0 && x.year! <= 45));
  }
}
const otherPlan = plan({ car: { ...nowCar, codes: ["other"] } });
assert.equal(otherPlan.actual!.requiredYen,6342858);
assert.equal(otherPlan.actual!.target!.actualYen,6637631);
const lowIncome = plan({ currentIncomeYen: 2000000 });
assert.equal(lowIncome.actual!.requiredYen,6171429);
assert.equal(lowIncome.cashflow.bindingConstraint!.year,45);
assert.deepEqual(lowIncome.actual!.fundingConstraint,{year:1,horizonYears:10});
for (const age of [54,60,61,62,63,64]) {
  const r = plan({ age, incomeAfter60: 0.7, big: { ...big, timing: "within_1y", budgetYen: 100000000 } });
  assert.deepEqual(r.actual!.fundingConstraint, age === 64 ? null : { year:1, horizonYears:Math.min(10,65-age) });
  assert.equal(!!r.actual!.target,age === 64);
  assert.equal(r.actual!.stepped,age === 54);
}
for (const currentIncomeYen of [0,null,100000000]) {
  assert.equal(plan({ currentIncomeYen, big }).actual!.fundingConstraint,null);
}
assert.equal(plan({ currentAssetsYen: 500000000 }).actual!.fundingConstraint,null);
// 63歳。1年目と65歳以降の下限がともに 17,000,000 / 7。最初の年を残しても後半で決まる。
for (const offset of [-1,0,1]) {
  const r = plan({ age:63, livingMonthlyYen:100000, currentIncomeYen:1000000, pensionMonthlyYen:100000,
    retirement:{ ...retirement, budgetYen:500000+offset } });
  assert.equal(r.reason,offset < 0 ? "earlyConstraint" : null);
  assert.equal(r.calculatedTarget?.bindingYear,offset < 0 ? undefined : offset ? 3 : 1);
  assert.equal(!!r.actual!.target,offset >= 0);
}
