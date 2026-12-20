export const FIELD_KEYS = [
  "age", "family", "region", "work_style", "current_income", "current_assets",
  "monthly_saving", "income_growth", "monthly_living", "housing", "wish_car",
  "wish_travel", "wish_education", "education_abroad", "wish_oldage",
  "wish_big", "pension_monthly", "spouse_income", "annual_return_rate",
  "income_after_60", "target_assets", "target_income", "milestone_1_income",
  "milestone_1_assets", "milestone_3_income", "milestone_3_assets", "milestone_5_income",
  "milestone_5_assets", "route", "next_step", "values", "scene", "story_origin",
  "story_now", "story_next", "story_ten_years", "chat_sentence", "document_invite", "current_job_title",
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

export const FIELD_CODE_RULES = {
  "family": {"single": false, "codes": ["alone", "partner", "children", "parents", "siblings_relatives", "other"], "exclusive": ["alone", "other"]},
  "region": {"single": true, "codes": ["tokyo_center", "greater_tokyo", "regional_city", "rural_suburb", "other"], "exclusive": []},
  "work_style": {"single": false, "codes": ["employee", "manager", "executive", "side_business", "freelance", "business_owner", "not_working", "other"], "exclusive": ["not_working", "other"]},
  "housing": {"single": false, "codes": ["buy", "replace", "second_home", "stay_current", "rent", "not_buy", "other"], "exclusive": ["stay_current", "rent", "not_buy", "other"]},
  "wish_car": {"single": true, "codes": ["maintain", "replace", "buy_new", "two_cars", "no_car", "other"], "exclusive": []},
  "wish_travel": {"single": false, "codes": ["yearly_1", "yearly_2_3", "yearly_4_plus", "every_few_years", "no_travel", "other"], "exclusive": ["no_travel", "other"]},
  "wish_education": {"single": false, "codes": ["public", "private_option", "through_university", "through_graduate", "no_children", "not_applicable", "other"], "exclusive": ["no_children", "not_applicable", "other"]},
  "education_abroad": {"single": true, "codes": ["want", "if_wished", "not_thinking"], "exclusive": []},
  "wish_oldage": {"single": false, "codes": ["current_level", "hobbies_travel", "rural_slow", "keep_working", "near_family", "other"], "exclusive": ["other"]},
  "wish_big": {"single": false, "codes": ["nothing", "large_replacement", "hobby", "business_investment", "learning", "other"], "exclusive": ["nothing", "other"]},
  "income_after_60": {"single": true, "codes": ["keep", "seventy_percent", "fifty_percent"], "exclusive": []},
  "income_growth": {"single": true, "codes": ["declining"], "exclusive": []},
  "first_year_code": {"single": true, "codes": ["confirmed", "undecided"], "exclusive": []},
  "route": {"single": true, "codes": ["baseline", "internal", "combo", "transfer", "independent", "check"], "exclusive": []},
  "car_payment_code": {"single": true, "codes": ["cash", "loan_3y", "loan_5y", "loan_7y"], "exclusive": []},
  "timing_code": {"single": true, "codes": ["within_1y", "within_3y", "within_5y", "within_10y", "timing_undecided"], "exclusive": []},
  "job_content_code": {"single": true, "codes": ["specialist_tech", "sales_customer", "planning_management", "operations", "other", "unknown"], "exclusive": []},
  "usable_time_code": {"single": true, "codes": ["none", "weekly_2h", "weekly_5h", "weekly_10h", "unknown"], "exclusive": []},
  "exclusion_codes": {"single": false, "codes": ["no_management", "no_relocate", "no_more_hours", "no_dip"], "exclusive": []},
  "direction_codes": {"single": false, "codes": ["specialist", "transfer", "independent", "challenge", "stay", "undecided"], "exclusive": ["undecided"]}
} as const;

type Code<K extends keyof typeof FIELD_CODE_RULES> = typeof FIELD_CODE_RULES[K]["codes"][number];
type WishValue = { budget_yen: number | null; timing_code: Code<"timing_code"> | null };
type TextField = "scene" | "chat_sentence" | Extract<FieldKey, `story_${string}`>;
export type FieldValue<K extends FieldKey> =
  K extends "current_job_title" ? { title: string } :
  K extends "region" | "work_style" | "education_abroad" | "income_after_60" | "document_invite" ? null :
  K extends "age" ? { age: number } :
  K extends "family" ? { child_count: 1 | 2 | 3 | null } :
  K extends "income_growth" ? { yen_per_year: number } :
  K extends "annual_return_rate" ? { rate: number } :
  K extends "housing" ? WishValue & {
    monthly_rent_yen: number | null;
    rent_until_purchase_yen: number | null;
    current_home_monthly_yen: number | null;
  } :
  K extends "wish_car" ? WishValue & { car_payment_code: Code<"car_payment_code"> | null } :
  K extends `wish_${string}` ? WishValue :
  K extends "route" ? {
    uplift_yen: number | null;
    job_content_code: Code<"job_content_code"> | null;
    usable_time_code: Code<"usable_time_code"> | null;
    exclusion_codes: Code<"exclusion_codes">[];
    direction_codes: Code<"direction_codes">[];
    direction_words: string | null;
    first_year_code: Code<"first_year_code"> | null;
    first_year_words: string | null;
  } :
  K extends "next_step" ? { month: string; text: string; reason?: string } :
  K extends "values" ? { items: string[] } :
  K extends TextField ? { text: string } : { yen: number };

export type FieldChange<K extends FieldKey> = K extends FieldKey ? {
  state: Exclude<FieldState, "unconfirmed">;
  origin?: FieldOrigin | null;
  confidence?: Confidence | null;
  choice_codes?: K extends keyof typeof FIELD_CODE_RULES ? Code<K>[] : [];
  own_words?: string | null;
  value?: FieldValue<K> | null;
} : never;

export type CandidateKey = Exclude<FieldKey, "document_invite">;
export type CandidateOrigin = FieldOrigin | "legacy";
export type CandidateSnapshot<K extends CandidateKey> = K extends CandidateKey ?
  Omit<FieldChange<K>, "origin" | "confidence" | "state" | "value"> & {
    state: Exclude<FieldState, "unset" | "unconfirmed">;
    value?: FieldValue<K> extends null ? null : Partial<FieldValue<K>> | null;
  } : never;
export type GrowthEvidence = {
  from_year: number; from_yen: number; to_year: number; to_yen: number; estimated_years?: number[];
};
export type CreateFieldCandidate = {
  [K in CandidateKey]: (K extends "current_job_title" ? never : {
    p_field_key: K;
    p_origin: "draft" | "chat";
    p_confidence: null;
    p_document_id: null;
    p_candidate: CandidateSnapshot<K>;
  }) | (K extends "current_income" | "income_growth" | "current_job_title" ? {
    p_field_key: K;
    p_origin: "document_actual" | "document_estimate";
    p_confidence: Confidence | null;
    p_document_id: string;
    p_candidate: K extends "income_growth" ? { state: "confirmed"; value: GrowthEvidence } :
      CandidateSnapshot<K> & { own_words?: null };
  } : never)
}[CandidateKey];
export type CandidateRPCs = {
  create_field_candidate: {
    Args: CreateFieldCandidate;
    Returns: { candidate_id: string; expires_at: string | null; field_version: number | null };
  };
  decide_field_candidate: {
    Args: {
      p_candidate_id: string;
      p_decision: "accept" | "not_chosen";
      p_expected_field_version: number | null;
      p_expected_profile_version: number | null;
      p_expected_plan_version: number | null;
    };
    Returns: { field_version: number | null; profile_version: number | null; plan_version: number | null };
  };
  delete_expired_field_candidates: { Args: Record<string, never>; Returns: number };
};

export type FieldCode<K extends keyof typeof FIELD_CODE_RULES> = Code<K>;

export type FieldStateRow = {
  user_id: string;
  field_key: FieldKey;
  state: FieldState;
  origin: FieldOrigin | null;
  confidence: Confidence | null;
  choice_codes: string[];
  own_words: string | null;
  approved_at: string | null;
  version: number;
  updated_at: string;
};

export type ApplyFieldChangeRPC = {
  Args: { [K in Exclude<FieldKey,"current_job_title">]: {
    p_field_key: K;
    p_expected_field_version: number | null;
    p_expected_profile_version: number | null;
    p_expected_plan_version: number | null;
    p_change: FieldChange<K>;
  } }[Exclude<FieldKey,"current_job_title">];
  Returns: { field_version: number; profile_version: number | null; plan_version: number | null };
};
