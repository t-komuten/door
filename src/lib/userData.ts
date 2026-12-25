import { exportText, type ExportText } from "./exportText";
import { readPlan } from "./readAdapter";
import { FIELD_KEYS, FIELD_STATES, FIELD_ORIGINS, CONFIDENCES, type FieldStateRow } from "./fieldStates";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Assumptions, Career, Profile, SalaryYear, UserSkill } from "./types";

// 認証・読込・計画保存の安全側の共通部品。
// 再取得にはクライアントを注入し、応答の検証は初回と同じ純粋関数で行う。

export const EMPTY_PROFILE: Profile = {
  age: null, family_type: null, region: null, current_job_title: null,
  current_income_yen: null, current_assets_yen: null, monthly_saving_yen: null,
};

export interface QueryResult<T> {
  data: T;
  error: { message: string } | null;
}

type Row = Record<string, unknown>;

export interface LoadedUserData {
  snapshot: Snapshot;
  profile: Profile;
  careers: Career[];
  skills: UserSkill[];
  salary: SalaryYear[];
  assumptions: Assumptions;
  plan: { id: string; version: number } | null;
}

export type LoadUserDataResult<T = LoadedUserData> =
  | { ok: true; data: T }
  | { ok: false; message: string };

const isRow = (v: unknown): v is Row =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const stringOrNull = (v: unknown): string | null => (typeof v === "string" ? v : null);
const numberOrNull = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

export type Snapshot = {
  profile: Profile | null;
  profileVersion: number | null;
  assumptions: Assumptions;
  plan: LoadedUserData["plan"];
  fieldStates: FieldStateRow[];
};
type CoreResults = Record<"profile" | "plan" | "fieldStates", QueryResult<unknown>>;
type Lists = Pick<LoadedUserData, "careers" | "skills" | "salary">;
type ListResults = Record<keyof Lists, QueryResult<unknown>>;

export const validVersion = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
const member = (values: readonly string[], value: unknown) =>
  typeof value === "string" && values.includes(value);
const nullableText = (v: unknown) => v === null || typeof v === "string";

function validState(row: unknown, userId: string): row is FieldStateRow {
  return isRow(row) && row.user_id === userId && member(FIELD_KEYS, row.field_key)
    && member(FIELD_STATES, row.state) && (row.origin === null || member(FIELD_ORIGINS, row.origin))
    && (row.confidence === null || member(CONFIDENCES, row.confidence))
    && Array.isArray(row.choice_codes) && row.choice_codes.every(x => typeof x === "string")
    && nullableText(row.own_words) && nullableText(row.approved_at)
    && typeof row.updated_at === "string" && validVersion(row.version);
}

const malformed = { ok: false, message: "保存内容の形を確認できませんでした。" } as const;
const wrongOwner = { ok: false, message: "保存内容の所有者を確認できませんでした。" } as const;

export function normalizeSnapshot(userId: string, { profile, plan, fieldStates }: CoreResults): LoadUserDataResult<Snapshot> {
  for (const result of [profile, plan, fieldStates]) {
    if (!result || result.error !== null) return { ok: false, message: result?.error?.message ?? malformed.message };
  }
  const p = profile.data, pl = plan.data, rows = fieldStates.data;
  if ((p !== null && !isRow(p)) || (pl !== null && !isRow(pl)) || !Array.isArray(rows)) return malformed;
  if ((p && p.user_id !== userId) || (pl && pl.user_id !== userId)) return wrongOwner;
  if (p && !validVersion(p.version)) return malformed;
  if (!rows.every((row): row is FieldStateRow => validState(row, userId))
    || new Set(rows.map(row => row.field_key)).size !== rows.length) return malformed;
  let meta: Snapshot["plan"] = null;
  if (pl) {
    if (typeof pl.id !== "string" || !pl.id || !validVersion(pl.version)
      || (pl.assumptions !== null && !isRow(pl.assumptions))) {
      return { ok: false, message: "計画の保存版を確認できませんでした。" };
    }
    meta = { id: pl.id, version: pl.version };
  }
  return { ok: true, data: structuredClone({
    profile: p ? {
      age: numberOrNull(p.age), family_type: stringOrNull(p.family_type),
      region: stringOrNull(p.region), current_job_title: stringOrNull(p.current_job_title),
      ...(typeof p.legacy_work_style === "string" ? {legacy_work_style:p.legacy_work_style} : {}),
      current_income_yen: numberOrNull(p.current_income_yen),
      current_assets_yen: numberOrNull(p.current_assets_yen),
      monthly_saving_yen: numberOrNull(p.monthly_saving_yen),
    } : null,
    profileVersion: p ? p.version as number : null,
    plan: meta, assumptions: (pl?.assumptions ?? {}) as Assumptions, fieldStates: rows,
  }) };
}

