import type { Assumptions, Profile } from "./types";

// AI壁打ちへ実際に送る材料と、画面のチップを同じ一覧から作る（M-02）。
// - 未入力は0にせず、項目ごと送らない。入力済みの0は事実として送る。
// - 計算で出た「必要な年収」と本人の「10年後の年収目標」は、キーも表示名も分ける。
// - 差や見込みは、元になる入力がそろっているときだけ送る。
// - 内部キーは送信専用。画面にはここの日本語ラベルだけを出す。
export interface CoachMaterialsInput {
  profile: Profile;
  assumptions: Assumptions;
  requiredIncomeYen: number | null;
  projectedAssets10yYen: number | null;
  assetGapYen: number | null;
}

export interface CoachNumberChip { key: string; label: string; value: number }
export interface CoachWordChip { key: string; label: string }

export interface CoachMaterials {
  numbers: Record<string, number>;
  words: Record<string, string>;
  numberChips: CoachNumberChip[];
  wordChips: CoachWordChip[];
}

export function buildCoachMaterials(i: CoachMaterialsInput): CoachMaterials {
  const { profile: p, assumptions: a } = i;
  const hasProjection = p.current_assets_yen != null || p.monthly_saving_yen != null;
  const candidates: [string, string, number | null | undefined][] = [
    ["current_income_yen", "今の年収", p.current_income_yen],
    ["required_income_yen", "必要な年収", i.requiredIncomeYen],
    ["target_income_yen", "10年後の年収目標", a.targetIncomeYen],
    ["income_gap_yen", "年収目標との差",
      p.current_income_yen != null && a.targetIncomeYen != null
        ? Math.max(0, a.targetIncomeYen - p.current_income_yen) : null],
    ["current_assets_yen", "今の資産", p.current_assets_yen],
    ["monthly_saving_yen", "毎月の積立", p.monthly_saving_yen],
    ["projected_assets_10y_yen", "10年後の資産見込み",
      hasProjection ? i.projectedAssets10yYen : null],
    ["target_assets_yen", "資産の目標", a.targetAssetsYen],
    ["asset_gap_yen", "資産の差",
      hasProjection && a.targetAssetsYen != null ? i.assetGapYen : null],
  ];
  const numberChips = candidates.flatMap(([key, label, value]) =>
    value != null && Number.isFinite(value) && value >= 0 && value <= 10_000_000_000_000 ? [{ key, label, value }] : []);

  const decisions = a.decisions ?? {};
  // Edge Function 側の上限（1項目2000字）と空文字の扱いに合わせ、
  // チップに出た項目がサーバーで黙って落ちないようにする。
  const wordCandidates: [string, string, string | undefined][] = [
    ["scene", "10年後の場面", a.scene],
    ["origin", "設計の原点", a.story?.origin],
    ["decision_earn", "決めたこと（稼ぎ方）", decisions.earn],
    ["decision_use", "決めたこと（使い方）", decisions.use],
    ["decision_time", "決めたこと（時間のかけ方）", decisions.time],
    ["decision_goal", "決めたこと（目標の置き方）", decisions.goal],
  ];
  const wordEntries = wordCandidates.flatMap(([key, label, raw]) => {
    const value = raw?.trim().slice(0, 2000);
    return value ? [{ key, label, value }] : [];
  });

  return {
    numbers: Object.fromEntries(numberChips.map((c) => [c.key, c.value])),
    words: Object.fromEntries(wordEntries.map((c) => [c.key, c.value])),
    numberChips,
    wordChips: wordEntries.map(({ key, label }) => ({ key, label })),
  };
}
