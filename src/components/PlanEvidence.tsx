import { useId, type ReactNode } from "react";
import { estimateText, moneyText } from "../lib/fieldDisplay";
import { minimumText } from "../lib/moneyAmounts";
import { incomeDisplay, type MoneySummary } from "../lib/moneySummary";
import { routeEstimate, routeFigures, type Route, type Routes } from "../lib/planRoutes";
import { conditions, growthAnswer, savedRoute, titles, unavailableText, verdict, type Conditions, type Growth } from "../lib/provisionalPlan";
import { MissingBudgets } from "./PlanScenes";

export function incomeRatio(m: MoneySummary) {
  const current = m.input.currentIncomeYen;
  if (current === null || current === 0 || !m.income?.required || !m.result.actual) return null;
  return m.result.actual.requiredYen / current;
}

export function IncomePair({ m, required = m.income?.required }: { m: MoneySummary; required?: string | null }) {
  const ratio = incomeRatio(m);
  const current = m.input.currentIncomeYen;
  return <section className="mp-card income-pair">
    <div className={required ? undefined : "without-amount"}><strong>{required || m.income?.covered || m.reason}</strong>
      {ratio !== null && <span className="mp-pill">今の約{ratio.toFixed(1)}倍</span>}</div>
    {current !== null && <div>今の年収<b>{moneyText(current)}</b></div>}
    {required && <small>税金や社会保険料を引く前の額</small>}
    {m.income?.pill && m.result.actual?.target?.enough && <small>今の年収で足りています</small>}
  </section>;
}

// 資金繰りの問いは選択肢と注意書きを落とさず、一項目ずつ扱う。
export function FundingPoints({ text }: { text: string }) {
  return <ul className="funding-points">
    {text.replace("同じ幅で上げる置き方では","同じ幅で上がる形では").split(/(?<=。)/u).map(line => <li key={line}>{line}</li>)}
  </ul>;
}

type StatusProps = { routes: Routes; selected?: Route; c: Conditions; growth?: Growth };
export function RouteStatus({ routes, selected, c, growth }: StatusProps) {
  const option = routes.option;
  if (routes.kind === "unavailable") return null;
  const path = selected && selected !== "baseline" && selected !== "check" ? selected : null;
  const estimate = path && routeEstimate(routes,path);
  if (routes.kind === "undetermined") return <small>
    {path && estimate?.kind==="unavailable" && unavailableText(path,estimate).replace("効く置き方","")}
    {growth === undefined ? "これまでの年収の伸びが分かると、今のままで届くか判定できます。" :
      (growth === "declining" ? "下がり幅をこちらで置くことはしないので、" : "これまでの伸びが分からないので、")+"届くかどうかは未判定です。"}
  </small>;
  if (option?.kind === "uplift" && option.difference) return <div className="shortfall">
    あと年 {minimumText(option.difference,option.required,option.offered)} 伸ばすと届く計算です
  </div>;
  if (option?.kind === "unavailable" && option.reason === "early" && option.remaining) {
    const {year,yen} = option.remaining;
    return <div className="shortfall">{year}年目までに要るお金との差　{minimumText(yen)}</div>;
  }
  return <small>{verdict(routes,selected,c,growth).replace("効く置き方","")}</small>;
}

// 道・詳細・これからで同じ節目を同じ丸め方で示す。表にない中間年だけを理由に桁を増やさない。
export function checkpointFigures(m: MoneySummary, routes: Routes) {
  const comparison = routeFigures(m.result, m.input, routes);
  if (!comparison || !routes.continued) return null;
  const { grid, baseline } = m.result.actual!.target!;
  const series = grid.map(p => ({
    line: p.actualYen,
    continued: routes.continued[p.year].actualYen,
    chosen: routes.chosen[p.year]?.actualYen,
  }));
  const visible = [...baseline.map(p => p.actualYen), ...series.flatMap(p => [p.line,p.continued,p.chosen])];
  function format(n: number) {
    // 終点・必要年収と同額なら、その表示とも一致させる。
    if (n === grid.at(-1)?.actualYen || baseline.some(p => p.actualYen === n)) return comparison!.figures.text(n);
    return minimumText(n, m.input.currentIncomeYen, ...visible.filter(v => v != null && v !== n));
  }
  const rows = comparison.rows.map((row, index) => {
    const {line, continued, chosen} = series[index];
    return {...row, line: format(line), continued: format(continued), chosen: chosen == null ? null : format(chosen)};
  });
  return {...comparison, rows};
}

