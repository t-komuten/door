import { Difference, MoneyBreakdown } from "./MoneyBreakdown";
import { Fold } from "./ui";
import { useBack } from "./PlanHistory";
import { savedConversation } from "../lib/coachPlan";
import type { Goal } from "../lib/goals";
import { FundingPoints, SavedEvidence } from "./PlanEvidence";
import { stepReason } from "../lib/planWords";
import { Estimate, PlanScenes } from "./PlanScenes";
import { useMemo, useState, type ReactNode } from "react";
import { routeFigures } from "../lib/planRoutes";
import { conditions, titles, flow, savedRoute } from "../lib/provisionalPlan";
import { copy } from "../lib/entrance";
import { futureDefinitions, type Question, type FutureKey } from "../lib/fieldDefinitions";
import { fieldDisplay, labels, moneyText, type Definition } from "../lib/fieldDisplay";
import type { FieldClient } from "../lib/fieldSave";
import { pending } from "../lib/moneyAmounts";
import { localMonth, moneyImpact, moneySummary, offerSaving, type MoneyKey, type MoneySummary } from "../lib/moneySummary";
import type { Snapshot } from "../lib/userData";
import { FieldEditSheet, FieldNotice } from "./FieldEditSheet";
import { DocumentFlow, DocumentInvite } from "./DocumentFlow";
import type { Documents } from "../lib/documentService";
import { canDiscuss } from "../lib/coachCheck";
import type { Topic } from "../lib/coachPlan";
import { FieldStatus } from "./FieldStatus";

type PageKey = MoneyKey | FutureKey;
export type MoneyProps = {
  initial: Snapshot;
  client: FieldClient;
  now: Date;
  talk?: (topic: Topic) => void;
  tabs?: ReactNode; documents?: Documents;
  stepOptions?:{goals:Goal[];parent?:string|null;routed:boolean};
  documentsClosed?:()=>void;
  edited?:(key:PageKey,version:number)=>void;
  careerDetails?:boolean;
  onPlan?: (snapshot: Snapshot) => void;
  onEntrance?: (snapshot: Snapshot) => void;
  onQuestion?: (key: Question, snapshot: Snapshot) => void;
  onSummary?: (snapshot: Snapshot) => void;
};
export type MoneyView = {
  client:FieldClient;
  month: string;
  talk?: MoneyProps["talk"];
  documents?: Documents;
  openDocuments?: (restore:boolean)=>void;
  m: MoneySummary;
  defs: Record<PageKey, Definition>;
  edit: (key: PageKey, content: ReactNode, style?: string) => ReactNode;
  snapshot: Snapshot;
  refresh: (snapshot: Snapshot) => void;
  details: () => void;
};

