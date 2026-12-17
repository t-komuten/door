import { useMemo, useState, type ReactNode } from "react";
import { copy } from "../lib/entrance";
import { futureDefinitions, type Question, type FutureKey } from "../lib/fieldDefinitions";
import { fieldDisplay, labels, moneyText, type Definition } from "../lib/fieldDisplay";
import type { FieldClient } from "../lib/fieldSave";
import { pending } from "../lib/moneyAmounts";
import { localMonth, moneyImpact, moneySummary, offerSaving, tapNote, type MoneyKey, type MoneySummary } from "../lib/moneySummary";
import type { Snapshot } from "../lib/userData";
import { FieldEditSheet, FieldNotice } from "./FieldEditSheet";
import { FieldStatus } from "./FieldStatus";

type PageKey = MoneyKey | FutureKey;
export type MoneyProps = {
  initial: Snapshot;
  client: FieldClient;
  now: Date;
  tabs?: ReactNode;
  onReview?: (snapshot: Snapshot) => void;
  onEntrance?: (snapshot: Snapshot) => void;
  onQuestion?: (key: Question, snapshot: Snapshot) => void;
  onBreakdown?: (snapshot: Snapshot) => void;
  onSummary?: (snapshot: Snapshot) => void;
  later?: readonly { label: string; open: (snapshot: Snapshot) => void }[];
};
export type MoneyView = {
  m: MoneySummary;
  defs: Record<PageKey, Definition>;
  edit: (key: PageKey, content: ReactNode, style?: string) => ReactNode;
  snapshot: Snapshot;
};

// 4Fでは利用者・世代ごとにマウント。シートが閉じるまで全導線をまとめて遮断する。
export function MoneyPage({ props, children, hideTapNote }: { props: MoneyProps; hideTapNote?: boolean; children: (view: MoneyView) => ReactNode }) {
  const { client, now } = props;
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
    return <button type="button" className={style} onClick={() => start(key)}>{content}<span aria-hidden> ✎</span></button>;
  }
  const defs = { ...m.defs, ...futureDefinitions };
  const def = sheet && defs[sheet];
  return <div className="mp">
    <div className="mp-flow" inert={!!sheet}>
      {children({ m, defs, edit, snapshot })}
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
    <p>{m.hello}</p>
    {edit("values", <>{m.values.length ? m.values.map((v,i) =>
      <span className={i ? "mp-words" : "mp-lead"} key={i}>「{v}」</span>) : <span className="mp-lead">{m.intro}</span>}
      <Tag text={m.values.length ? fieldDisplay(f.values, defs.values).badge : null} /></>, "mp-quote")}
    {f.chat_sentence.text && !pending(f.chat_sentence) && <p className="mp-words">「{f.chat_sentence.text}」</p>}
    <div className="mp-chips">
      {edit("monthly_living", <>続けたい暮らし　{livingMonthlyYen === null ? "まだ" : "月" + moneyText(livingMonthlyYen)}
        <Tag text={fieldDisplay(f.monthly_living, defs.monthly_living).badge} /></>, "mp-chip")}
      {wishes.map(w => w.chip && <span key={w.key}>{edit(w.key, <>{w.chip}<Tag text={w.badge} /></>, "mp-chip")}</span>)}
    </div>
    {wishes.map(w => <div key={w.key}>
      {!w.chip && !w.words.length && edit(w.key, <><span>{w.label}　{w.answer}</span><Tag text={w.badge} /></>)}
      {w.words.map((line,i) => <div key={i}>{edit(w.key,
        <span className="mp-words">{defs[w.key].heading}　「{line}」</span>, "mp-quote")}</div>)}
    </div>)}
  </section>;
}

