import { useEffect, useState } from "react";
import { localMonth, moneySummary } from "../lib/moneySummary";
import { conditions, flow, growthAnswer, savedRoute } from "../lib/provisionalPlan";
import { story } from "../lib/planWords";
import { months, tags, type GoalService, type Records } from "../lib/goals";
import type { Snapshot } from "../lib/userData";
import type { Conversation } from "./CoachScreen";
import { completionItems } from "./StepGuide";
import { useBack } from "./PlanHistory";
import { Fold } from "./ui";
import { MoneyPage, NextStep, type MoneyProps } from "./PlanSummary";
import { Reflection } from "./Reflection";

function context(snapshot:Snapshot, now:Date) {
  const {month,previous} = months(now);
  const m = moneySummary(snapshot,month);
  const {route,next_step:step} = m.f;
  const {key} = savedRoute(m);
  const c = conditions(route);
  const words = story(key,c.direction_codes,c.exclusion_codes.includes("no_management"),flow(m).workTitle,growthAnswer(m.f.income_growth));
  const routed = !!key && key!=="check" && !m.income?.funding && !m.retired;
  const first = routed && route.firstYearCode!=="undecided" ? route.firstYearWords || words.milestones[0][0] : "";
  const prior = m.step.other && step.month===previous && step.state==="confirmed" ? step.text! : "";
  const options: {text:string; year:number|null}[] = [];
  if (first) options.push({text:first,year:1});
  if (routed && (m.workingYears===null || m.workingYears>=3)) {
    const next = words.milestones[1][0];
    options.push({text:next==="働く場所を切り替えている" ? "働く場所の切り替えに向けた準備を進める" : "「"+next+"」に向けた準備を進める",year:3});
  }
  if (m.step.current) options.push({text:completionItems(m.step.current,routed).join("、"),year:null});
  if (!routed || !options.length) for (const [text] of words.steps) options.push({text,year:null});
  return {first,prior,completion:prior ? completionItems(prior,routed).join("／") : "",
    current:m.step.current,options,fallback:words.steps[0]};
}
export type GoalContext = ReturnType<typeof context>;
type Props = MoneyProps & {
  goals: GoalService;
  usage: Conversation["usage"];
  onIncome: () => void;
};

export function GoalArea(props: Props) {
  const {goals,initial:snapshot,now,usage,onIncome} = props;
  const [records,setRecords] = useState<Records|null>(null);
  const [error,setError] = useState(false);
  const [revision,reload] = useState(0);
  const [reflect,open] = useState(false);
  useEffect(() => {
    let live = true;
    setError(false);
    goals.load(now).then(data=>{if (live) setRecords(data);},()=>{if (live) setError(true);});
    return () => {live=false;};
  },[goals,now,revision]);
  const retry = <button className="mp-link" onClick={()=>reload(n=>n+1)}>もう一度読み込む</button>;
  const unavailable = <div><p role="status">{error ? <>目標とメモを読み込めませんでした。{retry}</> : "読み込んでいます…"}</p></div>;
  if (reflect && records) return <Reflection {...{goals,snapshot,now,records,usage}} context={context(snapshot,now)}
    saved={()=>setRecords({...records,completed:true})} close={()=>open(false)} />;
  const entry = !records || error ? unavailable : !records.completed &&
    <button className="mp-card review-link" onClick={()=>open(true)}>先月を振り返る
      <small>先月の一歩とメモから、下書きを作れます。</small></button>;
  return <MoneyPage props={props} className="mp-flow goals">{view => <>
    <h2 className="tab-heading">ホーム</h2>
    <NextStep view={view} />
    {entry}
    {records && !error && <Actions {...{goals,records,now}} options={context(view.snapshot,now).options}
      refresh={()=>reload(n=>n+1)} />}
    <button className="mp-link" onClick={onIncome}>必要な年収を見る</button>
  </>}</MoneyPage>;
}

