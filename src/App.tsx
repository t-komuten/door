import { NETWORK_ERROR, SESSION_EXPIRED, publicMessage, sessionGuard } from "./lib/submission";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import DocImport from "./components/DocImport";
import DataHandling from "./components/DataHandling";
import type { ImportPayload, ImportResult } from "./lib/draftImport";
import Onboarding from "./components/Onboarding";
import ExportDocs from "./components/ExportDocs";
import { coach } from "./lib/api";
import {
  assetSeries, isWishBudgetExcluded, isWishWanted, lifePlan, projectAssets,
  projectAssetsBreakdown, withWishChoice,
} from "./lib/calc";
import { buildCoachMaterials } from "./lib/coachMaterials";
import NumberField from "./components/NumberField";
import { unknownAmounts } from "./lib/coachCheck";
import { APP_NAME, TABS, type TabId } from "./lib/config";
import Logo from "./components/Logo";
import { AssetChart, ColumnChart, CompareBars, CountUp, Fold, GapChart, Legend, StackedBar } from "./components/ui";
import {
  NUMBER_SPECS, WISH_BUDGET_SPECS, manYen, percentLabel, type NumberInputSpec,
} from "./lib/format";
import { supabase } from "./lib/supabase";
import {
  SKILL_LABELS, WISH_KEYS, WISH_LABELS, type Assumptions, type Career, type CoachResult,
  type Profile, type SalaryYear, type UserSkill, type WishKey,
} from "./lib/types";
import {
  EMPTY_PROFILE, LatestSerialSaver, normalizeLoadedUserData, type SerialSaveResult,
} from "./lib/userData";

// 本番: メールリンク認証 + Supabase保存 + 書類AI読み取り + 書類出力 + AI壁打ち。
// 数字はルール計算（calc.ts）、言葉だけAI。金額アップの提案はしない（2026-12-13決定）。
type DataState = "idle" | "loading" | "ready" | "error";
type PlanSaveState =
  | { kind: "idle" | "saving" }
  | { kind: "error" | "conflict"; message: string };
interface PlanSaveJob {
  userId: string; generation: number; assumptions: Assumptions;
  /** ルール逆算の必要な年収（本人の年収目標ではない）。保存内容と一緒に固定する */
  requiredIncomeYen: number | null;
}
const YEARS = [1, 3, 5, 10];
// 生涯額はプロトタイプどおり億表記（例: 5.63億円）
const okuYen = (v: number) => v >= 1e8
  ? `${(Math.round((v / 1e8) * 100) / 100).toLocaleString("ja-JP")}億円`
  : manYen(v);

// Lucide系の線アイコン（依存を増やさずインラインSVGで）
function TabIcon({ id }: { id: TabId }) {
  const paths: Record<TabId, ReactNode> = {
    summary: (<><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 4a3 3 0 0 1 6 0" /><path d="m9 14 2 2 4-4" /></>),
    future: (<><path d="m3 17 6-6 4 4 8-8" /><path d="M15 7h6v6" /></>),
    me: (<><path d="M12 21s-7-5.5-7-11a7 7 0 0 1 14 0c0 5.5-7 11-7 11Z" /><circle cx="12" cy="10" r="2.6" /></>),
    actions: (<><path d="m3 6 1.5 1.5L7 5" /><path d="M11 6h10" /><path d="m3 12 1.5 1.5L7 11" /><path d="M11 12h10" /><path d="m3 18 1.5 1.5L7 17" /><path d="M11 18h10" /></>),
    money: (<><path d="M3 7a2 2 0 0 1 2-2h13a1 1 0 0 1 1 1v2" /><path d="M3 7v10a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1H5a2 2 0 0 1-2-2Z" /><circle cx="16.5" cy="14" r="1" fill="currentColor" /></>),
  };
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {paths[id]}
    </svg>
  );
}


// 10年後の目標から1/3/5年を等比逆算する。保存時の補完と、入力前のプレビューで共通。
function backcastValues(target: number | null | undefined,
  current: number | null | undefined): Record<number, number> | null {
  if (target == null || target <= 0) return null;
  const from = current != null && current > 0 ? current : target / 2;
  return Object.fromEntries([1, 3, 5].map((y) =>
    [y, Math.round(from * Math.pow(target / from, y / 10))]));
}

// 10年後の目標から1/3/5年を等比逆算で補完。手で直した目安は上書きしない。
function backcast(a: Assumptions, profile?: Profile): Assumptions {
  const milestones = { ...a.milestones };
  const fill = (target: number | undefined, current: number | null | undefined,
    key: "incomeYen" | "assetsYen", manualKey: "income" | "assets") => {
    const values = backcastValues(target, current);
    if (!values) return;
    for (const y of [1, 3, 5]) {
      if (a.milestonesManual?.[String(y)]?.[manualKey]) continue;
      milestones[String(y)] = { ...milestones[String(y)], [key]: values[y] };
    }
  };
  fill(a.targetIncomeYen, profile?.current_income_yen, "incomeYen", "income");
  fill(a.targetAssetsYen, profile?.current_assets_yen, "assetsYen", "assets");
  return { ...a, milestones };
}


// 「試す」: 本人が数字を触って反応を見る場所。提案ではなく探索。
function TryNumbers({ profile, rate }: { profile: Profile; rate: number }) {
  const [saving, setSaving] = useState(profile.monthly_saving_yen ?? 0);
  const [r, setR] = useState(Math.round(rate * 100));
  const projected = projectAssets({
    currentIncomeYen: profile.current_income_yen ?? 0,
    currentAssetsYen: profile.current_assets_yen ?? 0,
    monthlySavingYen: saving, targetAssetsYen: 0, years: 10, annualReturnRate: r / 100,
  });
  return (
    <>
      <label>毎月の積立（試し）: {manYen(saving)}</label>
      <input type="range" min={0} max={1000000} step={10000} value={saving}
        onChange={(e) => setSaving(Number(e.target.value))} aria-label="毎月の積立（試し）" />
      <label>想定利回り（試し）: 年{r}%</label>
      <input type="range" min={0} max={10} step={1} value={r}
        onChange={(e) => setR(Number(e.target.value))} aria-label="想定利回り（試し）" />
      <p className="lead">この条件だと、10年後の資産は <strong>{manYen(projected)}</strong> の見込みです。</p>
      <p className="save-hint">ここで触った数字は保存されません。</p>
    </>
  );
}

// 「これから」が空（10年後の年収・資産が未設定）のときの入力スタイル。
// 10年後だけを選ぶ形で聞き、1/3/5年は逆算プレビューを見せてから保存する。
// 本人は入力者ではなく承認者。書くところは後回し（2026-12-13）。
const FUTURE_INCOME_CHOICES: [string, number][] = [
  ["〜600万円", 5_000_000], ["600〜800万円", 7_000_000], ["800〜1,000万円", 9_000_000],
  ["1,000〜1,500万円", 12_000_000], ["1,500〜2,000万円", 18_000_000],
  ["2,000〜3,000万円", 25_000_000], ["3,000万円〜", 35_000_000],
];
const FUTURE_ASSET_CHOICES: [string, number][] = [
  ["〜500万円", 3_000_000], ["500〜1,000万円", 7_500_000],
  ["1,000〜3,000万円", 20_000_000], ["3,000〜5,000万円", 40_000_000],
  ["5,000万円〜1億円", 75_000_000], ["1億円〜", 120_000_000],
];

function FutureEmptyInput({ profile, onConfirm, onLater }: {
  profile: Profile;
  onConfirm: (incomeYen: number | null, assetsYen: number | null) => void;
  onLater: () => void;
}) {
  const [step, setStep] = useState(1); // 1=年収 2=資産 3=逆算プレビュー
  const [income, setIncome] = useState<number | null>(null);
  const [assets, setAssets] = useState<number | null>(null);
  const incomePath = backcastValues(income, profile.current_income_yen);
  const assetPath = backcastValues(assets, profile.current_assets_yen);

  const question = (title: string, lead: string, choices: [string, number][],
    selected: number | null, onPick: (v: number | null) => void) => (
    <>
      <h2>{title}</h2>
      <p className="lead">{lead}</p>
      <div className="choice-list">
        {choices.map(([label, value]) => (
          <button key={label} className="choice" aria-pressed={selected === value}
            onClick={() => onPick(value)}>{label}</button>
        ))}
        <button className="choice muted" aria-pressed={selected === null}
          onClick={() => onPick(null)}>決めていない</button>
      </div>
    </>
  );

  return (
    <section className="future-input">
      <p className="lead">
        10年後だけ選んでください。1年・3年・5年後は逆算で自動で埋まります。
        書くところは後回しで大丈夫です。
      </p>
      <p className="save-hint">選んでいる間はまだ保存されません。「この10年後で決める」を押したときに保存します。</p>
      {step === 1 && question("10年後の年収は？",
        profile.current_income_yen != null
          ? `今はだいたい${manYen(profile.current_income_yen)}。10年後はどれくらいにしたいですか。`
          : "10年後はどれくらいにしたいですか。だいたいで大丈夫です。",
        FUTURE_INCOME_CHOICES, income, setIncome)}
      {step === 2 && question("10年後の資産は？",
        profile.current_assets_yen != null
          ? `今はだいたい${manYen(profile.current_assets_yen)}。10年後はどれくらいにしたいですか。`
          : "10年後はどれくらいにしたいですか。だいたいで大丈夫です。",
        FUTURE_ASSET_CHOICES, assets, setAssets)}
      {step === 3 && (
        <>
          <h2>逆算すると、こうなります</h2>
          {income == null && assets == null ? (
            <p className="lead">まだ決めていなくて大丈夫です。言葉や暮らしの要望から見ることもできます。</p>
          ) : (
            <>
              {[1, 3, 5, 10].map((y) => (
                <div key={y} className="row">
                  <strong>{y}年後</strong>
                  {income != null && `　年収 ${manYen(y === 10 ? income : incomePath?.[y])}`}
                  {assets != null && `　資産 ${manYen(y === 10 ? assets : assetPath?.[y])}`}
                </div>
              ))}
              <p className="lead">途中の目安は、あとから数字で直せます。</p>
            </>
          )}
        </>
      )}
      <div className="future-nav">
        {step > 1 && (
          <button className="onboarding-back" onClick={() => setStep(step - 1)}>← 戻る</button>
        )}
        {step < 3 ? (
          <button className="primary future-next" onClick={() => setStep(step + 1)}>
            次へ（{step === 1 ? "10年後の資産" : "逆算を見る"}）
          </button>
        ) : income == null && assets == null ? (
          <button className="primary future-next" onClick={onLater}>あとで決める</button>
        ) : (
          <button className="primary future-next" onClick={() => onConfirm(income, assets)}>
            この10年後で決める
          </button>
        )}
      </div>
      {step < 3 && (
        <button className="future-later" onClick={onLater}>
          あとで決める（言葉や暮らしの要望から見る）
        </button>
      )}
    </section>
  );
}

