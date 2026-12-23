import { useEffect, useState } from "react";
import { months, period, results, type GoalService, type Records } from "../lib/goals";
import { readPlan } from "../lib/readAdapter";
import type { MoneyProps } from "./PlanSummary";
import { Fold } from "./ui";

const dateLabel=(m:string)=>m.slice(0,4)+"年"+Number(m.slice(5,7))+"月";

export function DailyRecords({goals,now,tabs,initial}:MoneyProps & {goals:GoalService}) {
  const [records,set]=useState<Records>();
  const [error,fail]=useState(false);
  const [revision,reload]=useState(0);
  const [memo,write]=useState("");
  const [busy,saving]=useState(false);
  const [failed,unknown]=useState(false);
  useEffect(()=>{
    let live=true;
    fail(false);
    goals.load(now,true).then(r=>{if(live) set(r);},()=>{if(live) fail(true);});
    return ()=>{live=false;};
  },[goals,now,revision]);
  async function save() {
    if (busy || !memo.trim()) return;
    saving(true);
    unknown(false);
    try { await goals.memo(memo); write(""); }
    catch { unknown(true); }
    finally { saving(false); reload(n=>n+1); }
  }
  const {month}=months(now);
  const ended=records?.goals.filter(g=>g.status==="done" || g.period_end.slice(0,7)<month)
    .sort((a,b)=>b.period_end.localeCompare(a.period_end))??[];
  const reviews=records?.reviews??[];
  const steps=(records?.steps??[]).filter(s=>s.completed_at || s.month<month)
    .sort((a,b)=>b.month.localeCompare(a.month) || b.source_field_version-a.source_field_version);
  const prior=readPlan(initial).fields.next_step;
  const legacy=prior.month && prior.month<month && prior.text &&
    !steps.some(s=>s.source_field_version===prior.version) && (prior.state==="confirmed" || prior.state==="legacy");
  return <div className="mp"><div className="mp-flow goals daily">
    <h2 className="tab-heading">日々の記録</h2>
    {error ? <p className="msg error" role="alert">目標とメモを読み込めませんでした。
      <button className="mp-link" onClick={()=>reload(n=>n+1)}>もう一度読み込む</button></p> :
      !records ? <p role="status">読み込んでいます…</p> : <>
      <div className="mp-card weekly-memos">
        <Fold title="今週のメモ">
          <div inert={busy}>
            <textarea aria-label="今週のメモ" rows={3} placeholder="例: 面談で、来期の役割の話が出た"
              value={memo} onChange={e=>write(e.target.value)} />
            <small>思いついたときに、短くても大丈夫です。</small>
            <button className="mp-chip" disabled={!memo.trim()} onClick={()=>void save()}>残す</button>
            {failed && <p role="alert">保存結果を確認できませんでした。再読み込みして確認してください。</p>}
          </div>
        </Fold>
        {records.memos.map(({created_at,text},i)=>{
          const date=new Date(created_at);
          return <p className="mp-words" key={i}><small>{date.getFullYear()}年{date.getMonth()+1}月{date.getDate()}日</small>{text}</p>;
        })}
      </div>
      {reviews.map((r,i)=>{
        const title=dateLabel(r.month)+"の振り返り";
        const content=<>
          {r.step_note && <p>{r.step_note}</p>}
          {([["memo","メモ"],["good","よかったこと"],["more","次に活かすこと"]] as const)
            .map(([k,label])=>r[k] && <div className="review-block" key={k}><small>{label}</small><p>{r[k]}</p></div>)}
          {r.step_result && !steps.some(s=>s.reflection_id===r.id) && <small>{results[r.step_result]}</small>}
        </>;
        return i ? <Fold key={r.month} title={title}>{content}</Fold> :
          <section key={r.month} className="mp-card"><h2>{title}</h2>{content}</section>;
      })}
      {(!!steps.length || legacy) && <section className="mp-card">
        <h2 className="history-title">終わった一歩</h2>
        {legacy && <p><small>{dateLabel(prior.month!)}</small>{prior.text}</p>}
        {steps.map(s=>{
          const result=s.reflection_id && reviews.find(r=>r.id===s.reflection_id)?.step_result;
          return <p key={s.id}><small>{dateLabel(s.month)}</small>{s.text}
            {result ? <small>{results[result]}</small> : s.completed_at && <small>完了</small>}</p>;
        })}
      </section>}
      {!!ended.length && <section className="mp-card"><h2 className="history-title">終わった目標</h2>
        {ended.map(g=><p key={g.id}><small>{period(g,true)}</small>{g.text}
          <small>{g.status==="done"?"完了":"期間終了"}</small></p>)}
      </section>}
    </>}
  </div>{!busy && tabs}</div>;
}
