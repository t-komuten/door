import { Estimate, PlanScenes } from "./PlanScenes";
import { useMemo, useState, type ReactNode } from "react";
import { routeFigures, type Routes } from "../lib/planRoutes";
import { conditions, growthAnswer, titles, verdict, flow, savedRoute } from "../lib/provisionalPlan";
import { copy } from "../lib/entrance";
import { futureDefinitions, type Question, type FutureKey } from "../lib/fieldDefinitions";
import { estimateText, fieldDisplay, labels, moneyText, type Definition } from "../lib/fieldDisplay";
import type { FieldClient } from "../lib/fieldSave";
import { pending } from "../lib/moneyAmounts";
import { incomeDisplay, localMonth, moneyImpact, moneySummary, offerSaving, tapNote, type MoneyKey, type MoneySummary } from "../lib/moneySummary";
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
};

// 4Fでは利用者・世代ごとにマウント。シートが閉じるまで全導線をまとめて遮断する。
export function MoneyPage({ props, children, hideTapNote }: { props: MoneyProps; hideTapNote?: boolean; children: (view: MoneyView) => ReactNode }) {
  const { client, now } = props;
  const [documentMode, openDocuments] = useState<boolean|null>(null);
  const [snapshot, setSnapshot] = useState(props.initial);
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
  return <div className="mp">
    <div className="mp-flow" inert={!!sheet}>
      {children({ talk: props.talk, m, defs, edit, snapshot, refresh: setSnapshot, documents:props.documents, openDocuments })}
      {props.later?.map(link => <button key={link.label} onClick={() => link.open(snapshot)}>{link.label}</button>)}
      {!hideTapNote && <p>{tapNote}</p>}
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

function Hero({ view }: { view: MoneyView }) {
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
    {m.step.reason && <p>{summary ? "終わると見えるもの: " : "これで分かること："}{m.step.reason}</p>}
    {partial && <InputRow view={view} field="next_step" />}
    {legacy && <><p className="mp-words">以前の入力　「{legacy}」</p><p>以前入れていた最初の一手です。</p></>}
    {!current && !other && !partial && edit("next_step", "自分で書く", "mp-chip")}
    {summary && m.f.chat_sentence.text && !pending(m.f.chat_sentence) &&
      <p className="mp-words">残した一文　「{m.f.chat_sentence.text}」</p>}
    {summary && view.talk && <button className="mp-chip coach-open" onClick={() => view.talk!({ topic: "monthly_step" })}>D.O.O.R.と話す</button>}
  </section>;
}

export function IncomeChart({ m, routes }: { m: MoneySummary; routes?: Routes }) {
  const income = m.income!;
  const { points, grid, baseline } = m.result.actual!.target!;
  const comparison = routes && routeFigures(m.result,m.input,routes);
  const lines = routes?.continued ? routes : null;
  const max = comparison?.figures.max ?? Math.max(...points.concat(baseline).map(p => p.actualYen));
  const x = (year: number) => 56 + 272 * year / points.at(-1)!.year;
  const y = (yen: number) => 158 - 120 * yen / max;
  const step = m.result.actual!.stepped ? 61 - m.age! : undefined;
  const path = (series: typeof points) => series.map(({ year, actualYen }, i) => year === step ?
    "H" + x(year) + "V" + y(actualYen) : (i ? "L" : "M") + x(year) + "," + y(actualYen)).join(" ");
  const ticks = (comparison?.figures.axis ?? income.axis)!.map(label => label.replace(/万円$/, "万"));
  const extra = Math.max(0, ...ticks.map(label => [...label].length * 9 - 48));
  return <>
    <svg className="mp-chart" role="img" aria-label={["計算上の目安", "必要な年収", lines && "今の仕事を続けた見込み", !!lines?.chosen.length && "選んだ道"].filter(Boolean).join("、") + "の図"} viewBox={`${-extra} 0 ${340 + extra} 190`}>
      <text x="328" y="16" textAnchor="end">必要な年収 {(comparison?.figures.required ?? income.required ?? "0円").replace(/万円$/, "万")}</text>
      {[0, max/2, max].map((n,index) => <g key={n}>
        <line x1="56" x2="328" y1={y(n)} y2={y(n)} stroke="#c3cfe0" />
        <text x="50" y={y(n)+4} textAnchor="end">{ticks[index]}</text>
      </g>)}
      <path d={path(baseline)} fill="none" stroke="#8a93a8" strokeDasharray="3 4" strokeWidth="2" />
      {lines && <path d={path(lines.continued)} stroke="#5b7bc7" fill="none" strokeDasharray="6 4" strokeWidth="2" />}
      {!!lines?.chosen.length && <path d={path(lines.chosen)} stroke="#34519e" fill="none" strokeWidth="3" />}
      {!lines && <path d={"M56," + y(points[0].actualYen) + "H328"} stroke="#8a93a8" strokeDasharray="6 4" />}
      {points.map((p,i) => p.actualYen < baseline[i].actualYen &&
        <line key={p.year} x1={x(p.year)} x2={x(p.year)} y1={y(p.actualYen)} y2={y(baseline[i].actualYen)} stroke="#8a93a8" />)}
      <path d={path(points)} stroke="#1e2a5a" strokeWidth="3" fill="none" />
      {points.map(p => <circle key={p.year} cx={x(p.year)} cy={y(p.actualYen)} r="4" fill="white" stroke="#1e2a5a" strokeWidth="2" />)}
      {[points[0], ...grid].map(p => <text key={p.year} x={x(p.year)} y="180" textAnchor={p.year === points.at(-1)!.year ? "end" : "middle"}>{p.year ? p.year+"年目" : "いま"}</text>)}
    </svg>
    <div className="mp-legend" data-continued={!!lines}><span>計算上の目安</span><span>{lines ? "今の仕事を続けた見込み" : "今の年収のまま（参考）"}</span>
      <span>必要な年収</span>{!!lines?.chosen.length && <span>選んだ道</span>}</div>
    {comparison ? <div className="mp-grid">{comparison.rows.map(p => <div key={p.year}>
      <span className="mp-year">{p.year}年目・{p.age}歳の年</span>
      <small>計算上の目安</small>{p.line}<small>今の仕事を続けた見込み</small>{p.continued}
      {p.chosen && <><small>選んだ道</small>{p.chosen}</>}
    </div>)}</div> : <div className="mp-grid">{m.grid!.map(p => <div key={p.year}>
      <span className="mp-year">{p.year}年目・{m.age!+p.year-1}歳の年</span>
      <div>{p.text.replace(/万円$/, "万")}</div>
      <small>計算上の目安</small></div>)}</div>}
  </>;
}

export function IncomeCard({ view, onBreakdown, future, onPlan, compact, figures }: { view: MoneyView; figures?: ReturnType<typeof routeFigures>; compact?: boolean; onPlan?: MoneyProps["onPlan"]; future?: boolean; onBreakdown?: MoneyProps["onBreakdown"] }) {
  const { m, snapshot } = view;
  const saved = m.f.route;
  const { key, routes } = !compact && m.income?.goal && (saved.state === "confirmed" ||
    m.f.income_growth.state === "confirmed" || m.f.income_growth.state === "unknown") ? savedRoute(m) : {};
  const comparison = figures ?? (routes && routeFigures(m.result,m.input,routes));
  const income = comparison && m.income ? { ...m.income,
    ...incomeDisplay(m.input,m.result.actual!,comparison.figures,m.income) } : m.income;
  const i = income && { ...income, heading:estimateText(income.heading), message:estimateText(income.message),
    noGoal:estimateText(income.noGoal) };
  const budgets = m.excluded.filter(w => w.budget);
  if (future && !i) return <div><p>{m.reason}</p>{m.shortage && <p>{m.shortage}</p>}</div>;
  const basis = <>
    <div className="mp-head"><h2>{future && i?.goal ? "計算上の目安" : i?.goal ? i.heading : m.retired && m.total ? "選んだ暮らしと、いま置いている分" : "必要な年収"}</h2>
    </div>
    {i ? <>
      {future && i.goal && <strong>{i.heading}</strong>}
      {(i.goal || i.required) && <div className="mp-amount">{i.goal ?? i.required}</div>}
      <small>{i.targetSource ?? i.source}</small>
      {i.pill && <div className="mp-pill">{i.pill}</div>}
      <p>{i.message}</p>
      {i.covered && i.noGoal && <p>{i.noGoal}</p>}
      {!compact && i.funding && <>
        <p>{i.funding.premise}</p>
        <p>{i.funding.question}</p>
        <div className="mp-chips">{i.funding.edits.map(({ key, label }) =>
          <span key={key}>{view.edit(key, label, "mp-chip")}</span>)}</div>
      </>}
      {i.required && m.age! < 60 && <small>必要な年収は60歳前を基準にした概算</small>}
      {i.goal && i.required && <small>{i.source}</small>}
      {i.shortNote && <p>{i.shortNote}</p>}
      {i.note && <p>{i.note}</p>}
      {!compact && (i.chart || routes?.continued) && <IncomeChart m={m} routes={routes} />}
      {routes && key && <p>選んだ道：{titles(conditions(saved))[key]}</p>}
      {routes && <p>{verdict(routes,key,conditions(saved),growthAnswer(m.f.income_growth))}</p>}
      {i.goal && <p>必要な年収は、選んだ暮らしから出た計算です。計算上の目安は、今の年収から毎年同じ幅で上げる置き方です。自分で置いた10年後の年収とは別です。</p>}
      {i.goal && <small>{m.result.actual!.destinationAge}歳の年に到達後も、その水準を保つ前提です。</small>}
    </> : <><p>{m.reason || "必要な年収は、まだ出していません"}</p>{m.shortage && <p>{m.shortage}</p>}</>}
  </>;
  return <section className="mp-card">
    {!compact && !future && i?.goal ? <details className="plan-details">
      <summary>根拠とグラフを見る</summary>
      {basis}
    </details> : basis}
    {onBreakdown && <button onClick={() => onBreakdown(snapshot)}>お金の内訳を見る ›</button>}
    {onPlan && i?.goal && !m.f.route.codes.length && <button className="mp-link" onClick={() => onPlan(snapshot)}>届き方を考える</button>}
    {!compact && m.f.income_growth.state==="confirmed" &&
      ["document_actual","document_estimate"].includes(m.f.income_growth.origin ?? "") &&
      m.input.incomeGrowthYenPerYear!==null && <p>書類から読み取った伸び　{moneyText(m.input.incomeGrowthYenPerYear)}
        （{m.f.income_growth.origin==="document_estimate" ? "推定" : "実績"}）</p>}
    {!compact && !future && m.showCurrentIncome && <InputRow view={view} field="current_income" />}
    {/* 一度だけの案内は、閉じた詳細の中で表示済みにしない。 */}
    {!compact && !future && view.documents && (m.f.current_income.origin==="document_estimate" ||
      (i?.targetSource ?? i?.source)?.includes("推定")) &&
      <DocumentInvite documents={view.documents} read={()=>view.openDocuments?.(false)} />}
    {!compact && !future && budgets.length > 0 && <p>合計は、金額が決まったものだけです。金額が決まっていない希望（{budgets.map(w => w.label).join("・")}）は、希望として残しています。</p>}
    {!compact && !future && m.excluded.some(w => w.other) && <p>{budgets.length > 0 && m.excluded.some(w => w.other && !w.budget) && "ほかにも、"}合計に入れていないものがあります。{onBreakdown && "内訳を見ると分かります。"}</p>}
    {!compact && !future && view.talk && <button className="mp-link" onClick={() => view.talk!({ topic: "target_income" })}>この数字について話す</button>}
  </section>;
}

export function AssetGoal({ view }: { view: MoneyView }) {
  const { m, edit } = view;
  const { goal } = m.assets;
  return <>
    <p>{m.defs.target_assets.description}</p>
    {goal === null ? pending(m.f.target_assets) ? <InputRow view={view} field="target_assets" /> :
      edit("target_assets", "資産目標を決める", "mp-chip") :
      <>{edit("target_assets", <>自分で決めた資産目標　{moneyText(goal)}
        <Tag text={fieldDisplay(m.f.target_assets, m.defs.target_assets).badge} /></>)}
        {edit("target_assets", "目標を直す・外す", "mp-link")}</>}
  </>;
}

function Assets({ view }: { view: MoneyView }) {
  const { m, edit } = view;
  const { forecast, goal, reason, saving } = m.assets;
  return <section className="mp-card">
    <h2>10年後の資産{m.age !== null && "（" + (m.age + 10) + "歳の年）"}</h2>
    {saving === null ? <p>まだ答えていない</p> : forecast && <>
      <p>いまのペースの見込み（10年後）</p><div className="mp-amount">{forecast.text}</div>
      <small>{forecast.source}</small>
      {goal !== null && forecast.scale > 0 && <div className="mp-bars" aria-hidden>
        <div><span style={{ width: forecast.raw.totalYen / forecast.scale * 100 + "%" }} />
          <span style={{ width: forecast.diff / forecast.scale * 100 + "%" }} /></div>
        <div><span style={{ width: goal / forecast.scale * 100 + "%" }} /></div>
      </div>}
      {forecast.comparison && <p>{forecast.comparison.replace("オレンジが差です。","")}</p>}
    </>}
    <p>{reason}</p>
    {!forecast && !pending(m.f.current_assets) && m.f.current_assets.state !== "unknown" ?
      edit("current_assets", "今の資産を入れる", "mp-chip") : <InputRow view={view} field="current_assets" />}
    <InputRow view={view} field="monthly_saving" />
    {forecast && goal === null && !pending(m.f.target_assets) && <p>目標は、置きたくなったときで大丈夫です。</p>}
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
      <span className="plan-badge">あなたの計画</span>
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
    const [title, detail] = banner.banner ?? copy.review;
    return <>
      <Overview view={view} />
      {props.onEntrance && <button className="mp-card" onClick={() => props.onEntrance!(view.snapshot)}>
        {title}<small>{detail}</small></button>}
      {props.onReview && banner.answered > 0 && banner.banner && <button className="mp-link" onClick={() => props.onReview!(view.snapshot)}>
        {copy.review[0]}</button>}
      {props.onQuestion && banner.one && <button onClick={() => props.onQuestion!(banner.one!, view.snapshot)}>まだ答えていない質問に、1つだけ答える</button>}
      {props.onPlan && <button className="mp-card" onClick={() => props.onPlan!(view.snapshot)}>
        {planTitle}{planDetail && <small>{planDetail}</small>}</button>}
      <Hero view={view} />
      <IncomeCard view={view} onPlan={props.onPlan} onBreakdown={props.onBreakdown} />
      <Assets view={view} />
    </>;
  }}</MoneyPage>;
}
