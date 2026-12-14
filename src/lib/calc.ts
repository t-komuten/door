// ルール計算の集約先。数字はここでだけ作り、AIには渡して言葉にさせる。
// 画面・文言は試作 Space kiyariatoratuku を再現するが、資産見込みの式は
// 2026-12-14決定により「表示した年利どおりに育つ式」が正本（旧式の数字に合わせない）。
import type { WishDetail, WishKey } from "./types";

export interface PlanInput {
  currentIncomeYen: number;
  currentAssetsYen: number;
  monthlySavingYen: number;
  targetAssetsYen: number;
  years: number;
  annualReturnRate: number; // 例 0.05 = 年5%。12か月で本当に5%育つ
}

/**
 * 表示年利から月利率へ直す唯一の変換。
 * 月利率 = (1 + 年利)^(1/12) - 1（年利÷12ではない）。
 * 積立は月末に入れる前提を、総額・内訳・必要積立・系列のすべてで使う。
 */
export function monthlyRateFromAnnual(annualReturnRate: number): number {
  if (annualReturnRate === 0) return 0;
  return Math.pow(1 + annualReturnRate, 1 / 12) - 1;
}

export interface AssetProjectionBreakdown {
  totalYen: number;
  /** 今の資産が表示年利で育った（減った）あとの額 */
  grownCurrentAssetsYen: number;
  /** 積立の元本（月額 × か月数） */
  contributedYen: number;
  /** 積立分の運用増減。今の資産分の運用増減は grownCurrentAssetsYen に含む */
  contributionGainYen: number;
}

export function projectAssetsBreakdown(
  i: PlanInput, monthlySavingYen = i.monthlySavingYen,
): AssetProjectionBreakdown {
  const r = monthlyRateFromAnnual(i.annualReturnRate);
  const n = Math.max(0, Math.round(i.years * 12));
  const growth = Math.pow(1 + r, n);
  const grown = i.currentAssetsYen * growth;
  // 月末積立の年金終価。r=0 は元本そのまま。
  const saved = r === 0 ? monthlySavingYen * n
    : monthlySavingYen * ((growth - 1) / r);
  const totalYen = Math.round(grown + saved);
  const grownCurrentAssetsYen = Math.round(grown);
  const contributedYen = monthlySavingYen * n;
  return {
    totalYen, grownCurrentAssetsYen, contributedYen,
    // 丸めの差もここで吸収し、内訳3つの合計が総額と必ず一致するようにする。
    contributionGainYen: totalYen - grownCurrentAssetsYen - contributedYen,
  };
}

export function projectAssets(i: PlanInput, monthlySavingYen = i.monthlySavingYen): number {
  return projectAssetsBreakdown(i, monthlySavingYen).totalYen;
}

/**
 * 目標に届く毎月の積立の「総額」。今の積立を含む額であり、追加額ではない。
 * 今の資産が育つ分だけで目標に届く場合と、残り期間がない場合は0。
 */
export function requiredTotalMonthlySavingYen(i: PlanInput): number {
  const r = monthlyRateFromAnnual(i.annualReturnRate);
  const n = Math.max(0, Math.round(i.years * 12));
  if (n === 0) return 0;
  const growth = Math.pow(1 + r, n);
  const grown = i.currentAssetsYen * growth;
  const gap = Math.max(0, i.targetAssetsYen - grown);
  if (gap === 0) return 0;
  return Math.ceil(r === 0 ? gap / n : (gap * r) / (growth - 1));
}
// 段階案（積立を段階的に増やす案）の関数は置かない。金額アップの提案に
// 見えるため、画面の線・文言にも使わない（2026-12-14原則）。
// requiredTotalMonthlySavingYen は計算の整合テスト用に残すが、常時表示しない。

// ---------------------------------------------------------------------------
// 願いの予算規則（H-05）。入口・これから・いまの私・お金の内訳・計算で共通。
//
// - 否定選択と「決めていない」は、予算を生涯の計算に入れない。
//   選択した時点で保存する予算も0円にする（ガイドラインの「予算0円化」）。
//   計算側でも保存値を見ずに除外するので、旧データや結果ジャンプで
//   否定選択のまま予算が残っていても合算されない（二重防御）。
// - 「どれも違う」は本人の言葉と予算を置ける受け皿なので、予算があれば入れる。
// - 選択がなく予算だけある場合（内訳から先に入れた旧データ等）は、
//   明示した予算として入れる。
// - 願いチップを外す（いまの私）のは「決めていない」＋予算0円と同じ扱い。
// ---------------------------------------------------------------------------
const NEGATIVE_WISH_CHOICES: Record<WishKey, string[]> = {
  house: ["買わない", "賃貸でいく", "今の家に住み続ける"],
  car: ["持たない", "持たない（カーシェア等）"],
  travel: ["行かない"],
  education: ["子どもはいない", "対象なし"],
  oldage: [],
  big: ["特になし", "今はない"],
};

export function isWishBudgetExcluded(key: WishKey, choice: string | undefined): boolean {
  return choice === "決めていない" || (choice != null && NEGATIVE_WISH_CHOICES[key].includes(choice));
}

export function effectiveWishBudgetYen(key: WishKey, detail: WishDetail | undefined): number {
  if (!detail || isWishBudgetExcluded(key, detail.choice)) return 0;
  const yen = detail.budgetYen ?? 0;
  return Number.isFinite(yen) && yen > 0 ? yen : 0;
}

/** 選択を変えたあとの詳細。計算に入らない選択なら予算も0円にそろえる。 */
export function withWishChoice(
  key: WishKey, detail: WishDetail | undefined, choice: string,
): WishDetail {
  return {
    ...detail, choice,
    ...(isWishBudgetExcluded(key, choice) ? { budgetYen: 0 } : {}),
  };
}

