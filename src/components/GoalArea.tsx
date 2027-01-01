import {Comment,Question,Milestone,type MilestoneResult,deferred} from "./Feed";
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
  onReview:(kind:"planReview"|"careerReview")=>void;
  onIncome: () => void; onFunding:()=>void;
};

export function GoalArea(props: Props) {
  const {goals,initial:snapshot,now,usage,documents}=props;
  const [records,setRecords]=useState<Records>();
  const [pending,setPending]=useState("");
  const [error,setError]=useState(false);
  const [revision,reload]=useState(0);
  const [reflect,open]=useState(false);
  const refresh=()=>reload(n=>n+1);
  useEffect(()=>{
    let live=true;
    setError(false);
    void Promise.all([goals.load(now),documents?.loadCandidates()??[]]).then(([data,fields])=>{
      if (live) {setRecords(data); setPending(fields.find(c=>pendingDocuments([c]))?.id??"");}
    },()=>{if(live) setError(true);});
    return ()=>{live=false;};
  },[goals,now,documents,revision,snapshot.plan?.version]);
  const ctx=useMemo(()=>context(snapshot,now,records),[snapshot,now,records]);
  if (reflect && records) return <Reflection {...{goals,snapshot,now,records,usage}} context={ctx}
    saved={()=>setRecords({...records,completed:true})} close={()=>{open(false);refresh();}} />;
  const current=records?.steps.find(s=>!s.superseded_at && s.month===localMonth(now));
  return <MoneyPage props={{...props,documentsClosed:refresh,
    edited:(field,version)=>{void goals.answer(field,String(version),"edit").then(refresh,()=>setError(true));},
    stepOptions:records && {
    goals:records.goals,parent:current?.period_goal_id,routed:ctx.routed}}} className="mp-flow goals feed">{view => <>
    {error ? <p role="alert" className="msg error">目標とメモを読み込めませんでした。
      <button className="mp-link" onClick={refresh}>もう一度読み込む</button></p> :
      !records ? <><div inert><NextStep view={view}/></div><p role="status">読み込んでいます…</p></> :
      <Home {...{props,records,pending,refresh,view,current,ctx}} review={()=>open(true)} />}

  </>}</MoneyPage>;
}

type GoalDraft = {text:string; duration:number|null; tag:Goal["tag"]};
const emptyGoal:GoalDraft={text:"",duration:null,tag:null};
const periods = [[3,"3か月"],[6,"半年"],[12,"1年"]] as const;

function goalDraft(goal:Goal):GoalDraft {
  // 終了日は最終月の末日。年月だけで数え、端末のタイムゾーンに依存しない。
  const index=(date:string)=>Number(date.slice(0,4))*12+Number(date.slice(5,7));
  return {text:goal.text,tag:goal.tag,duration:index(goal.period_end)-index(goal.period_start)+1};
}

function GoalFields({draft,change,start,submit}:{
  draft:GoalDraft; change:(next:GoalDraft)=>void; start?:string;
  submit:(text:string,duration:number,tag:Goal["tag"])=>void;
}) {
  const {text,duration,tag}=draft;
  return <>
    <textarea aria-label="この期間に、進めたいこと" value={text} onChange={e=>change({...draft,text:e.target.value})} />
    <small>一文で大丈夫です。細かいことは、後から足せます。</small>
    <p>{start ? start.slice(0,4)+"年"+Number(start.slice(5,7))+"月から" : "今月から"}</p>
    <div className="mp-chips">{periods.map(([n,label])=><button key={n} className="mp-chip"
      aria-pressed={duration===n} onClick={()=>change({...draft,duration:n})}>{label}</button>)}</div>
    <p>どちらに近いですか（つけなくても大丈夫です）</p>
    <div className="mp-chips">{(["self","work"] as const).map(k=><button key={k} className="mp-chip"
      aria-pressed={tag===k} onClick={()=>change({...draft,tag:tag===k ? null : k})}>{tags[k]}</button>)}</div>
    <button className="primary" disabled={!text.trim() || !duration}
      onClick={()=>duration && submit(text.trim(),duration,tag)}>目標を残す</button>
  </>;
}

