import { useEffect, useMemo, useState } from "react";
import { localMonth, moneySummary } from "../lib/moneySummary";
import { conditions, flow, growthAnswer, savedRoute, stepChange, type Step } from "../lib/provisionalPlan";
import { fundingSteps, story } from "../lib/planWords";
import { months, period, tags, type Goal, type Instance, type GoalService, type Records } from "../lib/goals";
import type { Snapshot } from "../lib/userData";
import type { Conversation } from "./CoachScreen";
import { completionItems, stepGoal } from "./StepGuide";
import { useBack } from "./PlanHistory";
import { homeTasks, pendingDocuments } from "../lib/homeTasks";
import { useGoalChoice } from "./GoalChoice";
import { textError } from "../lib/fieldSave";
import { StepChoice } from "./ProvisionalPlan";
import { MoneyPage, NextStep, type MoneyProps, type MoneyView } from "./PlanSummary";
import { Reflection } from "./Reflection";

function context(snapshot:Snapshot, now:Date, records?:Records) {
  const {month,previous} = months(now);
  const m = moneySummary(snapshot,month);
  const {route,next_step:step} = m.f;
  const {key} = savedRoute(m);
  const c = conditions(route);
  const words = story(key,c.direction_codes,c.exclusion_codes.includes("no_management"),flow(m).workTitle,growthAnswer(m.f.income_growth));
  const routed = !!key && key!=="check" && !m.income?.funding && !m.retired;
  const first = routed && route.firstYearCode!=="undecided" ? route.firstYearWords || words.milestones[0][0] : "";
  const reviewed=records?.steps.find(s=>s.month===previous);
  const prior = reviewed?.text ?? (m.step.other && step.month===previous && step.state==="confirmed" ? step.text! : "");
  const options: {text:string; year:number|null}[] = [];
  if (first) options.push({text:first,year:1});
  if (routed && (m.workingYears===null || m.workingYears>=3)) {
    const next = words.milestones[1][0];
    options.push({text:next==="働く場所を切り替えている" ? "働く場所の切り替えに向けた準備を進める" : "「"+next+"」に向けた準備を進める",year:3});
  }
  if (m.step.current) options.push({text:completionItems(m.step.current,routed).join("、"),year:null});
  if (!routed || !options.length) for (const [text] of words.steps) options.push({text,year:null});
  return {first,prior,reviewed,routed,
    destination:stepGoal(key,c,words,!!m.income?.funding,m.workingYears,first || null),
    steps:m.income?.funding?fundingSteps:words.steps,
    completion:prior ? (reviewed?.completion_items??completionItems(prior,routed)).join("／") : "",
    current:m.step.current,options,fallback:words.steps[0]};
}
export type GoalContext = ReturnType<typeof context>;
type Props = MoneyProps & {
  goals: GoalService;
  usage: Conversation["usage"];
  onIncome: () => void; onFunding:()=>void;
};

export function GoalArea(props: Props) {
  const {goals,initial:snapshot,now,usage,documents}=props;
  const [records,setRecords]=useState<Records>();
  const [pending,setPending]=useState(false);
  const [error,setError]=useState(false);
  const [revision,reload]=useState(0);
  const [reflect,open]=useState(false);
  const refresh=()=>reload(n=>n+1);
  useEffect(()=>{
    let live=true;
    setError(false);
    void Promise.all([goals.load(now),documents?.loadCandidates()??[]]).then(([data,fields])=>{
      if (live) {setRecords(data); setPending(pendingDocuments(fields));}
    },()=>{if(live) setError(true);});
    return ()=>{live=false;};
  },[goals,now,documents,revision,snapshot.plan?.version]);
  const ctx=useMemo(()=>context(snapshot,now,records),[snapshot,now,records]);
  if (reflect && records) return <Reflection {...{goals,snapshot,now,records,usage}} context={ctx}
    saved={()=>setRecords({...records,completed:true})} close={()=>{open(false);refresh();}} />;
  const current=records?.steps.find(s=>!s.superseded_at && s.month===localMonth(now));
  return <MoneyPage props={{...props,documentsClosed:refresh,stepOptions:records && {
    goals:records.goals,parent:current?.period_goal_id,routed:ctx.routed}}} className="mp-flow goals">{view => <>
    <div className="mp-head"><h2 className="tab-heading">ホーム</h2>
      {view.talk && <button className="mini coach-open" aria-label="AIと話す" onClick={()=>view.talk!({topic:"monthly_step"})}>
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5c-1.2 0-2.4-.25-3.4-.7L3 20l.8-5.6A8.5 8.5 0 1 1 21 11.5z" fill="#fff"/>
          <circle cx="8.2" cy="11.5" r="1.3" fill="#1e2a5a"/><circle cx="12.4" cy="11.5" r="1.3" fill="#1e2a5a"/><circle cx="16.6" cy="11.5" r="1.3" fill="#1e2a5a"/>
        </svg>
      </button>}
    </div>
    {error ? <p role="alert" className="msg error">目標とメモを読み込めませんでした。
      <button className="mp-link" onClick={refresh}>もう一度読み込む</button></p> :
      !records ? <><div inert><NextStep view={view}/></div><p role="status">読み込んでいます…</p></> :
      <Home {...{props,records,pending,refresh,view,current,ctx}} review={()=>open(true)} />}
    <button className="mp-link" onClick={props.onIncome}>必要な年収を見る</button>
  </>}</MoneyPage>;
}