export function NextStep({ view }: { view: MoneyView }) {
  const { m, edit } = view;
  const { current, other, legacy, partial } = m.step;
  return <section className="mp-next">
    <h2>今月の一歩</h2>
    {current ? edit("next_step", <span className="mp-lead">「{current}」
      <Tag text={fieldDisplay(m.f.next_step, m.defs.next_step).badge} /></span>, "mp-quote") :
      !partial && <p>今月の一歩は、まだ置いていません。書きたくなったときで大丈夫です。</p>}
    {other && edit("next_step", <span className="mp-words">{other}　「{m.f.next_step.text}」<Tag text={fieldDisplay(m.f.next_step, m.defs.next_step).badge} /></span>, "mp-quote")}
    {partial && <InputRow view={view} field="next_step" />}
    {legacy && <><p className="mp-words">以前の入力　「{legacy}」</p><p>以前入れていた最初の一手です。</p></>}
    {!current && !other && !partial && edit("next_step", "自分で書く", "mp-chip")}
  </section>;
}

function IncomeChart({ m }: { m: MoneySummary }) {
  const income = m.income!;
  const { points, grid, baseline } = income.chart!;
  const max = Math.max(...points.concat(baseline).map(p => p.actualYen));
  const x = (year: number) => 56 + 272 * year / points.at(-1)!.year;
  const y = (yen: number) => 158 - 120 * yen / max;
  const step = baseline.find((p,i) => i && p.actualYen !== baseline[i-1].actualYen)?.year;
  const path = (series: typeof points) => series.map(({ year, actualYen }, i) => year === step ?
    "H" + x(year) + "V" + y(actualYen) : (i ? "L" : "M") + x(year) + "," + y(actualYen)).join(" ");
  const ticks = income.axis!.map(label => label.replace(/万円$/, "万"));
  const extra = Math.max(0, ...ticks.map(label => [...label].length * 9 - 48));
  return <>
    <svg className="mp-chart" role="img" aria-label="必要なラインと、必要な年収の図" viewBox={`${-extra} 0 ${340 + extra} 190`}>
      <text x="328" y="16" textAnchor="end">必要な年収 {income.required!.replace(/万円$/, "万")}</text>
      {[0, max/2, max].map((n,index) => <g key={n}>
        <line x1="56" x2="328" y1={y(n)} y2={y(n)} stroke="#c3cfe0" />
        <text x="50" y={y(n)+4} textAnchor="end">{ticks[index]}</text>
      </g>)}
      <path d={path(baseline)} fill="none" stroke="#e4572e" strokeDasharray="3 4" strokeWidth="2" />
      <path d={"M56," + y(points[0].actualYen) + "H328"} stroke="#8a93a8" strokeDasharray="6 4" />
      {points.map((p,i) => p.actualYen < baseline[i].actualYen &&
        <line key={p.year} x1={x(p.year)} x2={x(p.year)} y1={y(p.actualYen)} y2={y(baseline[i].actualYen)} stroke="#e4572e" />)}
      <path d={path(points)} stroke="#1e2a5a" strokeWidth="3" fill="none" />
      {points.map(p => <circle key={p.year} cx={x(p.year)} cy={y(p.actualYen)} r="4" fill="white" stroke="#1e2a5a" strokeWidth="2" />)}
      {[points[0], ...grid].map(p => <text key={p.year} x={x(p.year)} y="180" textAnchor="middle">{p.year ? p.year+"年" : "いま"}</text>)}
    </svg>
    <div className="mp-legend"><span>必要なライン</span><span>今の年収のまま（参考）</span>
      <span>必要な年収</span></div>
    <div className="mp-grid">{m.grid!.map(p => <div key={p.year}>{p.year}年後
      <div>{p.text.replace(/万円$/, "万")}</div>
      <small>必要なライン</small></div>)}</div>
  </>;
}

