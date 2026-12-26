import { useEffect, useRef, useState } from "react";
import { months, period, results, type GoalService, type Records } from "../lib/goals";
import { readPlan } from "../lib/readAdapter";
import { localMonth } from "../lib/moneySummary";
import type { MoneyProps } from "./PlanSummary";

const dateLabel=(m:string)=>m.slice(0,4)+"年"+Number(m.slice(5,7))+"月";
const day=(date:Date)=>localMonth(date)+"-"+String(date.getDate()).padStart(2,"0");
function week(d:Date) {
  return new Date(d.getFullYear(),d.getMonth(),d.getDate()-(d.getDay()+6)%7);
}

// One queue per signed-in editing session. A tab switch must not cancel a pending save.
export function useWeeklyDraft(goals:GoalService) {
  const [value,write]=useState("");
  const [failed,fail]=useState(false);
  const [revision,refresh]=useState(0);
  const ref=useRef({session:"",date:"",expected:null as string|null,
    latest:"",saved:"",saving:false,timer:0});
  async function flush() {
    const d=ref.current;
    const text=d.latest;
    if (d.saving) return;
    if (d.saved===text) {fail(false);return;}
    if (!text.trim()) {fail(!!d.saved);return;}
    d.saving=true;
    try {
      d.session ||= crypto.randomUUID();
      d.expected=await goals.memo(d.session,text,d.date,d.expected);
      d.saved=text;
      fail(false);
      refresh(n=>n+1);
    } catch {fail(true);}
    finally {
      d.saving=false;
      if (text!==d.latest) schedule();
    }
  }
  function schedule() {
    clearTimeout(ref.current.timer);
    ref.current.timer=window.setTimeout(flush,500);
  }
  useEffect(()=>()=>{
    clearTimeout(ref.current.timer);
  },[]);
  const monday=day(week(new Date()));
  useEffect(()=>{
    const d=ref.current;
    if(d.date && day(week(new Date(d.date+"T12:00:00")))!==monday && d.saved===d.latest && !d.saving) {
      d.session="";d.date="";d.expected=null;d.latest=d.saved="";write("");
    }
  },[monday,revision]);
  return {value,failed,flush,revision,expected:ref.current.expected,change:(text:string)=>{
    const d=ref.current;
    const now=new Date();
    if(!d.date || day(week(new Date(d.date+"T12:00:00")))===day(week(now))) d.date=day(now);
    ref.current.latest=text;
    write(text);schedule();
  }};
}

export function DailyRecords({goals,now,tabs,initial,draft}:MoneyProps & {goals:GoalService;draft:ReturnType<typeof useWeeklyDraft>}) {
  const [records,set]=useState<Records>();
  const [error,fail]=useState(false);
  const [revision,reload]=useState(0);
  useEffect(()=>{
    let live=true;
    fail(false);
    goals.load(now,true).then(r=>{if(live) set(r);},()=>{if(live) fail(true);});
    return ()=>{live=false;};
  },[goals,now,revision,draft.revision]);
  const {month}=months(now);
  const ended=records?.goals.filter(g=>g.status==="done" || g.period_end.slice(0,7)<month)
    .sort((a,b)=>b.period_end.localeCompare(a.period_end))??[];
  const steps=(records?.steps??[]).filter(s=>s.completed_at || s.month<month)
    .sort((a,b)=>b.month.localeCompare(a.month) || b.source_field_version-a.source_field_version);
  const prior=readPlan(initial).fields.next_step;
  const legacy=prior.month && prior.month<month && prior.text &&
    !steps.some(s=>s.source_field_version===prior.version) && (prior.state==="confirmed" || prior.state==="legacy");
  const insights=records?.insights.filter(r=>localMonth(new Date(r.created_at))===month)??[];
  const monday=week(new Date());
  const previous=new Date(monday); previous.setDate(monday.getDate()-7);
  function insight({created_at,text}:Records["insights"][number],i:number) {
    const d=new Date(created_at);
    return <p key={i}><time>{d.getMonth()+1}月{d.getDate()}日</time>{text}</p>;
  }
  return <div className="mp"><div className="reading daily">
    <h1 className="tab-heading">日々の記録</h1>
    {error ? <p className="msg error" role="alert">目標とメモを読み込めませんでした。
      <button className="mp-link" onClick={()=>reload(n=>n+1)}>もう一度読み込む</button></p> :
      !records ? <p role="status">読み込んでいます…</p> : <>
      <div className="weekly-memos">
        <h2>今週のメモ</h2>
        <textarea aria-label="今週のメモ" rows={3} placeholder="今週あったことを、短く"
          value={draft.value} onChange={e=>draft.change(e.target.value)} />
        {draft.failed && <p role="alert" className="msg error">保存結果を確認できませんでした。
          <button onClick={draft.flush}>もう一度試す</button></p>}
        {records.memos.filter(r=>r.updated_at!==draft.expected).map(({created_at,text,week_start},i,rows)=>{
          const firstPrevious=week_start===day(previous) && rows[i-1]?.week_start!==week_start;
          const date=new Date(created_at);
          return <div key={i}>{firstPrevious && <h3>先週のメモ</h3>}<p className="mp-words">{week_start!==day(previous) &&
            <small>{dateLabel(localMonth(date))}{date.getDate()}日</small>}{text}</p></div>;
        })}
      </div>
      {!!insights.length && <section className="insights"><h3>今月の気づき</h3>
        {insights.slice(0,3).map(insight)}
        {insights.length>3 && <details><summary>もっと見る</summary>{insights.slice(3).map(insight)}</details>}
      </section>}
      {records.reviews.map(r=>{
        const id=records.links.find(l=>l.reflection_id===r.id)?.step_id;
        const decided=id && records.steps.find(s=>s.id===id)?.text;
        const parts=[["できたこと",r.good],["次に進めること",r.more],["決めた一歩",decided]];
        if (!parts.some(([,value])=>value?.trim()) && !r.memo?.trim() && !r.step_note?.trim()) return null;
        return <section key={r.month}><h2>{dateLabel(r.month)}の振り返り</h2>
          <div className="reflect-paper">
            {parts.map(([label,value])=>value?.trim() && <div key={label} className="review-block">
              <small>{label}</small><p>{value}</p></div>)}
            {(r.memo || r.step_note) && <details><summary>メモ</summary>
              {r.memo && <p>{r.memo}</p>}{r.step_note && <p>{r.step_note}</p>}</details>}
            {r.step_result && !steps.some(s=>s.reflection_id===r.id) && <small>{results[r.step_result]}</small>}
          </div></section>;
      })}
      {(!!steps.length || legacy || !!ended.length) && <section className="ended">
        <h2 className="history-title">終わった一歩・目標</h2>
        {legacy && <p><small>{dateLabel(prior.month!)}</small>{prior.text}</p>}
        {steps.map(s=>{
          const result=s.reflection_id && records.reviews.find(r=>r.id===s.reflection_id)?.step_result;
          return <p key={s.id}><small>{dateLabel(s.month)}</small>{s.text}
            {result ? <small>{results[result]}</small> : s.completed_at && <small>できた</small>}</p>;
        })}
        {ended.map(g=><p key={g.id}><small>{period(g,true)}</small>{g.text}
          <small>{g.status==="done"?"完了":"期間終了"}</small></p>)}
      </section>}
    </>}
  </div>{tabs}</div>;
}