function Home({props,records,pending,refresh,view,current,ctx,review}:{
  props:Props;records:Records;pending:boolean;refresh:()=>void;view:MoneyView;current?:Instance;ctx:GoalContext;review:()=>void;
}) {
  const {goals,now,client}=props;
  const {m,snapshot}=view;
  const month=localMonth(now);
  const shelf=useMemo(()=>homeTasks(m,month,records,pending),[m,month,records,pending]);
  const [adding,setAdding]=useState(false);
  const [sentence,setSentence]=useState("");
  const [selected,select]=useState<number|null>(null);
  const [tag,setTag]=useState<Goal["tag"]>(null);
  const [duration,setDuration]=useState<number|null>(null);
  const [expanded,setExpanded]=useState<string|null>(null);
  const [removing,remove]=useState<string|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [choosing,show]=useState(false);
  const [step,setStep]=useState<Step>();
  const parent=useGoalChoice(month,shelf.goals);
  const instance=current?.source_field_version===m.f.next_step.version?current:undefined;
  const linked=shelf.goals.find(g=>g.id===instance?.period_goal_id);
  const finished=!!instance?.completed_at;
  const {options}=ctx;
  const active=adding || shelf.needsGoal;
  function clear() {
    setAdding(false);setSentence("");select(null);setTag(null);setDuration(null);
  }
  useBack("page",choosing || selected!==null || adding || !!expanded,()=>{
    if(busy) return;
    if(choosing) {show(false);setStep(undefined);}
    else if(removing) remove(null);
    else if(adding || selected!==null) clear();
    else setExpanded(null);
  });
  async function save(action:()=>Promise<void>,reset?:()=>void) {
    if (busy) return;
    setBusy(true);setError("");
    try { await action(); reset?.(); refresh(); }
    catch { setError("保存結果を確認できませんでした。再読み込みして確認してください。"); refresh(); }
    finally {setBusy(false);}
  }
  function update(action:{item:number;checked:boolean}|{parent:string}) {
    return goals.update(month,m.f.next_step.version,instance,ctx.routed,action);
  }
  function goalRow(goal:Goal) {
    const opened=expanded===goal.id;
    return <div className="goal-row" key={goal.id}>
      <button className="mp-row" aria-expanded={opened} onClick={()=>{
        remove(null);setExpanded(opened?null:goal.id);
      }}>
        <span><small>{period(goal)}の目標</small><strong>{goal.text}</strong>
          {goal.tag && <span className="mp-pill">{tags[goal.tag]}</span>}</span>
        <span aria-hidden>{opened?"−":"＋"}</span>
      </button>
      {opened && <div className="mp-chips">
        {removing===goal.id ? <><button onClick={()=>save(()=>goals.change(goal.id,"delete"),()=>{remove(null);setExpanded(null);})}>目標を消す</button>
          <button onClick={()=>remove(null)}>キャンセル</button></> :
          <><button onClick={()=>save(()=>goals.change(goal.id,"done"),()=>setExpanded(null))}>完了にする</button>
            <button className="mp-link" onClick={()=>remove(goal.id)}>消す</button></>}
      </div>}
      {linked===goal && next}
    </div>;
  }
  const items=instance?.completion_items??(m.step.current?completionItems(m.step.current,ctx.routed):[]);
  const confirmed=m.f.next_step.state==="confirmed" && !!m.step.current;
  const next=<NextStep view={view} finished={finished}>
    {confirmed && !finished && <>
      {!linked && !!shelf.goals.length && <div className="mp-chips">
        <small>この一歩がつながる先</small>
        {shelf.goals.map(g=><button className="mp-chip" key={g.id} onClick={()=>save(()=>update({parent:g.id}))}>{g.text}</button>)}
      </div>}
      <h2>ここまでできたら完了</h2>
      <div className="completion">{items.map((label,i)=>{
        const checked=!!instance?.checked_item_ids.includes(i+1);
        return <div className="mp-row" key={i}><span>{label}</span>
          <button className="choice" aria-label={label} aria-pressed={checked} disabled={busy}
            onClick={()=>save(()=>update({item:i+1,checked:!checked}),()=>{
              if (!checked && (instance?.checked_item_ids.length ?? 0)===items.length-1) show(true);
            })}/>
        </div>;
      })}</div>
    </>}
    {(finished || shelf.needsStep) && !choosing && <button className="mp-link" onClick={()=>show(true)}>
      {finished?"次の一歩を設定する":"何から始めるか決める"}</button>}
    {choosing && <>
      <StepChoice steps={ctx.steps} value={step} set={setStep} goal={ctx.destination} routed={ctx.routed}/>
      {parent.controls}
      <button className="primary" disabled={!step || step==="undecided" || !!textError(step.text) || !parent.ready}
        onClick={()=>save(async()=>{
          if(!step || localMonth(new Date())!==month) throw Error();
          const result=await client.save(snapshot,"next_step",stepChange(month,step),undefined,
            {p_goal_id:parent.parent,p_restart:finished,p_routed:ctx.routed});
          if (result.kind==="conflict" || result.kind==="uncertain" || result.kind==="loadFailed") {
            await client.reload();
            if (client.latest) view.refresh(client.latest);
            throw Error();
          }
          if ((result.kind!=="success" && result.kind!=="same") || !client.latest) throw Error();
          view.refresh(client.latest);
        },()=>{show(false);setStep(undefined);})}>この一歩にする</button>
      <button className="mp-link" onClick={()=>{show(false);setStep(undefined);}}>閉じる</button>
    </>}
  </NextStep>;
  const periods = [[3,"3か月"],[6,"半年"],[12,"1年"]] as const;
  return <>
    {error && <p role="alert">{error}</p>}
    <section className="mp-card goal-steps" inert={busy}>
      {shelf.goals.map(goalRow)}
      {!active && <button className="mp-link" onClick={()=>setAdding(true)}>目標を立てる</button>}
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
          <div className="mp-chips">{periods.map(([n,label])=><button key={n} className="mp-chip"
            aria-pressed={duration===n} onClick={()=>setDuration(n)}>{label}</button>)}</div>
          <p>どちらに近いですか（つけなくても大丈夫です）</p>
          <div className="mp-chips">{(["self","work"] as const).map(k=><button key={k} className="mp-chip"
            aria-pressed={tag===k} onClick={()=>setTag(tag===k ? null : k)}>{tags[k]}</button>)}</div>
          <button className="primary" disabled={!sentence.trim() || !duration}
            onClick={()=>duration && save(()=>goals.add(sentence.trim(),duration,tag,options[selected]?.year ?? null),clear)}>目標を残す</button>
        </>}
        {(adding || selected!==null) && <button className="mp-link" onClick={clear}>キャンセル</button>}
      </>}
      {!linked && next}
    </section>
    {shelf.review && <button className="mp-card review-link" disabled={busy} onClick={review}>先月を振り返る
      <small>先月の一歩とメモから、下書きを作れます。</small></button>}
    {!!shelf.tasks.length && <section className="mp-card home-tasks" inert={busy}>
      {shelf.tasks.map(t=>{
        if(t.id==="H9") return goalRow(t.goal);
        if(t.id==="H7") return <button key={t.id} className="mp-row" onClick={()=>view.openDocuments?.(true)}>残っている候補・元の値を見る ›</button>;
        if(t.id==="H6") return <button key={t.id} className="mp-row" onClick={props.onFunding}>この時期のお金 ›</button>;
        if(t.field==="route") return <button key={t.id} className="mp-row" onClick={()=>props.onPlan?.(snapshot)}>道を選ぶ ›</button>;
        const def=view.defs[t.field];
        return <div key={t.field}>{view.edit(t.field,<span>{def.shortName??def.heading}
          {t.id==="H4" && <span className="field-tag">仮案</span>}</span>)}</div>;
      })}
    </section>}
  </>;
}
