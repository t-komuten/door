import { FundingPoints, SavedEvidence } from "./PlanEvidence";
import { Estimate, PlanScenes, MissingBudgets } from "./PlanScenes";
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
  onPlan?: (snapshot: Snapshot) => void;
  onReview?: (snapshot: Snapshot) => void;
  onEntrance?: (snapshot: Snapshot) => void;
  onQuestion?: (key: Question, snapshot: Snapshot) => void;
  onBreakdown?: (snapshot: Snapshot) => void;
  onSummary?: (snapshot: Snapshot) => void;
  later?: readonly { label: string; open: (snapshot: Snapshot) => void }[];
};
export type MoneyView = {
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
export function MoneyPage({ props, children }: { props: MoneyProps; children: (view: MoneyView) => ReactNode }) {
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
  const def = sheet && defs[sheet];
  if (props.documents && documentMode !== null) return <DocumentFlow documents={props.documents}
    snapshot={snapshot} client={client} restore={documentMode} close={items=>{
      setSnapshot(client.latest ?? snapshot);
      openDocuments(null);
      notify(items.length ? items.join("・")+"を保存しました" : undefined);
    }} />;
  if (basis) return <div className="mp"><div className="mp-flow">
    <button className="mp-link" onClick={() => { showBasis(false); window.scrollTo(0,0); }}>戻る</button>
    <SavedEvidence m={m} />
  </div></div>;
  return <div className="mp">
    <div className="mp-flow" inert={!!sheet}>
      {children({ details: () => { showBasis(true); window.scrollTo(0,0); }, talk: props.talk, m, defs, edit, snapshot, refresh: setSnapshot, documents:props.documents, openDocuments })}
      {props.later?.map(link => <button key={link.label} onClick={() => link.open(snapshot)}>{link.label}</button>)}
      {notice && <FieldNotice message={notice} />}
      {askSaving && <section className="mp-card">
        <h2>{m.defs.monthly_saving.heading}</h2><p>{m.defs.monthly_saving.description}</p>
        {edit("monthly_saving", m.defs.monthly_saving.shortName)}
        <button onClick={() => ask(false)}>{copy.omit}</button>
      </section>}
    </div>
    {!sheet && props.tabs}
    {sheet && def && <FieldEditSheet definition={sheet === "wish_education" ?
      { ...def, related: { ...def.related!, open: () => open("education_abroad") } } : def}
      onTalk={props.talk && canDiscuss(sheet) ? () => props.talk?.({ topic: "item", item_key: sheet }) : undefined}
      snapshot={snapshot} client={client} impact={sheet in m.defs ? moneyImpact(sheet as MoneyKey, month) : undefined} onClose={message => {
        const latest = client.latest ?? snapshot;
        setSnapshot(latest);
        notify(message);
        open(null);
        ask(!!message && sheet === "target_assets" && offerSaving(snapshot, latest));
      }} />}
  </div>;
}

export function Tag({ text }: { text?: string | null }) {
  return text ? <span className="field-tag" data-auto={text === labels.auto}>{text}</span> : null;
}

export function InputRow({ view, field, label }: { view: MoneyView; field: PageKey; label?: string }) {
  const { m, defs, edit } = view;
  return <div>{edit(field, <><span>{label ?? defs[field].shortName ?? defs[field].heading}</span>
    <FieldStatus field={m.f[field]} definition={defs[field]} /></>)}</div>;
}

export function Hero({ view }: { view: MoneyView }) {
  const { m, edit } = view;
  const { f, defs, wishes, livingMonthlyYen } = m;
  return <section className="mp-hero">
    {edit("values", <>{m.values.length ? m.values.map((v,i) =>
      <span className={i ? "mp-words" : "mp-lead"} key={i}>「{v}」</span>) : <span className="mp-lead">答えたことが、ここに並びます。</span>}
      <Tag text={m.values.length ? fieldDisplay(f.values, defs.values).badge : null} /></>, "mp-quote")}
    <div className="mp-chips">
      {edit("monthly_living", <>毎月の暮らし　{livingMonthlyYen === null ? "まだ" : "月" + moneyText(livingMonthlyYen)}
        <Tag text={fieldDisplay(f.monthly_living, defs.monthly_living).badge} /></>, "mp-chip")}
      {wishes.map(w => w.chip && <span key={w.key}>{edit(w.key, <>{w.chip}<Tag text={w.badge} /></>, "mp-chip")}</span>)}
    </div>
    {wishes.map(w => <div key={w.key}>
      {!w.chip && !w.words.length && edit(w.key, <><span>{w.label}　{w.answer}</span><Tag text={w.badge} /></>)}
      {w.words.map((line,i) => <div key={i}>{edit(w.key,
        <span className="mp-words">{defs[w.key].heading}　「{line}」</span>, "mp-quote")}</div>)}
    </div>)}
    {view.talk && <button className="mp-link" onClick={() => view.talk!({ topic: "living" })}>続けたい暮らしについて話す</button>}
  </section>;
}

export function NextStep({ view, summary }: { view: MoneyView; summary?: boolean }) {
  const { m, edit } = view;
  const { current, other, legacy, partial } = m.step;
  return <section className="mp-next">
    <h2>今月の一歩</h2>
    {current ? edit("next_step", <span className="mp-lead">{summary ? current : "「"+current+"」"}
      <Tag text={fieldDisplay(m.f.next_step, m.defs.next_step).badge} /></span>, "mp-quote") :
      !partial && <p>今月の一歩は、{summary ? "まだ決めていません。" : "まだ置いていません。"}書きたくなったときで大丈夫です。</p>}
    {other && edit("next_step", <span className="mp-words">{other}　「{m.f.next_step.text}」<Tag text={fieldDisplay(m.f.next_step, m.defs.next_step).badge} /></span>, "mp-quote")}
    {m.step.reason && <p>終わると見えるもの　{m.step.reason}</p>}
    {partial && <InputRow view={view} field="next_step" />}
    {legacy && <><p className="mp-words">以前の入力　「{legacy}」</p><p>以前入れていた最初の一手です。</p></>}
    {!current && !other && !partial && edit("next_step", "自分で書く", "mp-chip")}
    {summary && m.f.chat_sentence.text && !pending(m.f.chat_sentence) &&
      <p className="mp-words">残した一文　「{m.f.chat_sentence.text}」</p>}
    {summary && view.talk && <button className="mp-chip coach-open" onClick={() => view.talk!({ topic: "monthly_step" })}>D.O.O.R.と話す</button>}
  </section>;
}

export function IncomeLinks({view}: {view: MoneyView}) {
  const {m} = view;
  const i = m.income;
  return <>
    {!i && <section><h2>必要な年収</h2><p>{m.reason}</p>{m.shortage && <p>{m.shortage}</p>}</section>}
    {i?.funding && <section className="mp-card">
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
    {i && <button className="mp-link basis-link" onClick={view.details}>根拠とグラフを見る</button>}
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
  const { m, edit } = view;
  const { forecast, goal, reason, saving } = m.assets;
  return <section className="mp-card">
    <h2>10年後の資産{m.age !== null && "（" + (m.age + 10) + "歳の年）"}</h2>
    {saving === null ? forecast && <><div className="mp-amount">{forecast.text}</div><small>{forecast.source}</small></> : forecast && <>
      <p>いまのペースの見込み（10年後）</p><div className="mp-amount">{forecast.text}</div>
      <small>{forecast.source}</small>
      {goal !== null && forecast.scale > 0 && <div className="mp-bars" aria-hidden>
        <div><span style={{ width: forecast.raw.totalYen / forecast.scale * 100 + "%" }} />
          <span style={{ width: forecast.diff / forecast.scale * 100 + "%" }} /></div>
        <div><span style={{ width: goal / forecast.scale * 100 + "%" }} /></div>
      </div>}
      {forecast.comparison && <p>{forecast.comparison.replace("オレンジが差です。","")}</p>}
    </>}
    <small>{reason}</small>
    {edit("annual_return_rate", <>育ち方　{m.assets.rateText}
      {!m.assets.rateText.includes("仮案") && <Tag text={fieldDisplay(m.f.annual_return_rate,m.defs.annual_return_rate).badge} />}</>)}
    {pending(m.f.annual_return_rate) && <p>{labels.pendingHelp}</p>}
    {forecast && saving !== null && forecast.rows.map(([name,value]) =>
      <div key={name} className="mp-row"><span>{name}</span><span>{value}</span></div>)}
    {!m.assumptions && (!forecast && !pending(m.f.current_assets) && m.f.current_assets.state !== "unknown" ?
      edit("current_assets", "今の資産を入れる", "mp-chip") : <InputRow view={view} field="current_assets" />)}
    <InputRow view={view} field="monthly_saving" />

    <AssetGoal view={view} />
    {view.talk && <button className="mp-link" onClick={() => view.talk!({ topic: "assets" })}>資産の置き方について話す</button>}
  </section>;
}

function Overview({ view }: { view: MoneyView }) {
  const { m } = view;
  const { key, routes } = savedRoute(m);
  const figures = routeFigures(m.result,m.input,routes);
  const end = figures?.rows.at(-1);
  const outlook = key && key !== "check" && (key === "baseline" || routes.option?.kind !== "unavailable") ?
    end?.chosen ?? end?.continued : null;
  return <>
    <section className="mp-card plan-scenes">
      <span className="plan-badge">この計画</span>
      <PlanScenes m={m} />
    </section>
    <NextStep view={view} summary />
    <Estimate m={m} route={key && titles(conditions(m.f.route))[key]} required={figures?.figures.required}>
      {outlook && <p>選んだ道の{end?.year === 10 ? "10年目" : "64歳の年"}　{outlook}</p>}
    </Estimate>
  </>;
}

export function PlanSummary(props: MoneyProps) {
  return <MoneyPage props={props}>{view => {
    const { banner } = view.m;
    const [planTitle, planDetail] = flow(view.m).banner;
    const [title] = banner.banner ?? copy.review;
    return <>
      <Overview view={view} />
      <section className="mp-card summary-links">
        {props.onPlan && <button className="mp-row" onClick={() => props.onPlan!(view.snapshot)}>
          <span>{planTitle}{planDetail && <small>{planDetail}</small>}</span> ›</button>}
        <IncomeLinks view={view} />
        <MissingBudgets m={view.m} />
        {view.m.excluded.some(w => w.other) && <p>{view.m.excluded.some(w => w.budget) && view.m.excluded.some(w => w.other && !w.budget) && "ほかにも、"}合計に入れていないものがあります。{props.onBreakdown && "内訳を見ると分かります。"}</p>}
        {props.onBreakdown && <button className="mp-link" onClick={() => props.onBreakdown!(view.snapshot)}>お金の内訳を見る ›</button>}
        {props.onPlan && view.m.income?.goal && !view.m.f.route.codes.length &&
          <button className="mp-link" onClick={() => props.onPlan!(view.snapshot)}>道を選ぶ</button>}
        {view.documents && (view.m.f.current_income.origin==="document_estimate" ||
          (view.m.income?.targetSource ?? view.m.income?.source)?.includes("推定")) &&
          <DocumentInvite documents={view.documents} read={()=>view.openDocuments?.(false)} />}
      </section>
      {props.onEntrance && <section className="mp-card chat-links">
        <button className="mp-link" onClick={() => props.onEntrance!(view.snapshot)}>{title}</button>
        {props.onReview && banner.answered > 0 && banner.banner && <button className="mp-link" onClick={() => props.onReview!(view.snapshot)}>
          {copy.review[0]}</button>}
        {props.onQuestion && banner.one && <div><h2>まだ答えていない質問</h2>
          <button className="mp-chip" onClick={() => props.onQuestion!(banner.one!, view.snapshot)}>1つだけ答える</button></div>}
      </section>}
    </>;
  }}</MoneyPage>;
}
