import { useState } from "react";
import { moneyText } from "../lib/fieldDisplay";
import { baselineShortfall, blocked, directions, enoughTitle, exclusions, growthOptions, jobs, startsWithBaseline,
  times, titles, unavailableText, type Conditions, type Growth } from "../lib/provisionalPlan";
import { routeEstimate, starts, type Additional, type Routes, type Route, type routeFigures } from "../lib/planRoutes";
import { Tag } from "./PlanSummary";

export function GrowthQuestion({ value, choose }: { value?: Growth; choose: (answer: Growth) => void }) {
  return <section className="mp-card">
    <h2>これまで、年収はどう伸びてきましたか？</h2>
    <p>今の仕事を続けた見込みを置くためだけに聞きます。直近3年くらいの感触で大丈夫です。分からなければ、未判定のまま進めます。</p>
    <div className="mp-chips">{growthOptions.map(([label,answer]) =>
      <button className="mp-chip" key={label} aria-pressed={value === answer} onClick={() => choose(answer)}>{label}</button>)}</div>
    {value === 300000 ? <p>「+30万円以上」は、毎年+30万円として見込みに置きます。それより大きく伸びてきた場合も、30万円より多くは置きません。</p> :
      typeof value === "number" && <p>今の仕事を続けた見込み　毎年{value > 0 && "+"}{moneyText(value)}</p>}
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
  const [known] = useState(c);
  return <section className="mp-card">
    <h2>道を比べるための、少しだけの追加</h2>
    <p>分かっていることは聞き直しません。分からないままでも進めます。</p>
    <details open={!known.job_content_code}>
      <summary>仕事の中身は、どれに近いですか？ {c.job_content_code && jobs[c.job_content_code]}</summary>
      <p>役割の言葉を置くためです。年収の相場には使いません。</p>
      <Chips labels={jobs} selected={c.job_content_code ? [c.job_content_code] : []}
        pick={job_content_code => change({ ...c, job_content_code })} />
    </details>
    <details open={!known.usable_time_code}>
      <summary>新しく使える時間は？ {c.usable_time_code && times[c.usable_time_code]}</summary>
      <p>使える時間は、副業を置けるかどうかにだけ使います。金額の上限にはしません。</p>
      <Chips labels={times} selected={c.usable_time_code ? [c.usable_time_code] : []}
        pick={usable_time_code => change({ ...c, usable_time_code })} />
    </details>
    <h3>避けたいこと</h3><p>外した条件は、道の仮案でも戻しません。</p>
    <Chips labels={exclusions} selected={c.exclusion_codes}
      pick={k => change({ ...c, exclusion_codes: toggle(c.exclusion_codes,k) })} />
    <h3>残しておきたい可能性</h3><p>選んだ道とは別に、可能性は複数残せます。そのまま進んでも大丈夫です。</p>
    <Chips labels={directions} selected={c.direction_codes}
      pick={k => change({ ...c, direction_codes: toggle(c.direction_codes,k) })} />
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
  const details = {
    baseline: ["大きくは変えない",unknown ? null : "比べた中では強め（これまでの伸びが続く前提）"],
    internal: ["今の仕事の時間配分", growth === null ? null : growth > 0 ? "中くらい（実績＋役割の条件しだい）" :
      growth === 0 ? "弱め（伸びが止まっていた分、条件の確認が要る）" : "弱め（これまでの伸びだけでは足りない分、条件の確認が要る）"],
    combo: [c.usable_time_code ? times[c.usable_time_code] : "使える時間","弱め（副業の相手がいるか未確認）"],
    transfer: ["今の環境と人間関係","弱い（相手しだいで上下する）"],
    independent: ["収入の安定","弱い（払う相手がいるか未確認）"],
  };
  const keys: ("baseline" | Additional)[] = ["baseline"];
  if (!restricted) {
    keys.push("internal","combo","transfer");
    if (c.direction_codes.includes("independent")) keys.push("independent");
  }
  return <>
    <div><h2>{reaches ? "今のままで届く計算です" : routes.enough ? enoughTitle : "差を埋める道を、並べました"}</h2>
      {routes.kind === "uplift" && routes.enough && <p>{baselineShortfall}</p>}
      {routes.kind === "uplift" && !restricted && <>
        {!routes.enough && <p>不足と条件は数字で示します。どの道にするかは、あなたが選んでください。</p>}
        <p>各道の数字は、その道が効き始める時期から、生涯の合計に届くのに要る年収の上乗せを、仮に置いたものです。効き始めが遅い道ほど、大きくなります。この道で実際にいくらになるかの見込みではありません。数字は直せます。</p>
      </>}
      <small>仮案の印はおすすめではありません。今の会社の中と副業の範囲で、計画の下書きに使った道です。転職と起業・独立は相手しだいで大きく変わるので、印を付けていません。</small>
    </div>
    {keys.map(key => {
      const disabled = blocked(key,c);
      const result = key === "baseline" ? null : routeEstimate(routes,key);
      return <button key={key} className="mp-card route-card" aria-pressed={selected === key} disabled={!!disabled}
        onClick={() => select(key)}>
        {names[key]} {key === "baseline" && <Tag text="基準線" />}{key === mark && <Tag text="仮案" />}
        {key === selected && <Tag text="選んでいます" />}
        {key !== "baseline" && result?.kind === "unavailable" && <small>{unavailableText(key,result)}</small>}
        {disabled ? <small>{disabled}</small> : <>
          {result?.kind === "uplift" && <span className="mp-lead">要る上乗せ　年 {figures!.upliftText(result.required)}</span>}
          <small>効く時期　{key === "baseline" ? unknown ? "今の年収のまま" : "これまでの伸びのまま" : starts[key]+"年目から効く置き方"}</small>
          <small>手放すもの　{details[key][0]}</small>
          {details[key][1] && <small>根拠の強さ　{details[key][1]}</small>}
          {key === "transfer" && c.exclusion_codes.includes("no_relocate") && <small>今の地域の中だけで考えます。</small>}
        </>}
      </button>;
    })}
    {restricted && <button className="mp-link" onClick={() => show(true)}>ほかの道も見る</button>}
  </>;
}
