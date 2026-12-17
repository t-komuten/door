import { NETWORK_ERROR, SESSION_EXPIRED, publicMessage, sessionGuard, type Submit } from "./lib/submission";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import DataHandling from "./components/DataHandling";
import type { ImportPayload, ImportResult } from "./lib/draftImport";
import { unknownAmounts } from "./lib/coachCheck";
import { APP_NAME, TABS, type TabId } from "./lib/config";
import Logo from "./components/Logo";
import { Fold } from "./components/ui";
import { EntranceQuestions } from "./components/EntranceQuestions";
import { ProvisionalPlan } from "./components/ProvisionalPlan";
import { PlanSummary, type MoneyProps } from "./components/PlanSummary";
import { MoneyBreakdown } from "./components/MoneyBreakdown";
import { Future, Me, Actions } from "./components/PlanTabs";
import { revisit, type Mode } from "./lib/entrance";
import type { Question } from "./lib/fieldDefinitions";
import { FieldClient } from "./lib/fieldSave";
import { readPlan } from "./lib/readAdapter";
import { supabase } from "./lib/supabase";
import type { Career, CoachResult } from "./lib/types";
import { normalizeLoadedUserData, normalizeLists, reloadSnapshot, type Snapshot } from "./lib/userData";

type DataState = "idle" | "loading" | "ready" | "error";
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

type Entrance = { mode: Mode; question?: Question };
type Loaded = { snapshot: Snapshot; careers: Career[]; client: FieldClient; now: Date };

function Plan({ snapshot, client, now, careers }: Loaded) {
  const [planning, plan] = useState<"start" | "resume" | null>(null);
  const [tab, setTab] = useState<TabId>("summary");
  const [entrance, open] = useState<Entrance | null>(() => {
    const { fields } = readPlan(snapshot);
    return revisit(fields).answered || fields.route.state === "confirmed" ? null : { mode: "resume" };
  });
  useEffect(() => { window.scrollTo(0, 0); }, [tab]);
  function go(to: TabId) {
    plan(null);
    open(null);
    setTab(to);
    if (to === tab) window.scrollTo(0, 0);
  }
  if (planning) return <ProvisionalPlan initial={snapshot} client={client} now={now}
    start={planning === "start"} onSummary={() => go("summary")} />;
  if (entrance) return <EntranceQuestions initial={snapshot} client={client}
    mode={entrance.mode} startKey={entrance.question} single={!!entrance.question}
    onPlan={() => plan("start")} onSummary={() => go("summary")} />;

  // タブもシートと同じ境界に置き、開いている間は遷移先を作らない。
  const tabs = <nav className="tabs">
    {TABS.map(t => <button key={t.id} type="button" onClick={() => go(t.id)} aria-pressed={tab === t.id}>
      <TabIcon id={t.id} /><span className="tab-label">{t.label}</span>
    </button>)}
  </nav>;
  const props: MoneyProps = { initial: snapshot, client, now, tabs };
  switch (tab) {
    case "summary": return <PlanSummary {...props} onPlan={() => plan("resume")}
      onEntrance={latest => open({ mode: revisit(readPlan(latest).fields).missing.length ? "resume" : "review" })}
      onQuestion={question => open({ mode: "review", question })}
      onReview={() => open({ mode: "review" })}
      onBreakdown={() => go("money")}
      later={[{ label: "これから ›", open: () => go("future") }]} />;
    case "money": return <MoneyBreakdown {...props} onSummary={() => go("summary")} />;
    case "future": return <Future {...props} />;
    case "me": return <Me {...props} careers={careers} />;
    case "actions": return <Actions {...props} />;
  }
}