function Actions({goals,records,now,options,refresh}:{
  goals:GoalService; records:Records; now:Date; options:GoalContext["options"]; refresh:()=>void;
}) {
  const [adding,setAdding] = useState(false);
  const [sentence,setSentence] = useState("");
  const [selected,select] = useState<number|null>(null);
  const [tag,setTag] = useState<keyof typeof tags|null>(null);
  const [duration,setDuration] = useState<number|null>(null);
  const [memo,setMemo] = useState("");
  const [expanded,setExpanded] = useState<string|null>(null);
  const [removing,remove] = useState<string|null>(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const active = adding || !records.goals.length;
  function clear() {
    setAdding(false); setSentence(""); select(null); setTag(null); setDuration(null);
  }
  // ホームでは目標の操作中に一歩の編集シートを開ける。戻るときはシートを優先する。
  useBack("page",selected!==null || adding || !!removing,()=>{
    if (!busy) { if (removing) remove(null); else clear(); }
  });
  async function save(action:()=>Promise<void>,reset?:()=>void) {
    if (busy) return;
    setBusy(true); setError("");
    try { await action(); reset?.(); refresh(); }
    catch { setError("保存結果を確認できませんでした。再読み込みして確認してください。"); }
    finally { setBusy(false); }
  }
  const period = [[3,"3か月"],[6,"半年"],[12,"1年"]] as const;
  return <>
    {error && <p role="alert">{error}</p>}
    <section className="mp-card" inert={busy}>
      <div className="mp-head"><h2>この期間の目標</h2>
        {!active && <button className="mp-link" onClick={()=>setAdding(true)}>目標を立てる</button>}</div>
      {records.goals.map(goal=><div className="goal-row" key={goal.id}>
        <button className="mp-row" aria-expanded={expanded===goal.id} onClick={()=>{
          remove(null);
          setExpanded(expanded===goal.id ? null : goal.id);
        }}>
          <span><strong>{goal.text}</strong> {goal.tag && <span className="mp-pill">{tags[goal.tag]}</span>}
            {goal.status==="done" && <small>完了</small>}</span>
          <span aria-hidden>{expanded===goal.id ? "−" : "＋"}</span>
        </button>
        {expanded===goal.id && <div className="mp-chips">
          {removing===goal.id ? <><button onClick={()=>save(()=>goals.change(goal.id,"delete"),()=>{remove(null); setExpanded(null); })}>目標を消す</button>
            <button onClick={()=>remove(null)}>キャンセル</button></> :
            <>{goal.status!=="done" &&
              <button onClick={()=>save(()=>goals.change(goal.id,"done"),()=>setExpanded(null))}>完了にする</button>}
              <button className="mp-link" onClick={()=>remove(goal.id)}>消す</button></>}
        </div>}
      </div>)}
      {active && <>
        <p>この期間に、進めたいこと</p>
        <div className="mp-chips">
          {options.map((o,i)=><button key={i} className="mp-chip" aria-pressed={selected===i}
            onClick={()=>{select(i); setSentence(o.text);}}>{o.text}</button>)}
          <button className="mp-link" onClick={()=>{select(-1);setSentence("");}}>自分で書く</button>
        </div>
        {selected!==null && <>
          <textarea aria-label="この期間に、進めたいこと" value={sentence} onChange={e=>setSentence(e.target.value)} />
          <small>一文で大丈夫です。細かいことは、後から足せます。</small>
          <p>今月から</p>
          <div className="mp-chips">{period.map(([n,label])=><button key={n} className="mp-chip"
            aria-pressed={duration===n} onClick={()=>setDuration(n)}>{label}</button>)}</div>
          <p>どちらに近いですか（つけなくても大丈夫です）</p>
          <div className="mp-chips">{(["self","work"] as const).map(k=><button key={k} className="mp-chip"
            aria-pressed={tag===k} onClick={()=>setTag(tag===k ? null : k)}>{tags[k]}</button>)}</div>
          <button className="primary" disabled={!sentence.trim() || !duration}
            onClick={()=>duration && save(()=>goals.add(sentence.trim(),duration,tag,options[selected]?.year ?? null),clear)}>目標を残す</button>
        </>}
        {(adding || selected!==null) && <button className="mp-link" onClick={clear}>キャンセル</button>}
      </>}
    </section>
    <Fold title="今週のメモ">
      <div inert={busy}>
        <textarea aria-label="今週のメモ" rows={3} placeholder="例: 面談で、来期の役割の話が出た"
          value={memo} onChange={e=>setMemo(e.target.value)} />
        <small>思いついたときに、短くても大丈夫です。</small>
        <button className="mp-chip" disabled={!memo.trim()} onClick={()=>save(()=>goals.memo(memo),()=>setMemo(""))}>残す</button>
        {records.memos.map(({created_at,text},i)=>{
          const date = new Date(created_at);
          return localMonth(date)===localMonth(now) && <p key={i} className="mp-words">
            <small>{date.getMonth()+1}月{date.getDate()}日</small>{text}</p>;
        })}
      </div>
    </Fold>
  </>;
}
