export const FIELD_KEYS = [
  "age", "family", "region", "work_style", "current_income", "current_assets",
  "monthly_saving", "income_growth", "monthly_living", "housing", "wish_car",
  "wish_travel", "wish_education", "education_abroad", "wish_oldage",
  "wish_big", "pension_monthly", "spouse_income", "annual_return_rate",
  "income_after_60", "target_assets", "target_income", "milestone_1_income",
  "milestone_1_assets", "milestone_3_income", "milestone_3_assets", "milestone_5_income",
  "milestone_5_assets", "route", "next_step", "values", "scene", "story_origin",
  "story_now", "story_next", "story_ten_years", "chat_sentence", "document_invite",
] as const;
export type FieldKey = typeof FIELD_KEYS[number];

export const FIELD_STATES = [
  "unset", "unknown", "undecided", "unconfirmed", "auto", "confirmed",
] as const;
export type FieldState = typeof FIELD_STATES[number];

export const FIELD_ORIGINS = [
  "range", "standard", "direct", "document_actual", "document_estimate",
  "draft", "chat", "derived",
] as const;
export type FieldOrigin = typeof FIELD_ORIGINS[number];

export const CONFIDENCES = [
  "high", "low",
] as const;
export type Confidence = typeof CONFIDENCES[number];

export const CANDIDATE_STATUSES = [
  "pending", "accepted", "not_chosen", "superseded",
] as const;
export type CandidateStatus = typeof CANDIDATE_STATUSES[number];

// legacy は状態行のない既存値を表示するときだけ使う。
export type DisplaySource = "legacy" | { state: FieldState; origin: FieldOrigin | null };

const strongestFirst = ["実績", "回答", "推定", "以前の入力", "未確認"] as const;
export type OriginCategory = typeof strongestFirst[number];

const categories = {
  document_actual: "実績",
  direct: "回答",
  range: "回答",
  chat: "回答",
  standard: "推定",
  document_estimate: "推定",
  draft: "推定",
  derived: "推定",
} as const satisfies Record<FieldOrigin, OriginCategory>;

export function originCategory(source: DisplaySource): OriginCategory {
  if (source === "legacy") return "以前の入力";
  if (source.state === "unknown" || source.state === "unconfirmed" || source.origin === null) {
    return "未確認";
  }
  return categories[source.origin];
}

export function weakestOrigin(categories: readonly OriginCategory[]): OriginCategory {
  if (!categories.length) return "未確認";
  return categories.reduce((a, b) => strongestFirst.indexOf(a) > strongestFirst.indexOf(b) ? a : b);
}
