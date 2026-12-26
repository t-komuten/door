import { loadMe, type MeData } from "./lib/me";
import { GoalArea } from "./components/GoalArea";
import { goalService, type GoalService } from "./lib/goals";
import { localMonth } from "./lib/moneySummary";
import { PlanHistory, useBack } from "./components/PlanHistory";
import { SESSION_EXPIRED, sessionGuard } from "./lib/submission";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import DataHandling from "./components/DataHandling";
import { documentService, type Documents } from "./lib/documentService";
import { coachAmounts, entranceAmounts, entranceReply, inspectCoachResult } from "./lib/coachCheck";
import { coach } from "./lib/api";
import { CoachScreen, type Conversation } from "./components/CoachScreen";
import type { Topic } from "./lib/coachPlan";
import { DailyRecords, useWeeklyDraft } from "./components/DailyRecords";
import { APP_NAME, TABS, type TabId } from "./lib/config";
import Logo from "./components/Logo";
import { Fold } from "./components/ui";
import type { Consultation } from "./components/EntranceConsult";
import { EntranceQuestions } from "./components/EntranceQuestions";
import { ProvisionalPlan } from "./components/ProvisionalPlan";
import { LifePlan, Career as CareerPage } from "./components/Reading";
import { PlanSummary, type MoneyProps } from "./components/PlanSummary";
import { Future, Me } from "./components/PlanTabs";
import { revisit, type Mode } from "./lib/entrance";
import type { Question } from "./lib/fieldDefinitions";
import { createExportSave, type ExportSave } from "./lib/exportSave";
import { FieldClient } from "./lib/fieldSave";
import { readPlan } from "./lib/readAdapter";
import { coachEnabled, supabase } from "./lib/supabase";
import type { Career, AiUsageSummary } from "./lib/types";
import { loadUserData, reloadSnapshot, type Snapshot } from "./lib/userData";

type DataState = "idle" | "loading" | "ready" | "error";
// Lucide系の線アイコン（依存を増やさずインラインSVGで）
function TabIcon({ id }: { id: TabId }) {
  if (id==="actions") return <Logo size={22} title="" />;
  const paths = {
    summary: (<><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 4a3 3 0 0 1 6 0" /><path d="m9 14 2 2 4-4" /></>),
    future: (<><path d="m3 17 6-6 4 4 8-8" /><path d="M15 7h6v6" /></>),
    me: (<><path d="M12 21s-7-5.5-7-11a7 7 0 0 1 14 0c0 5.5-7 11-7 11Z" /><circle cx="12" cy="10" r="2.6" /></>),
    records: (<><rect x="5" y="3" width="14" height="18" rx="1.5"/><path d="M9 3v18"/><path d="M12 8h4.5M12 12h4.5M12 16h3"/></>),
  };
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {paths[id]}
    </svg>
  );
}

type Entrance = { first?: boolean; mode: Mode; question?: Question };
type Loaded = { readMe:()=>Promise<MeData>; goals: GoalService; consultation: Consultation; conversation: Conversation; saveText: ExportSave; documents: Documents; snapshot: Snapshot; careers: Career[]; client: FieldClient; now: Date };

