// AI下書きの承認前編集・検証（H-07/H-08）。画面（DocImport）から切り離した純関数で、
// 「保存される全項目」をここで一つの payload にまとめ、DB関数 import_ai_draft
// （supabase/migrations/0005）へ1回で渡す。途中で失敗して一部だけ入る形にしない。
//
// 上限は3か所で同じ値を持つ: ここ / Edge Function extract-document（単体で貼れる形を
// 維持するため共有ファイルにしない）/ 0005 の DB関数。一致は tests/aiPrivacy.ts で守る。
// 金額上限は 0004 の DB制約（給与・年収は100億円まで）に合わせ、DBエラーになる前に
// 理由つきで止める。給与明細は月額×12がこの上限に入ることまで見る。
import { SKILL_LABELS, type Career, type DocKind, type ExtractDraft, type SalaryYear, type UserSkill } from "./types";

export const DRAFT_LIMITS = {
  careers: 20, skills: 15, achievements: 20, unreadableNotes: 10,
  companyName: 200, title: 200, summary: 4000, achievement: 1000,
  skillNote: 1000, jobTitle: 200, unreadableNote: 500,
  yearMin: 1950, yearMax: 2100,
  annualYenMax: 10_000_000_000,
} as const;
/** 給与明細の月額上限（×12で100億円を超えない）。 */
export const PAYSLIP_MONTHLY_MAX = Math.floor(DRAFT_LIMITS.annualYenMax / 12);

// ---------------------------------------------------------------------------
// 定型識別子（メール・電話・郵便番号・12桁番号）の検出。
// 氏名・住所そのものは機械的には判定できない。だから「取り出しません」とは言わず、
// サーバーで定型の連絡先を削除したうえで、承認前に全項目を本人に見せる（H-08）。
// ---------------------------------------------------------------------------
const D = "[0-9０-９]";
const IDENTIFIER_PATTERNS: { label: string; re: RegExp }[] = [
  { label: "メールアドレス", re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g },
  { label: "郵便番号", re: new RegExp(`〒\\s?${D}{3}[-－]?${D}{4}`, "g") },
  { label: "電話番号", re: new RegExp(`(?<![0-9０-９])[0０]${D}{1,4}[-－(（)）]${D}{1,4}[-－(（)）]${D}{3,4}(?![0-9０-９])`, "g") },
  { label: "電話番号", re: new RegExp(`(?<![0-9０-９])[0０]${D}{9,10}(?![0-9０-９])`, "g") },
  { label: "12桁の番号", re: new RegExp(`(?<![0-9０-９])${D}{4}[-－ ]${D}{4}[-－ ]${D}{4}(?![0-9０-９])`, "g") },
  { label: "12桁の番号", re: new RegExp(`(?<![0-9０-９])${D}{12}(?![0-9０-９])`, "g") },
];
export const REDACTED = "［連絡先のため削除］";

/** 文字列に含まれる定型識別子の種類（重複なし）。 */
export function findIdentifiers(text: string): string[] {
  const found: string[] = [];
  for (const { label, re } of IDENTIFIER_PATTERNS) {
    re.lastIndex = 0;
    if (re.test(text) && !found.includes(label)) found.push(label);
  }
  return found;
}
export function redactIdentifiers(text: string): { text: string; found: string[] } {
  const found = findIdentifiers(text);
  let out = text;
  for (const { re } of IDENTIFIER_PATTERNS) { re.lastIndex = 0; out = out.replace(re, REDACTED); }
  return { text: out, found };
}

// ---------------------------------------------------------------------------
// 年・年月
// ---------------------------------------------------------------------------
export function isValidYear(y: number): boolean {
  return Number.isInteger(y) && y >= DRAFT_LIMITS.yearMin && y <= DRAFT_LIMITS.yearMax;
}
/** YYYY-MM（月01-12、年は範囲内）だけを通す。令和表記や 2020-13 は通さない。 */
export function isValidYm(s: string): boolean {
  const m = /^(\d{4})-(\d{2})$/.exec(s.trim());
  return !!m && isValidYear(Number(m[1])) && Number(m[2]) >= 1 && Number(m[2]) <= 12;
}