function IncomeChart({ m, routes }: { m: MoneySummary; routes?: Routes }) {
  const clip = useId();
  const { points, grid, baseline } = m.result.actual!.target!;
  const comparison = routes && checkpointFigures(m,routes);
  const lines = routes?.continued ? routes : null;
  const current = points[0].actualYen;
  const series = [
    { name:"必要な年収", series:baseline, stroke:"#8a93a8", dash:"3 4" },
    ...(lines ? [{name:"今の仕事を続けた見込み",series:lines.continued,stroke:"#5b7bc7",dash:"6 4"}] :
      [{name:"今の年収のまま（参考）",series:points.map(p=>({...p,actualYen:current})),stroke:"#8a93a8",dash:"6 4"}]),
    ...(lines?.chosen.length ? [{name:"選んだ道",series:lines.chosen,stroke:"#34519e"}] : []),
  ];
  const max = Math.max(1, ...series.flatMap(line => line.series.map(p => p.actualYen)));
  const end = points.at(-1)!.year;
  const x = (year: number) => 56 + 196 * year / end;
  const y = (yen: number) => 210 - 176 * yen / max;
  const step = m.result.actual!.stepped ? 61 - m.age! : undefined;
  const path = (series: typeof points, stepped = true) => series.map(({ year, actualYen }, i) => stepped && year === step ?
    "H" + x(year) + "V" + y(actualYen) : (i ? "L" : "M") + x(year) + "," + y(actualYen)).join(" ");
  const text = comparison?.figures.text ?? ((yen: number) => minimumText(yen, m.input.currentIncomeYen));
  const ticks = [moneyText(0), text(max / 2), text(max)].map(label => label.replace(/万円$/, "万"));
  const extra = Math.max(0, ...ticks.map(label => [...label].length * 9 - 48));
  const named = series.map(line => ({...line, endY:y(line.series.at(-1)!.actualYen)})).sort((a,b)=>a.endY-b.endY);
  // 同額の線も重ならないよう、右端のラベルだけをずらす。
  let last = -30;
  const labels = named.map((line,i) => {
    last = Math.min(195 - (named.length-1-i)*42, Math.max(last+42,line.endY));
    return {...line,labelY:last};
  });
  const rows = comparison?.rows ?? m.grid!.map(p => ({year:p.year,age:m.age!+p.year-1,
    continued:moneyText(current), chosen:null}));
  const floor = " L"+x(end)+",210 H"+x(0)+" Z";
  return <>
    <svg className="mp-chart" role="img" aria-label={named.map(l=>l.name).join("、")+"の図"} viewBox={`${-extra} 0 ${356 + extra} 244`}>
      {[0,max/2,max].map((n,i) => <g key={i}>
        <line x1="56" x2="252" y1={y(n)} y2={y(n)} stroke="#c3cfe0"/>
        <text x="50" y={y(n)+4} textAnchor="end">{ticks[i]}</text>
      </g>)}
      {!!lines?.chosen.length && <>
        {/* 必要年収の下側と選んだ道の上側の交差。段差も折れ線と同じ経路を使う。 */}
        <defs><clipPath id={clip}><path d={path(baseline)+floor} /></clipPath></defs>
        <path d={path(lines.chosen)+" L"+x(end)+",0 H"+x(0)+" Z"} clipPath={"url(#"+clip+")"}
          fill="#e4572e" fillOpacity=".18" />
      </>}
      {labels.map(({name,series,stroke,dash,endY,labelY}) => <g key={name}>
        <path d={path(series,name!=="今の年収のまま（参考）")} fill="none" stroke={stroke} strokeWidth={dash ? 2 : 3} strokeDasharray={dash}/>
        <line x1="252" y1={endY} x2="268" y2={labelY} stroke={stroke}/>
        <text x="271" y={labelY+4} style={{fill:stroke==="#8a93a8" ? "#5b6172" : stroke}}>
          {name.slice(0,6)}{name.length>6 && <tspan x="271" dy="14">{name.slice(6)}</tspan>}
        </text>
      </g>)}
      {[points[0], ...grid.filter(p => p.year !== 1)].map(p => <text key={p.year} x={x(p.year)} y={p.year ? 226 : 233}
        textAnchor="middle">{p.year ? p.year+"年目" : "いま"}</text>)}
    </svg>
    <table className="year-table">
      <thead><tr><th>年・年齢</th><th>{lines ? "今の仕事" : "今の年収のまま（参考）"}</th>{!!lines?.chosen.length && <th>選んだ道</th>}</tr></thead>
      <tbody>{rows.map(p => <tr key={p.year}><th><span className="mp-year">{p.year}年目・{p.age}歳の年</span></th>
        <td>{p.continued}</td>{p.chosen && <td>{p.chosen}</td>}</tr>)}</tbody>
    </table>
  </>;
}

export function SavedEvidence({ m, inlineBreakdown = false, career }: { m: MoneySummary; career?:boolean; inlineBreakdown?: boolean }) {
  const { key, routes } = savedRoute(m);
  const compare = m.f.route.state === "confirmed" || m.f.income_growth.state === "confirmed" || m.f.income_growth.state === "unknown";
  return <Evidence m={m} career={career} inlineBreakdown={inlineBreakdown} compare={compare} routes={routes} selected={key} c={conditions(m.f.route)}
    growth={growthAnswer(m.f.income_growth)} amount={key ? m.f.route.upliftYen : null} />;
}