// 書類の承認・削除は既存の権限／原子性の境界を維持し、4Fの画面には接続しない。
function documentOperations(
  session: Session | null, dataReadyRef: { current: boolean }, generationRef: { current: number },
  isCurrent: (id: string, generation: number) => boolean, guard: (id: string, generation: number) => Submit,
  beginLoad: (id: string) => void, setBusy: (busy: boolean) => void,
  setMsg: (message: {text: string; error?: boolean}) => void, setCareers: (careers: Career[]) => void,
) {
  const say = (text: string, error = false) => setMsg({ text, error });
  async function saveRequest<T>(userId: string, generation: number, send: (client: NonNullable<typeof supabase>) => PromiseLike<T>) {
    try { return await guard(userId, generation)(() => send(supabase!)); }
    catch { return { data: null, error: { message: NETWORK_ERROR } }; }
  }

  async function reloadLists(userId: string, generation: number): Promise<boolean> {
    if (!supabase) return false;
    try {
      const [careers, skills, salary] = await Promise.all([
        supabase.from("careers").select("*").eq("user_id", userId).order("sort_order"),
        supabase.from("user_skills").select("*").eq("user_id", userId),
        supabase.from("salary_history").select("*").eq("user_id", userId).order("year"),
      ]);
      if (!isCurrent(userId, generation)) return false;
      const checked = normalizeLists(userId, { careers, skills, salary });
      if (!checked.ok) {
        setMsg({ text: `保存後の内容を読み直せませんでした: ${checked.message}`, error: true });
        return false;
      }
      setCareers(checked.data.careers);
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
      if (payload.current_job_title != null || payload.profile_current_income_yen != null) beginLoad(uid);
      else await reloadLists(uid, generation);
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

  return { approveDraft, deleteRow };
}

// 既存の応答検査。4Fでは壁打ちへの導線を持たない。
function checkCoachResult(result: CoachResult, allowed: number[]) {
  const all = [result.mirror, ...result.questions, result.next_step_words, result.caution ?? ""].join("\n");
  return unknownAmounts(all, allowed).length === 0;
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [email, setEmail] = useState("");
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const [dataState, setDataState] = useState<DataState>("idle");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  // 状態の所有者と世代。利用者切替・読み込み直しより前に始まった非同期応答は捨てる。
  const ownerIdRef = useRef<string | null>(null);
  const generationRef = useRef(0);
  const dataReadyRef = useRef(false);
  const authEventSeenRef = useRef(false);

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

  function resetUserState() {
    dataReadyRef.current = false;
    setLoaded(null);
    setEmail("");
    setBusy(false);
    setMsg(null);
    setLoadError(null);
  }

  async function loadUser(userId: string, generation: number) {
    if (!supabase) return;
    setDataState("loading");
    setLoadError(null);
    let result;
    try {
      const [profile, careers, skills, salary, plan, fieldStates] = await Promise.all([
        supabase.from("profiles").select("*").eq("user_id", userId).maybeSingle(),
        supabase.from("careers").select("*").eq("user_id", userId).order("sort_order"),
        supabase.from("user_skills").select("*").eq("user_id", userId),
        supabase.from("salary_history").select("*").eq("user_id", userId).order("year"),
        // 1利用者1計画（unique）。「最新行」を選んで重複を覆い隠さない。
        supabase.from("plans").select("*").eq("user_id", userId).maybeSingle(),
        supabase.from("field_states").select("*").eq("user_id", userId),
      ]);
      result = normalizeLoadedUserData(userId, { profile, careers, skills, salary, plan, fieldStates });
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
    const db = supabase;
    const current = () => isCurrent(userId, generation) && dataReadyRef.current;
    const client = new FieldClient({
      current,
      submit: guard(userId, generation),
      rpc: (name, args) => db.rpc(name, args),
      load: () => guard(userId, generation)(() => reloadSnapshot(db, userId)),
      publish: snapshot => {
        if (current()) setLoaded(previous => previous?.client === client ? { ...previous, snapshot } : previous);
      },
    });
    setLoaded({ snapshot: result.data.snapshot, careers: result.data.careers, client, now: new Date() });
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

  const say = (text: string, error = false) => setMsg({ text, error });

  async function sendLink() {
    if (!supabase || !email.trim()) return;
    setBusy(true); setMsg(null);
    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: { shouldCreateUser: false, emailRedirectTo: window.location.href.split("#")[0] },
    }).catch(() => ({ error: true }));
    setBusy(false);
    say(error ? "リンクを送れませんでした。時間をおいて、もう一度試してください。"
      : "ログイン用のリンクをメールに送りました。リンクを開くと戻ってきます。", !!error);
  }

  return (
    <div className="shell" key={`${session?.user.id ?? "anon"}-${generationRef.current}`}>
      <header>
        <div className="header-row">
          <span className="brand">
            <Logo size={32} />
            <span className="name">{APP_NAME}</span>
          </span>
          {session && <button className="header-logout" onClick={signOut}>ログアウト</button>}
        </div>
      </header>
      <main className={loaded ? "plan-main" : undefined}>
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
        ) : loaded && <Plan {...loaded} />}
        {msg && (
          <div className={`msg status-toast${msg.error ? " error" : ""}`}
            role={msg.error ? "alert" : "status"} aria-live={msg.error ? "assertive" : "polite"}>
            <span>{msg.text}</span>
            <button className="status-toast-close" aria-label="お知らせを閉じる"
              onClick={() => setMsg(null)}>×</button>
          </div>
        )}
      </main>
    </div>
  );
}