// ---------------------------------------------------------------------------
// 編集状態と payload
// ---------------------------------------------------------------------------
export interface CareerEdit {
  include: boolean;
  /** 重複の可能性を画面で見たうえで、それでも入れると本人が確認した */
  duplicateConfirmed: boolean;
  company_name: string; title: string; start_ym: string; end_ym: string;
  summary: string;
  /** 1行1項目。保存時は行ごとに分ける */
  achievements: string;
  confidence: string;
}
export interface SkillEdit {
  include: boolean; category_code: string; note: string; confidence: string;
}
export interface SalaryEdit {
  /** 給与明細の対象年月（YYYY-MM）。源泉徴収票では使わない */
  period_ym: string;
  /** 源泉徴収票の対象年。給与明細では対象年月から出す */
  year: string;
  gross_yen: number | null; social_insurance_yen: number | null;
  tax_yen: number | null; take_home_yen: number | null;
  overwriteConfirmed: boolean;
  /** 給与明細の推定年収をプロフィールの年収にも入れるか（本人が選ぶ） */
  updateProfileIncome: boolean;
  confidence: string;
}
export interface DraftEdit {
  kind: DocKind;
  careers: CareerEdit[];
  skills: SkillEdit[];
  jobTitle: { include: boolean; value: string };
  salary: SalaryEdit | null;
  /** 表示だけ。保存されない */
  unreadableNotes: string[];
}
export interface ExistingData {
  careers: Career[]; skills: UserSkill[]; salary: SalaryYear[];
  currentJobTitle: string | null; currentIncomeYen: number | null;
}

export interface ImportPayload {
  kind: DocKind;
  careers: {
    company_name: string | null; title: string | null;
    start_ym: string | null; end_ym: string | null; summary: string | null;
    achievements: string[]; allow_duplicate: boolean;
  }[];
  skills: { category_code: string; note: string | null; overwrite: boolean }[];
  current_job_title: string | null;
  salary: {
    year: number;
    /** 書類の額そのまま（給与明細は月額）。年換算はDB関数が同じ規則で行う */
    gross_yen: number; social_insurance_yen: number | null;
    tax_yen: number | null; take_home_yen: number | null;
    source: "ai_payslip_estimate" | "ai_withholding";
    overwrite_confirmed: boolean;
    /** 画面で見ていた既存行の状態。DB側で変わっていたら取り込まず止める */
    existing_expected: boolean; expected_existing_source: string | null;
  } | null;
  profile_current_income_yen: number | null;
}

/** 取り込みの結果。失敗なら画面は下書きを消さず、理由をその場に出す。 */
export type ImportResult = { ok: true } | { ok: false; message: string };

const norm = (s: string | null | undefined) =>
  (s ?? "").normalize("NFKC").toLowerCase().replace(/\s+/g, "");
/** 重複候補のキー。会社名が無い経歴は同一性を判定できないので候補にしない。 */
export function careerKey(c: {
  company_name: string | null; title: string | null;
  start_ym: string | null; end_ym: string | null;
}): string | null {
  if (!norm(c.company_name)) return null;
  return [norm(c.company_name), norm(c.title), (c.start_ym ?? "").trim(), (c.end_ym ?? "").trim()].join("|");
}
const editKey = (c: CareerEdit) => careerKey({
  company_name: c.company_name, title: c.title,
  start_ym: c.start_ym.trim() || null, end_ym: c.end_ym.trim() || null,
});

/** その経歴が重複候補なら理由を返す（登録済み／この下書きの中）。 */
export function duplicateCareerReason(
  edit: DraftEdit, index: number, existing: ExistingData,
): string | null {
  const key = editKey(edit.careers[index]);
  if (!key) return null;
  if (existing.careers.some((c) => careerKey(c) === key))
    return "会社名・役職・期間が、登録済みの経歴と一致しています。同じ書類の再取り込みかもしれません。";
  const earlier = edit.careers.slice(0, index)
    .some((c) => c.include && editKey(c) === key);
  return earlier ? "この下書きの中に、会社名・役職・期間が同じ経歴がもう1つあります。" : null;
}

// 読み取り時と既存の職歴の表示だけで使う。本人が後から書いた編集内容は変えない。
export function distinctAchievements(summary: string | null | undefined, achievements: string[]) {
  const paragraphs = new Set((summary ?? "").split(/\r?\n/).map(line => line.trim()));
  if (summary) paragraphs.add(summary.trim());
  return achievements.filter(line => !paragraphs.has(line.trim()));
}

