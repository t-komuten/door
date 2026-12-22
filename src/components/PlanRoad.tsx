import type { ReactNode } from "react";
import { minimumText } from "../lib/moneyAmounts";
import { moneyText } from "../lib/fieldDisplay";
import type { MoneySummary } from "../lib/moneySummary";
import type { Route, Routes, routeFigures } from "../lib/planRoutes";
import { titles, verdict, type Conditions } from "../lib/provisionalPlan";

// verdict と同じ判定済みの結果だけを読む。表示額の丸めや10年目の点で再判定しない。
export function roadLead(r: Routes, selected: Route | undefined, c: Conditions) {
  if (!selected || selected === "check" || r.kind === "unavailable" || r.kind === "undetermined" || r.h !== 10) return null;
  const option = r.option;
  if (selected !== "baseline" && (!option || option.kind === "unavailable")) return null;
  const reaches = selected === "baseline" ? r.kind === "reaches" :
    option?.kind === "reaches" || (option?.kind === "uplift" && option.difference === 0);
  const name = titles(c)[selected];
  // 「管理職にはなりたくない」の選択にかかわらず、名詞で終わるのは副業・複業の道だけ。
  const link = selected === "combo" ? "の" : "";
  if (reaches) return r.chosen.length || selected !== "baseline" ? verdict(r,selected,c) :
    "『"+name+"』の道なら、10年目には、望む暮らしに届く見込みです。";
  if (selected !== "baseline" && option?.kind === "uplift" && option.difference > 0)
    return name+link+"道では、あと年 "+minimumText(option.difference, option.required, option.offered)+
      " 伸ばす分が足りず、10年目の目安にまだ届かない計算です。";
  return name+link+"道では、10年目の目安に、まだ届かない"+(selected === "baseline" ? "見込み" : "計算")+"です。";
}

export function RoadFlag() {
  return <svg className="road-flag" aria-hidden="true" viewBox="0 0 24 24">
    <path fill="currentColor" d="M4 23V2Q9 0 14 2T23 2V14Q18 16 14 14T7 14V23Z"/>
  </svg>;
}

export function PlanRoad({ m, marks, figures, milestone, income }: {
  income?: boolean;
  m: MoneySummary; marks: number[]; figures: ReturnType<typeof routeFigures>;
  milestone?: (index: number, last: boolean) => ReactNode;
}) {
  const current = m.input.currentIncomeYen;
  const required = figures?.figures.required ?? m.income?.required;

  const end = m.workingYears && m.workingYears < 10 ? m.workingYears : 10;
  const years = income ? [end] : marks.includes(end) ? marks : [...marks,end];
  return <section className="mp-card road">
    {income && <h2>今の仕事を続けた見込み</h2>}
    <div className="road-track">
      <div className="road-stop here">現在地（いま{current !== null && "・"+moneyText(current,true)}）</div>
      {years.map((y,i) => {
        const last = y === end;
        const row = figures?.rows.find(p => p.year === y);
        return <div className="road-stop" key={y} data-next={!income && i === 0}>
          {last && !income && <RoadFlag />}
          {!income && i === 0 && <strong>次はここ</strong>}
          <h3>{y}年目{m.age !== null && "・"+(m.age+y-1)+"歳の年"}</h3>
          {row && <div>年収 {row.chosen ?? row.continued+"の見込み"}</div>}
          {milestone?.(i,last)}
          {!income && i === 0 && <small>最初の一歩は、ここに向かう一歩です。</small>}
        </div>;
      })}
    </div>
    {required && !income && <div className="road-goal">
      <h3>必要な年収 {required}</h3>
    </div>}
  </section>;
}