// 4Fでは利用者・世代ごとにマウント。シートが閉じるまで全導線をまとめて遮断する。
export function MoneyPage({ props, children, className = "" }: { props: MoneyProps; className?: string; children: (view: MoneyView) => ReactNode }) {
  const { client, now } = props;
  const [documentMode, openDocuments] = useState<boolean|null>(null);
  const [snapshot, setSnapshot] = useState(props.initial);
  const [basis, showBasis] = useState(false);
  const [sheet, open] = useState<PageKey | null>(null);
  const [notice, notify] = useState<string>();
  const [askSaving, ask] = useState(false);
  const month = useMemo(() => localMonth(now), [now]);
  const m = useMemo(() => moneySummary(snapshot, month), [snapshot, month]);
  function start(key: PageKey) {
    if (sheet) return;
    notify(undefined);
    ask(false);
    open(key);
  }
  function edit(key: PageKey, content: ReactNode, style = "mp-row") {
    return <button type="button" className={style} onClick={() => start(key)}>{content}{!style.includes("life-edit") && <span aria-hidden> ✎</span>}</button>;
  }
  const defs = { ...m.defs, ...futureDefinitions };
  if (m.age !== null) {
    for (const y of [1,3,5] as const) for (const kind of ["income","assets"] as const) {
      const key = `milestone_${y}_${kind}` as const;
      const d = defs[key];
      const atAge = (s: string) => s.replace(y + "年後", (m.age! + y) + "歳の年");
      defs[key] = { ...d, heading: atAge(d.heading), description: atAge(d.description),
        amount: { ...d.amount!, heading: atAge(d.amount!.heading) } };
    }
  }
  function hideBasis() { showBasis(false); window.scrollTo(0,0); }
  useBack("details", basis, hideBasis);
  const def = sheet && defs[sheet];
  if (props.documents && documentMode !== null) return <DocumentFlow documents={props.documents}
    snapshot={snapshot} client={client} restore={documentMode} close={items=>{
      setSnapshot(client.latest ?? snapshot);
      openDocuments(null);
      props.documentsClosed?.();
      notify(items.length ? items.join("・")+"を保存しました" : undefined);
    }} />;
  if (basis) return <div className="mp"><div className="mp-flow">
    <button className="mp-link" onClick={hideBasis}>戻る</button>
    <SavedEvidence m={m} career={props.careerDetails} />
  </div></div>;
  return <div className="mp">
    <div className={className || "mp-flow"} inert={!!sheet}>
      {children({ client, month, details: () => { showBasis(true); window.scrollTo(0,0); }, talk: props.talk, m, defs, edit, snapshot, refresh: setSnapshot, documents:props.documents, openDocuments })}
      {notice && <FieldNotice message={notice} />}
      {askSaving && <section className="mp-card">
        <h2>{m.defs.monthly_saving.heading}</h2><p>{m.defs.monthly_saving.description}</p>
        {edit("monthly_saving", m.defs.monthly_saving.shortName)}
        <button onClick={() => ask(false)}>{copy.omit}</button>
      </section>}
    </div>
    {!sheet && props.tabs}
    {sheet && def && <FieldEditSheet stepOptions={sheet==="next_step"?props.stepOptions:undefined} definition={sheet === "wish_education" ?
      { ...def, related: { ...def.related!, open: () => open("education_abroad") } } : def}
      onTalk={props.talk && canDiscuss(sheet) ? () => props.talk?.({ topic: "item", item_key: sheet }) : undefined}
      snapshot={snapshot} client={client} impact={sheet in m.defs ? moneyImpact(sheet as MoneyKey, month) : undefined} onClose={message => {
        const latest = client.latest ?? snapshot;
        setSnapshot(latest);
        if(message && (m.f[sheet].state==="auto" || m.f[sheet].state==="unconfirmed") && moneySummary(latest,month).f[sheet].state==="confirmed") props.edited?.(sheet,m.f[sheet].version??0);
        notify(message);
        open(null);
        ask(!!message && sheet === "target_assets" && offerSaving(snapshot, latest));
      }} />}
  </div>;
}

export function Tag({ text }: { text?: string | null }) {
  return text ? <span className="field-tag" data-auto={text.startsWith(labels.auto)} data-empty={text === labels.empty}>{text}</span> : null;
}

export function InputRow({ view, field, label }: { view: MoneyView; field: PageKey; label?: string }) {
  const { m, defs, edit } = view;
  return <div>{edit(field, <><span>{label ?? defs[field].shortName ?? defs[field].heading}</span>
    <FieldStatus field={m.f[field]} definition={defs[field]} /></>)}</div>;
}

function Values({ view }: { view: MoneyView }) {
  const { m, edit } = view;
  if (!m.values.length) return <section className="mp-card">{edit("values", m.defs.values.heading)}</section>;
  return <section className="mp-card">
    <h2>大事にしたいこと</h2>
    {edit("values", <span>{m.values.map((text, i) => <span className="mp-words" key={i}>「{text}」</span>)}
      <Tag text={fieldDisplay(m.f.values, m.defs.values).badge} /></span>)}
  </section>;
}

