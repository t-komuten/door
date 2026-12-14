import type { Assumptions, Career, Profile, SalaryYear, UserSkill } from "./types";

// 認証・読込・計画保存の安全側の共通部品。
// ここでは Supabase を呼ばない。応答の判定と直列化だけを持ち、モックで検証できる形にする。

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
  profile: Profile;
  careers: Career[];
  skills: UserSkill[];
  salary: SalaryYear[];
  assumptions: Assumptions;
  plan: { id: string; version: number } | null;
}

export type LoadUserDataResult =
  | { ok: true; data: LoadedUserData }
  | { ok: false; message: string };

const isRow = (v: unknown): v is Row =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const stringOrNull = (v: unknown): string | null => (typeof v === "string" ? v : null);
const numberOrNull = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

function rowBelongsTo(row: Row, userId: string): boolean {
  // クエリでも user_id で絞るが、返ってきた行が別利用者のものなら成功扱いしない。
  return row.user_id === userId;
}

/**
 * 5クエリすべてが成功し、形も確認できた場合だけ利用者データを返す。
 * プロフィール／計画の「行なし」(null) は明示的な空として扱う。
 * エラー、配列であるべき応答の null、別利用者の行、版番号のない計画は失敗にする。
 */
export function normalizeLoadedUserData(
  userId: string,
  results: {
    profile: QueryResult<unknown>;
    careers: QueryResult<unknown>;
    skills: QueryResult<unknown>;
    salary: QueryResult<unknown>;
    plan: QueryResult<unknown>;
  },
): LoadUserDataResult {
  for (const result of Object.values(results)) {
    if (result.error) return { ok: false, message: result.error.message };
  }
  const { profile: p, careers: c, skills: s, salary: sal, plan: pl } = results;
  if ((p.data !== null && !isRow(p.data)) || !Array.isArray(c.data) || !Array.isArray(s.data)
    || !Array.isArray(sal.data) || (pl.data !== null && !isRow(pl.data))) {
    return { ok: false, message: "保存内容の形を確認できませんでした。" };
  }
  const profileRow = p.data as Row | null;
  const careerRows = c.data as unknown[];
  const skillRows = s.data as unknown[];
  const salaryRows = sal.data as unknown[];
  const planRow = pl.data as Row | null;
  const rows = [profileRow, planRow, ...careerRows, ...skillRows, ...salaryRows];
  if (rows.some((row) => row !== null && (!isRow(row) || !rowBelongsTo(row, userId)))) {
    return { ok: false, message: "保存内容の所有者を確認できませんでした。" };
  }

  let plan: LoadedUserData["plan"] = null;
  let assumptions: Assumptions = {};
  if (planRow) {
    if (typeof planRow.id !== "string" || planRow.id === ""
      || typeof planRow.version !== "number" || !Number.isSafeInteger(planRow.version)
      || planRow.version < 1
      || (planRow.assumptions !== null && !isRow(planRow.assumptions))) {
      return { ok: false, message: "計画の保存版を確認できませんでした。" };
    }
    plan = { id: planRow.id, version: planRow.version };
    assumptions = (planRow.assumptions ?? {}) as Assumptions;
  }

  return {
    ok: true,
    data: {
      profile: profileRow ? {
        age: numberOrNull(profileRow.age),
        family_type: stringOrNull(profileRow.family_type),
        region: stringOrNull(profileRow.region),
        current_job_title: stringOrNull(profileRow.current_job_title),
        current_income_yen: numberOrNull(profileRow.current_income_yen),
        current_assets_yen: numberOrNull(profileRow.current_assets_yen),
        monthly_saving_yen: numberOrNull(profileRow.monthly_saving_yen),
      } : { ...EMPTY_PROFILE },
      careers: (careerRows as Row[]).map((row) => ({
        id: stringOrNull(row.id) ?? undefined,
        company_name: stringOrNull(row.company_name),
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
      assumptions,
      plan,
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
