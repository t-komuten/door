import type { FieldCode, FieldValue } from "./fieldStates";
import type { Change } from "./fieldSave";
import type { MoneySummary } from "./moneySummary";
import { pending, minimumText } from "./moneyAmounts";
import { planRoutes, routeEstimate, starts, type Estimate, type Route, type Routes } from "./planRoutes";

export const growthOptions = [
  ["下がってきている","declining"], ["ほぼ横ばい",0], ["毎年 +10万円くらい",100000],
  ["毎年 +20万円くらい",200000], ["毎年 +30万円以上",300000], ["分からない","unknown"],
] as const;
export type Growth = typeof growthOptions[number][1];
export type Conditions = Pick<FieldValue<"route">,"job_content_code" | "usable_time_code" | "direction_codes" | "exclusion_codes">;
export type YearAnswer = { code: FieldCode<"first_year_code">; words: string | null };
export type Step = { text: string; reason?: string } | "undecided";
type Fields = MoneySummary["f"];

export function growthAnswer(f: Fields["income_growth"]) {
  if (pending(f)) return;
  if (f.state === "unknown") return "unknown" as const;
  if (f.state !== "confirmed" || f.origin !== "range") return;
  return growthOptions.find(([,v]) => v === (f.codes[0] ?? f.value))?.[1];
}

export function growthChange(growth: Growth): Change<"income_growth"> {
  if (growth === "unknown") return { state: "unknown" };
  return { state: "confirmed", origin: "range", ...(growth === "declining" ?
    { choice_codes: [growth] } : { value: { yen_per_year: growth } }) };
}

export function conditions(f: Fields["route"]): Conditions {
  return { job_content_code: f.jobContentCode, usable_time_code: f.usableTimeCode,
    direction_codes: [...f.directionCodes], exclusion_codes: [...f.exclusionCodes] };
}
export function routeChange(f: Fields["route"], c: Conditions, key: Route, amount: number | null,
  year?: YearAnswer): Change<"route"> {
  const same = f.codes[0] === key;
  return { state: "confirmed", origin: "direct", choice_codes: [key], own_words: f.ownWords,
    value: { ...c, uplift_yen: amount, direction_words: f.directionWords,
      first_year_code: year ? year.code : same ? f.firstYearCode : null,
      first_year_words: year ? year.words : same ? f.firstYearWords : null } };
}
export function stepChange(month: string, step: Step): Change<"next_step"> {
  return step === "undecided" ? { state: "undecided" } :
    { state: "confirmed", origin: "direct", value: { month, ...step } };
}

export const jobs = { specialist_tech:"専門・技術", sales_customer:"営業・顧客", planning_management:"企画・管理",
  operations:"現場・オペレーション", other:"その他", unknown:"分からない" };
export const times = { none:"時間は増やせない", weekly_2h:"週2時間くらい", weekly_5h:"週5時間くらい",
  weekly_10h:"週10時間くらい", unknown:"分からない" };
export const exclusions = { no_management:"管理職にはなりたくない", no_relocate:"今の地域を離れたくない",
  no_more_hours:"働く時間を増やしたくない", no_dip:"収入が下がる時期は避けたい" };
export const directions = { specialist:"専門性を伸ばしたい", transfer:"転職も考えたい", independent:"独立も考えたい",
  challenge:"もっと挑戦したい", stay:"今のままでいい", undecided:"まだ決めていない" };
export function titles(c: Conditions) {
  const expert = c.exclusion_codes.includes("no_management");
  return { baseline:"今の仕事を続ける", internal: expert ? "社内で専門性を深める" : "社内で役割を広げる",
    combo: expert ? "社内で専門性＋副業・複業" : "社内で役割＋副業・複業",
    transfer:"転職する", independent:"起業・独立する", check:"まず、これまでの伸びを確かめる" };
}
export function blocked(key: Route, c: Conditions) {
  if (key === "combo") {
    if (c.exclusion_codes.includes("no_more_hours")) return "「働く時間を増やしたくない」を選んでいるので、副業を重ねる道は置いていません。";
    if (c.usable_time_code === "none") return "時間を増やせない前提では、副業は置いていません。";
  }
  if (key === "independent" && c.exclusion_codes.includes("no_dip"))
    return "「収入が下がる時期は避けたい」を選んでいるので、この道は選べません。";
}
export function removalText(key: Route, before: Conditions, after: Conditions) {
  const name = titles(before)[key];
  if (key === "combo" && before.usable_time_code !== "none" && after.usable_time_code === "none")
    return "時間を増やせない前提では、副業は置いていません。選んでいた「"+name+"」の選択を外しました。";
  if (key === "independent" && before.direction_codes.includes("independent") && !after.direction_codes.includes("independent"))
    return "残しておきたい可能性から「独立も考えたい」を外したので、選んでいた「"+name+"」の選択を外しました。";
  return "選んでいた「"+name+"」は、避けたいことに入れた条件に当たるので、選択を外しました。条件を外すと、また選べます。";
}