export function NextStep({ view, children, finished, progress, inline }: { progress?:string; inline?:ReactNode; view: MoneyView; children?:ReactNode; finished?:boolean }) {
  const { m, edit } = view;
  const { current, other, legacy, partial } = m.step;
  if (finished) return <section className="mp-next">{children}</section>;
  return <section className={"mp-next"+(progress?" underway":"")}>
    <h2>{progress?<>今月の一歩の確認<span>{progress}</span></>:"今月、何から始めよう"}</h2>
    <div className="step-title">{inline}
    {current ? edit("next_step", <span className="mp-lead">{current}
      {!progress && <Tag text={fieldDisplay(m.f.next_step, m.defs.next_step).badge} />}</span>, "mp-quote life-edit") : null}</div>
    {other && m.f.next_step.month!>=view.month && edit("next_step", <span className="mp-words">{other}　「{m.f.next_step.text}」<Tag text={fieldDisplay(m.f.next_step, m.defs.next_step).badge} /></span>, "mp-quote")}
    {current && m.step.reason && <details><summary>終わると見えるもの</summary>{stepReason(m.step.reason)}</details>}
    {partial && <InputRow view={view} field="next_step" />}
    {legacy && <><p className="mp-words">以前の入力　「{legacy}」</p><p>以前入れていた最初の一手です。</p></>}
    {!current && !other && !partial && edit("next_step", "自分で書く", "mp-chip")}
    {children}
  </section>;
}

export function IncomeLinks({view}: {view: MoneyView}) {
  const {m} = view;
  const i = m.income;
  return <>
    {!i && <section><h2>必要な年収</h2><p>{m.reason}</p>{m.shortage && <p>{m.shortage}</p>}</section>}
    {i?.funding && <section className="mp-card" id="funding" tabIndex={-1}>
      <FundingPoints text={i.message} />
      <p>{i.funding.premise}</p>
      <FundingPoints text={i.funding.question} />
      <div className="mp-chips">{i.funding.edits.map(({key,label}) =>
        <span key={key}>{view.edit(key,label,"mp-chip")}</span>)}</div>
    </section>}
    {m.f.income_growth.state==="confirmed" && m.input.incomeGrowthYenPerYear!==null &&
      ["document_actual","document_estimate"].includes(m.f.income_growth.origin ?? "") &&
      <small>書類から読み取った伸び　{moneyText(m.input.incomeGrowthYenPerYear)}
        （{m.f.income_growth.origin==="document_estimate" ? "推定" : "実績"}）</small>}
  </>;
}

export function AssetGoal({ view }: { view: MoneyView }) {
  const { m, edit } = view;
  const { goal } = m.assets;
  return <>
    <small>資産目標は、10年後に持っていたい額です。</small>
    {goal === null ? pending(m.f.target_assets) ? <InputRow view={view} field="target_assets" /> :
      edit("target_assets", "資産目標を決める", "mp-chip") :
      <>{edit("target_assets", <>自分で決めた資産目標　{moneyText(goal)}
        <Tag text={fieldDisplay(m.f.target_assets, m.defs.target_assets).badge} /></>)}
        {edit("target_assets", "目標を直す・外す", "mp-link")}</>}
  </>;
}

