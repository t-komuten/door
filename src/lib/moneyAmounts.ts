import { projectAssetsBreakdown } from "./calc";
import { labels, moneyText } from "./fieldDisplay";
import { provisionalRate } from "./fieldDefinitions";
import { originCategory, weakestOrigin } from "./fieldStates";
import { percentLabel } from "./format";
import type { ActualIncome } from "./lifePlanMapping";
import { displaySource, type ReadField, type ReadPlan } from "./readAdapter";

export type Fields = ReadPlan["fields"];

export function usable(field: ReadField & { value: number | null }) {
  return (field.state === "legacy" || field.state === "auto" || field.state === "confirmed")
    && !field.marks.includes("needs_confirmation") ? field.value : null;
}

export function sourceOf(fields: ReadField[]) {
  const categories = fields.map(field => originCategory(displaySource(field)!));
  return "出どころ：" + weakestOrigin(categories) + (new Set(categories).size > 1 ? "を含む" : "");
}

export function pending(field: ReadField) {
  return field.state === "unconfirmed" || field.marks.includes("needs_confirmation");
}

// 丸めで比較相手との大小・同額が変わるときだけ精度を上げる。
const units = [100000, 10000, 1];
const ceil = (n: number, unit: number) => Math.ceil(n / unit) * unit;
function consistent(raw: number, shown: number, other: number) {
  return Math.sign(shown - other) === Math.sign(raw - other);
}

export function minimumText(n: number, ...compare: (number | null)[]) {
  const unit = units.find(u => n >= u && compare.every(v =>
    v === null || consistent(n, ceil(n, u), v))) ?? 1;
  return moneyText(ceil(n, unit), true);
}

// 小さい側の切り上げが大きい側の生値に届かなければ、両者の切り上げ後も順序を保つ。
// 生値が同じ点は比較先も表示も共有し、
// 丸めた値と丸める前の同額を比べて円単位まで細かくしない。
export function incomeFigures(a: ActualIncome, current: number | null, extra: { year: number; actualYen: number }[] = []) {
  const { target, requiredYen, requiredAfter60Yen } = a;
  const comparisons = new Map<number, number[]>();
  function pair(left: number, right: number, exactRight = false) {
    // 足りるときの目標は丸めずに出すので、同額でも比較から外さない。
    if (left === right && !exactRight) return;
    comparisons.set(left, [...(comparisons.get(left) ?? []), right]);
    if (!exactRight) comparisons.set(right, [...(comparisons.get(right) ?? []), left]);
  }
  const chart = target && (!target.enough || extra.length) ? target : null;
  if (a.stepped) {
    pair(requiredYen, requiredAfter60Yen);
    if (target) pair(requiredAfter60Yen, target.actualYen, target.enough);
  }
  if (chart) {
    pair(requiredYen, chart.actualYen);
    for (const point of chart.grid) {
      const baseline = chart.baseline.find(p => p.year === point.year)!;
      pair(point.actualYen, baseline.actualYen);
    }
  }
  const points = chart ? chart.points.concat(chart.baseline, extra) : [];
  const max = Math.max(0, ...points.map(p => p.actualYen));
  if (extra.length) {
    const values = [...new Set([requiredYen, requiredAfter60Yen, ...points.map(p => p.actualYen)])].sort((a,b) => a-b);
    for (let i = 1; i < values.length; i++) pair(values[i-1], values[i]);
    if (target?.enough) pair(target.actualYen, target.actualYen, true);
  }
  const text = (n: number) => minimumText(n, current, ...(comparisons.get(n) ?? []));
  return {
    text, max, required: requiredYen === 0 ? null : text(requiredYen),
    after60: requiredAfter60Yen === 0 ? null : text(requiredAfter60Yen),
    goal: !target ? null : target.enough ? moneyText(target.actualYen) : text(target.actualYen),
    axis: chart ? [moneyText(0), text(max / 2), text(max)] : null,
    grid: chart?.grid.map(p => ({ year: p.year, text: text(p.actualYen) })),
  };
}