export function IncomeCard({ view, onBreakdown, future }: { view: MoneyView; future?: boolean; onBreakdown?: MoneyProps["onBreakdown"] }) {
  const { m, snapshot } = view;
  const i = m.income;
  const budgets = m.excluded.filter(w => w.budget);
  if (future && !i) return <div><p>{m.reason}</p>{m.shortage && <p>{m.shortage}</p>}</div>;
  return <section className="mp-card">
    <div className="mp-head"><h2>{future && i?.goal ? "年収のライン" : i?.goal ? i.heading + "年収" : m.retired && m.total ? "選んだ暮らしと、いま置いている分" : "必要な年収"}</h2>
      {onBreakdown && <button onClick={() => onBreakdown(snapshot)}>根拠を見る ›</button>}</div>
    {i ? <>
      {future && i.goal && <strong>{i.heading}年収</strong>}
      {(i.goal || i.required) && <div className="mp-amount">{i.goal ?? i.required}</div>}
      <small>{i.targetSource ?? i.source}</small>
      {i.pill && <div className="mp-pill">{i.pill}</div>}
      <p>{i.message}</p>
      {i.covered && i.noGoal && <p>{i.noGoal}</p>}
      {i.funding && <>
        <p>{i.funding.premise}</p>
        <p>{i.funding.question}</p>
        <div className="mp-chips">{i.funding.edits.map(({ key, label }) =>
          <span key={key}>{view.edit(key, label, "mp-chip")}</span>)}</div>
      </>}
      {i.required && m.age! < 60 && <small>必要な年収は60歳前を基準にした概算</small>}
      {i.goal && i.required && <small>{i.source}</small>}
      {i.shortNote && <p>{i.shortNote}</p>}
      {i.note && <p>{i.note}</p>}
      {i.chart && <IncomeChart m={m} />}
      {future && i.goal && <p>必要なラインは、選んだ暮らしから出た計算です。自分で置く目標とは別です。</p>}
    </> : <><p>{m.reason || "必要な年収は、まだ出していません"}</p>{m.shortage && <p>{m.shortage}</p>}</>}
    {!future && m.showCurrentIncome && <InputRow view={view} field="current_income" />}
    {!future && budgets.length > 0 && <p>合計は、金額が決まったものだけです。金額を置いていない希望（{budgets.map(w => w.label).join("・")}）は、希望として残しています。</p>}
    {!future && m.excluded.some(w => w.other) && <p>{budgets.length > 0 && m.excluded.some(w => w.other && !w.budget) && "ほかにも、"}合計に入れていないものがあります。{onBreakdown && "根拠を見ると分かります。"}</p>}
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
  const { forecast, goal, reason } = m.assets;
  return <section className="mp-card">
    <h2>10年後の資産</h2>
    {forecast && <>
      <p>いまのペースの見込み（10年後）</p><div className="mp-amount">{forecast.text}</div>
      <small>{forecast.source}</small>
      {goal !== null && forecast.scale > 0 && <div className="mp-bars" aria-hidden>
        <div><span style={{ width: forecast.raw.totalYen / forecast.scale * 100 + "%" }} />
          <span style={{ width: forecast.diff / forecast.scale * 100 + "%" }} /></div>
        <div><span style={{ width: goal / forecast.scale * 100 + "%" }} /></div>
      </div>}
      {forecast.comparison && <p>{forecast.comparison}</p>}
    </>}
    <p>{reason}</p>
    {!forecast && !pending(m.f.current_assets) && m.f.current_assets.state !== "unknown" ?
      edit("current_assets", "今の資産を入れる", "mp-chip") : <InputRow view={view} field="current_assets" />}
    <InputRow view={view} field="monthly_saving" />
    {forecast && goal === null && !pending(m.f.target_assets) && <p>目標は、置きたくなったときで大丈夫です。</p>}
    <AssetGoal view={view} />
  </section>;
}

export function PlanSummary(props: MoneyProps) {
  return <MoneyPage props={props}>{view => {
    const { banner } = view.m;
    const [title, detail] = banner.banner ?? copy.review;
    return <>
      {props.onEntrance && <button className="mp-card" onClick={() => props.onEntrance!(view.snapshot)}>
        {title}<small>{detail}</small></button>}
      {props.onReview && banner.answered > 0 && banner.banner && <button className="mp-link" onClick={() => props.onReview!(view.snapshot)}>
        {copy.review[0]}</button>}
      {props.onQuestion && banner.one && <button onClick={() => props.onQuestion!(banner.one!, view.snapshot)}>{copy.one[0]}</button>}
      <Hero view={view} />
      <NextStep view={view} />
      <IncomeCard view={view} onBreakdown={props.onBreakdown} />
      <Assets view={view} />
    </>;
  }}</MoneyPage>;
}