export function Assets({ view }: { view: MoneyView }) {
  const { m } = view;
  const { forecast, goal, reason, saving } = m.assets;
  const compare = m.age !== null && goal !== null;
  return <section className="mp-card">
    <h2>10年後の資産{m.age !== null && "（" + (m.age + 10) + "歳の年）"}</h2>
    {saving === null ? <div className="asset-unanswered">{labels.empty}</div> : forecast && <>
      {compare && forecast.comparison && <div className="mp-amount">{forecast.comparison.replace("オレンジが差です。","")}</div>}
      <div className="mp-row"><strong>いまのペースの見込み</strong><strong className="field-status">{forecast.text}</strong></div>
      {forecast.source !== "出どころ：回答" && <small>{forecast.source}</small>}
      {compare && <div className={forecast.scale > 0 ? "mp-bars" : undefined}>
        {forecast.scale > 0 && <div aria-hidden><span style={{ width: forecast.raw.totalYen / forecast.scale * 100 + "%" }} />
          <span style={{ width: forecast.diff / forecast.scale * 100 + "%" }} /></div>}
        <div className="mp-row"><strong>自分で決めた資産目標</strong><strong className="field-status">{moneyText(goal)}</strong></div>
        {forecast.scale > 0 && <div aria-hidden><span style={{ width: goal / forecast.scale * 100 + "%" }} /></div>}
      </div>}
    </>}
    {(!forecast || saving !== null) && <small>{reason}</small>}
    {forecast && saving === null && m.f.monthly_saving.marks.includes("needs_confirmation") &&
      <small>毎月の積立は、{labels.pendingHelp}</small>}
    {view.talk && <button className="mp-link" onClick={() => view.talk!({ topic: "assets" })}>資産について話す</button>}
  </section>;
}

function Overview({ view }: { view: MoneyView }) {
  const { m } = view;
  const { key, routes } = savedRoute(m);
  const figures = routeFigures(m.result,m.input,routes);
  return <>
    <section className="mp-card plan-scenes">
      <span className="plan-badge">この計画</span>
      <PlanScenes m={m} />
    </section>
    <Values view={view} />
    <Estimate m={m} route={key && titles(conditions(m.f.route))[key]} required={null} />
    <Difference view={view} requiredText={figures?.figures.required ?? m.income?.required} />
  </>;
}

export function PlanSummary(props: MoneyProps) {
  return <MoneyPage props={props}>{view => {
    const { banner } = view.m;
    const { sentence, changes } = savedConversation(view.m);
    const [planTitle, planDetail] = flow(view.m).banner;
    const [title] = banner.banner ?? copy.review;
    return <>
      <Overview view={view} />
      <Assets view={view} />
      <Fold title="お金の内訳" role="edit">
        <MoneyBreakdown view={view} />
      </Fold>
      <section className="mp-card summary-links">
        {props.onPlan && <button className="mp-row" onClick={() => props.onPlan!(view.snapshot)}>
          <span>{planTitle}{planDetail && <small>{planDetail}</small>}</span> ›</button>}
        {view.m.excluded.some(w => w.other) && <p>{view.m.excluded.some(w => w.budget) && view.m.excluded.some(w => w.other && !w.budget) && "ほかにも、"}合計に入れていないものがあります。{props.tabs && "内訳を見ると分かります。"}</p>}
        {props.onPlan && view.m.income?.goal && !view.m.f.route.codes.length &&
          <button className="mp-link" onClick={() => props.onPlan!(view.snapshot)}>道を選ぶ</button>}
        {view.documents && (view.m.f.current_income.origin==="document_estimate" ||
          (view.m.income?.targetSource ?? view.m.income?.source)?.includes("推定")) &&
          <DocumentInvite documents={view.documents} read={()=>view.openDocuments?.(false)} />}
      </section>
      {(sentence || changes.length > 0) && <section className="mp-card">
        <h2>話して残したこと</h2>
        {sentence && <p className="mp-words">「{sentence}」</p>}
        {changes.length > 0 && <ul>{changes.map(line => <li key={line}>{line}</li>)}</ul>}
        <small>ここに残るのは、承認した変更と、選んだ一文だけです。会話の本文は、D.O.O.R.には残していません。</small>
      </section>}
      {props.onEntrance && <section className="mp-card chat-links">
        <button className="mp-link" onClick={() => props.onEntrance!(view.snapshot)}>{title}</button>
        {props.onQuestion && banner.one && <div><h2>まだ答えていない質問</h2>
          <button className="mp-chip" onClick={() => props.onQuestion!(banner.one!, view.snapshot)}>1つだけ答える</button></div>}
      </section>}
    </>;
  }}</MoneyPage>;
}
