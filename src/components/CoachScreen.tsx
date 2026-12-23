import { savedRoute } from "../lib/provisionalPlan";
import { useGoalChoice } from "./GoalChoice";
import type { GoalService } from "../lib/goals";
import { useBack } from "./PlanHistory";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { coachHistory, type Proposal } from "../lib/coachCheck";
import type { CoachMaterials } from "../lib/coachMaterials";
import { approval, emptyConversation, materialsFor, opening, type Topic } from "../lib/coachPlan";
import { controls, textError, type FieldClient, type Phase } from "../lib/fieldSave";
import { pending } from "../lib/moneyAmounts";
import { localMonth, moneySummary } from "../lib/moneySummary";
import { NETWORK_ERROR, publicMessage } from "../lib/submission";
import type { AiUsageSummary } from "../lib/types";
import type { Snapshot } from "../lib/userData";

type Answer = { text: string; proposal: Proposal | null; fallback: boolean };
type Usage = Pick<AiUsageSummary, "remaining" | "monthly_limit">;
type CoachRequest = { materials: CoachMaterials; history: ReturnType<typeof coachHistory>; idempotencyKey: string };
export type Conversation = {
  usage: () => Promise<Usage | null>;
  send: null | ((topic: Topic, materials: CoachMaterials, history: CoachRequest["history"], idempotencyKey: string) => Promise<Answer | null>);
};
type Props = {
  goals?:GoalService;
  snapshot: Snapshot; client: FieldClient; now: Date; conversation: Conversation; topic: Topic; close: () => void;
};
type Turn = { user: string; fromChip: boolean; idempotencyKey: string; notice?: string } & (
  | { status: "sending" }
  | { status: "failed"; failure: string; retry: CoachRequest | null }
  | { status: "success"; reply: string }
  | { status: "fallback"; reply: string }
);
type Saving = { phase: Phase; sentence?: number };

function canKeep(turn: Turn) {
  return !turn.fromChip && (turn.status === "success" || turn.status === "fallback") && !textError(turn.user);
}

// Edgeにはエラーコードがないため上限だけ文言の完全一致で判定する。サーバー文言変更時はここも更新する。
const monthlyLimitError = "今月の壁打ち上限に達しました。";

function Bubble({ children }: { children: ReactNode }) {
  return <div className="coach-reply">
    <svg width="34" height="34" viewBox="0 0 34 34" aria-hidden>
      {Array.from({ length: 20 }, (_, i) => <circle key={i} cx="17" cy="3" r="1.5"
        transform={'rotate(' + i * 18 + ' 17 17)'} fill={i % 4 ? "#34519e" : "#789cdb"} />)}
      <circle cx="12" cy="15" r="1.8"/><circle cx="22" cy="15" r="1.8"/>
      <path d="M13 21Q17 24 21 21" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" fill="none"/>
    </svg>
    <div>{children}</div>
  </div>;
}