function Home({props,records,pending,refresh,view,current,ctx,review}:{
  props:Props;records:Records;pending:string;refresh:()=>void;view:MoneyView;current?:Instance;ctx:GoalContext;review:()=>void;
}) {
  const {goals,now,client}=props;
  const {m,snapshot}=view;
  const month=localMonth(now);
  const shelf=useMemo(()=>homeTasks(m,month,records,!!pending),[m,month,records,pending]);
  const [adding,setAdding]=useState(false);
  const [draft,setDraft]=useState(emptyGoal);
  const [selected,select]=useState<number|null>(null);
  const [editing,setEditing]=useState<GoalDraft|null>(null);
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
  const [milestoneDone,finishMilestone]=useState<MilestoneResult|null>(null);
  const feed={goals,records,view,refresh};
  const [notice,notify]=useState("");
  const [manage,manageGoals]=useState(false);
  const prompt=shelf.tasks.find(t=>t.id==="H4" && !deferred(records,t.field,String(m.f[t.field].version??0)));
  const tasks=shelf.tasks.flatMap(t=>{
    if(t.id==="H4") return [];
    const subject="field" in t?t.field:t.id==="H9"?"goal":t.id==="H7"?"documents":"funding";
    const rev=t.id==="H9"?t.goal.id:t.id==="H7"?pending:String(("field" in t?m.f[t.field].version:snapshot.plan?.version)??0);
    return records.cleared.some(c=>c.subject===subject && c.revision===rev)?[]:[{t,subject,rev}];
  });
  const active=adding || shelf.needsGoal;
  function clear() {
    setAdding(false);setDraft(emptyGoal);select(null);
  }
  useBack("page",choosing || selected!==null || adding || !!expanded,()=>{
    if(busy) return;
    if(choosing) {show(false);setStep(undefined);}
    else if(editing) setEditing(null);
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
  function goalRow(goal:Goal, expired=false) {
    const opened=expanded===goal.id;
    const seen=records.answers.some(a=>a.subject==="goal" && a.revision===goal.id && a.answer==="seen");
    return <div className="goal-row" key={goal.id}>
      {(expired || manage || !seen) && <div className={manage || (opened && editing) ? "period-card" : "period-card home-goal"}>
        <button className="mp-row" aria-expanded={opened} onClick={()=>{
          setEditing(null);remove(null);setExpanded(opened?null:goal.id);
        }}>
          <span><small>{period(goal)}の目標{expired && "を確認する"}</small><strong>{goal.text}</strong>
            {manage && goal.tag && <span className="mp-pill">{tags[goal.tag]}</span>}</span>
          <span aria-hidden>{opened?"−":"＋"}</span>
        </button>
        {opened && editing && <>
          <GoalFields draft={editing} change={setEditing} start={goal.period_start}
            submit={(text,duration,tag)=>save(()=>goals.edit(goal.id,text,duration,tag),()=>setEditing(null))}/>
          <button className="mp-link" onClick={()=>setEditing(null)}>キャンセル</button>
        </>}
        {opened && !editing && <div className="mp-chips">
          {removing===goal.id ? <><button onClick={()=>save(()=>goals.change(goal.id,"delete"),()=>{remove(null);setExpanded(null);})}>目標を消す</button>
            <button onClick={()=>remove(null)}>キャンセル</button></> :
            <><button className="mp-link" onClick={()=>setEditing(goalDraft(goal))}>文を直す</button>
              <button onClick={()=>save(()=>goals.change(goal.id,"done"),()=>setExpanded(null))}>完了にする</button>
              <button className="mp-link" onClick={()=>remove(goal.id)}>消す</button></>}
        </div>}
        {!expired && !seen && !(opened && editing) && <div className="answers"><button onClick={()=>save(()=>goals.answer("goal",goal.id,"seen"),()=>notify("確認した"))}>確認した</button></div>}
      </div>}
      {linked===goal && next}
    </div>;
  }
  const items=instance?.completion_items??(m.step.current?completionItems(m.step.current,ctx.routed):[]);
  const confirmed=m.f.next_step.state==="confirmed" && !!m.step.current;
  // H14: keep the original item index for saves. Only the displayed sentence changes.
  const captions=items.map(label=>label!==m.step.current?label:label==="新しい仕事を探す"?
    "応募したい求人を1件見つけられた":completionItems(label,false)[0]);
  const identical=captions.findIndex(label=>label===m.step.current);
  function check(i:number) {
    const checked=!!instance?.checked_item_ids.includes(i+1);
    return <button className="choice" aria-label={captions[i]} aria-pressed={checked} disabled={busy}
      onClick={()=>save(async()=>{
        await update({item:i+1,checked:!checked});
        if(!checked) {
          if ((instance?.checked_item_ids.length ?? 0)===items.length-1) {show(true);notify("今月の一歩が完了した");}
          else notify("条件の"+(i+1)+"つ目にチェックがついた");
          await goals.answer("step",String(m.f.next_step.version??0)+":"+(i+1),"check");
        }
      })}>{checked?"✓":""}</button>;
  }
  const next=<NextStep view={view} finished={finished} inline={confirmed && identical>=0?check(identical):null}
    progress={confirmed?(instance?.checked_item_ids.length??0)+" / "+items.length:undefined}>
    {confirmed && !finished && <>
      {!linked && !!shelf.goals.length && <div className="mp-chips">
        <small>この一歩がつながる先</small>
        {shelf.goals.map(g=><button className="mp-chip" key={g.id} onClick={()=>save(()=>update({parent:g.id}))}>{g.text}</button>)}
      </div>}
      <div className="completion">{captions.map((label,i)=>i===identical?null:
        <div className="mp-row" key={i}>{check(i)}<span>{label}</span></div>
      )}</div>
    </>}
    {(finished || shelf.needsStep) && !choosing && <button className="mp-link" onClick={()=>show(true)}>
      {finished?"次の一歩を設定する":"何から始めるか決める"}</button>}
    {choosing && (finished || shelf.needsStep) && <>
      <StepChoice steps={finished ? ctx.steps.filter(([label])=>label!==instance.text) : ctx.steps}
        value={step} set={setStep} goal={finished ? null : ctx.destination} routed={ctx.routed}/>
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
  return <>
    {error && <p role="alert">{error}</p>}
    <Question {...feed} field={prompt?.id==="H4"?prompt.field:undefined}/>
    {notice && <div className="log" role="status">{notice}</div>}
    <section className="goal-steps" inert={busy}>
      {shelf.goals.map(goal=>goalRow(goal))}
      {active && <>
        <p>この期間に、進めたいこと</p>
        <div className="mp-chips">
          {options.map((o,i)=><button key={i} className="mp-chip" aria-pressed={selected===i}
            onClick={()=>{select(i); setDraft({...draft,text:o.text});}}>{o.text}</button>)}
          <button className="mp-link" onClick={()=>{select(-1);setDraft({...draft,text:""});}}>自分で書く</button>
        </div>
        {selected!==null && <GoalFields draft={draft} change={setDraft}
          submit={(text,duration,tag)=>save(()=>goals.add(text,duration,tag,options[selected]?.year ?? null),clear)}/>}
        {(adding || selected!==null) && <button className="mp-link" onClick={clear}>キャンセル</button>}
      </>}
      {!linked && next}
    </section>
    {shelf.review && <button className="mp-card review-link" disabled={busy} onClick={review}>先月を振り返る
      <small>先月の一歩とメモから、下書きを作れます。</small></button>}
    {!!tasks.length && <section className="mp-card home-tasks" inert={busy}>
      <h2>未完了の棚</h2><small>済んだものはタップで片付ける</small>
      {tasks.map(({t,subject,rev})=>{
        function row(){
          if(t.id==="H9") return goalRow(t.goal,true);
          if(t.id==="H7") return <button className="mp-row" onClick={()=>view.openDocuments?.(true)}>残っている候補・元の値を見る ›</button>;
          if(t.id==="H6") return <button className="mp-row" onClick={props.onFunding}>この時期のお金を確認する ›</button>;
          if(t.field==="route") return <button className="mp-row" onClick={()=>props.onPlan?.(snapshot)}>道を選ぶ ›</button>;
          const def=view.defs[t.field];
          return view.edit(t.field,<span>{def.shortName??def.heading}{t.field==="target_assets"?"を決める":"を入れる"}</span>,"mp-row life-edit");
        }
        return <div className="shelf-item" key={subject+rev}>
          <button aria-label={("field" in t && t.field!=="route"?view.defs[t.field].heading:
            t.id==="H9"?t.goal.text:t.id==="H7"?"候補":t.id==="H6"?"この時期のお金":"道")+"を片付ける"}
            onClick={()=>save(()=>goals.answer(subject,rev,"clear"))}/>{row()}</div>;
      })}
    </section>}
    <Milestone key={snapshot.plan?.version} {...feed} done={milestoneDone} onDone={finishMilestone}/>
    <Comment {...feed}/>
    <details className="revisit"><summary>回答を見直す</summary>
      {(!active || !!shelf.goals.length) && <>
        <h3>目標</h3>
        <div className="answers">
          {!active && <button onClick={()=>{setAdding(true);manageGoals(false);window.scrollTo(0,0);}}>目標を新しく立てる</button>}
          {!!shelf.goals.length && <button onClick={()=>{manageGoals(true);window.scrollTo(0,0);}}>立てた目標を見る</button>}
        </div>
      </>}
      <h3>計画</h3>
      <div className="answers">
        <button onClick={()=>props.onPlan?.(snapshot)}>進み方を選び直す</button>
        <button onClick={()=>props.onReview("planReview")}>人生計画を見直す</button>
        <button onClick={()=>props.onReview("careerReview")}>キャリアを見直す</button>
        <button onClick={props.onIncome}>必要な年収を見る</button>
      </div>
      <h3>入力</h3>
      <div className="answers">
        <button onClick={()=>props.onEntrance?.(snapshot)}>最初の質問に戻る</button>
      </div>
    </details>
  </>;
}
