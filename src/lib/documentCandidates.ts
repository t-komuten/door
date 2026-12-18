import { buildImport, draftToEdit, findIdentifiers, isValidYear, type DraftEdit, type ExistingData, type ImportPayload } from "./draftImport";
import type { CandidateOrigin, Confidence, GrowthEvidence } from "./fieldStates";
import type { ExtractDraft, SalaryYear } from "./types";
import type { Snapshot } from "./userData";

export const names = {
  current_income: "今の年収", current_job_title: "今の仕事・役割", income_growth: "書類から読み取った伸び",
};
type Key = keyof typeof names;
type Value = { yen: number } | { title: string } | GrowthEvidence | { yen_per_year: number };
type Item = { year?:number|null; key: Key; value: Value; confidence: Confidence | null; origin: "document_actual" | "document_estimate" };
export type Candidate = {
  document_year?:number|null; id: string; field_key: Key; origin: CandidateOrigin; confidence: Confidence | null;
  status: "pending" | "not_chosen"; saved_snapshot: boolean; expires_at: string | null;
  candidate: { state: string; value?: Value | null; choice_codes?: string[] };
};
type Year = Extract<ExtractDraft,{kind:"withholding"}>["years"][number];
export function growthEvidence(rows: (Year & { estimated?: boolean })[]): Item | null {
  // 同年の欠けている行も数に含める。年が一意な両端だけを使う。
  const unique = rows.filter(r => r.year !== null && isValidYear(r.year) && r.gross_yen !== null &&
    rows.filter(other => other.year === r.year).length === 1).sort((a,b) => a.year! - b.year!);
  const first = unique[0], last = unique.at(-1);
  if (!first || !last || first === last || first.gross_yen! > last.gross_yen!) return null;
  const estimates = [first,last].filter(r => r.estimated).map(r => r.year!);
  return { key:"income_growth", origin:estimates.length ? "document_estimate" : "document_actual",
    confidence: [first,last].every(r => r.confidence === "high") ? "high" : "low",
    value:{ from_year:first.year!, from_yen:first.gross_yen!, to_year:last.year!, to_yen:last.gross_yen!,
      ...(estimates.length ? {estimated_years:estimates} : {}) } };
}

export function fieldItems(draft: ExtractDraft): Item[] {
  if (draft.kind === "resume") {
    const title = draft.current_job_title?.trim();
    return !title || findIdentifiers(title).length ? [] :
      [{ key:"current_job_title", origin:"document_actual", confidence:null, value:{title} }];
  }
  if (draft.kind === "payslip") {
    return draft.gross_yen === null || !draft.annual_estimate || draft.annual_estimate.gross_yen !== draft.gross_yen * 12 ? [] :
      [{ key:"current_income", origin:"document_estimate", confidence:draft.confidence, value:{yen:draft.annual_estimate.gross_yen} }];
  }
  const items: Item[] = [];
  for (const r of draft.years) if (r.gross_yen !== null) {
    items.push({ key:"current_income", origin:"document_actual", year:r.year, confidence:r.confidence, value:{yen:r.gross_yen} });
  }
  const growth = growthEvidence(draft.years);
  if (growth) items.push(growth);
  return items;
}

export function remaining(rows: Candidate[], now = Date.now()) {
  return rows.filter(c => Object.hasOwn(names,c.field_key) && (c.status === "pending" || c.status === "not_chosen") &&
    (c.saved_snapshot || (c.origin === "document_actual" || c.origin === "document_estimate") &&
      !!c.expires_at && Date.parse(c.expires_at)>now));
}

// 結果不明の編集は入力だけを残す。再選択まで「使わない」にも決定しない。
export type Selection = { use: boolean; edit?: Value } | { use: undefined; edit: Value };
export type SalaryDraft = { use: boolean; row: NonNullable<DraftEdit["salary"]> };
export function newRows(draft: ExtractDraft | undefined, existing: ExistingData) {
  const resume = draft?.kind === "resume" ? draftToEdit(draft,existing) : undefined;
  if (resume) {
    resume.jobTitle.include = false;
    for (const row of [...resume.careers,...resume.skills]) row.include = false;
  }
  const salaries: SalaryDraft[] = draft?.kind === "withholding" ? draft.years.map(r => ({
    use:false, row:draftToEdit({...draft,years:[r]},existing).salary!,
  })) : [];
  return { resume, salaries };
}

type Salary = NonNullable<ImportPayload["salary"]> & { before?: Omit<SalaryYear,"id"> };
export type Confirmation = {
  kind: ExtractDraft["kind"] | "restore";
  decisions: { id:string; version:number|null; decision:"accept"|"not_chosen"; edit?: Value }[];
  careers: ImportPayload["careers"]; skills: ImportPayload["skills"]; salaries: Salary[];
  profile_version: number|null; plan_version: number|null;
};

export function confirmation(snapshot: Snapshot, kind: Confirmation["kind"], fields: Candidate[],
  choices: Record<string, Selection>, rows: ReturnType<typeof newRows>, existing: ExistingData) {
  const result: Confirmation = { kind, decisions:[], careers:[], skills:[], salaries:[],
    profile_version:snapshot.profileVersion, plan_version:snapshot.plan?.version ?? null };
  for (const c of fields) {
    const selected = choices[c.id];
    if (selected && selected.use===undefined) continue;
    if (!selected?.use && (c.status !== "pending" || kind === "restore" && !selected)) continue;
    if (selected?.edit && Object.values(selected.edit).some(v=>typeof v==="number" &&
      (!Number.isSafeInteger(v) || v<0 || v>10000000000))) throw Error("金額は0円から100億円までの整数で入れてください。");
    if (selected?.edit && "title" in selected.edit && findIdentifiers(selected.edit.title).length)
      throw Error("連絡先を含む文章は保存できません。");
    result.decisions.push({id:c.id, version:snapshot.fieldStates.find(f => f.field_key===c.field_key)?.version ?? null,
      decision:selected?.use ? "accept" : "not_chosen", ...(selected?.use && selected.edit ? {edit:selected.edit} : {})});
  }
  const { resume, salaries } = rows;
  if (resume && [...resume.careers,...resume.skills].some(r=>r.include)) {
    const {payload, errors} = buildImport(resume,existing);
    if (!payload) throw Error(errors.join(" "));
    if (payload.skills.some(s=>s.overwrite)) throw Error("登録済みのスキルがあります。");
    result.careers = payload.careers;
    result.skills = payload.skills;
  }
  for (const {use,row} of salaries) if (use) {
    const {payload, errors} = buildImport({kind:"withholding",salary:row,careers:[],skills:[],
      jobTitle:{include:false,value:""},unreadableNotes:[]},existing);
    if (!payload?.salary) throw Error(errors.join(" "));
    const old = existing.salary.find(s=>s.year===payload.salary!.year);
    if (old) {
      const {id,...before} = old;
      result.salaries.push({...payload.salary,before});
    } else result.salaries.push(payload.salary);
  }
  if (new Set(result.salaries.map(s=>s.year)).size !== result.salaries.length)
    throw Error("同じ年は1行だけ選んでください。");
  return result;
}
