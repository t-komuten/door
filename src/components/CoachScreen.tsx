import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { coachHistory, type Proposal } from "../lib/coachCheck";
import type { CoachMaterials } from "../lib/coachMaterials";
import { approval, materialsFor, opening, type Topic } from "../lib/coachPlan";
import { controls, textError, type FieldClient, type Phase } from "../lib/fieldSave";
import { pending } from "../lib/moneyAmounts";
import { localMonth, moneySummary } from "../lib/moneySummary";
import { NETWORK_ERROR, publicMessage } from "../lib/submission";
import type { Snapshot } from "../lib/userData";

type Answer = { text: string; proposal: Proposal | null; fallback: boolean };
export type Conversation = {
  remaining: () => Promise<number | null>;
  send: null | ((topic: Topic, materials: CoachMaterials, history: ReturnType<typeof coachHistory>) => Promise<Answer | null>);
};
type Props = {
  snapshot: Snapshot; client: FieldClient; now: Date; conversation: Conversation; topic: Topic; close: () => void;
};
type Turn = { user: string; reply?: string; failure?: string; notice?: string };
type Saving = { phase: Phase; sentence?: number };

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
export function CoachScreen({ snapshot, client, now, conversation, topic, close }: Props) {
  const month = localMonth(now);
  const m = useMemo(() => moneySummary(snapshot, month), [snapshot, month]);
  const materials = useMemo(() => materialsFor(snapshot, m), [snapshot, m]);
  const [first] = useState(() => opening(topic, m, materials));
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [remaining, setRemaining] = useState<number | null>();
  const [proposal, propose] = useState<Proposal | null>(null);
  const [editing, edit] = useState(false);
  const [saving, setSaving] = useState<Saving | null>(null);
  const [toast, notify] = useState(false);
  const [cardIndex, placeCard] = useState<number>();
  const [selected, select] = useState<number>();
  const active = useRef(false);
  const busy = useRef(false);
  const usageRequest = useRef(0);
  const composing = useRef(false);
  const log = useRef<HTMLDivElement>(null);
  const card = useMemo(() => proposal && approval(snapshot, m, month, proposal), [proposal, snapshot, m, month]);
  const ui = saving && controls(saving.phase, card?.title ?? "残した一文", true);
  const locked = !!ui?.reload || saving?.phase.kind === "saving" || saving?.phase.kind === "stale";
  const empty = !materials.numberChips.length;
  const disabled = sending || locked || empty || remaining === undefined || remaining === 0 || !conversation.send;
  const sentence = pending(m.f.chat_sentence) ? null : m.f.chat_sentence.text;

  async function readRemaining() {
    const request = ++usageRequest.current;
    const n = await conversation.remaining().catch(() => null);
    if (active.current && usageRequest.current === request) setRemaining(n);
  }
  useLayoutEffect(() => {
    active.current = true;
    window.scrollTo(0, 0);
    void readRemaining();
    return () => { active.current = false; };
  }, []);
  useLayoutEffect(() => {
    if (log.current && turns.length) log.current.scrollTop = log.current.scrollHeight;
  }, [turns, ui?.message, editing]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => notify(false), 2600);
    return () => clearTimeout(timer);
  }, [toast]);

  async function send(user: string) {
    if (busy.current || disabled || !user.trim() || !conversation.send) return;
    busy.current = true;
    setInput("");
    setSending(true);
    setSaving(null);
    setTurns([...turns, { user }]);
    const history = coachHistory([...turns.filter(t => !t.failure).slice(-20).flatMap(t => t.reply ?
      [{ role: "user", text: t.user }, { role: "assistant", text: t.reply }] : []), { role: "user", text: user }]);
    try {
      const result = await conversation.send(topic, materials, history);
      if (!active.current) return;
      if (!result) throw Error("返事の内容を確認できませんでした。");
      setTurns([...turns, { user, reply: result.text,
        failure: result.fallback ? "返事を作れなかったため、定型の文を表示しています。" : undefined }]);
      if (result.proposal) {
        placeCard(turns.length);
        propose(result.proposal);
        edit(false);
      }
    } catch (e) {
      if (active.current) setTurns([...turns, { user, failure: publicMessage(e instanceof Error ? e.message : NETWORK_ERROR) }]);
    } finally {
      if (active.current) {
        setSending(false);
        setRemaining(undefined);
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
    if (busy.current || locked) return;
    setSaving(null);
    report("変えていません。");
  }

  async function save(index?: number, reload = false) {
    if (busy.current || (!reload && locked)) return;
    const line = index === undefined ? null : turns[index].user;
    if (!reload && (line !== null ? textError(line) : !card?.change)) return;
    busy.current = true;
    setSaving({ sentence: index, phase: { kind: "saving" } });
    const phase = reload ? await client.reload() : line !== null ?
      await client.save(snapshot, "chat_sentence", { state: "confirmed", origin: "chat", value: { text: line } }) :
      await client.save(snapshot, card!.key, card!.change!);
    busy.current = false;
    if (!active.current) return;
    if (phase.kind !== "success" && phase.kind !== "same") {
      setSaving({ sentence: index, phase });
      return;
    }
    setSaving(null);
    if (index !== undefined) {
      select(index);
      notify(true);
    } else {
      report(phase.kind === "same" ? controls(phase, card!.title, true).message :
        "変えました。" + card!.title + "は「" + card!.candidate + "」です。変えたことだけが残ります。ほかの項目は変えていません。");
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
    <p>{card.required && <>計算し直すと、平均して必要な年収は{card.required}になります。</>}
      ほかの項目は変わりません。承認するまで、計画は変わっていません。</p>
    {card.error && <p role="alert">{card.error}</p>}
    <button className="primary" disabled={!card.change || locked || sending} onClick={() => void save()}>承認して変える</button>
    <button className="ghost" disabled={locked || sending} onClick={dismiss}>変えない</button>
  </section>;

  return <section className="coach-screen">
    <div className="coach-top">
      <button className="coach-link" disabled={saving?.phase.kind === "saving" ||
        (saving?.phase.kind === "loadFailed" && saving.phase.reason === "saved")} onClick={() => {
        if (ui?.reload) client.abandon(saving?.sentence !== undefined ? "chat_sentence" : card!.key);
        close();
      }}>‹ まとめに戻る</button>
      <span role="status">{remaining === undefined ? "確認しています…" : remaining === null ?
        "残り回数を確認できませんでした。" : remaining === 0 ? "今月の壁打ち上限に達しました。" : "今月はあと" + remaining + "回"}</span>
      <h1>D.O.O.R.と話す</h1><p>{first.title}について</p>
    </div>
    <div className="coach-log" ref={log}>
      <div className="coach-note">
        会話は計画を変えません。変えるのは、1項目ずつの承認カードだけです。返事は月30回までです。
        D.O.O.R.はデータベースに会話本文を保存しません。画面を閉じるか、再読み込み・ログアウト・利用者の切り替えで会話は消えます。残るのは承認した変更と、選んだ一文だけです。
        <div>GoogleのAIに、下の項目と話題、直近の会話（最大20往復）を送ります。Googleの側では、不正を防ぐなどのために、送った内容が55日間残ります。この分は、D.O.O.R.では消せません。
        </div>
      </div>
      <div className="coach-materials">{[...materials.numberChips, ...materials.wordChips].map(c =>
        <span key={c.key}>{c.label}</span>)}</div>
      {empty ? <Bubble>話す材料になる数字がまだありません。まとめで今の年収や資産を入れると、ここで話せます。</Bubble> :
        <Bubble>{first.text}</Bubble>}
      {!empty && !conversation.send && <p role="status">今は壁打ちを利用できません。</p>}
      {!turns.length && !empty && <div className="coach-chips">{first.chips.map(chip =>
        <button key={chip} disabled={disabled} onClick={() => void send(chip)}>{chip}</button>)}</div>}
      {turns.map((t, index) => <div key={index} className="coach-turn">
        <div className="coach-user">{t.user}</div>
        <div className="coach-keep">
          {selected === index && sentence === t.user ? "残した一文です" : textError(t.user) ?
            "残せるのは500文字までです。" : <>
              {sentence && <span>前の一文と置き換わります。</span>}
              <button className="coach-link" disabled={sending || locked} onClick={() => void save(index)}>この一文を残す</button>
            </>}
        </div>
        {t.failure && <p role="alert">{t.failure} 発言はこの画面に残っています。</p>}
        {t.reply && <Bubble>{t.reply}</Bubble>}
        {index === cardIndex && approvalCard}
        {t.notice && <Bubble>{t.notice}</Bubble>}
      </div>)}
      {sending && <Bubble><span className="coach-typing" role="status"><i/><i/><i/></span></Bubble>}
      {ui && <div role="alert">{ui.message}
        {ui.reload && <button className="ghost" onClick={() => void save(saving!.sentence, true)}>{ui.reload}</button>}
      </div>}
    </div>
    {toast && <div className="coach-toast" role="status">この一文だけ残します</div>}
    <form className="coach-input" onSubmit={e => { e.preventDefault(); if (!composing.current) void send(input); }}>
      <textarea placeholder="自由に書いてください" aria-label="自由に書いてください" autoComplete="off" rows={1}
        disabled={disabled} value={input} onChange={e => setInput(e.target.value)}
        onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
        onKeyDown={e => {
          if (e.key !== "Enter" || e.shiftKey || composing.current || e.nativeEvent.isComposing || e.keyCode === 229) return;
          e.preventDefault();
          void send(input);
        }}/>
      <button disabled={!input.trim() || disabled}>↑</button>
    </form>
  </section>;
}