function Plan({ readMe, signOut, goals, snapshot, client, now: initialNow, careers, documents, saveText, conversation, consultation }: Loaded & {signOut:()=>void}) {
  const [now, setNow] = useState(initialNow);
  const weekly=useWeeklyDraft(goals);
  useEffect(() => {
    const update = () => {
      const date = new Date();
      if (localMonth(date) !== localMonth(now)) setNow(date);
    };
    const timer = setInterval(update,60000);
    window.addEventListener("focus",update);
    return () => { clearInterval(timer); window.removeEventListener("focus",update); };
  },[now]);
  const [chat, talk] = useState<Topic | null>(null);
  const [planning, plan] = useState<"start" | "resume" | null>(null);
  type Destination=TabId|"planReview"|"careerReview";
  const [trail, setTrail] = useState<Destination[]>(["actions"]);
  const tab = trail.at(-1)!;
  useBack("tabs", trail.length - 1, () => setTrail(path => path.slice(0,-1)));
  const [entrance, open] = useState<Entrance | null>(() => {
    const { fields } = readPlan(snapshot);
    return revisit(fields).answered || fields.route.state === "confirmed" ? null : { mode: "resume", first:true };
  });
  const incomeLink = useRef(false);
  const fundingLink = useRef(false);
  useLayoutEffect(() => {
    const target = incomeLink.current && tab === "summary" ? document.getElementById("income") :
      fundingLink.current && tab === "careerReview" && document.getElementById("funding");
    incomeLink.current = false;
    fundingLink.current = false;
    if (target) {
      target.focus({preventScroll:true});
      target.scrollIntoView();
    } else window.scrollTo(0, 0);
  }, [tab]);
  function go(to: Destination) {
    plan(null);
    open(null);
    if (to !== tab) setTrail(path => [...path, to]);
    if (to === tab) window.scrollTo(0, 0);
  }
  if (chat) return <CoachScreen {...{ snapshot, client, now, conversation, goals }} topic={chat}
    close={() => { talk(null); go(chat.topic === "monthly_step" ? "actions" : "planReview"); }} />;
  if (planning) return <ProvisionalPlan goals={goals} initial={snapshot} client={client} now={now}
    start={planning === "start"} onSummary={() => go(tab==="planReview" ? tab : "summary")} />;
  if (entrance) return <EntranceQuestions consultation={consultation} initial={snapshot} client={client}
    documents={entrance.first ? documents : undefined} mode={entrance.mode} startKey={entrance.question} single={!!entrance.question}
    onPlan={() => plan("start")} onSummary={() => go(tab==="planReview" ? tab : "summary")} />;

  // タブもシートと同じ境界に置き、開いている間は遷移先を作らない。
  const tabs = <div className="plan-nav">
    <button type="button" className="mini coach-open" aria-label="AIと話す" onClick={() => talk({ topic: "monthly_step" })}>
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5c-1.2 0-2.4-.25-3.4-.7L3 20l.8-5.6A8.5 8.5 0 1 1 21 11.5z" fill="#fff"/>
        <text x="12.3" y="14.6" textAnchor="middle" fontFamily="'Zen Kaku Gothic New', sans-serif" fontSize="8.5" fontWeight="900" fill="#1e2a5a">AI</text>
      </svg>
    </button>
    <nav className="tabs">
      {TABS.map(t => <button key={t.id} type="button" onClick={() => go(t.id)} aria-pressed={(tab==="planReview" || tab==="careerReview" ? "actions" : tab) === t.id}>
        <TabIcon id={t.id} /><span className="tab-label">{t.label}</span>
      </button>)}
    </nav>
  </div>;
  const props: MoneyProps = { initial: snapshot, client, now, tabs, documents, talk };
  switch (tab) {
    case "records": return <DailyRecords draft={weekly} key={localMonth(now)} {...props} goals={goals} />;
    case "actions": return <GoalArea key={localMonth(now)} {...props} goals={goals} usage={conversation.usage}
      onEntrance={latest=>open({mode:revisit(readPlan(latest).fields).missing.length?"resume":"review"})} onReview={go}
      onFunding={() => { fundingLink.current=true; go("careerReview"); }} onPlan={() => plan("resume")}
      onIncome={() => { incomeLink.current = true; go("summary"); }} />;
    case "summary": return <LifePlan {...props} career={()=>go("future")} />;
    case "planReview": return <PlanSummary {...props} onPlan={() => plan("resume")}
      onEntrance={latest => open({ mode: revisit(readPlan(latest).fields).missing.length ? "resume" : "review" })}
      onQuestion={question => open({ mode: "review", question })} />;
    case "future": return <CareerPage {...props} careerDetails />;
    case "careerReview": return <Future {...props} />;
    case "me": return <Me {...props} readMe={readMe} signOut={signOut} onSummary={()=>go("summary")} onFuture={()=>go("future")} saveText={saveText} careers={careers} />;
  }
}