// 出力用の値は、本人と版を検査したDB読込の時点で固定する。
// 正規化だけした値や、後で編集・複製したスナップショットからは発行しない。
declare class LoadedJob { private readonly loadedJob: void; readonly title: string | null }
declare class SavedProfile { private readonly savedProfile: void }
export type LoadedOutput = Readonly<{ job: LoadedJob; saved: Readonly<ExportText> & SavedProfile }>;
const outputBySnapshot = new WeakMap<Snapshot, LoadedOutput>();
const savedByJob = new WeakMap<LoadedJob, LoadedOutput["saved"]>();

function captureOutput(snapshot: Snapshot) {
  const { profile, fieldStates } = snapshot;
  const { currentJobTitle, fields } = readPlan({profile, fieldStates, assumptions:null});
  const { state, origin } = fields.current_job_title;
  const approved = state==="legacy" || state==="confirmed" &&
    (origin==="direct" || origin==="document_actual");
  const job = Object.freeze({title:approved ? currentJobTitle : null}) as LoadedJob;
  const saved = Object.freeze(exportText(snapshot.assumptions.exportProfile)) as LoadedOutput["saved"];
  outputBySnapshot.set(snapshot, Object.freeze({job, saved}));
  savedByJob.set(job, saved);
}

export function loadedOutput(snapshot: Snapshot): LoadedOutput {
  const output = outputBySnapshot.get(snapshot);
  if (!output) throw new TypeError("出力する正本を確認できません。");
  return output;
}

// 職種と文章は同じ読込で取得した組だけ。別の版・利用者の値や展開コピーも拒否する。
export function requireLoadedOutput(job: LoadedJob, saved: LoadedOutput["saved"]) {
  if (!saved || savedByJob.get(job)!==saved) throw new TypeError("出力する正本を確認できません。");
}

// 4Dの初回と保存後は、旧画面の編集状態を経由せず正本3点だけを取り直す。
export async function reloadSnapshot(client: SupabaseClient, userId: string): Promise<LoadUserDataResult<Snapshot>> {
  const [profile, plan, fieldStates] = await Promise.all([
    client.from("profiles").select("*").eq("user_id", userId).maybeSingle(),
    // 1利用者1計画（unique）。「最新行」を選んで重複を覆い隠さない。
    client.from("plans").select("*").eq("user_id", userId).maybeSingle(),
    client.from("field_states").select("*").eq("user_id", userId),
  ]);
  const core = normalizeSnapshot(userId, { profile, plan, fieldStates });
  if (core.ok) captureOutput(core.data);
  return core;
}

export async function loadUserData(client: SupabaseClient, userId: string): Promise<LoadUserDataResult> {
  const [core, careers, skills, salary] = await Promise.all([
    reloadSnapshot(client, userId),
    client.from("careers").select("*").eq("user_id", userId).order("sort_order"),
    client.from("user_skills").select("*").eq("user_id", userId),
    client.from("salary_history").select("*").eq("user_id", userId).order("year"),
  ]);
  return combineLoadedData(userId, core, {careers, skills, salary});
}

export function normalizeLoadedUserData(userId: string, results: CoreResults & ListResults): LoadUserDataResult {
  return combineLoadedData(userId, normalizeSnapshot(userId, results), results);
}

function combineLoadedData(userId: string, core: LoadUserDataResult<Snapshot>, results: ListResults): LoadUserDataResult {
  if (!core.ok) return core;
  const lists = normalizeLists(userId, results);
  if (!lists.ok) return lists;
  const { profile, assumptions, plan } = structuredClone(core.data);
  return { ok: true, data: { ...lists.data, profile: profile ?? { ...EMPTY_PROFILE },
    assumptions, plan, snapshot: core.data } };
}