/** 保存前の正規化。結果ジャンプ等で残った否定・未決定の予算を0円にそろえる。 */
export function normalizeWishDetails(
  wishes: Partial<Record<WishKey, WishDetail>> | undefined,
): Partial<Record<WishKey, WishDetail>> {
  const out: Partial<Record<WishKey, WishDetail>> = {};
  for (const [key, detail] of Object.entries(wishes ?? {}) as [WishKey, WishDetail][]) {
    out[key] = detail && isWishBudgetExcluded(key, detail.choice)
      ? { ...detail, budgetYen: 0 } : detail;
  }
  return out;
}

/** 「大事にしたいこと」一覧に入る選択か（受け皿の「どれも違う」は一覧には入れない）。 */
export function isWishWanted(key: WishKey, choice: string | undefined): boolean {
  return !!choice && choice !== "どれも違う" && !isWishBudgetExcluded(key, choice);
}

// 生涯必要額 → 必要な年収の逆算（プロトタイプ踏襲）。
// 生涯内訳: 一度きり（家・車・教育・大きなやりたいこと）と毎年分（生活費・旅行・老後の上乗せ）。
// 必要な年収 = 生涯に必要なお金 ÷ 働く年数 ÷ 0.7（税・社保などで手元に残る割合の概算）。
// これはルール逆算の requiredIncomeYen であり、本人が置く年収目標
// （Assumptions.targetIncomeYen）とは別の数字。混ぜないこと（H-06）。
export interface LifeItem { key: string; label: string; yen: number; kind: "once" | "yearly" }
// 2026-12-14がく決定: 年齢を入れるまで必要な年収は出さない。
// 年齢未入力では仮の年齢を置かず、年齢に依存する生涯額・生活費年数・
// 働く年数・車台数も計算しない（null）。入力済みの選択・予算そのものは
// 呼び出し側のデータに残り、ここでは消さない。
export type LifePlan = {
  items: LifeItem[];
  /** 年金見込みの20年分。年齢に依存しないが、生涯額がなければ差し引きもしない */
  pensionYen: number;
} & (
  | {
      ageMissing: true;
      onceYen: null; yearlyYen: null; lifetimeYen: null; netLifetimeYen: null;
      workingYears: null; lifeYears: null; requiredIncomeYen: null;
    }
  | {
      ageMissing: false;
      onceYen: number; yearlyYen: number; lifetimeYen: number; netLifetimeYen: number;
      workingYears: number; lifeYears: number; requiredIncomeYen: number | null;
    }
);
export function lifePlan(input: {
  age: number | null;
  monthlyLivingYen?: number;
  pensionMonthlyYen?: number;
  spouseIncomeYen?: number;
  wishes?: Partial<Record<WishKey, WishDetail>>;
}): LifePlan {
  const pensionYen = (input.pensionMonthlyYen ?? 0) * 12 * 20;
  if (input.age == null) {
    return {
      items: [], pensionYen, ageMissing: true,
      onceYen: null, yearlyYen: null, lifetimeYen: null, netLifetimeYen: null,
      workingYears: null, lifeYears: null, requiredIncomeYen: null,
    };
  }
  const age = input.age;
  const lifeYears = Math.max(10, 85 - age);
  const workingYears = Math.max(1, 65 - age);
  const w = input.wishes ?? {};
  const budget = (key: WishKey) => effectiveWishBudgetYen(key, w[key]);
  const carCount = Math.max(1, Math.round(lifeYears / 10));
  const items: LifeItem[] = ([
    { key: "living", label: "生活費", kind: "yearly",
      yen: (input.monthlyLivingYen ?? 0) * 12 * lifeYears },
    { key: "house", label: "家", kind: "once", yen: budget("house") },
    { key: "car", label: `車（${carCount}台分）`, kind: "once",
      yen: budget("car") * carCount },
    { key: "travel", label: "旅行", kind: "yearly",
      yen: budget("travel") * lifeYears },
    { key: "education", label: "子どもの教育", kind: "once", yen: budget("education") },
    { key: "oldage", label: "老後のゆとり分", kind: "once", yen: budget("oldage") },
    { key: "big", label: "大きなやりたいこと", kind: "once", yen: budget("big") },
  ] as LifeItem[]).filter((i) => i.yen > 0);
  const onceYen = items.filter((i) => i.kind === "once").reduce((a, i) => a + i.yen, 0);
  const yearlyYen = items.filter((i) => i.kind === "yearly").reduce((a, i) => a + i.yen, 0);
  const lifetimeYen = onceYen + yearlyYen;
  const netLifetimeYen = Math.max(0, lifetimeYen - pensionYen - (input.spouseIncomeYen ?? 0) * workingYears);
  return {
    items, onceYen, yearlyYen, lifetimeYen, pensionYen, netLifetimeYen,
    workingYears, lifeYears, ageMissing: false,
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
// 資産グラフ用の年次推移。総額と同じ月利率・月末積立で1か月ずつ進めるので、
// 積立が一定なら最終年は projectAssets と一致する。
export function assetSeries(input: {
  currentAssetsYen: number; monthlySavingYen: number; annualReturnRate: number; years?: number;
}, monthlyForYear: (year: number) => number): { year: number; value: number }[] {
  const years = input.years ?? 10;
  const r = monthlyRateFromAnnual(input.annualReturnRate);
  let balance = input.currentAssetsYen;
  const out = [{ year: 0, value: Math.round(balance) }];
  for (let y = 1; y <= years; y++) {
    const monthly = monthlyForYear(y);
    for (let m = 0; m < 12; m++) balance = balance * (1 + r) + monthly;
    out.push({ year: y, value: Math.round(balance) });
  }
  return out;
}
