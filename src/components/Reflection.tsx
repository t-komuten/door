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

export function Reflection({goals,snapshot,now,context,records,usage,saved,close}:Props) {
  // 応答喪失後も、閉じるまで同じ予約キーを使う。材料や保存データには含めない。
  const [draftKey] = useState(()=>crypto.randomUUID());
  const [page,show] = useState(1);
  const [result,choose] = useState<Review["result"]>(null);
  const [note,write] = useState("");
  const [draft,setDraft] = useState<ReflectionDraft|null>(null);
  const [custom,edit] = useState<string|null>(null);
  const [finalStep,finish] = useState<string|null>(null);
  const [balance,setBalance] = useState<Awaited<ReturnType<typeof usage>>>(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [fallback,setFallback] = useState(false);
  const {month,previous} = months(now);
  const parent=useGoalChoice(month,records.goals);
  const memos = records.memos.filter(m=>localMonth(new Date(m.created_at))===previous).map(m=>m.text);
  const targets = records.goals.filter(g=>g.period_start.slice(0,7)<=previous &&
    g.period_end.slice(0,7)>=previous).map(g=>g.text);
  useEffect(()=>{
    let live = true;
    if (page===1) void usage().then(n=>{if (live) setBalance(n);}).catch(()=>{});
    window.scrollTo(0,0);
    return ()=>{live=false;};
  },[page,usage]);
  function back() {
    if (busy) return;
    setError("");
    if (page===4 || page===1) close();
    else show(page-1);
  }
  useBack("page",page===4 ? 1 : page,back);

  async function prepare(ai:boolean) {
    if (busy || (context.prior && !result)) return;
    setBusy(true);
    const input:ReflectionInput = {step:context.prior,completion:context.completion,memos,goals:targets,
      progress:result && results[result],note};
    const answer = ai ? await goals.draft(input,draftKey).catch(()=>null) : null;
    const [step,reason] = context.fallback;
    setDraft(answer ?? {memo:memos.join("\n"),good:"",more:"",step,reason});
    setFallback(ai && !answer);
    edit(null); setBusy(false); show(2);
  }

  async function save(step:string|null) {
    if (busy || !draft) return;
    setBusy(true); setError("");
    try {
      const failure = await goals.finish(snapshot,now,{result,note,memo:draft.memo,good:draft.good,more:draft.more,step,
        parent:parent.parent,routed:context.routed,reviewed:context.reviewed});
      if (failure) { setError(failure); return; }
      finish(step); setDraft(null); saved(); show(4);
    } finally { setBusy(false); }
  }

  const ready = !context.prior || !!result;
  return <div className="mp"><div className="mp-flow goals reflection" data-step={page}>
    <div className="mp-head">
      {page<4 && <button disabled={busy} onClick={back}>‹ 戻る</button>}
      {page<4 && <small>{page} / 3</small>}
      <button disabled={busy} onClick={close}>閉じる</button>
    </div>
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
        <label>書き足したいこと（任意）
          <textarea rows={3} value={note} onChange={e=>write(e.target.value)} placeholder="例: 話を聞く時間を取りたい" />
        </label>
      </section>
      <section className="mp-card">
        <strong>AIで下書きを作るとき</strong>
        <small>材料: {context.prior && "先月の一歩と完了条件・"}先月のメモ{memos.length}件・この期間の目標{targets.length}件・
          {context.prior && "選んだ進み具合と"}ここに書いた言葉をGoogleに送ります。</small>
        <small>Googleの側では、不正を防ぐなどのために、送った内容が55日間残ります。この分は、D.O.O.R.では消せません。</small>
        {balance && <small>今月の残り　{balance.remaining}回（月{balance.monthly_limit}回まで）</small>}
        <button className="primary" disabled={!ready || busy || balance?.remaining===0} onClick={()=>prepare(true)}>
          {busy ? "下書きを作っています…" : "AIで下書きを作る"}</button>
        <button className="ghost" disabled={!ready || busy} onClick={()=>prepare(false)}>AIを使わずに進む</button>
      </section>
    </>}
    {page===2 && draft && <>
      <h2>先月の振り返り</h2>
      {fallback && <div><small role="status">AIの下書きを用意できませんでした。メモから続けられます。</small></div>}
      {blocks.map(([key,title])=><section className="mp-card tentative" key={key}>
        <div className="mp-head"><label htmlFor={"block-"+key}>{title}</label><span className="mp-pill">仮案</span>
          <button className="mp-link" aria-label={title+"を消す"} disabled={!draft[key]} onClick={()=>setDraft({...draft,[key]:""})}>消す</button></div>
        <textarea id={"block-"+key} rows={3} value={draft[key]} placeholder="空のままでも大丈夫です"
          onChange={e=>setDraft({...draft,[key]:e.target.value})} />
      </section>)}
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
