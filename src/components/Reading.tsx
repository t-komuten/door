import { readPlan } from "../lib/readAdapter";
import { minimumText, usable } from "../lib/moneyAmounts";
import { moneyText } from "../lib/fieldDisplay";
import { savedRoute } from "../lib/provisionalPlan";
import { MoneyPage, type MoneyProps, type MoneyView } from "./PlanSummary";
import { checkpointFigures } from "./PlanEvidence";
import { RoadFlag } from "./PlanRoad";
import { PlanScenes } from "./PlanScenes";
import type { MoneySummary } from "../lib/moneySummary";

const groups = [
  [["monthly_living","日々の暮らし"],["housing","住まい"]],
  [["wish_education","子どもの教育"],["wish_car","車"],["wish_travel","旅と趣味"]],
  [["wish_oldage","老後の暮らし"],["wish_big","事業への挑戦"]],
] as const;

export function breakdown(m:MoneySummary) {
  // Each booked cash-flow entry belongs to exactly one display row.
  return groups.flatMap((rows,group)=>rows.map(([field,label])=>({
    field,label,group,yen:m.expenses.filter(e=>e.field===field).reduce((n,e)=>n+e.yen,0)
  }))).filter(r=>r.yen>0);
}

export function LifePlan(props:MoneyProps & {career:()=>void}) {
  return <MoneyPage props={props} className="reading life">{({m})=>{
    const rows=breakdown(m);
    const actual=m.age!==null && m.income ? m.result.actual : null;
    const current=m.input.currentIncomeYen;
    const required=actual?.requiredYen;
    const {routes}=savedRoute(m);
    const figures=checkpointFigures(m,routes);
    return <>
      <h1 className="tab-heading">人生計画</h1>
      <h2>この計画</h2>
      <PlanScenes m={m} compact />
      {required!=null && <section id="income" tabIndex={-1}>
        <p>この暮らしに必要な年収は <b className="trial">{figures?.figures.required || m.income?.required || minimumText(required)}</b></p>
        {current!==null && <p>今の年収 およそ{moneyText(current)}{current<required ?
          <>との差は、年<strong className="trial">{minimumText(required-current)}</strong></> : <strong>今の年収で足りる</strong>}</p>}
      </section>}
      {m.age!==null && !!m.total && !!rows.length && <section className="costs">
        <div><h2>お金の内訳</h2><span>生涯で <b className="trial">{minimumText(m.total)}</b></span></div>
        <div className="cost-bar" aria-hidden>{rows.map(r=><i key={r.field} data-part={r.field} style={{flex:r.yen}}/>)}</div>
        {rows.map((r,i)=><div key={r.field} className="cost" data-space={i>0 && rows[i-1].group!==r.group}>
          <i data-part={r.field}/>{r.label}<b className="trial">{minimumText(r.yen)}</b>
        </div>)}
      </section>}
      <button className="career-door" onClick={props.career}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
          <path d="m3 17 6-6 4 4 8-8M15 7h6v6"/></svg>キャリア <span>›</span>
      </button>
    </>;
  }}</MoneyPage>;
}

export function pathData({snapshot,m}:MoneyView) {
  const {key,routes}=savedRoute(m);
  const route=key && key!=="check" && !m.income?.funding && !m.retired ? key : null;
  const goal=route ? m.f.route.firstYearWords : null;
  const approved=route ? snapshot.assumptions.approvedMilestones?.[route] : null;
  const series=routes.chosen?.length ? routes.chosen : routes.continued;
  const rows=route ? checkpointFigures(m,routes)?.rows.map(p=>({
    year:p.year,age:p.age,amount:series?.[p.year].actualYen,display:p.chosen??p.continued,
    words:typeof approved?.[p.year]==="string" ? approved[p.year] : null
  }))??[] : [];
  return {route,rows,goal};
}

// S6 検収裁定：低い年収でも成長が見えるよう、現在を6pxの基準にする。
// 0円・未設定は比率を取れないため、従来の基準を使う。
export function thickness(yen:number, currentIncome:number|null=null) {
  const base=currentIncome!==null && currentIncome>0 ? Math.min(currentIncome,15000000) : 15000000;
  return Math.min(14,6*yen/base);
}
export function Career(props:MoneyProps) {
  return <MoneyPage props={props} className="reading career">{view=>{
    const {m,snapshot}=view;
    const {rows,goal}=pathData(view);
    const income=m.input.currentIncomeYen;
    const assets=usable(m.f.current_assets);
    const job=readPlan(snapshot).currentJobTitle;
    return <>
      <h1 className="tab-heading">キャリア</h1>
      <small>次はここ</small>
      <h2>{goal || m.step.current || "まだ決めていない"}</h2>
      {m.age!==null && <div className="growth">
        {[{year:0,age:m.age,amount:income,words:job,display:null},...rows].map(p=>{
          const next=rows.find(r=>r.year>p.year);
          const a=thickness(p.amount??0,income)/2,b=thickness(next?.amount??0,income)/2;
          return <section key={p.year} data-year={p.year}>
            {next && <i className="segment" style={{clipPath:
              `polygon(${7-a}px 0,${7+a}px 0,${7+b}px 100%,${7-b}px 100%)`}}/>}
            {p.year===10 ? <RoadFlag/> : <i className="stop"/>}
            <small>{p.year?p.year+"年目":"現在"}・{p.age}歳の年</small>
            {p.words && <h3>{p.words}</h3>}
            {!p.year && <>
              {income!==null && <div>今の年収 <b>およそ{moneyText(income)}</b></div>}
              {assets!==null && <div>今の資産 <b>およそ{moneyText(assets)}</b></div>}
            </>}
            {p.display && <div>年収 <b className="trial">{p.display.startsWith("約")?"":"約"}{p.display}</b></div>}
          </section>;
        })}
      </div>}
      {m.income && <button className="me-details basis-link" onClick={view.details}>根拠とグラフを見る ›</button>}
    </>;
  }}</MoneyPage>;
}
