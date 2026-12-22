import type { ReactNode } from "react";
import { moneyText } from "../lib/fieldDisplay";
import type { MoneySummary } from "../lib/moneySummary";
import type { Route, Routes, routeFigures } from "../lib/planRoutes";
import { titles, type Conditions } from "../lib/provisionalPlan";
import { incomeNote, MissingBudgets, scenesFor } from "./PlanScenes";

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
  return reaches ? "『"+name+"』の道なら、10年目には、望む暮らしに届く見込みです。" :
    name+link+"道では、10年目の目安に、まだ届かない見込みです。";
}

export function PlanRoad({ m, marks, figures, milestone, income, explanation }: {
  income?: boolean; explanation?: string;
  m: MoneySummary; marks: number[]; figures: ReturnType<typeof routeFigures>;
  milestone?: (index: number, last: boolean) => ReactNode;
}) {
  const current = m.input.currentIncomeYen;
  const required = figures?.figures.required ?? m.income?.required;
  const scenes = scenesFor(m);
  const end = m.workingYears && m.workingYears < 10 ? m.workingYears : 10;
  const years = marks.includes(end) ? marks : [...marks,end];
  const flag = <svg className="road-flag" aria-hidden="true" viewBox="0 0 24 24">
    <path fill="currentColor" d="M4 23V2Q9 0 14 2T23 2V14Q18 16 14 14T7 14V23Z"/>
  </svg>;
  return <section className="mp-card road">
    {income && <h2>今の仕事を続けた見込み</h2>}
    {explanation && <p>{explanation}</p>}
    <div className="road-track">
      <div className="road-stop here">現在地（いま{current !== null && "・"+moneyText(current,true)}）</div>
      {years.map((y,i) => {
        const last = y === end;
        const row = figures?.rows.find(p => p.year === y);
        return <div className="road-stop" key={y} data-next={i === 0}>
          {last && !income && flag}
          {i === 0 && <strong>次はここ</strong>}
          <h3>{y}年目{m.age !== null && "・"+(m.age+y-1)+"歳の年"}</h3>
          {row && <div>年収 {row.chosen ?? row.continued}の見込み</div>}
          {milestone?.(i,last)}
          {!income && i === 0 && <small>今月の一歩は、ここに向かう一歩です。</small>}
        </div>;
      })}
    </div>
    {required && <div className="road-goal">
      <h3>{income && flag}必要な年収 {required}</h3>
      {m.livingMonthlyYen !== null && <div>あなたが描いた暮らしのための目安（月{moneyText(m.livingMonthlyYen)}ほど）</div>}
      {!!scenes.length && <p>その暮らしの中身：{scenes.slice(0,3).map((scene,i) =>
        <span key={scene.key+scene.code}>{i > 0 && "／"}{scene.title}{i === 2 && scenes.length > 3 && " ほか"}</span>)}</p>}
      {milestone && <MissingBudgets m={m} />}
      {income && <small>{incomeNote}</small>}
    </div>}
    {m.income && <small>数字は、あなたの回答をもとにした目安です。根拠は、知りたいときに開いて見られます。</small>}
  </section>;
}