export function stepText(n: number) {
  return moneyText(ceil(n, n < 10000 ? 1 : 10000));
}

export function assetModel(f: Fields) {
  const current = usable(f.current_assets);
  const saving = usable(f.monthly_saving);
  const enteredRate = usable(f.annual_return_rate);
  const goal = usable(f.target_assets);
  const rate = enteredRate ?? provisionalRate;
  const rateText = "年" + percentLabel(rate) + (enteredRate === null ? "（仮案）" : "");
  const input = { current, saving, goal, rate, rateText };
  if (current === null) {
    const reason = pending(f.current_assets) ? "今の資産は、この項目を開いて決めるまで、見込みを出していません。" :
      f.current_assets.state === "unknown" ? "今の資産は分からない間は、見込みを出していません。" :
      "今の資産はまだ入れていないので、見込みは出していません。入れたくなったときで大丈夫です。";
    return { ...input, reason, forecast: null };
  }
  const raw = projectAssetsBreakdown({ currentAssetsYen: current, monthlySavingYen: saving ?? 0,
    years: 10, annualReturnRate: rate, currentIncomeYen: 0, targetAssetsYen: goal ?? 0 });
  const { totalYen, grownCurrentAssetsYen, contributedYen, contributionGainYen } = raw;
  const diff = goal === null ? 0 : Math.max(0, goal - totalYen);
  const round = (unit: number) => {
    const total = Math.round(totalYen / unit) * unit;
    const grown = Math.round(grownCurrentAssetsYen / unit) * unit;
    const gain = total - grown - contributedYen;
    return { total, grown, gain, unit };
  };
  const shown = units.map(round).find(({ total, grown, gain }) =>
    (!totalYen || total > 0) && (!grownCurrentAssetsYen || grown > 0) &&
    Math.sign(gain) === Math.sign(contributionGainYen) &&
    (goal === null || consistent(totalYen, total, goal)))!;
  // 未確認の説明は積立の入力行にある。旧入力の確認が必要で、行の説明が異なるときだけ補う。
  const savingNote = f.monthly_saving.marks.includes("needs_confirmation") ? "毎月の積立は、" + labels.pendingHelp :
    pending(f.monthly_saving) ? "" : "積立は入っていないので、";
  const reason = (saving === null ? savingNote + "今の資産だけが" :
    saving === 0 ? "毎月の積立は0円なので、今の資産だけが" : "今の資産と、毎月の積立が、") +
    (rate === 0 ? "増えも減りもしないものとして置いています。" : rate < 0 ?
      "年" + percentLabel(-rate) + "ずつ減るものとして置いています。" : rateText + "で育つものとして置いています。");
  const comparison = goal === null ? "" : diff > 0 ?
    "オレンジが差です。いまのペースの見込みとの差は" + moneyText(ceil(diff, units.find(u => u <= shown.unit && u <= diff) ?? 1), true) + "です。" :
    "いまのペースの見込みが、自分で決めた資産目標に届いています。";
  return { ...input, reason, forecast: {
    raw, shown, diff, comparison, scale: Math.max(totalYen, goal ?? 0),
    source: sourceOf([f.current_assets, ...((saving ?? 0) > 0 ? [f.monthly_saving] : []),
      ...(enteredRate !== null ? [f.annual_return_rate] : [])]),
    text: moneyText(shown.total, true),
    rows: [
      [rate < 0 ? "今の資産が減ったあとの額" : "今の資産が育った額", moneyText(shown.grown, true)],
      ...(saving === null ? [] : [
        ["積立の元本", moneyText(contributedYen)],
        [shown.gain < 0 ? "積立が運用で減った分" : "積立が運用で増えた分", moneyText(Math.abs(shown.gain), true)],
      ]),
    ],
  } };
}
