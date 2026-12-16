import { FIELD_KEYS, FIELD_STATES, FIELD_ORIGINS, CONFIDENCES, type FieldStateRow } from "./fieldStates";
import { readPlan } from "./readAdapter";
import type { Assumptions, Career, Profile, SalaryYear, UserSkill } from "./types";

// 認証・読込・計画保存の安全側の共通部品。
// ここでは Supabase を呼ばない。応答の判定と直列化だけを持ち、モックで検証できる形にする。

export const EMPTY_PROFILE: Profile = {
  age: null,
  family_type: null,
  region: null,
  current_job_title: null,
  current_income_yen: null,
  current_assets_yen: null,
  monthly_saving_yen: null,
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

export type LoadUserDataResult = { ok: true; data: LoadedUserData } | { ok: false; message: string };

const isRow = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);
const stringOrNull = (v: unknown): string | null => (typeof v === "string" ? v : null);
const numberOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function rowBelongsTo(row: Row, userId: string): boolean {
  // クエリでも user_id で絞るが、返ってきた行が別利用者のものなら成功扱いしない。
  return row.user_id === userId;
}

type Queries<K extends string> = Record<K, QueryResult<unknown>>;
type Core = Queries<"profile" | "plan" | "fieldStates">;
type Lists = Queries<"careers" | "skills" | "salary">;
type Result<T> = { ok: true; data: T } | { ok: false; message: string };
type Details = Pick<LoadedUserData, "careers" | "skills" | "salary">;
export type Snapshot = Pick<LoadedUserData, "assumptions" | "plan"> & {
  profile: Profile | null;
  profileVersion: number | null;
  fieldStates: FieldStateRow[];
  read: ReturnType<typeof readPlan>;
};
export const validVersion = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 1;
const nullableText = (v: unknown) => v === null || typeof v === "string";
function stateRow(v: unknown, id: string): v is FieldStateRow {
  const member = (values: readonly string[], x: unknown) => typeof x === "string" && values.includes(x);
  return (
    isRow(v) &&
    rowBelongsTo(v, id) &&
    member(FIELD_KEYS, v.field_key) &&
    member(FIELD_STATES, v.state) &&
    (v.origin === null || member(FIELD_ORIGINS, v.origin)) &&
    (v.confidence === null || member(CONFIDENCES, v.confidence)) &&
    Array.isArray(v.choice_codes) &&
    v.choice_codes.every((x) => typeof x === "string") &&
    nullableText(v.own_words) &&
    nullableText(v.approved_at) &&
    typeof v.updated_at === "string" &&
    validVersion(v.version)
  );
}
const invalid = { ok: false, message: "保存内容の形を確認できませんでした。" } as const;

export function normalizeSnapshot(
  userId: string,
  { profile, plan: plans, fieldStates }: Core,
): Result<Snapshot> {
  const error = profile.error || plans.error || fieldStates.error;
  if (error) return { ok: false, message: error.message };
  const profileRow = profile.data,
    planRow = plans.data,
    rows = fieldStates.data;
  if (
    profileRow !== null &&
    (!isRow(profileRow) || !rowBelongsTo(profileRow, userId) || !validVersion(profileRow.version))
  )
    return invalid;
  if (planRow !== null && (!isRow(planRow) || !rowBelongsTo(planRow, userId))) return invalid;
  if (
    !Array.isArray(rows) ||
    !rows.every((x): x is FieldStateRow => stateRow(x, userId)) ||
    new Set(rows.map((x) => x.field_key)).size !== rows.length
  )
    return invalid;
  let plan: LoadedUserData["plan"] = null;
  let assumptions: Assumptions = {};
  if (planRow) {
    if (
      typeof planRow.id !== "string" ||
      planRow.id === "" ||
      typeof planRow.version !== "number" ||
      !Number.isSafeInteger(planRow.version) ||
      planRow.version < 1 ||
      (planRow.assumptions !== null && !isRow(planRow.assumptions))
    ) {
      return { ok: false, message: "計画の保存版を確認できませんでした。" };
    }
    plan = { id: planRow.id, version: planRow.version };
    assumptions = (planRow.assumptions ?? {}) as Assumptions;
  }

  const core = structuredClone({
    profile: profileRow
      ? {
          age: numberOrNull(profileRow.age),
          family_type: stringOrNull(profileRow.family_type),
          region: stringOrNull(profileRow.region),
          current_job_title: stringOrNull(profileRow.current_job_title),
          current_income_yen: numberOrNull(profileRow.current_income_yen),
          current_assets_yen: numberOrNull(profileRow.current_assets_yen),
          monthly_saving_yen: numberOrNull(profileRow.monthly_saving_yen),
        }
      : null,
    assumptions,
    plan,
    fieldStates: rows,
    profileVersion: validVersion(profileRow?.version) ? profileRow.version : null,
  });
  return { ok: true, data: { ...core, read: readPlan(core) } };
}

// 4Dでは旧保存後の古い版を使わず、初回編集の前にも必ず3点を読み直す。
export async function reloadSnapshot(
  id: string,
  query: (table: "profiles" | "plans" | "field_states", userId: string) => PromiseLike<QueryResult<unknown>>,
) {
  const [profile, plan, fieldStates] = await Promise.all([
    query("profiles", id),
    query("plans", id),
    query("field_states", id),
  ]);
  const result = normalizeSnapshot(id, { profile, plan, fieldStates });
  if (!result.ok) throw new Error(result.message);
  return result.data;
}

export function normalizeLists(userId: string, { careers, skills, salary }: Lists): Result<Details> {
  const error = careers.error || skills.error || salary.error;
  if (error) return { ok: false, message: error.message };
  const careerRows = careers.data,
    skillRows = skills.data,
    salaryRows = salary.data;
  if (
    !Array.isArray(careerRows) ||
    !Array.isArray(skillRows) ||
    !Array.isArray(salaryRows) ||
    [...careerRows, ...skillRows, ...salaryRows].some((x) => !isRow(x) || !rowBelongsTo(x, userId))
  )
    return invalid;
  return {
    ok: true,
    data: {
      careers: (careerRows as Row[]).map((row) => ({
        id: stringOrNull(row.id) ?? undefined,
        company_name: stringOrNull(row.company_name),
        title: stringOrNull(row.title),
        start_ym: stringOrNull(row.start_ym),
        end_ym: stringOrNull(row.end_ym),
        summary: stringOrNull(row.summary),
        achievements: Array.isArray(row.achievements)
          ? row.achievements.filter((x): x is string => typeof x === "string")
          : [],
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
export function normalizeLoadedUserData(id: string, results: Core & Lists): LoadUserDataResult {
  const core = normalizeSnapshot(id, results);
  if (!core.ok) return core;
  const lists = normalizeLists(id, results);
  if (!lists.ok) return lists;
  const snapshot = core.data;
  return {
    ok: true,
    data: {
      ...lists.data,
      snapshot,
      profile: { ...(snapshot.profile ?? EMPTY_PROFILE) },
      assumptions: structuredClone(snapshot.assumptions),
      plan: structuredClone(snapshot.plan),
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
      this.running = this.drain().finally(() => {
        this.running = null;
      });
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
          ok: false,
          conflict: false,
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