/** AI下書き → 編集状態。重複候補と登録済みスキルは、最初は入れない側に倒す。 */
export function draftToEdit(draft: ExtractDraft, existing: ExistingData): DraftEdit {
  const resume = draft.kind === "resume" ? draft : null;
  // 旧編集型は単年専用。複数年から任意の1行を選んで取り込ませない。
  const salary = draft.kind === "payslip" ? draft
    : draft.kind === "withholding" && draft.years.length === 1 ? draft.years[0] : null;
  const edit: DraftEdit = {
    kind: draft.kind,
    careers: (resume?.careers ?? []).map((c) => ({
      include: true, duplicateConfirmed: false,
      company_name: c.company_name ?? "", title: c.title ?? "",
      start_ym: c.start_ym ?? "", end_ym: c.end_ym ?? "",
      summary: c.summary ?? "", achievements: distinctAchievements(c.summary, c.achievements ?? []).join("\n"),
      confidence: c.confidence ?? "low",
    })),
    skills: (resume?.skills ?? []).map((s) => ({
      include: !existing.skills.some((k) => k.category_code === s.category_code),
      category_code: s.category_code, note: s.note ?? "", confidence: s.confidence ?? "low",
    })),
    jobTitle: {
      // 登録済みの役割と違う値を、無言で置き換えない。空のときだけ最初から入れる側。
      include: !!resume?.current_job_title && !existing.currentJobTitle,
      value: resume?.current_job_title ?? "",
    },
    salary: !salary ? null : {
      period_ym: draft.kind === "payslip" ? draft.period_ym ?? "" : "",
      year: "year" in salary && salary.year != null ? String(salary.year) : "",
      gross_yen: salary.gross_yen ?? null,
      social_insurance_yen: salary.social_insurance_yen ?? null,
      tax_yen: salary.tax_yen ?? null, take_home_yen: salary.take_home_yen ?? null,
      overwriteConfirmed: false,
      // 年収が登録済みなら、推定での置き換えは本人が選んだときだけ。
      updateProfileIncome: draft.kind === "payslip" && existing.currentIncomeYen == null,
      confidence: salary.confidence ?? "low",
    },
    unreadableNotes: draft.unreadable_notes ?? [],
  };
  edit.careers.forEach((c, i) => { if (duplicateCareerReason(edit, i, existing)) c.include = false; });
  return edit;
}

/** 給与の対象年（入力が形として正しいときだけ）。 */
export function salaryYear(edit: DraftEdit): number | null {
  if (!edit.salary) return null;
  if (edit.kind === "payslip")
    return isValidYm(edit.salary.period_ym) ? Number(edit.salary.period_ym.slice(0, 4)) : null;
  const y = /^\d{4}$/.test(edit.salary.year.trim()) ? Number(edit.salary.year.trim()) : NaN;
  return isValidYear(y) ? y : null;
}
export function existingSalary(edit: DraftEdit, existing: ExistingData): SalaryYear | null {
  const y = salaryYear(edit);
  return y == null ? null : existing.salary.find((s) => s.year === y) ?? null;
}
export const salarySourceLabel = (source: string | null | undefined) =>
  source === "ai_withholding" ? "源泉徴収票の実績"
    : source === "ai_payslip_estimate" ? "給与明細×12の推定"
    : "登録済みの記録";

const orNull = (s: string) => (s.trim() === "" ? null : s.trim());

/**
 * 編集状態を検証して payload にする。エラーが1つでもあれば payload は null で、
 * 理由を全部返す（画面はその理由を出して承認を止める。下書きは消さない）。
 */
