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
