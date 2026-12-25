import { useId, useState, type ReactNode } from "react";
import { bandLabels, careerTimeline, employment, type MeData } from "../lib/me";
import { pending, usable } from "../lib/moneyAmounts";
import { moneyText } from "../lib/fieldDisplay";
import { SKILL_LABELS, type Career } from "../lib/types";
import type { MoneyView } from "./PlanSummary";

function Timeline({timeline}: {timeline:ReturnType<typeof careerTimeline>}) {
  const {firstYear,ticks,rows}=timeline;
  return <div className="me-timeline">
    {rows.map(({company,form,current,bar},i)=><div className="me-job" key={i}>
      <div><strong>{company}</strong>{form && form!=="employee" && <small>{employment[form]}</small>}</div>
      <div className="me-track" aria-hidden>
        {ticks.map(t=><i key={t.year} style={{left:t.x+"%"}}/>)}
        {bar && <span data-current={current} style={{left:bar.left+"%",width:bar.width+"%"}}/>}
      </div>
      <span>{bar?.duration}</span>
    </div>)}
    <div className="me-job me-axis">
      <div><span>{firstYear}年</span>{ticks.map(t=><span key={t.year} style={{left:t.x+"%"}}>{t.year}年</span>)}<span>いま</span></div>
    </div>
  </div>;
}

const average=5_400_000;
function Income({amounts,current,age}:{amounts?:number[]; current:number|null; age:number|null}) {
  const [compare,toggle]=useState(false);
  const gradient=useId();
  const heading=current!==null ? "年収はおよそ"+moneyText(current) : "年収";
  if (!amounts) return current!==null ? <p className="me-income-line">{heading}</p> : null;
  const eligible=age!==null && age>=35 && age<=39;
  const shown=eligible && compare;
  const max=Math.max(1,...amounts,shown ? average : 0);
  const y=(v:number)=>100-76*v/max;
  const points=amounts.map((v,i)=>[12.5+25*i,y(v)]);
  const line=points.map(p=>p.join(",")).join(" ");
  return <section className="me-income">
    <h2>{heading}</h2>
    <div className="me-plot">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
        <defs><linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
          <stop stopColor="white" stopOpacity=".24"/><stop offset="1" stopColor="white" stopOpacity="0"/>
        </linearGradient></defs>
        <polygon points={line+" 87.5,100 12.5,100"} fill={"url(#"+gradient+")"}/>
        <polyline points={line} fill="none" stroke="white" strokeWidth="2.5" vectorEffect="non-scaling-stroke"/>
      </svg>
      {shown && <div className="me-average" style={{top:y(average)+"%"}}><span>平均</span></div>}
      {points.map(([x,top],i)=><div className="me-point" key={i} style={{left:x+"%"}}>
        <span>{bandLabels[i]}</span>
        <strong style={{bottom:(100-top)+"%"}}>約{(amounts[i]/10000).toLocaleString("ja-JP",{maximumFractionDigits:4})}万円</strong>
      </div>)}
    </div>
    {eligible && <button aria-expanded={shown} onClick={()=>toggle(!shown)}>同年代の年収を参考に見る</button>}
    {shown && <div className="me-reference">35〜39歳の平均は約{moneyText(average)}
      <small>出典：国税庁「民間給与実態統計調査」</small></div>}
  </section>;
}

function familyLine({m,defs,snapshot}:MoneyView) {
  const f=m.f.family;
  if (pending(f) || (f.state!=="confirmed" && f.state!=="legacy")) return "";
  const members=f.codes.map(code=>{
    if (code==="other") return f.ownWords;
    const label=defs.family.options?.find(o=>o.code===code)?.label;
    if (code!=="children") return label;
    return "子ども"+(defs.family.childCounts?.find(c=>c.count===snapshot.assumptions.familyChildCount)?.label??"");
  }).filter(Boolean);
  return members.join("と");
}

type Props={
  view:MoneyView; now:Date; careers:Career[]; data?:MeData; role:string|null;
  history:ReactNode; corrections:ReactNode;
  plan?:()=>void; future?:()=>void; signOut?:()=>void;
};
export function MeOverview({view,now,careers,data,role,history,corrections,plan,future,signOut}:Props) {
  const timeline=careerTimeline(careers,now);
  const title=role || timeline.rows.find(row=>row.validPeriod)?.title;
  const skills=view.documents?.lists.skills??[];
  const family=familyLine(view);
  const assets=usable(view.m.f.current_assets);
  const {first,second}=data?.quotes??{};
  const hasCS=skills.some(s=>s.category_code==="cs");
  const familyTime=[first,second].some(q=>q?.includes("家族と過ごす時間"));
  return <>
    <h1>いまの私</h1>
    <section className="me-work">
      <h2>これまでの仕事と経験</h2>
      {title && <p className="me-role">{title}</p>}
      {!!careers.length && <Timeline timeline={timeline}/>}
      {history}
      {!!skills.length && <div className="me-skills"><h2>スキル</h2>
        {skills.map((s,i)=><p key={s.id??i}><strong>{s.category_code==="cs" ? "カスタマーサクセス" :
          Object.hasOwn(SKILL_LABELS,s.category_code) ? SKILL_LABELS[s.category_code] : null}</strong>
          {s.note && <small>{s.note}</small>}</p>)}
      </div>}
    </section>
    <Income amounts={data?.income} current={usable(view.m.f.current_income)} age={view.m.age}/>
    <section className="me-life">
      <h2>いまの暮らしと大切にしたいこと</h2>
      {family && <p>家族は、{family}</p>}
      {assets!==null && <p>資産はおよそ{moneyText(assets)}</p>}
      {(first || second) && <div className="me-quotes">
        {first && <p className="me-main-quote">『{first}』</p>}
        {second && <p>『{second}』</p>}
      </div>}
      {corrections}
    </section>
    <section className="me-exits">
      <h2>この先へ</h2>
      {hasCS && familyTime && <p>カスタマーサクセスの経験も、家族と過ごす時間も。一緒に考えていきます。</p>}
      <div>
        <button onClick={plan}><svg viewBox="0 0 24 24" aria-hidden><path d="m4 12 5 5L20 6"/></svg>人生計画を確認する</button>
        <button onClick={future}><svg viewBox="0 0 24 24" aria-hidden><path d="M6 18 18 6M6 6h12v12"/></svg>キャリアを確認する</button>
      </div>
      <button className="me-logout" onClick={signOut}>ログアウト</button>
    </section>
  </>;
}
