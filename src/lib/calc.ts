// ルール計算の集約先。数字はここでだけ作り、AIには渡して言葉にさせる。
// 試作 Space kiyariatoratuku と同じ入力で同じ数字になることを移植時の正とする。
export interface PlanInput {
  currentIncomeYen: number;
  currentAssetsYen: number;
  monthlySavingYen: number;
  targetAssetsYen: number;
  years: number;
  annualReturnRate: number; // 例 0.05
}
export function projectAssets(i: PlanInput, monthlySavingYen = i.monthlySavingYen): number {
  const r = i.annualReturnRate / 12;
  const n = i.years * 12;
  const grown = i.currentAssetsYen * Math.pow(1 + r, n);
  const saved = r === 0 ? monthlySavingYen * n : monthlySavingYen * ((Math.pow(1 + r, n) - 1) / r);
  return Math.round(grown + saved);
}
export function requiredMonthlySaving(i: PlanInput): number {
  const r = i.annualReturnRate / 12;
  const n = i.years * 12;
  const grown = i.currentAssetsYen * Math.pow(1 + r, n);
  const gap = Math.max(0, i.targetAssetsYen - grown);
  if (gap === 0) return 0;
  return Math.ceil(r === 0 ? gap / n : (gap * r) / (Math.pow(1 + r, n) - 1));
}
// 段階案：今月は小さく上げ、収入に合わせて段階的に増やす道筋（無理な一気案を出さない）
export function stagedSavingPlan(i: PlanInput): { label: string; monthlyYen: number }[] {
  const base = i.monthlySavingYen;
  return [
    { label: "今月から", monthlyYen: base + 50000 },
    { label: "収入が上がったら", monthlyYen: Math.round((base + 50000) * 2) },
    { label: "さらに先", monthlyYen: Math.round((base + 50000) * 3.5) },
  ];
}

// 生涯必要額 → 必要な年収の逆算（プロトタイプ踏襲）。
// 生涯内訳: 一度きり（家・車・教育・大きなやりたいこと）と毎年分（生活費・旅行・老後の上乗せ）。
// 必要な年収 = 生涯に必要なお金 ÷ 働く年数 ÷ 0.7（税・社保などで手元に残る割合の概算）。
export interface LifeItem { key: string; label: string; yen: number; kind: "once" | "yearly" }
export interface LifePlan {
  items: LifeItem[];
  onceYen: number;
  yearlyYen: number;
  lifetimeYen: number;
  pensionYen: number;
  netLifetimeYen: number;
  workingYears: number;
  lifeYears: number;
  requiredIncomeYen: number | null;
}
export function lifePlan(input: {
  age: number | null;
  monthlyLivingYen?: number;
  pensionMonthlyYen?: number;
  spouseIncomeYen?: number;
  wishes?: Partial<Record<string, { budgetYen?: number }>>;
}): LifePlan {
  const age = input.age ?? 35;
  const lifeYears = Math.max(10, 85 - age);
  const workingYears = Math.max(1, 65 - age);
  const w = input.wishes ?? {};
  const carCount = Math.max(1, Math.round(lifeYears / 10));
  const items: LifeItem[] = ([
    { key: "living", label: "生活費", kind: "yearly",
      yen: (input.monthlyLivingYen ?? 0) * 12 * lifeYears },
    { key: "house", label: "家", kind: "once", yen: w.house?.budgetYen ?? 0 },
    { key: "car", label: `車（${carCount}台分）`, kind: "once",
      yen: (w.car?.budgetYen ?? 0) * carCount },
    { key: "travel", label: "旅行", kind: "yearly",
      yen: (w.travel?.budgetYen ?? 0) * lifeYears },
    { key: "education", label: "子どもの教育", kind: "once", yen: w.education?.budgetYen ?? 0 },
    { key: "oldage", label: "老後のゆとり分", kind: "once", yen: w.oldage?.budgetYen ?? 0 },
    { key: "big", label: "大きなやりたいこと", kind: "once", yen: w.big?.budgetYen ?? 0 },
  ] as LifeItem[]).filter((i) => i.yen > 0);
  const onceYen = items.filter((i) => i.kind === "once").reduce((a, i) => a + i.yen, 0);
  const yearlyYen = items.filter((i) => i.kind === "yearly").reduce((a, i) => a + i.yen, 0);
  const lifetimeYen = onceYen + yearlyYen;
  const pensionYen = (input.pensionMonthlyYen ?? 0) * 12 * 20;
  const netLifetimeYen = Math.max(0, lifetimeYen - pensionYen - (input.spouseIncomeYen ?? 0) * workingYears);
  return {
    items, onceYen, yearlyYen, lifetimeYen, pensionYen, netLifetimeYen,
    workingYears, lifeYears,
    requiredIncomeYen: lifetimeYen > 0
      ? Math.round(netLifetimeYen / workingYears / 0.7) : null,
  };
}
// 精度表示: 埋まっている項目が多いほど「ざっくり→標準→精密」。
export function precisionLevel(filled: boolean[]): { label: string; filled: number; total: number } {
  const n = filled.filter(Boolean).length;
  const ratio = filled.length ? n / filled.length : 0;
  return {
    label: ratio >= 0.75 ? "精密" : ratio >= 0.4 ? "標準" : "ざっくり",
    filled: n, total: filled.length,
  };
}
// 資産グラフ4系列用の年次推移（月次複利を年ごとに集計）。
export function assetSeries(input: {
  currentAssetsYen: number; monthlySavingYen: number; annualReturnRate: number; years?: number;
}, monthlyForYear: (year: number) => number): { year: number; value: number }[] {
  const years = input.years ?? 10;
  const r = input.annualReturnRate / 12;
  let balance = input.currentAssetsYen;
  const out = [{ year: 0, value: Math.round(balance) }];
  for (let y = 1; y <= years; y++) {
    const monthly = monthlyForYear(y);
    for (let m = 0; m < 12; m++) balance = balance * (1 + r) + monthly;
    out.push({ year: y, value: Math.round(balance) });
  }
  return out;
}
