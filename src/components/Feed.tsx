import { useEffect, useRef, useState } from "react";
import { safeWords } from "../lib/api";
import { fieldDisplay, moneyText } from "../lib/fieldDisplay";
import { inspectDraft, startDraft } from "../lib/fieldSave";
import type { Answer, GoalService, Records } from "../lib/goals";
import type { MoneyView } from "./PlanSummary";
import { pathData } from "./Reading";
import Logo from "./Logo";

type EditableKey=keyof MoneyView["defs"];
type Props={goals:GoalService;records:Records;view:MoneyView;refresh:()=>void};
const labels={confirm:"このまま確定した",edit:"直す",later:"今はいい",seen:"確認した",check:"チェックがついた"};

export function deferred(records:Records,field:string,version:string,now=Date.now()) {
  const a=records.answers.find(a=>a.subject===field && a.revision===version);
  return a?.answer==="later" && now<=Date.parse(a.created_at)+7*86400000;
}
function pair(a:Answer,view:MoneyView) {
  const def=view.defs[a.subject as EditableKey];
  const subject=a.subject==="target_assets"?"10年後の資産":def?.shortName || def?.heading || (a.subject==="goal"?"期間の目標":
    a.subject==="step"?"今月の一歩":a.subject.split("_").at(-1)+"年目");
  return subject+" ― "+labels[a.answer];
}

export function Question({goals,records,view,refresh,field}:Props & {field?:EditableKey}) {
  const [busy,wait]=useState(false);
  const [error,fail]=useState(false);
  const {m,snapshot,client}=view;
  const f=field && m.f[field];
  const def=field && view.defs[field];
  const model=f && def && inspectDraft(f,def,startDraft(f,def));
  const revision=String(f?.version??0);
  async function answer(later:boolean) {
    if (!field || busy) return;
    wait(true);fail(false);
    try {
      if(!later) {
        if(!model?.confirm || !model.change) throw Error();
        const result=await client.save(snapshot,field,model.change);
        if(result.kind==="conflict" || result.kind==="uncertain" || result.kind==="loadFailed") await client.reload();
        if(client.latest) view.refresh(client.latest);
        if(result.kind!=="success" && result.kind!=="same") throw Error();
      }
      await goals.answer(field,revision,later?"later":"confirm");
      refresh();
    } catch {fail(true);}
    finally {wait(false);}
  }
  const display=f && def && (f.state==="unconfirmed" && "value" in f && typeof f.value==="number" && field!=="age" && field!=="annual_return_rate"
    ? (def.amount?.unit??"")+moneyText(f.value,true) : fieldDisplay(f,def).value);
  const number=display?.match(/(?:約|およそ)?[0-9,億万]+円/);
  return <>
    {!!records.answers.length && <div className="past"><small>これまで</small>
      {records.answers.slice(0,3).reverse().map((a,i)=><p key={i}>{pair(a,view)}</p>)}
    </div>}
    <div className="greeting"><Logo size={26}/>おはよう。今日、確認してほしいものを置いておくね</div>
    {field && f && def && <div className="question" inert={busy}><Logo size={26}/>
      <div><div className="bubble">{field==="target_assets"?"10年後の資産":def.shortName||def.heading}が、仮の{" "}
        {number?<>{display?.slice(0,number.index)}<b className="trial">{number[0].replace(/^約/,"およそ")}</b>
          {display?.slice(number.index!+number[0].length)}</>:display} のままになってる。このままでいい？</div>
      <div className="answers">
        <button disabled={!model?.confirm || !model.change} onClick={()=>answer(false)}>このまま確定する</button>
        {view.edit(field,"直す","life-edit")}
        <button onClick={()=>answer(true)}>今はいい</button>
      </div></div>
    </div>}
    {error && <p className="msg error" role="alert">保存結果を確認できませんでした。再読み込みして確認してください。</p>}
  </>;
}

