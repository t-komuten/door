// 本番データ型。テーブルは supabase/migrations/0001_init.sql に対応。
export interface Profile {
  age: number | null;
  current_job_title: string | null;
  current_income_yen: number | null;
  current_assets_yen: number | null;
  monthly_saving_yen: number | null;
}
export interface Career {
  id?: string;
  company_name: string | null;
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
export const SKILL_LABELS: Record<string, string> = {
  sales: "営業", cs: "CS", hr_org: "人事・組織", product: "プロダクト",
  engineering: "開発", design: "デザイン", marketing: "マーケティング",
  bizdev: "事業開発・経営企画", finance: "財務", legal: "法務",
  operations: "オペレーション", management: "マネジメント", other: "その他",
};
// plans.assumptions に持つ、テーブル化していない設定・言葉。
export interface Assumptions {
  onboarded?: boolean;
  wants?: string[];
  targetAssetsYen?: number;
  targetIncomeYen?: number;
  annualReturnRate?: number;
  pensionMonthlyYen?: number;
  decisions?: { earn?: string; use?: string; time?: string; goal?: string };
  scene?: string;
  story?: { origin?: string; now?: string; next?: string; tenYears?: string };
  milestones?: Record<string, { incomeYen?: number; assetsYen?: number }>;
  // 手で直した目安は自動補完で上書きしない
  milestonesManual?: Record<string, { income?: boolean; assets?: boolean }>;
  // 暮らしの要望の具体選択（家・旅行・教育・車・老後）
  wantDetails?: Record<string, { choice?: string; note?: string }>;
  exportProfile?: {
    education?: string; qualifications?: string; selfPr?: string; summary?: string;
  };
}
export type DocKind = "resume" | "payslip" | "withholding";
export interface ExtractDraft {
  kind: DocKind;
  careers?: (Omit<Career, "id" | "sort_order"> & { confidence: string })[];
  skills?: { category_code: string; note: string; confidence: string }[];
  current_job_title?: string | null;
  period_ym?: string | null;
  year?: number | null;
  gross_yen?: number | null;
  social_insurance_yen?: number | null;
  tax_yen?: number | null;
  take_home_yen?: number | null;
  annual_estimate?: { gross_yen: number; is_estimate: true } | null;
  confidence?: string;
  unreadable_notes?: string[];
}
export interface CoachResult {
  mirror: string;
  questions: string[];
  next_step_words: string;
  caution?: string;
}
