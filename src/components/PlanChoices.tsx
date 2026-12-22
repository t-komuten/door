import { useState, type ReactNode } from "react";
import { baselineShortfall, blocked, directions, enoughTitle, exclusions, growthOptions, jobs, startsWithBaseline,
  times, titles, unavailableText, type Conditions, type Growth } from "../lib/provisionalPlan";
import { routeEstimate, starts, type Additional, type Routes, type Route, type routeFigures } from "../lib/planRoutes";
import { Tag } from "./PlanSummary";

export function GrowthQuestion({ value, choose }: { value?: Growth; choose: (answer: Growth) => void }) {
  return <section className="mp-card">
    <h2>これまで、年収はどう伸びてきましたか？</h2>
    <p>直近3年くらいの感触で大丈夫です。</p>
    <div className="mp-chips">{growthOptions.map(([label,answer]) =>
      <button className="mp-chip" key={label} aria-pressed={value === answer} onClick={() => choose(answer)}>{label}</button>)}</div>
    {value === 300000 && <p>「+30万円以上」は、毎年+30万円として見込みに置きます。</p>}
  </section>;
}

function Chips<K extends string>({ labels, selected, pick }: {
  labels: Record<K,string>; selected: readonly K[]; pick: (key: K) => void;
}) {
  return <div className="mp-chips">{(Object.keys(labels) as K[]).map(k =>
    <button className="mp-chip" key={k} aria-pressed={selected.includes(k)} onClick={() => pick(k)}>{labels[k]}</button>)}</div>;
}
function toggle<K extends string>(list: K[], code: K) {
  return list.includes(code) ? list.filter(k => k !== code) :
    code === "undecided" ? [code] : [...list.filter(k => k !== "undecided"),code];
}
export function Questions({ c, change }: { c: Conditions; change: (next: Conditions) => void }) {
  const [active, setActive] = useState<string>();
  function row(title: string, answers: string[], options: ReactNode) {
    const open = title === active;
    return <div>
      <button className="mp-row" aria-expanded={open} onClick={() => setActive(open ? undefined : title)}>
        {title}<span>{answers.length ? answers.join("・") : "まだ決めていない"} {open ? "−" : "＋"}</span>
      </button>
      {open && options}
    </div>;
  }
  return <section className="mp-card condition-rows">
    {row("仕事の中身", c.job_content_code ? [jobs[c.job_content_code]] : [],
      <Chips labels={jobs} selected={c.job_content_code ? [c.job_content_code] : []}
        pick={job_content_code => change({ ...c, job_content_code })} />)}
    {row("新しく使える時間", c.usable_time_code ? [times[c.usable_time_code]] : [],
      <Chips labels={times} selected={c.usable_time_code ? [c.usable_time_code] : []}
        pick={usable_time_code => change({ ...c, usable_time_code })} />)}
    {row("避けたいこと", c.exclusion_codes.map(k => exclusions[k]),
      <Chips labels={exclusions} selected={c.exclusion_codes}
        pick={k => change({ ...c, exclusion_codes: toggle(c.exclusion_codes,k) })} />)}
    {row("残しておきたい可能性", c.direction_codes.map(k => directions[k]),
      <Chips labels={directions} selected={c.direction_codes}
        pick={k => change({ ...c, direction_codes: toggle(c.direction_codes,k) })} />)}
  </section>;
}

export function RouteCards({ c, routes, figures, selected, select, growth }: {
  c: Conditions; routes: Routes; figures: ReturnType<typeof routeFigures>; selected?: Route;
  select: (key: Route) => void; growth: number | null;
}) {
  const [more, show] = useState(!!selected && selected !== "baseline");
  const names = titles(c);
  if (routes.kind === "unavailable" || (routes.kind === "undetermined" && !routes.enough)) return <>
    {routes.kind === "undetermined" && <h2>今のままで届くかは、未判定です</h2>}
    <button className="mp-card" aria-pressed={selected === "check"} onClick={() => select("check")}>
      {routes.kind === "undetermined" ? names.check : "進み方は、確かめてから選ぶ"}</button>
  </>;
  const reaches = routes.kind === "reaches";
  const unknown = routes.kind === "undetermined";
  const baseline = startsWithBaseline(routes);
  const restricted = baseline && !more;
  const mark = baseline ? "baseline" : blocked("combo",c) ? "internal" : "combo";
  const action = {
    internal: "社内で役割を広げて", combo: "社内で役割を広げつつ副業も始めて",
    transfer: "働く場所を変えて", independent: "独立して",
  };
  const details = {
    baseline: ["大きくは変えない",unknown ? null : "比べた中では強め"],
    internal: ["今の仕事の時間配分", growth === null ? null : growth > 0 ? "中くらい" : "弱め"],
    combo: [c.usable_time_code ? times[c.usable_time_code] : "使える時間","弱め"],
    transfer: ["今の環境と人間関係","弱い"],
    independent: ["収入の安定","弱い"],
  };
  const keys: ("baseline" | Additional)[] = ["baseline"];
  if (!restricted) {
    keys.push("internal","combo","transfer");
    if (c.direction_codes.includes("independent")) keys.push("independent");
  }
  return <>
    <div><h2>{reaches ? "今のままで届く計算です" : routes.enough ? enoughTitle : "差を埋める道を、並べました"}</h2>
      {routes.kind === "uplift" && routes.enough && <p>{baselineShortfall}</p>}
    </div>
    {keys.map(key => {
      const disabled = blocked(key,c);
      const result = key === "baseline" ? null : routeEstimate(routes,key);
      return <button key={key} className="mp-card route-card" aria-pressed={selected === key} disabled={!!disabled}
        onClick={() => select(key)}>
        {names[key]} {key === mark && <Tag text="仮案（おすすめではありません）" />}
        {key === selected && <Tag text="選んでいます" />}
        {key === "baseline" && routes.kind === "uplift" && <small>必要な年収にまだ届かない見込みです</small>}
        {key !== "baseline" && result?.kind === "unavailable" && <small>{unavailableText(key,result).replace("効く置き方","")}</small>}
        {disabled ? <small>{disabled}</small> : <>
          {key !== "baseline" && result?.kind === "uplift" && <span className="mp-lead">
            {action[key]}、年収をあと年 {figures!.upliftText(result.required)} 伸ばす
          </span>}
          <small>効く時期　{key === "baseline" ? unknown ? "今の年収のまま" : "これまでの伸びのまま" : starts[key]+"年目から"}</small>
          <small>手放すもの　{details[key][0]}</small>
          {details[key][1] && <small>根拠の強さ　{details[key][1]}</small>}
          {key === "transfer" && c.exclusion_codes.includes("no_relocate") && <small>今の地域の中だけで考えます。</small>}
        </>}
      </button>;
    })}
    {restricted && <button className="mp-link" onClick={() => show(true)}>ほかの道も見る</button>}
  </>;
}