export default function App() {
  const [tab, setTab] = useState<TabId>("summary");
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [email, setEmail] = useState("");
  const [profile, setProfile] = useState<Profile>(EMPTY_PROFILE);
  const [careers, setCareers] = useState<Career[]>([]);
  const [skills, setSkills] = useState<UserSkill[]>([]);
  const [salary, setSalary] = useState<SalaryYear[]>([]);
  const [confirmedExport, setConfirmedExport] = useState<Assumptions["exportProfile"]>();
  const [assump, setAssump] = useState<Assumptions>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const [coachResult, setCoachResult] = useState<CoachResult | null>(null);
  const [coachBusy, setCoachBusy] = useState(false);
  const [dataState, setDataState] = useState<DataState>("idle");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [planSaveState, setPlanSaveState] = useState<PlanSaveState>({ kind: "idle" });
  const [showOnboarding, setShowOnboarding] = useState(false);
  // 「これから」が空でも、あとで決めるを選んだらこのセッションは従来表示
  const [futureShowFull, setFutureShowFull] = useState(false);
  const [onbStep, setOnbStep] = useState(1);
  const [savedProfile, setSavedProfile] = useState<Profile>(EMPTY_PROFILE);

  // 状態の所有者と世代。利用者切替・読み込み直しより前に始まった非同期応答は捨てる。
  const ownerIdRef = useRef<string | null>(null);
  const generationRef = useRef(0);
  const dataReadyRef = useRef(false);
  const planMetaRef = useRef<{ id: string; version: number } | null>(null);
  const planSaverRef = useRef<LatestSerialSaver<PlanSaveJob> | null>(null);
  const authEventSeenRef = useRef(false);
  // 計画保存の逆算に使う最新のプロフィール。入口完了時は state 反映前に
  // saveAssump が走るため、finishOnboarding が先にここを更新する。
  const profileRef = useRef(profile);
  useEffect(() => { profileRef.current = profile; });
  // プロフィール保存の完了後に計画を保存し直すとき、保存中に編集された
  // 新しい計画を、閉包に残った古い assump で上書きしないための最新値。
  const assumpRef = useRef(assump);
  useEffect(() => { assumpRef.current = assump; });

  const isCurrent = (userId: string, generation: number) =>
    ownerIdRef.current === userId && generationRef.current === generation;

  function guard(userId: string, generation: number) {
    return sessionGuard(userId, async () => {
      const { data, error } = await supabase!.auth.getSession();
      // 更新失敗で SIGNED_OUT が取得結果より先に届いた場合も通知する。
      if (!data.session && ownerIdRef.current === null && generationRef.current === generation + 1) {
        setMsg({ text: SESSION_EXPIRED, error: true });
      }
      if (error && error.name !== "AuthSessionMissingError") throw error;
      return data.session?.user.id ?? null;
    }, () => isCurrent(userId, generation), () => {
      applySession(null);
      setMsg({ text: SESSION_EXPIRED, error: true });
    });
  }

  async function saveRequest<T>(userId: string, generation: number, send: (client: NonNullable<typeof supabase>) => PromiseLike<T>) {
    try { return await guard(userId, generation)(() => send(supabase!)); }
    catch { return { data: null, error: { message: NETWORK_ERROR } }; }
  }

  function createPlanSaver() {
    return new LatestSerialSaver<PlanSaveJob>(
      async (job): Promise<SerialSaveResult> => {
        if (!supabase || !isCurrent(job.userId, job.generation) || !dataReadyRef.current) {
          return { ok: true }; // 旧世代の仕事は送らずに捨てる
        }
        const expected = planMetaRef.current;
        const { data, error } = await saveRequest(job.userId, job.generation, (supabase) => supabase.rpc("save_own_plan", {
          p_user_id: job.userId,
          p_expected_version: expected?.version ?? null,
          p_target_years: 10,
          p_target_assets_yen: job.assumptions.targetAssetsYen ?? null,
          // H-06: 必要な年収（ルール逆算）と本人の年収目標を別の列へ。
          // 目標の正本は assumptions.targetIncomeYen で、列はその写し（RPC が一致を守る）。
          p_required_income_yen: job.requiredIncomeYen,
          p_target_income_yen: job.assumptions.targetIncomeYen ?? null,
          p_assumptions: job.assumptions,
        }));
        if (!isCurrent(job.userId, job.generation)) return { ok: true };
        if (error) return { ok: false, conflict: false, message: publicMessage(error.message, "保存できませんでした。") };
        const rows = Array.isArray(data) ? data : null;
        if (!rows) {
          return { ok: false, conflict: false, message: "保存結果を確認できませんでした。" };
        }
        if (rows.length === 0) {
          return {
            ok: false, conflict: true,
            message: "別の画面で先に保存されています。",
          };
        }
        const row = rows[0] as { plan_id?: unknown; plan_version?: unknown };
        if (rows.length !== 1 || typeof row.plan_id !== "string"
          || typeof row.plan_version !== "number" || !Number.isSafeInteger(row.plan_version)) {
          return { ok: false, conflict: false, message: "保存結果を確認できませんでした。" };
        }
        planMetaRef.current = { id: row.plan_id, version: row.plan_version };
        return { ok: true };
      },
      (job, hasPending) => {
        if (!isCurrent(job.userId, job.generation)) return;
        setConfirmedExport(job.assumptions.exportProfile);
        if (hasPending) setPlanSaveState({ kind: "saving" });
        else { setPlanSaveState({ kind: "idle" }); setMsg({ text: "保存しました。" }); }
      },
      (job, failure) => {
        if (!isCurrent(job.userId, job.generation)) return;
        setPlanSaveState({
          kind: failure.conflict ? "conflict" : "error", message: failure.message,
        });
        // 未保存バナーはページ上部にあるため、下の方を編集していても
        // 失敗に気づけるよう固定トーストにも出す。
        setMsg({
          text: failure.conflict
            ? "別の画面で先に保存されたため、この画面の変更は未保存です。ページ上部を確認してください。"
            : `計画を保存できませんでした: ${failure.message} ページ上部からもう一度保存できます。`,
          error: true,
        });
      },
    );
  }

  function resetUserState() {
    dataReadyRef.current = false;
    profileRef.current = { ...EMPTY_PROFILE };
    assumpRef.current = {};
    planMetaRef.current = null;
    planSaverRef.current = createPlanSaver();
    setTab("summary");
    setEmail("");
    setProfile({ ...EMPTY_PROFILE });
    setSavedProfile({ ...EMPTY_PROFILE });
    setCareers([]);
    setSkills([]);
    setSalary([]);
    setAssump({});
    setConfirmedExport(undefined);
    setBusy(false);
    setMsg(null);
    setCoachResult(null);
    setCoachBusy(false);
    setLoadError(null);
    setPlanSaveState({ kind: "idle" });
    setShowOnboarding(false);
    setFutureShowFull(false);
    setOnbStep(1);
  }

  async function loadUser(userId: string, generation: number) {
    if (!supabase) return;
    setDataState("loading");
    setLoadError(null);
    let result;
    try {
      const [profile, careers, skills, salary, plan] = await Promise.all([
        supabase.from("profiles").select("*").eq("user_id", userId).maybeSingle(),
        supabase.from("careers").select("*").eq("user_id", userId).order("sort_order"),
        supabase.from("user_skills").select("*").eq("user_id", userId),
        supabase.from("salary_history").select("*").eq("user_id", userId).order("year"),
        // 1利用者1計画（unique）。「最新行」を選んで重複を覆い隠さない。
        supabase.from("plans").select("*").eq("user_id", userId).maybeSingle(),
      ]);
      result = normalizeLoadedUserData(userId, { profile, careers, skills, salary, plan });
    } catch (e) {
      result = { ok: false as const, message: e instanceof Error ? e.message : "通信で止まりました。" };
    }
    if (!isCurrent(userId, generation)) return;
    if (!result.ok) {
      dataReadyRef.current = false;
      setLoadError(result.message);
      setDataState("error");
      return;
    }
    const loaded = result.data;
    setProfile(loaded.profile);
    setSavedProfile(loaded.profile);
    setCareers(loaded.careers);
    setSkills(loaded.skills);
    setSalary(loaded.salary);
    setAssump(loaded.assumptions);
    setConfirmedExport(loaded.assumptions.exportProfile);
    planMetaRef.current = loaded.plan;
    setTab("summary");
    // 空の初回だけ入口。入力済みの再訪は「まとめ」から（2026-12-14決定）。
    const empty = loaded.profile.age == null && !loaded.profile.current_job_title
      && loaded.profile.current_income_yen == null && loaded.profile.current_assets_yen == null
      && loaded.profile.monthly_saving_yen == null;
    setOnbStep(1);
    setShowOnboarding(empty && !loaded.assumptions.onboarded);
    dataReadyRef.current = true;
    setDataState("ready");
  }

  function beginLoad(userId: string) {
    const generation = ++generationRef.current;
    ownerIdRef.current = userId;
    resetUserState();
    void loadUser(userId, generation);
  }

  function applySession(next: Session | null) {
    const nextId = next?.user.id ?? null;
    if (nextId === ownerIdRef.current) {
      // トークン更新など、同じ利用者のイベントでは再読込も初期化もしない。
      setSession(next);
      return;
    }
    generationRef.current += 1;
    ownerIdRef.current = nextId;
    resetUserState();
    setSession(next);
    setAuthError(null);
    if (nextId) void loadUser(nextId, generationRef.current);
    else setDataState("idle");
  }

  async function initAuth(force = false) {
    if (!supabase) { setReady(true); return; }
    try {
      const { data, error } = await supabase.auth.getSession();
      // 購読側の新しいイベントを、遅れて返った初期取得で巻き戻さない。
      if (force || !authEventSeenRef.current) {
        if (error) setAuthError(error.message);
        else applySession(data.session);
      }
    } catch (e) {
      if (force || !authEventSeenRef.current) {
        setAuthError(e instanceof Error ? e.message : "ログイン状態を確認できませんでした。");
      }
    } finally { setReady(true); }
  }

  useEffect(() => {
    if (!supabase) { setReady(true); return; }
    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      authEventSeenRef.current = true;
      applySession(next);
      setReady(true);
    });
    void initAuth();
    return () => data.subscription.unsubscribe();
    // 認証購読は1回だけ。中の関数は ref と安定した setter だけを使う。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function signOut() {
    if (!supabase) return;
    const { error } = await supabase.auth.signOut();
    if (error) { setMsg({ text: `ログアウトできませんでした: ${error.message}`, error: true }); return; }
    applySession(null);
  }

  // 取り込み・削除後の明細だけを読み直す。プロフィール／計画の未保存編集を全再読込で消さない。
  async function reloadLists(userId: string, generation: number): Promise<boolean> {
    if (!supabase) return false;
    try {
      const [careers, skills, salary] = await Promise.all([
        supabase.from("careers").select("*").eq("user_id", userId).order("sort_order"),
        supabase.from("user_skills").select("*").eq("user_id", userId),
        supabase.from("salary_history").select("*").eq("user_id", userId).order("year"),
      ]);
      if (!isCurrent(userId, generation)) return false;
      const checked = normalizeLoadedUserData(userId, {
        profile: { data: null, error: null }, careers, skills, salary,
        plan: { data: null, error: null },
      });
      if (!checked.ok) {
        setMsg({ text: `保存後の内容を読み直せませんでした: ${checked.message}`, error: true });
        return false;
      }
      setCareers(checked.data.careers);
      setSkills(checked.data.skills);
      setSalary(checked.data.salary);
      return true;
    } catch (e) {
      if (isCurrent(userId, generation)) {
        setMsg({
          text: `保存後の内容を読み直せませんでした: ${e instanceof Error ? e.message : "通信で止まりました。"}`,
          error: true,
        });
      }
      return false;
    }
  }

  const say = (text: string, error = false) => setMsg({ text, error });

  async function sendLink() {
    if (!supabase || !email.trim()) return;
    setBusy(true); setMsg(null);
    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: { emailRedirectTo: window.location.href.split("#")[0] },
    });
    setBusy(false);
    say(error ? `送れませんでした: ${error.message}`
      : "ログイン用のリンクをメールに送りました。リンクを開くと戻ってきます。", !!error);
  }

  async function saveProfile(next: Profile = profile): Promise<boolean> {
    if (!supabase || !session || !dataReadyRef.current) return false;
    const userId = session.user.id;
    const generation = generationRef.current;
    if (!isCurrent(userId, generation)) return false;
    setBusy(true);
    const { data, error } = await saveRequest(userId, generation, (supabase) => supabase.from("profiles").upsert({
      user_id: userId, ...next, updated_at: new Date().toISOString(),
    }).select("user_id").single());
    if (!isCurrent(userId, generation)) return false;
    setBusy(false);
    if (error || data?.user_id !== userId) {
      say(`保存できませんでした: ${publicMessage(error?.message, "保存先を確認できませんでした。")}`, true);
      return false;
    }
    setSavedProfile(next);
    profileRef.current = next;
    say("保存しました。");
    // 年齢が変わると必要な年収の逆算も変わる。計画があれば同じ内容で保存し直し、
    // plans.required_income_yen を古い逆算のままにしない（表示は常にその場の逆算）。
    // 保存中に編集された計画を古い閉包で戻さないよう、最新値を使う。
    if (planMetaRef.current) void saveAssump(assumpRef.current);
    return true;
  }
  const profileDirty = JSON.stringify(profile) !== JSON.stringify(savedProfile);

  async function saveAssump(next: Assumptions) {
    if (!supabase || !session || !dataReadyRef.current) return;
    const userId = session.user.id;
    const generation = generationRef.current;
    if (!isCurrent(userId, generation)) return;
    assumpRef.current = next;
    setAssump(next);
    setPlanSaveState({ kind: "saving" });
    planSaverRef.current ??= createPlanSaver();
    await planSaverRef.current.enqueue({
      userId, generation, assumptions: next,
      requiredIncomeYen: lifePlan({
        age: profileRef.current.age, monthlyLivingYen: next.monthlyLivingYen,
        pensionMonthlyYen: next.pensionMonthlyYen, spouseIncomeYen: next.spouseIncomeYen,
        wishes: next.wantDetails,
      }).requiredIncomeYen,
    });
  }

  async function retryPlanSave() {
    if (!dataReadyRef.current) return;
    const retry = planSaverRef.current?.retry();
    if (!retry) { setPlanSaveState({ kind: "idle" }); return; }
    setPlanSaveState({ kind: "saving" });
    await retry;
  }

  // AI下書きの承認。検証済み payload を DB関数 import_ai_draft へ1回で渡し、
  // 経歴・スキル・給与・プロフィールを1トランザクションで入れる（H-07）。
  // 失敗は戻り値で返し、画面の下書きは消さない。
  async function approveDraft(payload: ImportPayload): Promise<ImportResult> {
    if (!supabase || !session || !dataReadyRef.current)
      return { ok: false, message: "保存できる状態ではありません。下書きは残っています。" };
    const uid = session.user.id;
    const generation = generationRef.current;
    if (!isCurrent(uid, generation))
      return { ok: false, message: "利用者が切り替わったため、取り込みを止めました。" };
    setBusy(true);
    try {
      const { data, error } = await guard(uid, generation)(() => {
        if (!supabase) throw new Error(NETWORK_ERROR);
        return supabase.rpc("import_ai_draft", { p_user_id: uid, p_payload: payload });
      });
      if (!isCurrent(uid, generation))
        return { ok: false, message: "利用者が切り替わったため、結果を表示しません。" };
      if (error) {
        // DB関数の例外はトランザクション全体を戻す。一部だけ入ることはない。
        return { ok: false,
          message: `取り込めませんでした（何も保存されていません）: ${publicMessage(error.message, "保存できませんでした。")} 下書きは残っています。` };
      }
      if (!data || typeof data !== "object" || (data as { kind?: unknown }).kind !== payload.kind) {
        return { ok: false,
          message: "取り込み結果を確認できませんでした。画面を読み込み直して、入っているか確かめてから再試行してください。下書きは残っています。" };
      }
      // プロフィールは取り込んだ項目だけを反映し、未保存の他の編集を消さない。
      const patch: Partial<Profile> = {
        ...(payload.current_job_title != null
          ? { current_job_title: payload.current_job_title } : {}),
        ...(payload.profile_current_income_yen != null
          ? { current_income_yen: payload.profile_current_income_yen } : {}),
      };
      if (Object.keys(patch).length) {
        setProfile((p) => ({ ...p, ...patch }));
        setSavedProfile((p) => ({ ...p, ...patch }));
      }
      if (await reloadLists(uid, generation))
        say("取り込みました。経歴・スキル・収入の記録は、一覧から消せます。");
      return { ok: true };
    } catch {
      if (!isCurrent(uid, generation))
        return { ok: false, message: "利用者が切り替わったため、結果を表示しません。" };
      return { ok: false,
        message: "通信で止まり、保存されたか確認できませんでした。下書きは残っています。画面を読み込み直して、入っているか確かめてから再試行してください。" };
    } finally { if (isCurrent(uid, generation)) setBusy(false); }
  }

  async function deleteRow(table: string, id?: string) {
    if (!supabase || !session || !id || !dataReadyRef.current) return;
    if (!window.confirm("この記録を消しますか？戻せません。")) return;
    const userId = session.user.id;
    const generation = generationRef.current;
    // RLS に加えて所有者も条件に入れ、0行削除を成功表示にしない。
    const { data, error } = await saveRequest(userId, generation, (supabase) =>
      supabase.from(table).delete().eq("id", id).eq("user_id", userId).select("id"));
    if (!isCurrent(userId, generation)) return;
    if (error || data?.length !== 1) {
      say(`消せませんでした: ${error?.message ?? "対象を確認できませんでした。"}`, true);
    } else if (await reloadLists(userId, generation)) say("消しました。");
  }

  // ルール計算（数字はここでだけ作る）
  const calc = useMemo(() => {
    const input = {
      currentIncomeYen: profile.current_income_yen ?? 0,
      currentAssetsYen: profile.current_assets_yen ?? 0,
      monthlySavingYen: profile.monthly_saving_yen ?? 0,
      targetAssetsYen: assump.targetAssetsYen ?? null,
      years: 10,
      annualReturnRate: assump.annualReturnRate ?? 0.05,
    };
    const breakdown = projectAssetsBreakdown(
      { ...input, targetAssetsYen: input.targetAssetsYen ?? 0 });
    const projected = breakdown.totalYen;
    return {
      input, projected, breakdown,
      // 資産も積立も未入力なら、見込み0円との差を事実のように出さない。
      // 必要積立の計算関数は calc.ts に残すが、金額アップ提案に見えるため
      // 常時表示にもグラフの線にも使わない（2026-12-14原則）。
      assetGap: input.targetAssetsYen != null
        && (profile.current_assets_yen != null || profile.monthly_saving_yen != null)
        ? Math.max(0, input.targetAssetsYen - projected) : null,
      incomeGap: Math.max(0, (assump.targetIncomeYen ?? 0) - input.currentIncomeYen),
      timeline: YEARS.map((y) => ({
        years: y,
        assets: projectAssets({ ...input, targetAssetsYen: input.targetAssetsYen ?? 0, years: y }),
        milestone: assump.milestones?.[String(y)],
      })),
    };
  }, [profile, assump]);

  const plan = lifePlan({
    age: profile.age, monthlyLivingYen: assump.monthlyLivingYen,
    pensionMonthlyYen: assump.pensionMonthlyYen, spouseIncomeYen: assump.spouseIncomeYen, wishes: assump.wantDetails,
  });
  const decisions = assump.decisions ?? {};
  // 送信する数字・言葉と、まとめ／やることのチップは同じ一覧（M-02）。
  const coachMaterials = buildCoachMaterials({
    profile, assumptions: assump, requiredIncomeYen: plan.requiredIncomeYen,
    projectedAssets10yYen: calc.projected, assetGapYen: calc.assetGap,
  });
  const coachChips = (
    <div className="chips">
      {coachMaterials.numberChips.map((c) => (
        <span key={c.key} className="chip static">{c.label} {manYen(c.value)}</span>
      ))}
      {coachMaterials.wordChips.map((c) => (
        <span key={c.key} className="chip static">{c.label}</span>
      ))}
    </div>
  );

  async function runCoach() {
    if (!session || !dataReadyRef.current) return;
    const userId = session.user.id;
    const generation = generationRef.current;
    setCoachBusy(true); setMsg(null);
    try {
      const result = await coach(guard(userId, generation), coachMaterials.numbers, coachMaterials.words);
      if (!isCurrent(userId, generation)) return;
      const all = [result.mirror, ...result.questions, result.next_step_words, result.caution ?? ""].join("\n");
      if (unknownAmounts(all, Object.values(coachMaterials.numbers)).length > 0)
        say("AIの言葉に計算と違う金額が混ざっていたため、表示を止めました。もう一度試してください。", true);
      else setCoachResult(result);
    } catch (e) {
      if (isCurrent(userId, generation)) {
        say(e instanceof Error ? e.message : "壁打ちで止まりました。", true);
      }
    } finally { if (isCurrent(userId, generation)) setCoachBusy(false); }
  }

  const hasNumbers = profile.current_income_yen != null
    || profile.current_assets_yen != null || profile.monthly_saving_yen != null;
  const hasProjection = profile.current_assets_yen != null || profile.monthly_saving_yen != null;
  // 登録状況の件数判定だけに使う。プロトタイプにない事実の映し返しを「まとめ」へ発明しない。
  const factRows: [string, string][] = [
    ...(profile.age != null ? [["年齢", `${profile.age}歳`] as [string, string]] : []),
    ...(profile.current_job_title ? [["今の仕事・役割", profile.current_job_title] as [string, string]] : []),
    ...(profile.current_income_yen != null ? [["年収", manYen(profile.current_income_yen)] as [string, string]] : []),
    ...(profile.current_assets_yen != null ? [["今の資産", manYen(profile.current_assets_yen)] as [string, string]] : []),
    ...(profile.monthly_saving_yen != null ? [["毎月の積立", manYen(profile.monthly_saving_yen)] as [string, string]] : []),
  ];

  async function finishOnboarding(result: { profile: Profile; patch: Partial<Assumptions> }) {
    profileRef.current = result.profile;
    setProfile(result.profile);
    // プロフィールが保存できないまま onboarded=true の計画だけを残すと、
    // 再読込で答えの一部が消えた状態になる。失敗したら結果画面に残し、
    // 「まとめを見る」でもう一度試せるようにする（理由はトーストに出る）。
    if (!(await saveProfile(result.profile))) return;
    setShowOnboarding(false);
    setTab("summary");
    await saveAssump({ ...assumpRef.current, ...result.patch });
  }

  // スキル14チップの付け外し（いまの私）
  async function toggleSkill(code: string) {
    if (!supabase || !session || !dataReadyRef.current) return;
    const userId = session.user.id;
    const generation = generationRef.current;
    const existing = skills.find((sk) => sk.category_code === code);
    if (existing) { await deleteRow("user_skills", existing.id); return; }
    const { data, error } = await saveRequest(userId, generation, (supabase) => supabase.from("user_skills").insert({
      user_id: userId, category_code: code, note: null, source: "manual",
    }).select("id,user_id").single());
    if (!isCurrent(userId, generation)) return;
    if (error || data?.user_id !== userId) {
      say(`入れられませんでした: ${publicMessage(error?.message, "保存先を確認できませんでした。")}`, true);
    } else await reloadLists(userId, generation);
  }
  // 願い n/6 の付け外し（いまの私）
  function toggleWish(key: WishKey) {
    const label = WISH_LABELS[key];
    const cur = assump.wants ?? [];
    const has = cur.includes(label);
    saveAssump({
      ...assump,
      wants: has ? cur.filter((w) => w !== label) : [...cur, label],
      wantDetails: {
        ...assump.wantDetails,
        // 外すのは「決めていない」＋予算0円（H-05共通規則）
        [key]: withWishChoice(key, assump.wantDetails?.[key], has ? "決めていない" : "ある"),
      },
    });
  }

  const wd = assump.wantDetails ?? {};
  const core = [
    profile.age != null || !!profile.family_type || !!profile.region || !!profile.current_job_title,
    (assump.monthlyLivingYen ?? 0) > 0,
    !!wd.house?.choice,
    !!wd.car?.choice || !!wd.travel?.choice,
    !!wd.education?.choice,
    !!wd.oldage?.choice || !!wd.big?.choice,
  ];
  const detail = [
    !!profile.current_job_title, skills.length > 0, salary.length > 0,
    assump.targetIncomeYen != null, !!assump.scene,
    (assump.pensionMonthlyYen ?? 0) > 0 || (assump.spouseIncomeYen ?? 0) > 0,
    !!assump.milestones && Object.keys(assump.milestones).length > 0,
    !!(assump.story?.origin || assump.story?.now || assump.story?.next || assump.story?.tenYears),
  ];
  const precision = {
    label: !core.every(Boolean) ? "ざっくり"
      : detail.filter(Boolean).length >= 5 ? "精密" : "標準",
    filled: core.filter(Boolean).length, total: 6,
  };
  // H-06: 逆算の必要な年収と本人の目標は別の数字。表示の出所を実際の値に合わせる。
  const requiredIncome = plan.requiredIncomeYen;
  const targetIncome = assump.targetIncomeYen ?? null;
  // 年収グラフは逆算があれば逆算、なければ本人の目標。ラベルも実際の値に合わせる。
  const incomeChart = requiredIncome != null
    ? { value: requiredIncome, label: "必要な年収" }
    : targetIncome != null ? { value: targetIncome, label: "年収の目標" } : null;
  // これからの願い選択。予算規則と「大事にしたいこと」一覧を同じ規則でそろえる。
  const chooseWish = (key: WishKey, choice: string) => {
    const label = WISH_LABELS[key];
    const cur = assump.wants ?? [];
    saveAssump({
      ...assump,
      wants: isWishWanted(key, choice)
        ? (cur.includes(label) ? cur : [...cur, label])
        : cur.filter((w) => w !== label),
      wantDetails: {
        ...assump.wantDetails,
        [key]: withWishChoice(key, assump.wantDetails?.[key], choice),
      },
    });
  };
  // 年齢未入力では生涯額・必要な年収を計算しない。入力済みの選択・予算は
  // 「お金の内訳」の直す欄に残し、空扱いにもしない。
  const hasLifeInputs = assump.monthlyLivingYen != null
    || assump.pensionMonthlyYen != null || assump.spouseIncomeYen != null
    || Object.values(wd).some((d) => !!d?.choice || d?.budgetYen != null);
  const ageGuide = profile.age == null ? (
    <section className="card">
      <p className="lead">年齢を入れると、必要な年収が出ます。</p>
      <button className="ghost" onClick={() => { setOnbStep(1); setShowOnboarding(true); }}>
        入力に戻る
      </button>
    </section>
  ) : null;
  const emptyGuide = (
    <section className="card guide">
      <img className="scene-img" src="./illustrations/points-round-v1.png" alt="" />
      <h2>まだ数字が入っていません</h2>
      <p className="lead">選ぶだけの入口から始めると、ここに結論が出ます。分からないところは飛ばせます。</p>
      <button className="primary" onClick={() => { setOnbStep(1); setShowOnboarding(true); }}>入口から始める</button>
      <button className="ghost" onClick={() => setTab("me")}>いまの私で入れる</button>
    </section>
  );

  const numField = (
    label: string, value: number | null | undefined, spec: NumberInputSpec,
    onChange: (v: number | null) => void,
  ) => (
    <NumberField key={`${label}-${value ?? ""}`} label={label} value={value}
      spec={spec} onChange={onChange} />
  );
  const wishBudgetNote = (key: WishKey) => {
    const detail = assump.wantDetails?.[key];
    return detail && isWishBudgetExcluded(key, detail.choice) && (detail.budgetYen ?? 0) > 0
      ? <p className="note">「{detail.choice}」のため、この予算は生涯の計算に入れていません。</p>
      : null;
  };

  return (
    <div className="shell" key={`${session?.user.id ?? "anon"}-${generationRef.current}`}>
      <header>
        <div className="header-row">
          <span className="brand">
            <Logo size={30} />
            <span className="name">{APP_NAME}</span>
          </span>
          <span className="header-progress" aria-hidden>
            <span style={{ width: `${session && showOnboarding ? (onbStep / 14) * 100 : 100}%` }} />
          </span>
          <span className="header-tab">
            {session && dataState === "ready" && showOnboarding
              ? (onbStep >= 14 ? "まとめ" : `${onbStep} / 14`)
              : session && dataState === "ready" ? TABS.find((t) => t.id === tab)?.label : ""}
          </span>
        </div>
        {session && (
          <div className="header-sub">
            {dataState !== "ready" ? <span />
              : showOnboarding
              ? (onbStep > 0 && onbStep < 14
                ? <button className="header-link" onClick={() => setOnbStep(14)}>結果を見る</button>
                : <span />)
              : <button className="header-link" onClick={() => { setOnbStep(1); setShowOnboarding(true); }}>入力に戻る</button>}
            <span className="header-precision">
              {dataState === "ready" && <>精度 {precision.label}</>}
              <button className="header-logout" onClick={signOut}>ログアウト</button>
            </span>
          </div>
        )}
      </header>
      <main>
        {session && dataState === "ready" && planSaveState.kind !== "idle" && (
          <div className={`msg${planSaveState.kind === "saving" ? "" : " error"}`} aria-live="polite">
            {planSaveState.kind === "saving" ? "計画を保存しています…" : (
              <>
                <p>
                  <strong>未保存の変更があります。</strong>
                  {planSaveState.kind === "conflict"
                    ? "別の画面で先に保存されたため、この画面の変更はまだ保存されていません。"
                    : planSaveState.kind === "error" ? `保存できませんでした: ${planSaveState.message}` : ""}
                </p>
                {planSaveState.kind === "error" ? (
                  <button className="ghost" onClick={retryPlanSave}>もう一度保存する</button>
                ) : (
                  <button className="ghost" onClick={() => {
                    if (window.confirm("この画面の未保存の変更を破棄して、最新の保存内容を読み込み直しますか？")) {
                      beginLoad(session.user.id);
                    }
                  }}>最新の保存内容を読み込み直す</button>
                )}
              </>
            )}
          </div>
        )}
        {session && dataState === "ready" && !showOnboarding && profileDirty && (
          <div className="msg unsaved-profile">
            <p>
              <strong>プロフィールに未保存の変更があります。</strong>
              表示中の数字・計算・壁打ちの材料には、未保存の変更が含まれています。
            </p>
            <button className="ghost" disabled={busy} onClick={() => saveProfile()}>
              プロフィールを保存する
            </button>
          </div>
        )}
        {!ready ? <p className="lead">読み込んでいます…</p>
        : !supabase ? <p className="lead">接続設定が入っていません。</p>
        : authError && !session ? (
          <section className="card">
            <h2>ログイン状態を確認できませんでした</h2>
            <p className="lead">保存内容が空だとは扱っていません。通信を確認して、もう一度試してください。</p>
            <p className="note">{authError}</p>
            <button className="primary" onClick={() => { setAuthError(null); void initAuth(true); }}>もう一度確認する</button>
          </section>
        ) : !session ? (
          <>
            <div className="hero-logo"><Logo size={82} /></div>
            <h1>人生の計画から、キャリアを設計する。</h1>
            <p className="lead">メールアドレスを入れると、ログイン用のリンクが届きます。パスワードは要りません。</p>
            <label htmlFor="email">メールアドレス</label>
            <input id="email" type="email" autoComplete="email" value={email}
              onChange={(e) => setEmail(e.target.value)} />
            <button className="primary" disabled={busy || !email.trim()} onClick={sendLink}>
              ログインリンクを送る
            </button>
            <Fold title="個人情報の取り扱い（招待テスト）" role="view"
              supplement="保存するもの・しないもの、AIへ送るもの、消し方。">
              <DataHandling />
            </Fold>
          </>
        ) : dataState === "loading" || dataState === "idle" ? (
          <p className="lead">保存内容を読み込んでいます…</p>
        ) : dataState === "error" ? (
          <section className="card">
            <h2>保存内容を読み込めませんでした</h2>
            <p className="lead">空のデータとしては扱っていません。上書きを防ぐため、読み込めるまで入力と保存を止めています。</p>
            {loadError && <p className="note">{loadError}</p>}
            <button className="primary" onClick={() => beginLoad(session.user.id)}>もう一度読み込む</button>
          </section>
        ) : showOnboarding ? (
          <Onboarding initial={profile} initialAssump={assump} onFinish={finishOnboarding} step={onbStep} onStepChange={setOnbStep} />
        ) : tab === "summary" ? (
          <>
            {!hasNumbers && !hasLifeInputs ? emptyGuide : (
              <>
                <section className="greeting-card">
                  <img className="scene-img" src="./illustrations/points-road-v1.png" alt="" />
                  <p className="greeting-text">
                    <strong>おつかれさま、まとめができました。</strong>
                    {plan.ageMissing
                      ? "入れた数字と、最初の一手をまとめました。"
                      : "あなたの暮らしから逆算した、必要な年収と今との差、最初の一手をまとめました。"}
                    もっと詳しく見たくなったら、下のタブからどうぞ。
                  </p>
                </section>
                {ageGuide}
                {!plan.ageMissing && requiredIncome != null ? (
                  <section className="card hero-panel">
                    <p className="hero-label">◎ 必要な年収（概算）</p>
                    <p className="hero-value">
                      <CountUp value={requiredIncome} format={manYen} />
                    </p>
                    <p className="lead">
                      生涯に必要なお金 {okuYen(plan.lifetimeYen)} から逆算
                    </p>
                    {targetIncome != null && (
                      <p className="lead">あなたが置いた10年後の年収目標は {manYen(targetIncome)} です。</p>
                    )}
                    <button className="hero-button" onClick={() => setTab("money")}>
                      なぜこの金額？お金の内訳を見る →
                    </button>
                  </section>
                ) : targetIncome != null && (
                  <section className="card hero-panel">
                    <p className="hero-label">◎ 10年後の年収目標</p>
                    <p className="hero-value">
                      <CountUp value={targetIncome} format={manYen} />
                    </p>
                    <p className="lead">
                      {plan.ageMissing
                        ? "あなたが置いた目標です。"
                        : "あなたが置いた目標です。暮らしの要望を入れると、必要な年収も逆算します。"}
                    </p>
                  </section>
                )}
                <section className="card">
                  <h2>年収の差・10年後の資産の差</h2>
                  <p className="lead">
                    {hasProjection
                      ? <>今のペースだと、10年後の資産は <strong>{manYen(calc.projected)}</strong> の見込みです。</>
                      : <>資産や積立を入れると、10年後の見込みが出ます。</>}
                    {calc.assetGap != null && calc.input.targetAssetsYen != null
                      ? <> 目標との差は下のとおりです。この差をどう埋めるかは、あなたが決めることです。</>
                      : hasProjection
                        ? <> 目標を「これから」で置くと、差が見えるようになります。</>
                        : null}
                  </p>
                  {incomeChart != null && profile.current_income_yen != null && (
                    <GapChart title="年収の差"
                      projected={profile.current_income_yen} target={incomeChart.value}
                      projectedText={manYen(profile.current_income_yen)}
                      targetText={manYen(incomeChart.value)}
                      gapText={manYen(Math.max(0, incomeChart.value - profile.current_income_yen))}
                      projectedLabel="今の年収" targetLabel={incomeChart.label} />
                  )}
                  {hasProjection && (
                    <GapChart title="10年後の資産の差"
                      projected={calc.projected} target={calc.input.targetAssetsYen}
                      projectedText={manYen(calc.projected)}
                      targetText={calc.input.targetAssetsYen != null
                        ? manYen(calc.input.targetAssetsYen) : undefined}
                      gapText={calc.assetGap != null ? manYen(calc.assetGap) : undefined}
                      projectedLabel="今のペース" targetLabel="目標資産"
                      onSetTarget={() => setTab("future")} />
                  )}
                </section>
                <section className="card first-step">
                  <h2>最初の一手{assump.decideFirst ? " — あなたが決めた今月やること" : ""}</h2>
                  <p className="headline">
                    {assump.decideFirst
                      || (profile.current_income_yen == null
                        ? "今の年収を選ぶこと。ここが入ると、差も逆算も全部動き出します。"
                        : "今月やることを、自分の言葉で1つ決めること。")}
                  </p>
                  <button className="ghost" onClick={() => setTab("actions")}>
                    {assump.decideFirst ? "「やること」で見直す・変える" : "「やること」で決める"}
                  </button>
                </section>
              </>
            )}
            <Legend />
            <Fold title="4つの方向" role="view"
              supplement="差をどう埋めるか、4つの方向で考えます。書くのは「やること」です。">
              {([
                ["earn", "稼ぎ方", "何で稼ぐ？今の仕事で上げる、副業で作る、事業で持つ？"],
                ["use", "使い方", "何に使う？大事にしたいことに、ちゃんと回っている？"],
                ["time", "時間のかけ方", "時間をどこに置く？学ぶ、働く、休むの配分は？"],
                ["goal", "目標の置き方", "目標そのものは合っている？時期や大きさを変える手もある。"],
              ] as const).map(([key, label, question]) => (
                <div key={key} className="row">
                  <strong>{label}</strong>
                  <div className="lead">{question}</div>
                  {decisions[key]
                    ? <div>決めたこと: {decisions[key]}</div>
                    : <button className="mini" onClick={() => setTab("actions")}>やることで書く</button>}
                </div>
              ))}
            </Fold>
            {hasNumbers && (
              <section className="card">
                <h2>AIに壁打ちする</h2>
                <p className="lead">
                  数字と、あなたが書いた言葉を材料に、AIが映し返して問いを返します。
                  送る材料は下のとおりです（Google Gemini API）。
                </p>
                {coachChips}
                <button className="primary" disabled={coachBusy} onClick={runCoach}>
                  {coachBusy ? "考えています…" : "壁打ちする"}
                </button>
                {coachResult && (
                  <div className="draft">
                    <p>{coachResult.mirror}</p>
                    <ul>{coachResult.questions.map((q, i) => <li key={i}>{q}</li>)}</ul>
                    <p><strong>{coachResult.next_step_words}</strong></p>
                    {coachResult.caution && <p className="note">{coachResult.caution}</p>}
                  </div>
                )}
              </section>
            )}
          </>
        ) : tab === "future" ? (
          <>
            <div className="tab-heading"><h1>これから</h1></div>
            {assump.targetIncomeYen == null && assump.targetAssetsYen == null
              && !futureShowFull ? (
              <>
              {assump.scene && (
                <section className="card">
                  <h2>言葉で描く10年後</h2>
                  <p className="headline">{assump.scene}</p>
                </section>
              )}
              <FutureEmptyInput profile={profile}
                onLater={() => setFutureShowFull(true)}
                onConfirm={(incomeYen, assetsYen) => saveAssump(backcast({
                  ...assump,
                  targetIncomeYen: incomeYen ?? undefined,
                  targetAssetsYen: assetsYen ?? undefined,
                }, profile))} />
              </>
            ) : (
            <>
            <Legend />
            <p className="lead">10年後を言葉で描いて、数字の目標を置きます。場面はこのページの冒頭に、場面と原点は壁打ちの材料に出ます。</p>
            <p className="save-hint">計画は、タップと欄から離れたときに自動で保存します。保存中・失敗・競合はページ上部に出ます。</p>
            <section className="card">
              <h2>言葉で描く10年後</h2>
              {assump.scene
                ? <p className="headline">{assump.scene}</p>
                : <p className="lead">下の「10年後の場面」に書くと、ここに大きく出ます。</p>}
              <div className="chips">
                {(assump.wants ?? []).map((w) => <span key={w} className="chip static">{w}</span>)}
                {assump.targetIncomeYen != null && <span className="chip static">年収の目標 {manYen(assump.targetIncomeYen)}</span>}
                {assump.targetAssetsYen != null && <span className="chip static">資産の目標 {manYen(assump.targetAssetsYen)}</span>}
                {skills.slice(0, 3).map((sk) => (
                  <span key={sk.id} className="chip static">{SKILL_LABELS[sk.category_code] ?? sk.category_code}</span>
                ))}
              </div>
            </section>
            <Fold title="物語を書く" role="edit" supplement="場面はこのページの冒頭に、場面と原点は壁打ちの材料に、いま・次の一歩・10年後は下の時間軸に出ます。欄から離れると自動で保存します。" defaultOpen>
              <label>10年後の場面（「これから」冒頭の「言葉で描く10年後」と壁打ちに出ます）</label>
              <textarea rows={3} defaultValue={assump.scene ?? ""} key={`scene-${assump.scene ?? ""}`}
                placeholder="例：朝、庭のある家でコーヒーを飲んでから仕事を始める"
                onBlur={(e) => saveAssump({ ...assump, scene: e.target.value })} />
              <label>設計の原点（なぜやるのか。壁打ちの材料になります）</label>
              <textarea rows={3} defaultValue={assump.story?.origin ?? ""} key={`origin-${assump.story?.origin ?? ""}`}
                onBlur={(e) => saveAssump({ ...assump, story: { ...assump.story, origin: e.target.value } })} />
              <label>いま（現在地の物語。下の時間軸に並びます）</label>
              <textarea rows={2} defaultValue={assump.story?.now ?? ""} key={`now-${assump.story?.now ?? ""}`}
                onBlur={(e) => saveAssump({ ...assump, story: { ...assump.story, now: e.target.value } })} />
              <label>次の一歩（1〜3年の物語。下の時間軸に並びます）</label>
              <textarea rows={2} defaultValue={assump.story?.next ?? ""} key={`next-${assump.story?.next ?? ""}`}
                onBlur={(e) => saveAssump({ ...assump, story: { ...assump.story, next: e.target.value } })} />
              <label>10年後（到達点の物語。下の時間軸に並びます）</label>
              <textarea rows={2} defaultValue={assump.story?.tenYears ?? ""} key={`tenYears-${assump.story?.tenYears ?? ""}`}
                onBlur={(e) => saveAssump({ ...assump, story: { ...assump.story, tenYears: e.target.value } })} />
            </Fold>
            <Fold title="暮らしの要望" role="edit" supplement="家・旅行・教育・車・老後。決めていないものは、そのままで大丈夫です。タップと、欄から離れたときに自動で保存します。">
              {([
                ["house", "家", ["買いたい", "買わない", "決めていない"]],
                ["car", "車", ["持ちたい", "持たない", "決めていない"]],
                ["travel", "旅行", ["年1回は行きたい", "たまにでいい", "決めていない"]],
                ["education", "子どもの教育", ["しっかりかけたい", "ほどほどに", "決めていない"]],
                ["oldage", "老後の暮らし", ["ゆとりを持ちたい", "質素でいい", "決めていない"]],
                ["big", "大きなやりたいこと", ["ある", "今はない", "決めていない"]],
              ] as const).map(([key, label, choices]) => (
                <div key={key}>
                  <label>{label}</label>
                  <div className="chips">
                    {choices.map((c) => (
                      <button key={c} className="chip"
                        aria-pressed={assump.wantDetails?.[key]?.choice === c}
                        onClick={() => chooseWish(key, c)}>{c}</button>
                    ))}
                    <button className="chip"
                      aria-pressed={assump.wantDetails?.[key]?.choice === "どれも違う"}
                      onClick={() => chooseWish(key, "どれも違う")}>どれも違う</button>
                  </div>
                  <div className="chips">
                    {["1年以内", "3年以内", "5年以内", "10年以内", "決めていない"].map((t) => (
                      <button key={t} className="chip"
                        aria-pressed={assump.wantDetails?.[key]?.timing === t}
                        onClick={() => saveAssump({ ...assump, wantDetails: {
                          ...assump.wantDetails,
                          [key]: { ...assump.wantDetails?.[key], timing: t },
                        } })}>{t}</button>
                    ))}
                  </div>
                  {numField(`${label}の予算（円）`, assump.wantDetails?.[key]?.budgetYen,
                    WISH_BUDGET_SPECS[key],
                    (v) => saveAssump({ ...assump, wantDetails: {
                      ...assump.wantDetails,
                      [key]: { ...assump.wantDetails?.[key], budgetYen: v ?? undefined },
                    } }))}
                  {wishBudgetNote(key)}
                  <input placeholder="一言（任意）" defaultValue={assump.wantDetails?.[key]?.note ?? ""}
                    key={assump.wantDetails?.[key]?.note ?? ""}
                    onBlur={(e) => saveAssump({ ...assump, wantDetails: {
                      ...assump.wantDetails,
                      [key]: { ...assump.wantDetails?.[key], note: e.target.value },
                    } })} />
                </div>
              ))}
            </Fold>
            <Fold title="数字の目標と途中の目安" role="edit"
              supplement="10年後を入れると、1年・3年・5年後は等比で自動で埋まります。手で直したところは、そのまま残ります。欄から離れると自動で保存します。"
              defaultOpen>
              {numField("10年後の年収目標（円）", assump.targetIncomeYen, NUMBER_SPECS.annualIncomeYen,
                (v) => saveAssump(backcast({ ...assump, targetIncomeYen: v ?? undefined }, profile)))}
              {numField("10年後の資産目標（円）", assump.targetAssetsYen, NUMBER_SPECS.assetsYen,
                (v) => saveAssump(backcast({ ...assump, targetAssetsYen: v ?? undefined }, profile)))}
              {YEARS.filter((y) => y < 10).map((y) => (
                <div key={y}>
                  {numField(`${y}年後の年収目標（円）`, assump.milestones?.[String(y)]?.incomeYen, NUMBER_SPECS.annualIncomeYen,
                    (v) => saveAssump({ ...assump,
                      milestones: { ...assump.milestones,
                        [String(y)]: { ...assump.milestones?.[String(y)], incomeYen: v ?? undefined } },
                      milestonesManual: { ...assump.milestonesManual,
                        [String(y)]: { ...assump.milestonesManual?.[String(y)], income: true } },
                    }))}
                  {numField(`${y}年後の資産目標（円）`, assump.milestones?.[String(y)]?.assetsYen, NUMBER_SPECS.assetsYen,
                    (v) => saveAssump({ ...assump,
                      milestones: { ...assump.milestones,
                        [String(y)]: { ...assump.milestones?.[String(y)], assetsYen: v ?? undefined } },
                      milestonesManual: { ...assump.milestonesManual,
                        [String(y)]: { ...assump.milestonesManual?.[String(y)], assets: true } },
                    }))}
                </div>
              ))}
            </Fold>
            <section className="card">
              <h2>時間軸と物語</h2>
              {assump.targetIncomeYen != null && profile.current_income_yen != null && (
                <>
                  <h3>年収の道</h3>
                  <ColumnChart
                    caption={`現在 ${manYen(profile.current_income_yen)} → 10年後 ${manYen(assump.targetIncomeYen)}`}
                    items={[
                      { label: "現在", value: profile.current_income_yen, text: manYen(profile.current_income_yen) },
                      ...YEARS.map((y) => {
                        const v = y === 10 ? assump.targetIncomeYen
                          : assump.milestones?.[String(y)]?.incomeYen;
                        return { label: `${y}年後`, value: v ?? 0, text: manYen(v) };
                      }),
                    ]} />
                </>
              )}
              {hasProjection && (
                <>
                  <h3>資産の増え方</h3>
                  {/* 今のペースと目標ラインだけ。段階案線・目標ペース線は、
                      金額アップの提案に見えるため出さない（2026-12-14原則）。
                      数字を触って確かめる場所は「やること」の「試す」。 */}
                  <AssetChart
                    plan={assetSeries(
                      { currentAssetsYen: calc.input.currentAssetsYen,
                        monthlySavingYen: calc.input.monthlySavingYen,
                        annualReturnRate: calc.input.annualReturnRate },
                      () => calc.input.monthlySavingYen)}
                    target={calc.input.targetAssetsYen}
                    targetText={calc.input.targetAssetsYen != null
                      ? manYen(calc.input.targetAssetsYen) : undefined} />
                  {/* 同じ比較バーを折りたたみ内と外に二重に出さない。折れ線直下の1つだけ。 */}
                  <CompareBars items={[
                    { label: "今のペース", value: calc.projected,
                      text: manYen(calc.projected), tone: "current" as const },
                    ...(calc.input.targetAssetsYen != null ? [{
                      label: "目標資産", value: calc.input.targetAssetsYen,
                      text: manYen(calc.input.targetAssetsYen), tone: "target" as const,
                    }] : []),
                  ]} />
                </>
              )}
              {assump.story?.now && (
                <div className="row">
                  <strong>いま</strong>
                  <div className="lead">{assump.story.now}</div>
                </div>
              )}
              {calc.timeline.map((t) => {
                // 10年後は途中目安ではなく、本人が置いた目標そのものを出す。
                const income = t.years === 10 ? assump.targetIncomeYen : t.milestone?.incomeYen;
                const assets = t.years === 10 ? assump.targetAssetsYen : t.milestone?.assetsYen;
                return (
                  <div key={t.years} className="row">
                    <strong>{t.years}年後</strong>
                    {income != null ? `　年収 ${manYen(income)}` : ""}
                    {assets != null ? `　資産 ${manYen(assets)}` : ""}
                    {t.years === 3 && assump.story?.next && <div className="lead">{assump.story.next}</div>}
                    {t.years === 10 && assump.story?.tenYears && <div className="lead">{assump.story.tenYears}</div>}
                  </div>
                );
              })}
            </section>
            </>
            )}
          </>
        ) : tab === "me" ? (
          <>
            <div className="tab-heading"><h1>いまの私</h1></div>
            <Legend />
            <section className="card">
              <h2>登録の状況 {[
                factRows.length > 0, careers.length > 0, skills.length > 0, salary.length > 0,
              ].filter(Boolean).length}/4</h2>
              <div className="chips">
                <span className="chip static">プロフィール {profileDirty ? "未保存の変更あり" : factRows.length ? "登録済み" : "まだ"}</span>
                <span className="chip static">経歴 {careers.length}件</span>
                <span className="chip static">スキル {skills.length}件</span>
                <span className="chip static">収入の記録 {salary.length}年分</span>
                <span className="chip static">精度：{precision.label}</span>
              </div>
              <p className="lead">分かる範囲で大丈夫です。あとから直せます。</p>
              <p className="save-hint">プロフィールと出力の文章は保存ボタンで確定します。願いはタップで、スキルはタップしたその場で保存します。書類は承認した分だけ入ります。</p>
              {profileDirty && (
                <div className="profile-save">
                  <span>プロフィールに未保存の変更があります</span>
                  <button className="primary" disabled={busy} onClick={() => saveProfile()}>
                    保存する
                  </button>
                </div>
              )}
            </section>
            <Fold title={`願い（${WISH_KEYS.filter((k) => (assump.wants ?? []).includes(WISH_LABELS[k])).length}/6）`}
              role="edit" supplement="大事にしたいことを選ぶと、生涯の内訳に効きます。時期と予算は「これから」で直せます。タップで自動で保存します。">
              <div className="chips">
                {WISH_KEYS.map((k) => (
                  <button key={k} className="chip"
                    aria-pressed={(assump.wants ?? []).includes(WISH_LABELS[k])}
                    onClick={() => toggleWish(k)}>{WISH_LABELS[k]}</button>
                ))}
              </div>
            </Fold>
            <Fold title={`スキルを選ぶ（${skills.length}件）`} role="edit"
              supplement="誰にでも使える汎用カテゴリです。タップで付け外しでき、その場で保存します。">
              <div className="chips">
                {Object.entries(SKILL_LABELS).filter(([code]) => code !== "other").map(([code, label]) => (
                  <button key={code} className="chip"
                    aria-pressed={skills.some((sk) => sk.category_code === code)}
                    onClick={() => toggleSkill(code)}>{label}</button>
                ))}
              </div>
            </Fold>
            <Fold title="プロフィール" role="edit" supplement="年齢・仕事・年収・資産・積立。保存ボタンで確定します。" defaultOpen>
              <label>年齢</label>
              <div className="age-row small">
                <button className="stepper" aria-label="1歳下げる"
                  onClick={() => setProfile({ ...profile, age: Math.max(18, (profile.age ?? 35) - 1) })}>−</button>
                <div className="age-value">{profile.age ?? "—"}<span>歳</span></div>
                <button className="stepper" aria-label="1歳上げる"
                  onClick={() => setProfile({ ...profile, age: Math.min(85, (profile.age ?? 35) + 1) })}>＋</button>
              </div>
              <input type="range" min={18} max={85} value={profile.age ?? 35} aria-label="年齢"
                onChange={(e) => setProfile({ ...profile, age: Number(e.target.value) })}
                onClick={(e) => setProfile({ ...profile, age: Number(e.currentTarget.value) })} />
              <label>家族構成</label>
              <div className="chips">
                {["単身", "夫婦のみ", "夫婦＋子1人", "夫婦＋子2人", "夫婦＋子3人以上", "決めていない"].map((f) => (
                  <button key={f} className="chip" aria-pressed={profile.family_type === f}
                    onClick={() => setProfile({ ...profile, family_type: f })}>{f}</button>
                ))}
              </div>
              <label>住む地域</label>
              <div className="chips">
                {["東京都心", "首都圏（東京近郊）", "地方都市", "地方・郊外", "決めていない"].map((r) => (
                  <button key={r} className="chip" aria-pressed={profile.region === r}
                    onClick={() => setProfile({ ...profile, region: r })}>{r}</button>
                ))}
              </div>
              <label>今の仕事・役割</label>
              <input value={profile.current_job_title ?? ""}
                onChange={(e) => setProfile({ ...profile, current_job_title: e.target.value })} />
              {numField("年収（円）", profile.current_income_yen, NUMBER_SPECS.annualIncomeYen,
                (v) => setProfile({ ...profile, current_income_yen: v }))}
              {numField("今の資産（円）", profile.current_assets_yen, NUMBER_SPECS.assetsYen,
                (v) => setProfile({ ...profile, current_assets_yen: v }))}
              {numField("毎月の積立（円）", profile.monthly_saving_yen, NUMBER_SPECS.monthlyYen,
                (v) => setProfile({ ...profile, monthly_saving_yen: v }))}
              <div className="profile-save">
                {profileDirty && <span>未保存の変更があります。保存するまで、他のタブの数字にも未保存の変更が含まれます。</span>}
                <button className="primary" disabled={busy || !profileDirty} onClick={() => saveProfile()}>
                  {profileDirty ? "保存する" : "保存済み"}
                </button>
              </div>
              <button className="ghost" onClick={() => { setOnbStep(1); setShowOnboarding(true); }}>入口の質問をもう一度</button>
            </Fold>
            <Fold title="書類から入れる" role="edit"
              supplement="選ぶ → 読み取る → 確認。承認するまで何も入りません。">
              <DocImport submit={guard(session.user.id, generationRef.current)} busy={busy} onApprove={approveDraft}
                existing={{ careers, skills, salary,
                  currentJobTitle: savedProfile.current_job_title,
                  currentIncomeYen: savedProfile.current_income_yen }} />
            </Fold>
            <Fold title={`経歴（${careers.length}件）`} role="view"
              supplement={careers.length ? "書類を取り込むと、ここに増えます。" : "まだありません。書類から入れると下書きができます。"}>
              {careers.length === 0
                ? <p className="lead">まだありません。</p>
                : careers.map((c) => (
                  <div key={c.id} className="row">
                    <strong>{c.company_name ?? "（会社名なし）"}</strong>
                    {c.title ? `　${c.title}` : ""}　{c.start_ym ?? ""}〜{c.end_ym ?? "現在"}
                    <button className="mini" onClick={() => deleteRow("careers", c.id)}>消す</button>
                  </div>
                ))}
            </Fold>
            <Fold title={`スキル（${skills.length}件）`} role="view"
              supplement={skills.length ? "誰にでも使える汎用カテゴリで持っています。" : "まだありません。"}>
              {skills.length === 0
                ? <p className="lead">まだありません。</p>
                : skills.map((sk) => (
                  <div key={sk.id} className="row">
                    {SKILL_LABELS[sk.category_code] ?? sk.category_code}
                    {sk.note ? `: ${sk.note}` : ""}
                    <button className="mini" onClick={() => deleteRow("user_skills", sk.id)}>消す</button>
                  </div>
                ))}
            </Fold>
            <Fold title={`収入の推移（${salary.length}年分）`} role="view"
              supplement={salary.length ? "額面と手取りの差が見えます。" : "まだありません。給与明細や源泉徴収票から入れられます。"}>
              {salary.length === 0
                ? <p className="lead">まだありません。</p>
                : salary.map((sal) => (
                  <div key={sal.id} className="row">
                    {sal.year}年　額面 {manYen(sal.gross_yen)}
                    {sal.source === "ai_payslip_estimate" ? "（推定）" : ""}
                    <StackedBar
                      colors={["#1e2a5a", "#8fa3e8", "#5b7bc7"]}
                      segments={[
                        { label: "手取り", value: sal.take_home_yen ?? 0, text: manYen(sal.take_home_yen) },
                        { label: "社会保険料", value: sal.social_insurance_yen ?? 0, text: manYen(sal.social_insurance_yen) },
                        { label: "税金", value: sal.tax_yen ?? 0, text: manYen(sal.tax_yen) },
                      ]} />
                    <button className="mini" onClick={() => deleteRow("salary_history", sal.id)}>消す</button>
                  </div>
                ))}
            </Fold>
            <Fold title="履歴書・職務経歴書を出す" role="edit"
              supplement="入れた経歴が、そのまま提出できる書類になります。文章は保存ボタンで確定します。">
              <ExportDocs careers={careers} skills={skills} salary={salary}
                confirmed={confirmedExport ?? {}} saving={planSaveState.kind === "saving"}
                exportProfile={assump.exportProfile ?? {}}
                onSaveProfile={(pr) => saveAssump({ ...assump, exportProfile: pr })} />
            </Fold>
            <Fold title="個人情報の取り扱いと削除" role="view"
              supplement="保存するもの・しないもの、AIへ送るもの、消し方。">
              <DataHandling />
            </Fold>
          </>
        ) : tab === "actions" ? (
          <>
            <div className="tab-heading"><h1>やること</h1></div>
            <Legend />
            {!hasNumbers && emptyGuide}
            {hasNumbers && (
              <section className="card">
                <h2>いまの差</h2>
                {calc.assetGap != null && calc.input.targetAssetsYen != null
                  ? <div className="row">資産：目標 {manYen(calc.input.targetAssetsYen)} に対して、今のペースの見込み {manYen(calc.projected)}。差は {manYen(calc.assetGap)} です。</div>
                  : <div className="row">{calc.input.targetAssetsYen != null
                      ? "資産や積立を入れると、目標との差が見えます。"
                      : "資産の目標はまだ置かれていません。「これから」で置くと差が見えます。"}</div>}
                {assump.targetIncomeYen != null && profile.current_income_yen != null
                  ? <div className="row">年収：目標 {manYen(assump.targetIncomeYen)} に対して、いま {manYen(profile.current_income_yen)}。差は {manYen(calc.incomeGap)} です。</div>
                  : assump.targetIncomeYen != null
                  ? <div className="row">今の年収を入れると、目標との差が見えます。</div>
                  : <div className="row">年収の目標はまだ置かれていません。</div>}
                {calc.assetGap != null && calc.input.targetAssetsYen != null && (
                  <GapChart projected={calc.projected} target={calc.input.targetAssetsYen}
                    projectedText={manYen(calc.projected)}
                    targetText={manYen(calc.input.targetAssetsYen)}
                    gapText={manYen(calc.assetGap)} />
                )}
              </section>
            )}
            <p className="lead">
              差は事実として置きます。どう埋めるかは、あなたの言葉で決めてください。
              4つの方向に書いたことは「まとめ」の「4つの方向」と壁打ちに、
              今月やることは「まとめ」の最初の一手に出ます。
            </p>
            <p className="save-hint">言葉は欄から離れると自動で保存します。下の「試す」で触った数字は保存されません。</p>
            {([
              ["earn", "稼ぎ方", "今の仕事で役割を広げる？ 場所を変える？ もう1つ作る？ — どうしたいですか。", "例：今の会社で役割を広げる相談をする／事業の柱を1つ決める"],
              ["use", "使い方", "願いの中で大事に残すものと、見直してもいいものは？", "例：旅行は残す。固定費だけ一度見直す"],
              ["time", "時間のかけ方", "急ぎたい部分と、時間をかけていい部分を分けるなら？", "例：家は急がない。資産は15年かけて育てる"],
              ["goal", "目標の置き方", "10年で区切る目標と、順番を変えていい目標は？", "例：教育は順番を守る。大きなことは後ろにずらしてよい"],
            ] as const).map(([key, label, question, placeholder]) => (
              <div key={key}>
                <label>{label}</label>
                <p className="lead">{question}</p>
                <textarea rows={2} maxLength={1000} defaultValue={decisions[key] ?? ""} key={decisions[key] ?? ""}
                  placeholder={placeholder}
                  onBlur={(e) => saveAssump({
                    ...assump, decisions: { ...decisions, [key]: e.target.value },
                  })} />
              </div>
            ))}
            <section className="card">
              <h2>今月やること（1つだけ、自分の言葉で）</h2>
              <textarea rows={2} maxLength={1000} defaultValue={assump.decideFirst ?? ""}
                key={assump.decideFirst ?? ""}
                placeholder="例：上司に役割の相談をする日を決める／固定費を1つだけ調べる／地方の家を1件見に行く"
                onBlur={(e) => saveAssump({ ...assump, decideFirst: e.target.value })} />
              <p className="lead">→ ここに書いた言葉が、「まとめ」の最初の一手にそのまま出ます。欄から離れると自動で保存します。</p>
            </section>
            <section className="card">
              <h2>AIアドバイスの材料</h2>
              <p className="lead">壁打ちに送る材料は下のとおりです。書いた言葉が増えるほど、問いも具体的になります。</p>
              {coachChips}
              <button className="ghost" onClick={() => setTab("summary")}>まとめで壁打ちする</button>
            </section>
            <Fold title="試す" role="edit"
              supplement="数字を触ると、見込みがその場で変わります。保存はされません。">
              <TryNumbers profile={profile} rate={calc.input.annualReturnRate} />
            </Fold>
          </>
        ) : (
          <>
            <div className="tab-heading"><h1>お金の内訳</h1></div>
            <Legend />
            {!hasProjection && (plan.ageMissing ? !hasLifeInputs : plan.lifetimeYen === 0) ? emptyGuide : (
              <>
                {ageGuide}
                {!plan.ageMissing && plan.lifetimeYen > 0 && (
                  <section className="card">
                    <h2>生涯に必要なお金 {manYen(plan.lifetimeYen)}</h2>
                    <StackedBar
                      colors={["#1e2a5a", "#5b7bc7"]}
                      segments={[
                        { label: "一度きり（家・車・教育など）", value: plan.onceYen, text: manYen(plan.onceYen) },
                        { label: "毎年分（生活費・旅行など）", value: plan.yearlyYen, text: manYen(plan.yearlyYen) },
                      ]} />
                    {plan.items.map((i) => (
                      <div key={i.key} className="row">
                        {i.label}　{manYen(i.yen)}
                        <span className="note">（{i.kind === "once" ? "一度きり" : "毎年分"}）</span>
                      </div>
                    ))}
                    {plan.pensionYen > 0 && (
                      <div className="row">年金でまかなう分　−{manYen(plan.pensionYen)}</div>
                    )}
                  </section>
                )}
                {!plan.ageMissing && plan.requiredIncomeYen != null && (
                  <section className="card hero-panel">
                    <h2>必要な年収は、こう出ています</h2>
                    <p className="lead">
                      {plan.netLifetimeYen !== plan.lifetimeYen
                        ? "年金・配偶者の収入を引いた、生涯に必要なお金 " : "生涯に必要なお金 "}
                      {manYen(plan.netLifetimeYen)}
                      ÷ 働く年数 {plan.workingYears}年
                      ÷ 0.7（税・社会保険料などで手元に残る割合の概算）
                    </p>
                    <p className="hero-value">{manYen(plan.requiredIncomeYen)}</p>
                    <p className="lead">
                      生活費は {plan.lifeYears}年分
                      {plan.pensionYen > 0 ? "、年金は20年分" : ""}で見ています。
                      前提を変えると、この金額も変わります。
                    </p>
                    {targetIncome != null && (
                      <p className="lead">あなたが置いた10年後の年収目標は {manYen(targetIncome)} です。上の必要な年収とは別の数字です。</p>
                    )}
                  </section>
                )}
                <Fold title="計算・投資の前提" role="edit"
                  supplement="利回りと年金の前提です。変えると見込みが変わります。欄から離れると自動で保存します。">
                  {numField("想定利回り（年・%）",
                    Number(((assump.annualReturnRate ?? 0.05) * 100).toFixed(2)),
                    NUMBER_SPECS.annualReturnPercent,
                    (v) => { if (v != null) saveAssump({ ...assump, annualReturnRate: v / 100 }); })}
                  {numField("配偶者の収入（年額・円、未入力でも可）", assump.spouseIncomeYen, NUMBER_SPECS.annualIncomeYen,
                    (v) => saveAssump({ ...assump, spouseIncomeYen: v ?? undefined }))}
                  {numField("年金見込み（月額・円、未入力でも可）", assump.pensionMonthlyYen, NUMBER_SPECS.monthlyYen,
                    (v) => saveAssump({ ...assump, pensionMonthlyYen: v ?? undefined }))}
                </Fold>
                <Fold title="内訳を直す" role="edit"
                  supplement="月の生活費と、願いごとの予算です。欄から離れると自動で保存します。">
                  {numField("月の生活費（円）", assump.monthlyLivingYen, NUMBER_SPECS.monthlyYen,
                    (v) => saveAssump({ ...assump, monthlyLivingYen: v ?? undefined }))}
                  {WISH_KEYS.map((k) => (
                    <div key={k}>
                      {numField(`${WISH_LABELS[k]}の予算（円）`, assump.wantDetails?.[k]?.budgetYen,
                        WISH_BUDGET_SPECS[k],
                        (v) => saveAssump({ ...assump, wantDetails: {
                          ...assump.wantDetails,
                          [k]: { ...assump.wantDetails?.[k], budgetYen: v ?? undefined },
                        } }))}
                      {wishBudgetNote(k)}
                    </div>
                  ))}
                </Fold>
                {hasProjection && (
                <section className="card">
                  <h2>計算の流れ</h2>
                  <div className="row">今の資産 {profile.current_assets_yen != null ? manYen(profile.current_assets_yen) : "未入力"}</div>
                  <div className="row">毎月の積立 {profile.monthly_saving_yen != null ? manYen(profile.monthly_saving_yen) : "未入力"}</div>
                  <div className="row">想定利回り 年{percentLabel(calc.input.annualReturnRate)}（積立は月末）</div>
                  <div className="row">10年後の見込み {manYen(calc.projected)}</div>
                  {(() => {
                    // 総額と同じ関数・同じ前提の内訳（合計は見込みと一致する）
                    const b = calc.breakdown;
                    const rows: [string, number][] = [
                      ["今の資産が育つ分", b.grownCurrentAssetsYen],
                      ["積立の元本", b.contributedYen],
                      ["積立の運用で増える分", b.contributionGainYen],
                    ];
                    return (
                      <>
                        <h3>見込みの内訳</h3>
                        {rows.every(([, v]) => v >= 0)
                          ? <StackedBar segments={rows.map(([label, v]) => ({
                              label, value: v, text: manYen(v),
                            }))} />
                          : rows.map(([label, v]) => (
                              <div key={label} className="row">{label}　{manYen(v)}</div>
                            ))}
                      </>
                    );
                  })()}
                  {assump.pensionMonthlyYen != null && (
                    <div className="row">年金見込み 月{manYen(assump.pensionMonthlyYen)}（年{manYen(assump.pensionMonthlyYen * 12)}）は、老後の暮らしの支えとして別に置いています。</div>
                  )}
                  {calc.assetGap != null && calc.input.targetAssetsYen != null ? (
                    <>
                      <div className="row">目標 {manYen(calc.input.targetAssetsYen)} との差 {manYen(calc.assetGap)}</div>
                      <div className="row">
                        差は事実としてここに置きます。数字を触って確かめたいときは、
                        「やること」の「試す」で自分で動かせます（保存はされません）。
                      </div>
                    </>
                  ) : (
                    <div className="row">目標はまだ置かれていません。「これから」で置くと、差が見えます。</div>
                  )}
                </section>
                )}
              </>
            )}
          </>
        )}
        {msg && (
          <div className={`msg status-toast${msg.error ? " error" : ""}`}
            role={msg.error ? "alert" : "status"} aria-live={msg.error ? "assertive" : "polite"}>
            <span>{msg.text}</span>
            <button className="status-toast-close" aria-label="お知らせを閉じる"
              onClick={() => setMsg(null)}>×</button>
          </div>
        )}
      </main>
      {session && dataState === "ready" && !showOnboarding && (
        <nav className="tabs">
          {TABS.map((t) => (
            <button key={t.id} onClick={() => setTab(t.id)} aria-pressed={tab === t.id}>
              <TabIcon id={t.id} />
              <span className="tab-label">{t.label}</span>
            </button>
          ))}
        </nav>
      )}
    </div>
  );
}
