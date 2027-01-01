import { useGoalChoice } from "./GoalChoice";
import { useEffect, useState } from "react";
import type { ReflectionDraft, ReflectionInput } from "../lib/coachCheck";
import { months, results, type GoalService, type Records, type Review } from "../lib/goals";
import { localMonth } from "../lib/moneySummary";
import type { Snapshot } from "../lib/userData";
import type { GoalContext } from "./GoalArea";
import type { Conversation } from "./CoachScreen";
import { useBack } from "./PlanHistory";

type Props = {
  goals:GoalService; snapshot:Snapshot; now:Date; context:GoalContext; records:Records;
  usage:Conversation["usage"]; saved:()=>void; close:()=>void;
};
const blocks = [["memo","先月のメモ"],["good","よかったこと"],["more","次に活かすこと"]] as const;

type Block = typeof blocks[number][0];
type Draft = ReflectionDraft & {
  note:string; result:Review["result"]; ai:boolean;
  source:Partial<Record<Block,"ai"|"note">>;
};

export function Reflection({goals,snapshot,now,context,records,usage,saved,close}:Props) {
  // 応答喪失後も、閉じるまで同じ予約キーを使う。材料や保存データには含めない。
  const [draftKey] = useState(()=>crypto.randomUUID());
  const [page,show] = useState(1);
  const [result,choose] = useState<Review["result"]>(null);
  const [note,write] = useState("");
  const [draft,setDraft] = useState<Draft|null>(null);
  const [expanded,expand] = useState<Partial<Record<Block,boolean>>>({});
  const [disclosing,disclose] = useState(false);
  const [custom,edit] = useState<string|null>(null);
  const [finalStep,finish] = useState<string|null>(null);
  const [balance,setBalance] = useState<Awaited<ReturnType<typeof usage>>>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [fallback,setFallback] = useState(false);
  const {month,previous} = months(now);
  const parent=useGoalChoice(month,records.goals);
  const memos = records.memos.filter(m=>localMonth(new Date(m.created_at))===previous).map(m=>m.text);
  const targets = records.goals.filter(g=>g.period_start.slice(0,7)<=previous &&
    g.period_end.slice(0,7)>=previous).map(g=>g.text);
  const ready = !context.prior || !!result;
  const skipWords = !memos.length && !note.trim();
  const monthLabel = Number(previous.slice(5))+"月";
  useEffect(()=>{
    let live = true;
    if (disclosing) void usage().catch(()=>null).then(n=>{if (live) setBalance(n);});
    window.scrollTo(0,0);
    return ()=>{live=false;};
  },[page,disclosing,usage]);
  function back() {
    if (busy) return;
    setError("");
    if (disclosing) disclose(false);
    else if (page===4 || page===1) close();
    else show(page===3 && skipWords ? 1 : page-1);
  }
  // ブラウザの戻るも、実際に通った画面だけをたどる。
  useBack("page",page===4 ? 1 : page===3 && skipWords ? 2 : page+Number(disclosing),back);

  function prepare() {
    if (!ready || busy) return;
    if (!draft || draft.note!==note || draft.result!==result) {
      const [step,reason] = context.fallback;
      const memo = (note.trim() ? [...memos,note] : memos).join("\n");
      setDraft({note,result,memo,good:"",more:"",step,reason,ai:false,source:{}});
      setFallback(false);
      expand({});
      edit(null);
    }
    show(skipWords ? 3 : 2);
  }

  async function requestDraft() {
    if (!draft || busy || !disclosing || !balance?.remaining) return;
    setBusy(true);
    const input:ReflectionInput = {step:context.prior,completion:context.completion,memos,goals:targets,
      progress:result && results[result],note};
    const answer = await goals.draft(input,draftKey).catch(()=>null);
    if (answer) {
      // 週次メモがないとAIのmemoは空。原文の表示と保存先を分けて二重記録を防ぐ。
      const source:Draft["source"] = {};
      for (const [key] of blocks) if (answer[key]) source[key]="ai";
      if (!memos.length && !answer.memo) source.memo="note";
      setDraft({...answer,note,result,ai:true,source,memo:source.memo==="note" ? note : answer.memo});
      expand({});
      edit(null);
    }
    // 失敗時は手入力の3欄と一歩の候補をそのまま残す。
    setFallback(!answer);
    setBusy(false);
    disclose(false);
  }

  function change(key:Block,value:string) {
    if (!draft) return;
    setDraft({...draft,[key]:value,source:{...draft.source,[key]:undefined}});
  }

  async function save(step:string|null) {
    if (busy || !draft) return;
    setBusy(true); setError("");
    try {
      const failure = await goals.finish(snapshot,now,{result,note:draft.ai ? note : "",
        memo:draft.source.memo==="note" ? "" : draft.memo,good:draft.good,more:draft.more,step,
        parent:parent.parent,routed:context.routed,reviewed:context.reviewed});
      if (failure) { setError(failure); return; }
      finish(step); setDraft(null); saved(); show(4);
    } finally { setBusy(false); }
  }

  return <div className="mp"><div className="mp-flow goals reflection" data-step={page}>
    <div className="mp-head">
      {page<4 && <button disabled={busy} onClick={back}>‹ 戻る</button>}
      <button disabled={busy} onClick={close}>閉じる</button>
    </div>
    {page<4 && <ol className="reflection-progress">
      {["先月のこと","残す言葉","今月の一歩"].map((title,i)=>
        <li key={title} aria-current={page===i+1 ? "step" : undefined}>{title}</li>)}
    </ol>}
    {page===1 && <>
      <section className="mp-card" inert={busy}>
        <h2><small>先月の一歩は、どこまで進みましたか</small></h2>
        {context.prior ? <>
          <p className="mp-lead">{context.prior}</p>
          <small>ここまでできたら完了</small>{context.completion}
          <div className="mp-chips">
            {(Object.keys(results) as (keyof typeof results)[]).map(k=>
              <button key={k} className="mp-chip" aria-pressed={result===k} onClick={()=>choose(k)}>{results[k]}</button>)}
          </div>
          {result && <p role="status">分かりました。</p>}
        </> : <p>先月の一歩は決めていません。そのまま進めます。</p>}
      </section>
      <section className="mp-card reflection-note">
        <label htmlFor="reflection-note">{monthLabel}のこと（任意）</label>
        <small id="note-hint">書いた文は、そのまま振り返りに残ります</small>
        <textarea id="reflection-note" aria-describedby="note-hint" rows={4} value={note}
          onChange={e=>write(e.target.value)} placeholder="例: 話を聞く時間を取りたい" />
        {!!memos.length && <div className="reflection-memos">
          <small>先月のメモ</small>
          {memos.map((memo,i)=><p className="mp-words" key={i}>{memo}</p>)}
        </div>}
      </section>
      <button className="primary" disabled={!ready || busy} onClick={prepare}>次へ</button>
    </>}
    {page===2 && disclosing && <section className="mp-card reflection-consent">
      <h2>AIで下書きを作るとき</h2>
      <p>次の材料をGoogleに送ります。</p>
      <ul>
        {context.prior && <li>先月の一歩と完了条件・選んだ進み具合</li>}
        <li>先月のメモ {memos.length}件</li>
        <li>この期間の目標 {targets.length}件</li>
        {note && <li>「{monthLabel}のこと」に書いた言葉</li>}
      </ul>
      <small>Googleの側では、不正を防ぐなどのために、送った内容が55日間残ります。この分は、D.O.O.R.では消せません。</small>
      <p role="status">{balance===undefined ? "確認しています…" : balance===null ? "残りの回数を確かめられませんでした" :
        "今月の残り　"+balance.remaining+"回（月"+balance.monthly_limit+"回まで）"}</p>
      <button className="primary" disabled={busy || !balance?.remaining} onClick={requestDraft}>
        {busy ? "下書きを作っています…" : "送信して下書きを作る"}</button>
    </section>}
    {page===2 && draft && !disclosing && <>
      {fallback && <div><small role="status">AIの下書きを用意できませんでした。メモから続けられます。</small></div>}
      {blocks.map(([key,title])=>{
        const hasText = !!draft[key].trim();
        const tentative = draft.source[key]==="ai";
        if (key!=="memo" && !hasText && !expanded[key]) {
          return <button key={key} className="add-block" onClick={()=>expand({...expanded,[key]:true})}>＋ {title}を足す</button>;
        }
        return <section className={tentative ? "mp-card tentative" : "mp-card"} key={key}>
          <div className="mp-head"><label htmlFor={"block-"+key}>{title}</label>
            {tentative && <span className="mp-pill">仮案</span>}
            {hasText && <button className="mp-link" aria-label={title+"を消す"} onClick={()=>{
              change(key,""); expand({...expanded,[key]:false});
            }}>消す</button>}</div>
          <textarea id={"block-"+key} rows={3} value={draft[key]} placeholder="空のままでも大丈夫です"
            onFocus={()=>expand({...expanded,[key]:true})}
            onChange={e=>change(key,e.target.value)} />
        </section>;
      })}
      {!draft.ai && <button className="ghost" onClick={()=>{setBalance(undefined);disclose(true);}}>AIで下書きを作る</button>}
      <button className="primary" onClick={()=>show(3)}>今月の一歩へ</button>
    </>}
    {page===3 && draft && <section className="mp-card" inert={busy}>
      <h2>今月の一歩</h2>
      <div className="tentative">
        <span className="mp-pill">仮案</span>
        <p className="mp-lead">{draft.step}</p>
        <small>{context.first ? "1年目の『"+context.first+"』につながります" : draft.reason}</small>
      </div>
      {context.current && <p>一歩を選ぶと、今月の「{context.current}」と入れ替わります。</p>}
      <p>選ぶと、振り返りも一緒に残します。</p>
      {parent.controls}
      {custom===null ? <>
        <button className="primary" disabled={!parent.ready} onClick={()=>save(draft.step)}>これにする</button>
        <button className="mp-link" onClick={()=>edit("")}>自分で書く</button>
      </> : <>
        <textarea aria-label="今月の一歩" placeholder={draft.step} value={custom} onChange={e=>edit(e.target.value)} />
        <button className="primary" disabled={!parent.ready || !custom.trim()} onClick={()=>save(custom.trim())}>この一歩にする</button>
        <button className="mp-link" onClick={()=>edit(null)}>候補に戻る</button>
      </>}
      <button className="mp-link" onClick={()=>save(null)}>今月は決めない（振り返りだけ残す）</button>
      {error && <p role="alert">{error}</p>}
    </section>}
    {page===4 && <section className="mp-card done-scenes">
      <h2>振り返りを残しました</h2>
      {finalStep && <p className="mp-lead">{finalStep}</p>}
    </section>}
  </div></div>;
}