// 会話はこの画面だけが所有する。開始文・通知・カード・送信失敗は次の会話へ送らない。
export function CoachScreen({ snapshot, client, now, conversation, topic, close, goals }: Props) {
  const month = localMonth(now);
  const m = useMemo(() => moneySummary(snapshot, month), [snapshot, month]);
  const materials = useMemo(() => materialsFor(snapshot, m), [snapshot, m]);
  const [first] = useState(() => opening(topic, m, materials));
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [usage, setUsage] = useState<Usage | null>();
  const [presented, setPresented] = useState(false);
  const [proposal, propose] = useState<Proposal | null>(null);
  const [editing, edit] = useState(false);
  const [saving, setSaving] = useState<Saving | null>(null);
  const [toast, notify] = useState("");
  const [cardIndex, placeCard] = useState<number>();
  const [selected, select] = useState<number>();
  const active = useRef(false);
  const busy = useRef(false);
  const usageRequest = useRef(0);
  const composing = useRef(false);
  const log = useRef<HTMLDivElement>(null);
  const retrying = useRef<number | undefined>(undefined);
  const card = useMemo(() => proposal && approval(snapshot, m, month, proposal), [proposal, snapshot, m, month]);
  const ui = saving && controls(saving.phase, card?.title ?? "残した一文", true);
  const locked = !!ui?.reload || saving?.phase.kind === "saving" || saving?.phase.kind === "stale";
  const parent=useGoalChoice(month,card?.key==="next_step"?goals:undefined);
  const route=card?.key==="next_step" ? savedRoute(m).key : undefined;
  const chips = [...materials.numberChips, ...materials.wordChips];
  const empty = !materials.numberChips.length;
  const placeholder = presented ? "自由に書いてください" : "上の説明を下までスクロールすると、書けるようになります";
  const limit = usage?.remaining === 0;
  const disabled = !presented || sending || locked || empty || usage === undefined || limit || !conversation.send;
  const sentence = pending(m.f.chat_sentence) ? null : m.f.chat_sentence.text;

  async function readRemaining() {
    const request = ++usageRequest.current;
    const n = await conversation.usage().catch(() => null);
    if (active.current && usageRequest.current === request) setUsage(n);
  }
  useLayoutEffect(() => {
    active.current = true;
    window.scrollTo(0, 0);
    void readRemaining();
    return () => { active.current = false; };
  }, []);
  useEffect(() => {
    // 同意は最初の送信操作。拡大表示で1段落が画面を超えても、スクロールで順に提示できるようにする。
    if (presented) return;
    const area = log.current!;
    const paragraphs = [...area.querySelectorAll(".coach-note p")];
    const shown = paragraphs.map(() => 0);
    function measure() {
      const viewport = area.getBoundingClientRect();
      const top = Math.max(viewport.top, 0);
      const bottom = Math.min(viewport.bottom, window.innerHeight);
      if (top >= bottom || document.hidden) return;
      paragraphs.forEach((p, i) => {
        const rect = p.getBoundingClientRect();
        if (rect.height && rect.top + shown[i] >= top - 1)
          shown[i] = Math.max(shown[i], Math.min(bottom, rect.bottom) - rect.top);
      });
      if (paragraphs.length === 3 && paragraphs.every((p, i) => shown[i] > 0 && shown[i] >= p.getBoundingClientRect().height))
        setPresented(true);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    paragraphs.forEach(p => observer.observe(p));
    area.addEventListener("scroll", measure);
    document.addEventListener("visibilitychange", measure);
    return () => {
      observer.disconnect();
      area.removeEventListener("scroll", measure);
      document.removeEventListener("visibilitychange", measure);
    };
  }, [presented]);
  useLayoutEffect(() => {
    if (!log.current || !turns.length) return;
    const index = retrying.current;
    if (index !== undefined && index < turns.length - 1) {
      log.current.querySelectorAll(".coach-turn")[index]?.scrollIntoView({ block: "nearest" });
      if (turns[index].status !== "sending") retrying.current = undefined;
    } else log.current.scrollTop = log.current.scrollHeight;
  }, [turns, ui?.message, editing]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => notify(""), 2600);
    return () => clearTimeout(timer);
  }, [toast]);

  async function send(user: string, { fromChip = false, retryIndex }: { fromChip?: boolean; retryIndex?: number } = {}) {
    if (busy.current || disabled || !user.trim() || !conversation.send) return;
    const index = retryIndex ?? turns.length;
    const previous = turns[index];
    if (retryIndex !== undefined && (previous?.status !== "failed" || !previous.retry)) return;
    // 再送時に後続のやりとり・変更後の計画を混ぜない。失敗中だけ元の送信内容を画面内に保持する。
    const request = previous?.status === "failed" && previous.retry ? previous.retry : {
      idempotencyKey: crypto.randomUUID(), materials,
      // 定型の回も本人の言葉は文脈に残す。AIの定型文は含めず、利用回数はサーバーに委ねる。
      history: coachHistory([...turns.filter(t => t.status === "success" || t.status === "fallback").slice(-20)
        .flatMap(t => {
          const message = { role: "user", text: t.user };
          return t.status === "fallback" ? [message] : [message, { role: "assistant", text: t.reply }];
        }), { role: "user", text: user }]),
    };
    const turn = { user, fromChip: previous?.fromChip ?? fromChip, idempotencyKey: request.idempotencyKey };
    function update(next: Turn) {
      setTurns(list => list.map((t, i) => i === index ? next : t));
    }
    busy.current = true;
    retrying.current = retryIndex;
    if (!previous) setInput("");
    setSending(true);
    setSaving(null);
    const pendingTurn = { ...turn, status: "sending" } as const;
    if (previous) update(pendingTurn);
    else setTurns([...turns, pendingTurn]);
    try {
      const result = await conversation.send(topic, request.materials, request.history, request.idempotencyKey);
      if (!active.current) return;
      if (!result) throw Error("壁打ちで止まりました。少し待って、もう一度試してください。");
      update({ ...turn, reply: result.text, status: result.fallback ? "fallback" : "success" });
      if (result.proposal) {
        placeCard(index);
        propose(result.proposal);
        edit(false);
      }
    } catch (e) {
      const message = publicMessage(e instanceof Error ? e.message : NETWORK_ERROR);
      if (active.current) update({ ...turn, status: "failed", retry: message === monthlyLimitError ? null : request,
        failure: message === "壁打ちの数字がありません。" ? emptyConversation(m) : message });
    } finally {
      if (active.current) {
        setSending(false);
        setUsage(undefined);
        busy.current = false;
        void readRemaining();
      }
    }
  }

  function report(notice: string) {
    setTurns(list => list.map((t, i) => i === cardIndex ? { ...t, notice } : t));
    propose(null);
  }

  function dismiss() {
    if (busy.current || locked || !card) return;
    setSaving(null);
    report("変えていません。" + card.title + "は、" + card.current + "のままです。話の続きは、そのまま書いてください。");
  }

  async function save(index?: number, reload = false) {
    if (busy.current || (!reload && locked)) return;
    if (index !== undefined && !canKeep(turns[index])) return;
    const line = index === undefined ? null : turns[index].user;
    if (!reload && line === null && !card?.change) return;
    busy.current = true;
    setSaving({ sentence: index, phase: { kind: "saving" } });
    const phase = reload ? await client.reload() : line !== null ?
      await client.save(snapshot, "chat_sentence", { state: "confirmed", origin: "chat", value: { text: line } }) :
      await client.save(snapshot, card!.key, card!.change!,undefined,card!.key==="next_step" ?
        {p_goal_id:parent.parent,p_routed:!!route && route!=="check" && !m.retired && !m.income?.funding,p_restart:false}:undefined);
    busy.current = false;
    if (!active.current) return;
    if (phase.kind !== "success" && phase.kind !== "same") {
      setSaving({ sentence: index, phase });
      return;
    }
    setSaving(null);
    if (index !== undefined) {
      select(index);
      notify(sentence ? "前の一文と入れ替えました。計画に出ます。" : "この一文を残しました。計画に出ます。");
    } else {
      report(card!.title + "を、" + card!.candidate + "に変えました。ほかの項目は変えていません。この変更は、計画の「話して残したこと」にも出ます。");
    }
  }

  const approvalCard = card && proposal && <section className="coach-approval">
    <h2>承認カード ・ 1項目だけ</h2>
    <strong>{card.title}</strong>
    <p className="coach-change">{card.current} → <b>{card.candidate}</b></p>
    {proposal.kind === "text" && (editing ?
      <textarea aria-label="今月の一歩" autoComplete="off" disabled={locked || sending} value={proposal.text}
        onChange={e => propose({ ...proposal, text: e.target.value })}/> :
      <button className="coach-link" disabled={locked || sending} onClick={() => edit(true)}>自分の言葉に直してから決める</button>)}
    {card.notes.map(note => <p key={note}>{note}</p>)}
    <p>{card.required && <>承認すると、必要な年収は <span className="coach-yen">{card.required.before}</span> → <span className="coach-yen">{card.required.after}</span> になります。</>}
      ほかの項目は変わりません。承認するまで、計画は変わっていません。</p>
    {card.error && <p role="alert">{card.error}</p>}
    {card.key==="next_step" && parent.controls}
    <button className="primary" disabled={!card.change || locked || sending || !parent.ready} onClick={() => void save()}>承認して変える</button>
    <button className="ghost" disabled={locked || sending} onClick={dismiss}>変えない</button>
  </section>;

  const blocked = saving?.phase.kind === "saving" ||
    (saving?.phase.kind === "loadFailed" && saving.phase.reason === "saved");
  function leave() {
    if (blocked) return;
    if (ui?.reload) client.abandon(saving?.sentence !== undefined ? "chat_sentence" : card!.key);
    close();
  }
  useBack("page", true, leave);
  return <section className="coach-screen">
    <div className="coach-top">
      <button className="coach-link" disabled={blocked} onClick={leave}>{topic.topic === "monthly_step" ? "‹ ホームに戻る" : "‹ 計画に戻る"}</button>
      <span role="status">
        {usage === undefined ? "確認しています…" : usage === null ? "残りの回数を確かめられませんでした" :
          "今月の残り　" + usage.remaining + "回"}
      </span>
      <h1>AIと話す</h1><p>{first.title}について</p>
    </div>
    <div className="coach-log" ref={log}>
      <div className="coach-note">
        <p>話しても、計画は変わりません。<strong>変わるのは、承認カードで1項目ずつ承認したときだけです。</strong></p>
        <p>D.O.O.R.の側では、会話の本文をデータベースに保存しません。画面を閉じる・再読み込みする・ログアウトする・別の利用者でログインし直すと消えます。残るのは、承認した変更と、選んだ一文だけです。</p>
        <p>Googleの側では、不正を防ぐなどのために、送った内容が55日間残ります。この分は、D.O.O.R.では消せません。</p>
      </div>
      {chips.length > 0 && <>
        <h2 className="coach-material-title">話すたびに、一緒に送るもの</h2>
        <div className="coach-materials">{chips.map(c => <span key={c.key}>{c.label}</span>)}</div>
      </>}
      {!empty && <Bubble>{first.text}</Bubble>}
      {!empty && !conversation.send && <p role="status">今は、ここで話すことができません。計画の項目は、「計画」から自分で変えることもできます。</p>}
      {!turns.length && !empty && <div className="coach-chips">{first.chips.map(chip =>
        <button key={chip} disabled={disabled} onClick={() => void send(chip, { fromChip: true })}>{chip}</button>)}</div>}
      {turns.map((t, index) => <div key={t.idempotencyKey} className="coach-turn">
        <div className="coach-user">{t.user}</div>
        {canKeep(t) && <div className="coach-keep">
          {selected === index && sentence === t.user ? "残した一文です" :
            <button className="coach-link" disabled={sending || locked} onClick={() => void save(index)}>
              {sentence ? "この一文に入れ替える" : "この一文を残す"}
            </button>}
        </div>}
        {t.status === "sending" && <Bubble><span className="coach-typing" role="status"><i/><i/><i/></span></Bubble>}
        {t.status === "failed" && <>
          <p role="alert">{t.failure}</p>
          {t.retry && <button className="coach-link" disabled={disabled} onClick={() => void send(t.user, { retryIndex: index })}>もう一度送る</button>}
        </>}
        {(t.status === "success" || t.status === "fallback") && <Bubble>{t.reply}</Bubble>}
        {index === cardIndex && approvalCard}
        {t.notice && <Bubble>{t.notice}</Bubble>}
      </div>)}
      {ui && <div role="alert">{ui.message}
        {ui.reload && <button className="ghost" onClick={() => void save(saving!.sentence, true)}>{ui.reload}</button>}
      </div>}
    </div>
    {toast && <div className="coach-toast" role="status">{toast}</div>}
    {limit || empty ? <div className="coach-guidance" role="status">
      {limit && <p>今月の返事は、上限の{usage.monthly_limit}回まで使いました。来月1日から、また話せます。計画の項目は、「計画」から自分で変えることもできます。</p>}
      {empty && <p>{emptyConversation(m)}</p>}
    </div> : <form className="coach-input" onSubmit={e => { e.preventDefault(); if (!composing.current) void send(input); }}>
      <textarea placeholder={placeholder} aria-label={placeholder} autoComplete="off" rows={presented ? 1 : 3}
        disabled={disabled} value={input} onChange={e => setInput(e.target.value)}
        onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
        onKeyDown={e => {
          if (e.key !== "Enter" || e.shiftKey || composing.current || e.nativeEvent.isComposing || e.keyCode === 229) return;
          e.preventDefault();
          void send(input);
        }}/>
      <button disabled={!input.trim() || disabled}>↑</button>
    </form>}
  </section>;
}