export function normalizeLists(userId: string, { careers, skills, salary }: ListResults): LoadUserDataResult<Lists> {
  for (const result of [careers, skills, salary]) {
    if (result.error) return { ok: false, message: result.error.message };
    if (!Array.isArray(result.data)) return malformed;
    if (!result.data.every(row => isRow(row) && row.user_id === userId)) return wrongOwner;
  }
  const careerRows = careers.data, skillRows = skills.data, salaryRows = salary.data;
  return {
    ok: true,
    data: {
      careers: (careerRows as Row[]).map((row) => ({
        id: stringOrNull(row.id) ?? undefined,
        company_name: stringOrNull(row.company_name),
        employment_type: row.employment_type==="employee" || row.employment_type==="contractor" ||
          row.employment_type==="executive" ? row.employment_type : null,
        title: stringOrNull(row.title),
        start_ym: stringOrNull(row.start_ym),
        end_ym: stringOrNull(row.end_ym),
        summary: stringOrNull(row.summary),
        achievements: Array.isArray(row.achievements)
          ? row.achievements.filter((x): x is string => typeof x === "string") : [],
        sort_order: numberOrNull(row.sort_order) ?? 0,
      })),
      skills: (skillRows as Row[]).map((row) => ({
        id: stringOrNull(row.id) ?? undefined,
        category_code: stringOrNull(row.category_code) ?? "",
        level: numberOrNull(row.level),
        note: stringOrNull(row.note),
        source: stringOrNull(row.source) ?? "manual",
      })),
      salary: (salaryRows as Row[]).map((row) => ({
        id: stringOrNull(row.id) ?? undefined,
        year: numberOrNull(row.year) ?? 0,
        gross_yen: numberOrNull(row.gross_yen),
        social_insurance_yen: numberOrNull(row.social_insurance_yen),
        tax_yen: numberOrNull(row.tax_yen),
        take_home_yen: numberOrNull(row.take_home_yen),
        source: stringOrNull(row.source) ?? "manual",
      })),
    },
  };
}

export interface SerialSaveFailure {
  conflict: boolean;
  message: string;
}
export type SerialSaveResult = { ok: true } | ({ ok: false } & SerialSaveFailure);

/**
 * 保存を1本ずつ実行する。実行中に来た変更は最新の1件へまとめ、
 * 古い全体JSONを新しい変更の後に送らない。
 * 失敗したら、実行中に来た最新変更があればそれを、なければ失敗した内容を未保存として残す。
 * 利用者／世代ごとに別インスタンスを使うこと。
 */
export class LatestSerialSaver<T> {
  private pending: T | null = null;
  private failed: T | null = null;
  private running: Promise<void> | null = null;

  constructor(
    private readonly save: (value: T) => Promise<SerialSaveResult>,
    private readonly onSuccess: (value: T, hasPending: boolean) => void,
    private readonly onFailure: (value: T, failure: SerialSaveFailure) => void,
  ) {}

  enqueue(value: T): Promise<void> {
    this.pending = value;
    this.failed = null;
    if (!this.running) {
      this.running = this.drain().finally(() => { this.running = null; });
    }
    return this.running;
  }

  retry(): Promise<void> | null {
    return this.failed === null ? null : this.enqueue(this.failed);
  }

  get hasUnsaved(): boolean {
    return this.pending !== null || this.failed !== null || this.running !== null;
  }

  private async drain(): Promise<void> {
    while (this.pending !== null) {
      const value = this.pending;
      this.pending = null;
      let result: SerialSaveResult;
      try {
        result = await this.save(value);
      } catch (e) {
        result = {
          ok: false, conflict: false,
          message: e instanceof Error ? e.message : "保存できませんでした。",
        };
      }
      if (!result.ok) {
        const latest = this.pending ?? value;
        this.pending = null;
        this.failed = latest;
        this.onFailure(latest, result);
        return;
      }
      this.onSuccess(value, this.pending !== null);
    }
  }
}