export function startsWithBaseline(routes: Routes) {
  return routes.kind === "reaches" || routes.enough === true;
}
export function allowed(key: Route, c: Conditions, routes: Routes) {
  if ((routes.kind === "undetermined" && !routes.enough) || routes.kind === "unavailable") return key === "check";
  return key !== "check" && !blocked(key,c) && (key !== "independent" || c.direction_codes.includes("independent"));
}
export function unavailableText(key: keyof typeof starts, e: Extract<Estimate,{ kind:"unavailable" }>) {
  return starts[key] + (e.reason === "early" ?
    "年目から効く置き方では、その前のお金が先に要るため、この道の上乗せの数字は出せません。" :
    "年目から効く置き方ですが、働く年数の外になるため、この道の数字は出せません。");
}
export const enoughTitle = "今の年収で足りるので、無理に上げていません";
export const baselineShortfall = "これまでの伸びが続いた場合、今の仕事のままでは、必要な年収にまだ届かない見込みです。";
const baselineReaches = "これまでの伸びが続いた場合、今の仕事のままで生涯の合計に届く計算です。";
export function verdict(r: Routes, key: Route | undefined, c: Conditions, growth?: Growth) {
  if (r.kind === "unavailable") return "";
  if (r.kind === "undetermined") {
    const path = key && key !== "baseline" && key !== "check" ? key : null;
    const e = path && routeEstimate(r,path);
    const reason = path && e?.kind === "unavailable" ? unavailableText(path,e) : "";
    const fact = r.enough ? enoughTitle + "。" : growth === "declining" ? "" : "必要な年収は出せますが、";
    return reason + fact + (growth === "declining" ?
      "下がり幅をこちらで置くことはしないので、今の仕事の見込みと道の数字は置いていません。" :
      "これまでの伸びが分からないので、今の仕事の見込みと道の数字は置いていません。仮の伸びでは判定しません。");
  }
  if (!key || key === "baseline" || key === "check") return r.kind === "reaches" ? baselineReaches : baselineShortfall;
  const e = r.estimates[key];
  if (e.kind === "unavailable") {
    const reason = unavailableText(key,e);
    if (r.kind === "reaches") return reason + baselineReaches;
    const gap = e.reason === "early" && e.remaining;
    return reason + (gap ? "置いた上乗せでも、" + gap.year + "年目までに要るお金との差が " +
      minimumText(gap.yen) + " 残る計算です。" : "") + "差は消さずに置いています。";
  }
  if (e.kind === "reaches" && !r.chosen.length) return verdict(r,"baseline",c);
  if (e.kind === "uplift" && e.difference)
    return "この上乗せでは、届くのに要る上乗せとの差が 年 " + minimumText(e.difference,e.required,e.offered) +
      " 残る計算です（" + e.bindingYear + "年目が決めています）。差は消さずに置いています。";
  return "『" + titles(c)[key] + "』で届くために必要な成長の線です。上乗せは" + starts[key] + "年目から、3年かけて少しずつ効いていきます。";
}
// 未設定は仮案のまま判定する。本人が置いた0円とは区別する。
export function savedRoute(m: MoneySummary) {
  const f = m.f.route;
  const saved = f.state === "confirmed" && !pending(f) ? f.codes[0] : undefined;
  const routes = planRoutes(m.result,m.input,saved,f.upliftYen);
  if (!saved || !allowed(saved,conditions(f),routes)) return { routes: planRoutes(m.result,m.input) };
  return { key: saved, routes };
}
export function flow(m: MoneySummary) {
  const funding = !!m.income?.funding;
  const years = m.workingYears;
  const short = years !== null && years > 0 && years < 10;
  const workTitle = short ? "64歳の年の仕事" : "10年目の仕事";
  const marks = [1,3,5].filter(y => !short || y <= years);
  const labels = marks.map(y => y+"年目");
  if (!short || !marks.includes(years)) labels.push(short ? "64歳の年" : "10年目");
  else labels[labels.length-1] += "（64歳の年）";
  const timeline = labels.join("・");
  const stages = ["life","income",...(m.retired ? [] : funding ? ["funding"] as const : ["routes","years"] as const),"step"] as const;
  const names = { life:"望む暮らし",income:"必要な年収",funding:"この時期のお金",
    routes:"道を選ぶ",years:timeline,step:"今月の一歩",done:"計画ができました" };
  const { route, income_growth: growth, next_step: step } = m.f;
  const { key: valid, routes } = savedRoute(m);
  const needsAmount = routes.option?.kind === "uplift" && route.upliftYen === null;
  const obsoleteCheck = route.codes[0] === "check" && routes.kind === "undetermined" && routes.enough;
  const finished = !!m.step.current || step.state === "undecided";
  const resume: keyof typeof names = funding || m.retired ? finished ? "done" : "life" :
    needsAmount || obsoleteCheck ? "routes" : !valid ? growth.state && growth.state !== "unset" && !pending(growth) ? "routes" : "life" :
    !route.firstYearCode ? "years" : finished ? "done" : "step";
  const n = stages.findIndex(k => k === resume) + 1;
  return { names, stages, marks, resume, funding, workTitle,
    banner: resume === "done" ? ["完成した計画を見る"] : resume === "life" ?
      ["仮案から、計画を完成させる", ...(stages.some(k => k === "routes") ?
        ["暮らし・必要な年収・10年後の仕事を、違う所だけ直して進みます。"] : [])] :
      ["計画の仮案のつづき",stages.length+"つのうち、"+n+"つ目の「"+names[resume]+"」から続けられます。"] };
}