const notice="Googleの側では、不正を防ぐなどのために、送った内容が55日間残ります。";
// 計画の版が進むとカードが再マウントされるため、今回の表示中の結果だけをHomeに持つ。
export type MilestoneResult = "confirm" | "later" | "unrecorded";
export function Milestone({goals,records,view,refresh,done,onDone}:Props & {
  done:MilestoneResult|null; onDone:(result:MilestoneResult)=>void;
}) {
  const {goal,rows,route}=pathData(view);
  const [draft,set]=useState<string|null>(null);
  const [edited,markEdited]=useState(false);
  const [busy,wait]=useState(false);
  const [error,fail]=useState(false);
  const warning=<p role="alert">通信で止まりました。少し待って、もう一度試してください。</p>;
  if(done==="later") return <p className="log" role="status">今は見送りました</p>;
  if(done==="unrecorded") return warning;
  if(done==="confirm") return null;
  const version=String(view.m.f.route.version??0);
  const target=rows.find(r=>!r.words && [1,3,5,10].includes(r.year) &&
    !deferred(records,"milestone_"+route+"_"+r.year,version));
  if(!route || !goal || !target || !safeWords(goal)) return null;
  const {year,amount}=target;
  const subject="milestone_"+route+"_"+year;
  const assets=year===10?view.m.assets.forecast?.raw.totalYen??null:null;
  const approved=rows.flatMap(p=>p.words && safeWords(p.words)?[p.words]:[]);
  async function run(action:"draft"|"confirm"|"later") {
    if(busy || !route || !goal) return;
    wait(true);fail(false);
    try {
      if(action==="draft") {
        const text=await goals.home("milestone_draft",{goal,year,income:amount??null,assets,approved});
        set(text);
        markEdited(false);
        return;
      }
      if(action==="confirm") {
        if(!draft?.trim()) return;
        const updated=await goals.approve(view.snapshot,route,year,draft);
        onDone("confirm");
        view.refresh(updated);
      }
      try {
        await goals.answer(subject,version,action);
      } catch {
        // 確定済みなら回答の記録だけが失敗。次の節目も二重の確定操作も出さない。
        if(action==="confirm") onDone("unrecorded");
        else fail(true);
        return;
      }
      if(action==="later") onDone("later");
      refresh();
    } catch {fail(true);}
    finally {wait(false);}
  }
  return <div className="question milestone" inert={busy}><Logo size={26}/><div className="bubble">
    <h2>{year}年目にどうなっていたいか、一文にしておこう</h2>
    <ol>
      {rows.filter(r=>r.year<year && r.words).map(r=>
        <li key={r.year}><small>{r.year}年目</small>{r.words}</li>)}
      <li aria-current="step">
        <small>{year}年目{draft!==null && !edited && <span className="mp-pill">仮案</span>}</small>
        {draft===null ? <div className="milestone-slot" aria-label="空欄" role="img"/> :
          <textarea aria-label={year+"年目の文"} rows={3} maxLength={500} value={draft}
            onChange={e=>{set(e.target.value);markEdited(true);}}/>}
      </li>
    </ol>
    {draft!==null && <div className="answers">
      <button disabled={!draft.trim()} onClick={()=>run("confirm")}>このまま確定する</button>
    </div>}
    <div className="milestone-disclosure">
      <small>{year}年目の姿を言葉にするため、次の内容をGoogleに送ります。</small>
      <ul>
        <li>目標</li>
        <li>対象の節目{amount!=null && "と年収の試算"}</li>
        {year===10 && <li>資産の予測合計{assets===null && "（なし）"}</li>}
        {!!approved.length && <li>確定した節目の文</li>}
      </ul>
      <small>{notice}</small>
    </div>
    <div className="answers">
      <button onClick={()=>run("draft")}>{draft===null?"AIで下書きを作る":"AIで作り直す"}</button>
      {draft!==null && <small>今の文が置きかわります</small>}
    </div>
    <div className="answers">
      <button onClick={()=>run("later")}>今はいい</button>
      <small>7日後、またはキャリアの計画を変更したら、また聞きます</small>
    </div>
    {error && warning}
  </div></div>;
}

export function Comment({goals,records,view}:Props) {
  const [insight,open]=useState(false);
  const [note,write]=useState("");
  const [comment,type]=useState("");
  const [sent,show]=useState<{comment:string;reply:string}>();
  const [saved,done]=useState(false);
  const [busy,wait]=useState(false);
  const [error,fail]=useState(false);
  const response=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(sent || error || saved) response.current?.scrollIntoView({block:"center"});
  },[sent,error,saved]);
  async function send() {
    if (busy) return;
    wait(true);fail(false);
    try {
      if(insight) {
        await goals.insight(note.trim());write("");open(false);done(true);
      } else {
        done(false);
        const reply=await goals.home("home_comment",{comment:safeWords(comment),
          step:safeWords(view.m.step.current??""),
          goals:records.goals.filter(g=>g.status==="active" && g.period_start.slice(0,7)<=view.month &&
            g.period_end.slice(0,7)>=view.month).map(g=>safeWords(g.text)).filter(Boolean).slice(0,40),
          pairs:records.answers.slice(0,3).map(a=>safeWords(pair(a,view))).filter(Boolean)});
        show({comment,reply});type("");
      }
    } catch {fail(true);}
    finally {wait(false);}
  }
  return <div className="feed-end" inert={busy}>
    {insight ? <div className="insight-input">
      <textarea autoFocus aria-label="今月の気づき" value={note} onChange={e=>write(e.target.value)}/>
      <div className="answers"><button disabled={!note.trim()} onClick={send}>残す</button>
        <button onClick={()=>{open(false);fail(false);}}>キャンセル</button></div>
    </div> : <><button className="mp-link" onClick={()=>{open(true);done(false);fail(false);}}>今月の気づき</button>
      <small>AIは答えず、そのまま記録に残ります</small></>}
    <div ref={response}>
    {saved && <p className="log" role="status">記録しました</p>}
    {sent && <><p className="mine">{sent.comment}</p><div className="greeting"><Logo size={26}/>{sent.reply}</div></>}
    {error && <p role="alert" className="msg error">通信で止まりました。少し待って、もう一度試してください。</p>}
    </div>
    {!insight && <form className="comment-bar" onSubmit={e=>{e.preventDefault();if(safeWords(comment)) void send();}}>
      {comment && <small>{safeWords(comment)?"コメント・今月の一歩・期間の目標・直近の回答をGoogleに送ります。"+notice:"金額を含めずに書いてください。"}</small>}
      <input aria-label="自由コメント" placeholder="自由に書いてください" value={comment} onChange={e=>type(e.target.value)}/>
      <button aria-label="AIに送信" disabled={!safeWords(comment)}>↑</button>
    </form>}
  </div>;
}