// 検査には切断前の情報を保持した履歴を使い、表示と次回の履歴には検査済みの本文だけを渡す。
function checkCoachResult(raw: unknown, allowed: number[], itemKey: string | null) {
  const checked = inspectCoachResult(raw, allowed, itemKey);
  if (checked.status !== "ok") return null;
  const { result } = checked;
  const text = [result.mirror, ...result.questions, result.next_step_words, result.caution ?? ""].filter(Boolean).join("\n");
  // 7Aの再生成失敗時のみ返す定型。通常の応答は proposal が null のときもキーがある。
  const fallback = result.mirror === "数字と言葉、受け取りました。ギャップは事実としてここに置いておきます。" &&
    result.next_step_words === "決めたことを一つ、「やること」に書いてみてください。" &&
    !Object.hasOwn(raw as object, "proposal");
  // 定型の識別はサーバーの原文で行い、表示先の旧タブ名だけを読み替える。
  return { text: fallback ? text.replace("「やること」", "「ホーム」") : text, proposal: result.proposal, fallback };
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [sentTo, setSentTo] = useState("");
  const [resent, setResent] = useState(false);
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
    setSentTo("");
    setResent(false);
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
      result = await loadUserData(supabase, userId);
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
    const documents = documentService(db,userId,current,guard(userId,generation),client,result.data,lists => {
      if (current()) setLoaded(previous => previous?.client === client ? {...previous,careers:lists.careers} : previous);
    });
    const saveText = createExportSave(db, guard(userId, generation), client);
    const submit = guard(userId, generation);
    const conversation: Conversation = {
      async usage() {
        const { data, error } = await submit(() => db.rpc("my_ai_usage"));
        const row = !error && Array.isArray(data) ? data.find((r: AiUsageSummary) => r?.kind === "coach") : null;
        if (!current() || !row || !Number.isSafeInteger(row.remaining) || !Number.isSafeInteger(row.monthly_limit) ||
          row.remaining < 0 || row.monthly_limit < row.remaining) return null;
        return { remaining: row.remaining, monthly_limit: row.monthly_limit };
      },
      send: coachEnabled ? async (topic, materials, history, idempotencyKey) => {
        const raw = await coach(submit, topic, materials, history, idempotencyKey);
        if (!current()) return null;
        return checkCoachResult(raw, coachAmounts(materials.numbers, history), topic.topic === "item" ? topic.item_key : null);
      } : null,
    };
    const consultation: Consultation = {
      usage: conversation.usage,
      send: coachEnabled ? async (topic, history) => {
        const raw = await coach(submit, topic, null, history, crypto.randomUUID());
        if (!current()) return null;
        return entranceReply(raw, entranceAmounts(topic.entrance.answers, history));
      } : null,
    };
    setLoaded({ snapshot: result.data.snapshot, readMe:()=>loadMe(db,userId,submit), goals:goalService(db,userId,submit,client), consultation, conversation, documents, saveText, careers: result.data.careers, client, now: new Date() });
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
    if (!supabase || busy || !email.trim()) return;
    const generation = generationRef.current;
    setResent(false);
    setBusy(true); setMsg(null);
    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: { shouldCreateUser: false, emailRedirectTo: window.location.href.split("#")[0] },
    }).catch(() => ({ error: true }));
    if (generationRef.current !== generation) return;
    setBusy(false);
    if (error) say("リンクを送れませんでした。時間をおいて、もう一度試してください。", true);
    else {
      setResent(!!sentTo);
      setSentTo(email.trim());
    }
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
            {sentTo ? <section className="link-sent">
              <h1>メールを送りました</h1>
              {resent && <p role="status">もう一度送りました。</p>}
              <p className="lead">{sentTo} にログインリンクを送りました。メールを開いて、リンクを押してください。</p>
              <p className="mail-help">メールが届かないときは、迷惑メールフォルダを確認してください。見つからなければ、<span>もう一度送れます。</span></p>
              <button className="resend" disabled={busy} onClick={sendLink}>もう一度送る</button>
              <button className="mp-link" disabled={busy} onClick={() => {
                setSentTo(""); setResent(false); setMsg(null);
              }}>メールアドレスを入れ直す</button>
            </section> : <>
              <h1>人生の計画から、キャリアを設計する。</h1>
              <p className="lead">メールアドレスを入れると、ログイン用のリンクが届きます。パスワードは要りません。</p>
              <label htmlFor="email">メールアドレス</label>
              <input disabled={busy} id="email" type="email" autoComplete="email" value={email}
                onChange={(e) => setEmail(e.target.value)} />
              <button className="primary" disabled={busy || !email.trim()} onClick={sendLink}>
                ログインリンクを送る
              </button>
            </>}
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
        ) : loaded && <PlanHistory key={session.user.id}><Plan {...loaded} signOut={signOut} /></PlanHistory>}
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
