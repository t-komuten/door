import type { Proposal } from "./coachCheck";
import type { FieldCode } from "./fieldStates";
export type { Proposal };

// 本番データ型。テーブルは supabase/migrations/0001_init.sql に対応。
export interface Profile {
  age: number | null;
  family_type: string | null;
  region: string | null;
  current_job_title: string | null;
  legacy_work_style?: string;
  current_income_yen: number | null;
  current_assets_yen: number | null;
  monthly_saving_yen: number | null;
}
export interface Career {
  id?: string;
  company_name: string | null;
  employment_type?: "employee" | "contractor" | "executive" | null;
  title: string | null;
  start_ym: string | null;
  end_ym: string | null;
  summary: string | null;
  achievements: string[];
  sort_order: number;
}
export interface UserSkill {
  id?: string;
  category_code: string;
  level: number | null;
  note: string | null;
  source: string;
}
export interface SalaryYear {
  id?: string;
  year: number;
  gross_yen: number | null;
  social_insurance_yen: number | null;
  tax_yen: number | null;
  take_home_yen: number | null;
  source: string;
}
// スキルカテゴリの正本はこの一覧。DB（0004で不足分を追加）と AI 抽出
// （extract-document の SKILL_CODES）は、テストでコード集合の一致を守る（H-04）。
export const SKILL_LABELS: Record<string, string> = {
  sales: "営業", marketing: "マーケティング", cs: "CS（カスタマーサクセス・サポート）",
  product: "プロダクト", hr_org: "人事・組織", bizdev: "経営企画",
  engineering: "開発・エンジニアリング", design: "デザイン", finance: "財務・経理",
  legal: "法務", operations: "オペレーション", data: "データ分析",
  newbiz: "新規事業", management: "マネジメント", other: "その他",
};
// 願い6項目（入口14問・いまの私の願い n/6 で共通）
export const WISH_KEYS = ["house", "car", "travel", "education", "oldage", "big"] as const;
export type WishKey = (typeof WISH_KEYS)[number];
export const WISH_LABELS: Record<WishKey, string> = {
  house: "家", car: "車", travel: "旅行", education: "子どもの教育",
  oldage: "老後の暮らし", big: "大きなやりたいこと",
};
export interface WishDetail {
  studyAbroadChoice?: string;
  choice?: string;
  timing?: string;
  budgetYen?: number;
  note?: string;
}
// plans.assumptions に持つ、テーブル化していない設定・言葉。
export interface Assumptions {
  approvedMilestones?: Record<string, Record<number,string>>;
  housingRent?: { timingCode?: FieldCode<"timing_code">; monthlyRentYen?: number; rentUntilPurchaseYen?: number; currentHomeMonthlyYen?: number | null };
  carPaymentCode?: FieldCode<"car_payment_code"> | null;
  wishTiming?: Partial<Record<"car" | "travel" | "education" | "oldage" | "big", FieldCode<"timing_code">>>;
  familyChildCount?: 1 | 2 | 3;
  incomeGrowthYenPerYear?: number;
  routePlan?: { upliftYen?: number; jobContentCode?: FieldCode<"job_content_code">; usableTimeCode?: FieldCode<"usable_time_code">; exclusionCodes?: FieldCode<"exclusion_codes">[]; directionCodes?: FieldCode<"direction_codes">[]; directionWords?: string; firstYearCode?: FieldCode<"first_year_code">; firstYearWords?: string };
  nextStep?: { month?: string; text?: string; reason?: string };
  importantValues?: string[];
  chatSentence?: string;

  onboarded?: boolean;
  wants?: string[];
  targetAssetsYen?: number;
  // 本人が置いた10年後の年収目標。この assumptions 内の値が正本で、
  // plans.target_income_yen はその写し。ルール逆算の「必要な年収」
  // （calc.lifePlan().requiredIncomeYen、plans.required_income_yen）とは別物（H-06）。
  targetIncomeYen?: number;
  annualReturnRate?: number;
  pensionMonthlyYen?: number;
  decisions?: { earn?: string; use?: string; time?: string; goal?: string };
  scene?: string;
  story?: { origin?: string; now?: string; next?: string; tenYears?: string };
  milestones?: Record<string, { incomeYen?: number; assetsYen?: number }>;
  // 手で直した目安は自動補完で上書きしない
  milestonesManual?: Record<string, { income?: boolean; assets?: boolean }>;
  // 暮らしの要望の具体選択（家・車・旅行・教育・老後・大きなやりたいこと）
  // budgetYen の意味は項目ごと: 家/教育/老後（ゆとり分）/大きなやりたいこと=総額、車=1台分、旅行=年額
  wantDetails?: Partial<Record<WishKey, WishDetail>>;
  monthlyLivingYen?: number;
  spouseIncomeYen?: number;
  decideFirst?: string;
  exportProfile?: {
    education?: string; qualifications?: string; selfPr?: string; summary?: string;
  };
}
export type DocKind = "resume" | "payslip" | "withholding";
type Confidence = "high" | "low";
interface ExtractAmounts {
  gross_yen: number | null;
  social_insurance_yen: number | null;
  tax_yen: number | null;
  take_home_yen: number | null;
  confidence: Confidence;
}
export type ExtractDraft = {
  unreadable_notes: string[];
  exclusion_reason?: "privacy";
} & (
  | {
    kind: "resume";
    careers: (Omit<Career, "id" | "sort_order"> & { confidence: Confidence })[];
    skills: { category_code: string; note: string | null; confidence: Confidence }[];
    current_job_title: string | null;
  }
  | (ExtractAmounts & {
    kind: "payslip";
    period_ym: string | null;
    annual_estimate: { gross_yen: number; is_estimate: true } | null;
  })
  | { kind: "withholding"; years: (ExtractAmounts & { year: number | null })[] }
);
export interface CoachResult {
  mirror: string;
  questions: string[];
  next_step_words: string;
  caution?: string | null;
  proposal?: Proposal | null;
}

// my_ai_usage() の各行。表示にはサーバーの remaining をそのまま使う。
export interface AiUsageSummary {
  kind: "coach" | "extract";
  used: number;
  monthly_limit: number;
  remaining: number;
}