export function buildImport(
  edit: DraftEdit, existing: ExistingData,
): { errors: string[]; payload: ImportPayload | null } {
  const errors: string[] = [];
  const checkText = (label: string, value: string, max: number) => {
    if (value.trim().length > max) errors.push(`${label}が長すぎます（${max}文字まで）。`);
    const ids = findIdentifiers(value);
    if (ids.length) errors.push(`${label}に${ids.join("・")}らしき文字列があります。保存しないため、その部分を消してください。`);
  };

  if (edit.kind === "resume") {
    const careers: ImportPayload["careers"] = [];
    edit.careers.forEach((c, i) => {
      if (!c.include) return;
      const at = `経歴${i + 1}`;
      if (!c.company_name.trim() && !c.title.trim() && !c.summary.trim())
        errors.push(`${at}が空です。会社名・役職・内容のどれかを入れるか、この経歴を外してください。`);
      checkText(`${at}の会社名`, c.company_name, DRAFT_LIMITS.companyName);
      checkText(`${at}の役職`, c.title, DRAFT_LIMITS.title);
      checkText(`${at}の内容`, c.summary, DRAFT_LIMITS.summary);
      for (const [label, v] of [["開始", c.start_ym], ["終了", c.end_ym]] as const) {
        if (v.trim() && !isValidYm(v))
          errors.push(`${at}の${label}年月は 2020-04 の形（${DRAFT_LIMITS.yearMin}〜${DRAFT_LIMITS.yearMax}年）で入れてください。分からなければ空で大丈夫です。`);
      }
      if (isValidYm(c.start_ym) && isValidYm(c.end_ym) && c.end_ym.trim() < c.start_ym.trim())
        errors.push(`${at}の終了が開始より前です。`);
      const achievements = c.achievements.split("\n").map((a) => a.trim()).filter(Boolean);
      if (achievements.length > DRAFT_LIMITS.achievements)
        errors.push(`${at}の実績は${DRAFT_LIMITS.achievements}項目までです。`);
      achievements.forEach((a, j) => checkText(`${at}の実績${j + 1}`, a, DRAFT_LIMITS.achievement));
      const dup = duplicateCareerReason(edit, i, existing);
      if (dup && !c.duplicateConfirmed)
        errors.push(`${at}は重複の可能性があります。入れるなら「重複の可能性を承知で入れる」にチェックしてください。`);
      careers.push({
        company_name: orNull(c.company_name), title: orNull(c.title),
        start_ym: orNull(c.start_ym), end_ym: orNull(c.end_ym), summary: orNull(c.summary),
        achievements, allow_duplicate: !!dup && c.duplicateConfirmed,
      });
    });
    if (careers.length > DRAFT_LIMITS.careers)
      errors.push(`経歴は一度に${DRAFT_LIMITS.careers}件までです。`);

    const skills: ImportPayload["skills"] = [];
    const seen = new Set<string>();
    edit.skills.forEach((s, i) => {
      if (!s.include) return;
      if (!SKILL_LABELS[s.category_code]) { errors.push(`スキル${i + 1}のカテゴリが不明です。`); return; }
      if (seen.has(s.category_code)) {
        errors.push(`スキル「${SKILL_LABELS[s.category_code]}」が下書きに2つあります。1つにまとめてください。`);
        return;
      }
      seen.add(s.category_code);
      checkText(`スキル「${SKILL_LABELS[s.category_code]}」のメモ`, s.note, DRAFT_LIMITS.skillNote);
      skills.push({
        category_code: s.category_code, note: orNull(s.note),
        overwrite: existing.skills.some((k) => k.category_code === s.category_code),
      });
    });

    let jobTitle: string | null = null;
    if (edit.jobTitle.include) {
      if (!edit.jobTitle.value.trim()) errors.push("今の仕事・役割が空です。入れるか、チェックを外してください。");
      checkText("今の仕事・役割", edit.jobTitle.value, DRAFT_LIMITS.jobTitle);
      jobTitle = orNull(edit.jobTitle.value);
    }
    if (!careers.length && !skills.length && !jobTitle)
      errors.push("入れる項目がありません。読み取れた項目が無いか、すべて外れています。手で入れるか、別の書類を試してください。");
    return {
      errors,
      payload: errors.length ? null : {
        kind: edit.kind, careers, skills, current_job_title: jobTitle,
        salary: null, profile_current_income_yen: null,
      },
    };
  }

  // 給与明細・源泉徴収票。年が分からないまま・金額が無いままは取り込まない。
  const s = edit.salary;
  if (!s) return { errors: ["金額の下書きがありません。"], payload: null };
  const payslip = edit.kind === "payslip";
  const year = salaryYear(edit);
  if (year == null) {
    errors.push(payslip
      ? `対象年月が分かりません。2026-04 の形（${DRAFT_LIMITS.yearMin}〜${DRAFT_LIMITS.yearMax}年）で手で入れてください。`
      : `対象年が分かりません。${DRAFT_LIMITS.yearMin}〜${DRAFT_LIMITS.yearMax}の西暦4桁で手で入れてください。`);
  }
  const max = payslip ? PAYSLIP_MONTHLY_MAX : DRAFT_LIMITS.annualYenMax;
  const maxLabel = payslip ? "月額は8億3,333万3,333円まで（年換算で100億円まで）" : "100億円まで";
  const amounts = [
    ["額面", s.gross_yen], ["社会保険料", s.social_insurance_yen],
    ["税金", s.tax_yen], ["手取り", s.take_home_yen],
  ] as const;
  for (const [label, v] of amounts) {
    if (v != null && (!Number.isInteger(v) || v < 0 || v > max))
      errors.push(`${label}が範囲外です。0円から${maxLabel}の整数で入れてください。`);
  }
  if (s.gross_yen == null)
    errors.push("額面がありません。書類の額面を手で入れてください（無いままでは取り込みません）。");
  const before = existingSalary(edit, existing);
  if (before && !s.overwriteConfirmed) {
    errors.push(
      `${before.year}年は${salarySourceLabel(before.source)}が登録済みです。`
      + `置き換えるなら確認にチェックしてください（無言では置き換えません）。`);
  }
  if (errors.length || year == null || s.gross_yen == null) return { errors, payload: null };
  return {
    errors,
    payload: {
      kind: edit.kind, careers: [], skills: [], current_job_title: null,
      salary: {
        year, gross_yen: s.gross_yen, social_insurance_yen: s.social_insurance_yen,
        tax_yen: s.tax_yen, take_home_yen: s.take_home_yen,
        source: payslip ? "ai_payslip_estimate" : "ai_withholding",
        overwrite_confirmed: s.overwriteConfirmed,
        existing_expected: !!before,
        expected_existing_source: before ? (before.source ?? "") : null,
      },
      profile_current_income_yen: payslip && s.updateProfileIncome ? s.gross_yen * 12 : null,
    },
  };
}