export function Evidence({ m, routes, selected, c, growth, amount, compare = true, inlineBreakdown = false, career, children }: StatusProps & {
  m: MoneySummary; career?:boolean; inlineBreakdown?: boolean; compare?: boolean; amount?: number | null; children?: ReactNode;
}) {
  const comparison = compare && routeFigures(m.result,m.input,routes);
  const i = m.income && comparison ? {...m.income, ...incomeDisplay(m.input,m.result.actual!,comparison.figures,m.income)} : m.income;
  const uplift = amount == null ? null : comparison ? comparison.upliftText(amount) : minimumText(amount);
  const chart = i?.goal && (i.chart || comparison);
  const targetSource = i?.goal && i.targetSource && (m.result.actual?.target?.enough || i.targetSource !== "出どころ：回答")
    ? <small>{i.targetSource.replace("出どころ：","")}</small> : null;
  const editableAfter60 = inlineBreakdown && m.assumptions?.rows.some(row => row.key === "income_after_60");
  return <div className="plan-details">
    <h2>必要な年収{selected && "と選んだ道"}</h2>
    {selected && <strong>{titles(c)[selected]}</strong>}
    {compare && i?.goal && !i.funding && <RouteStatus routes={routes} selected={selected} c={c} growth={growth} />}
    {chart && <section className="mp-card">
      <IncomeChart m={m} routes={compare ? routes : undefined} />
    </section>}
    <section className="mp-card">
      {inlineBreakdown && <h2>計算の流れ</h2>}
      {!i ? <p>{m.reason}</p> : <>
        {i.required && <div>必要な年収　<strong>{i.required}</strong> {i.source !== "出どころ：回答" && <small>{i.source.replace("出どころ：","")}</small>}</div>}
        {i.covered && <p>{i.covered}</p>}
        {!inlineBreakdown && i.goal && <div>{estimateText(i.heading)}　<strong>{i.goal}</strong> {targetSource}</div>}
        {/* 内訳で目安の金額行を外しても、今の年収を含む計算の出どころは残す。 */}
        {i.pill && <div className="mp-pill">{i.pill}{inlineBreakdown && targetSource}</div>}
        {amount != null && <div>伸ばす分　年 {uplift}</div>}
        {/* 同一ページでは、差の下の資金の問いと内訳の編集行にすでにある説明を重ねない。 */}
        {!inlineBreakdown && i.funding && <FundingPoints text={i.message} />}
        {i.noGoal && <small>{inlineBreakdown
          ? i.noGoal.replace(i.heading, m.age! >= 56 ? "64歳の年収の目安" : "10年目の年収の目安")
          : estimateText(i.noGoal)}</small>}
      </>}
      <MissingBudgets m={m} />
    </section>
    <section className="mp-card"><h2>前提</h2>
      <ul>
        {i?.required && <>
          <li>税金や社会保険料を引く前の額</li>
          <li>月額の12倍に、大きな支出も含む額</li>
          {m.age! < 60 && <li>必要な年収は60歳前を基準にした概算</li>}
          {i.note.split("。").slice(1).filter(line => line && !(editableAfter60 && line.startsWith("60歳から64歳")))
            .map(line=><li key={line}>{line.replace("60歳から64歳までも、60歳前と同じ年収で数えています","60〜64歳も、60歳前と同じ年収")}</li>)}
          {i.after && <li>{i.after}</li>}
        </>}
        {m.assumptions && i && <>
          <li>働く年数　{m.workingYears}年（65歳まで）</li>
          <li>本人の手取りは年収の7割</li>
          {career && m.assumptions.rows.filter(r=>r.key==="pension_monthly").map(r=>
            <li key={r.key}>年金でまかなう分　{r.note || r.value}</li>)}
          {career && <li>老後の暮らしは、通常の生活費と旅行とは別のゆとり分のみ</li>}
          <li>運用で育つ分は、資産の見込みだけ</li>
          {m.assumptions.living && <li>{m.assumptions.living.replace(/^\d+歳から(\d+)歳になるまでの/,"$1歳までの").replace("が続く前提の概算です。","")}</li>}
        </>}
        {i?.goal && <>
          <li>{m.result.actual!.destinationAge}歳の年からは、同じ水準のまま</li>
          {comparison && <li>これまでの伸びは{routes.h===10 ? "10年目" : "64歳の年"}まで、その後は同じ</li>}
          {comparison && !!routes.chosen?.length && <li>選んだ道で伸ばす分は、効き始めの年から3年かけて全額まで効いていく形です</li>}
        </>}
        {!inlineBreakdown && <li>資産の育ち方　{m.assets.rateText}</li>}
      </ul>
    </section>
    {children}
  </div>;
}
