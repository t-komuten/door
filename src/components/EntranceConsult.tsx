import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { coachHistory } from "../lib/coachCheck";
import type { EntranceTopic } from "../lib/coachPlan";
import { NETWORK_ERROR, publicMessage } from "../lib/submission";
import type { Conversation } from "./CoachScreen";

type Reply = { text: string; fallback: boolean };
export type Consultation = {
  usage: Conversation["usage"];
  send: null | ((topic: EntranceTopic, history: ReturnType<typeof coachHistory>) => Promise<Reply | null>);
};
type Turn = { user: string; reply?: Reply; error?: string };
type Props = { topic: EntranceTopic; initial: string; client: Consultation; close: () => void };
const limitMessage = "今月の壁打ち上限に達しました。";

// シートを開く操作は同意ではない。拡大時も各段落の先頭から末尾まで提示した後に解禁する。
function useNotice() {
  const area = useRef<HTMLDivElement>(null);
  const [presented, setPresented] = useState(false);
  useEffect(() => {
    if (presented) return;
    const log = area.current!;
    const paragraphs = [...log.querySelectorAll(".coach-note p")];
    const shown = paragraphs.map(() => 0);
    function measure() {
      const rect = log.getBoundingClientRect();
      const top = Math.max(0, rect.top), bottom = Math.min(window.innerHeight, rect.bottom);
      if (document.hidden || top >= bottom) return;
      paragraphs.forEach((p, i) => {
        const box = p.getBoundingClientRect();
        if (box.height && box.top + shown[i] >= top - 1)
          shown[i] = Math.max(shown[i], Math.min(bottom, box.bottom) - box.top);
      });
      if (paragraphs.length === 3 && paragraphs.every((p, i) => shown[i] > 0 && shown[i] >= p.getBoundingClientRect().height))
        setPresented(true);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(log);
    paragraphs.forEach(p => observer.observe(p));
    log.addEventListener("scroll", measure);
    const sheet = log.parentElement!;
    sheet.addEventListener("animationend", measure);
    document.addEventListener("visibilitychange", measure);
    return () => {
      observer.disconnect();
      log.removeEventListener("scroll", measure);
      sheet.removeEventListener("animationend", measure);
      document.removeEventListener("visibilitychange", measure);
    };
  }, [presented]);
  return { area, presented };
}

// 保存クライアントや入口の下書きは受け取らず、閉じるたびに発言・履歴をまとめて破棄する。
export function EntranceConsult({ topic, initial, client, close }: Props) {
  const title = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const { area, presented } = useNotice();
  const [input, write] = useState(initial);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [remaining, setRemaining] = useState<number | null>();
  const active = useRef(false);
  const refreshId = useRef(0);
  const busy = useRef(false);
  const composing = useRef(false);
  const last = turns.at(-1);
  const sending = !!last && !last.reply && !last.error;
  const limit = remaining === 0 || last?.error === limitMessage;
  const disabled = !presented || remaining === undefined || limit || sending || !client.send;
  const heading = topic.entrance.question_heading;

  async function refresh() {
    const id = ++refreshId.current;
    const usage = await client.usage().catch(() => null);
    if (active.current && id === refreshId.current) setRemaining(usage?.remaining ?? null);
  }

  useLayoutEffect(() => {
    const el = dialog.current!;
    const root = document.documentElement;
    const old = root.style.overflow;
    root.style.overflow = "hidden";
    el.showModal();
    el.querySelector("h2")?.focus({ preventScroll: true });
    const viewport = window.visualViewport;
    function resize() {
      if (!viewport) return;
      el.style.height = viewport.height + "px";
      el.style.top = viewport.offsetTop + "px";
    }
    resize();
    viewport?.addEventListener("resize", resize);
    viewport?.addEventListener("scroll", resize);
    window.addEventListener("pagehide", close);
    active.current = true;
    void refresh();
    return () => {
      active.current = false;
      window.removeEventListener("pagehide", close);
      viewport?.removeEventListener("resize", resize);
      viewport?.removeEventListener("scroll", resize);
      el.close();
      root.style.overflow = old;
    };
  }, []);

  useLayoutEffect(() => {
    if (area.current && turns.length) area.current.scrollTop = area.current.scrollHeight;
  }, [turns, area, limit]);

  async function send() {
    if (disabled || busy.current || composing.current || !input.trim() || !client.send) return;
    const history = coachHistory([...turns.filter(t => t.reply !== undefined).slice(-20).flatMap(t => {
      const user = { role: "user", text: t.user };
      return t.reply!.fallback ? [user] : [user, { role: "assistant", text: t.reply!.text }];
    }), { role: "user", text: input }]);
    busy.current = true;
    write("");
    setTurns([...turns, { user: input }]);
    let turn: Turn;
    try {
      const reply = await client.send(topic, history);
      if (!reply) throw Error("壁打ちで止まりました。少し待って、もう一度試してください。");
      turn = { user: input, reply };
    } catch (error) {
      turn = { user: input, error: publicMessage(error instanceof Error ? error.message : NETWORK_ERROR) };
    }
    if (!active.current) return;
    if (turn.error) write(current => current === "" ? input : current);
    setTurns([...turns, turn]);
    setRemaining(undefined);
    busy.current = false;
    await refresh();
  }

  const error = last?.error ?? (limit ? limitMessage : !client.send ? "今は、ここで話すことができません。" : null);
  return <dialog ref={dialog} className="fe-dialog" aria-labelledby={title} aria-modal="true"
    onCancel={e => { e.preventDefault(); close(); }}
    onClick={e => { if (e.target === dialog.current) close(); }}>
    <section className="fe-sheet consult">
      <div className="consult-top">
        <h2 id={title} tabIndex={-1}>D.O.O.R.に質問する</h2>
        <button className="fe-link" onClick={close}>質問に戻る</button>
        <span role="status">{remaining === undefined ? "確認しています…" : remaining === null ?
          "残りの回数を確かめられませんでした" : "今月の残り　" + remaining + "回"}</span>
      </div>
      <div className="fe-body" ref={area}>
        <div className="coach-note">
          <p>{heading ? "いまの質問は「" + heading + "」です。閉じれば、その質問に戻ります。" : "閉じれば、元の画面に戻ります。"}</p>
          <p>{heading ? "聞くと、書いた言葉、いまの質問、ここまでに答えた内容をGoogleに送ります。" :
            "聞くと、書いた言葉と、ここまでに答えた内容をGoogleに送ります。"}</p>
          <p>D.O.O.R.の側では、相談の本文をデータベースに保存しません。閉じる・再読み込みする・ログアウトする・別の利用者でログインし直すと消えます。Googleの側では、不正を防ぐなどのために、送った内容が55日間残ります。この分は、D.O.O.R.では消せません。</p>
        </div>
        {!turns.length && <p>分からないことを、聞いてください。相談をしても、答えも計画も変わりません。</p>}
        <div role="log">{turns.map((turn, i) => <div key={i}>
          <div className="coach-user">{turn.user}</div>
          {turn.reply ? <p className="consult-reply">{turn.reply.text}</p> : !turn.error &&
            <div className="coach-typing"><i/><i/><i/></div>}
        </div>)}</div>
        {/* 通信失敗だけは保存も保証できない。エラーコードがないため NETWORK_ERROR の文言と完全一致で判定する。 */}
        {error && <div role="alert">{error}
          {error !== NETWORK_ERROR && <p>「質問に戻る」で閉じれば、質問にはこのまま答えていけます。</p>}
        </div>}
      </div>
      {!presented && <p className="consult-hint">上の説明を下までスクロールすると、書けるようになります</p>}
      <form className="fe-footer" onSubmit={e => { e.preventDefault(); void send(); }}>
        <input aria-label="質問だけ書けます" placeholder="質問だけ書けます" autoComplete="off"
          value={input} disabled={disabled} onChange={e => write(Array.from(e.target.value).slice(0, 2000).join(""))}
          onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
          onKeyDown={e => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing && !composing.current && e.keyCode !== 229) {
              e.preventDefault();
              void send();
            }
          }} />
        <button className="primary" disabled={disabled || !input.trim()}>聞く</button>
      </form>
    </section>
  </dialog>;
}
