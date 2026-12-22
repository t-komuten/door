import { starts, type Route } from "../lib/planRoutes";
import { directions, titles, type Conditions } from "../lib/provisionalPlan";
import type { story } from "../lib/planWords";

const completion: Record<string,string> = {
  "これまでの年収の伸びを、源泉徴収票で3年分確かめる": "源泉徴収票（または給与明細）で、過去3年分の年収を並べる",
  "これまでの仕事を1つ、数字と一緒に書き出す": "仕事を1つ選ぶ／数字と一緒に、書き出す",
  "仕事の進め方で整えたいことを1つ書き出す": "整えたいことを1つ、書き出す",
  "役割を広げる条件を、上司に1つ聞く": "聞きたい条件を1つ決める／上司に聞く",
  "任されたい仕事を1つ書き出して、相談する機会を作る": "任されたい仕事を1つ書き出す／相談する機会を1つ作る",
  "副業で役に立てそうな相手を1つ挙げて、話を聞く": "相手を1つ挙げる／話を聞く機会を作る",
  "使える時間を1週間だけ記録する": "1週間、使えた時間を記録する",
  "気になる仕事を3つ見て、今の経験との接点と条件を書き出す": "気になる仕事を3つ選ぶ／それぞれ、今の経験とつながる点を1行ずつ書く／気になる条件（年収・働き方）を書き出す",
  "経験の話を聞いてもらえる相手に、相談する機会を作る": "相談したい相手を1人決める／相談する機会を作る",
  "困りごとを聞ける相手に1人、話を聞く": "相手を1人決める／話を聞く",
  "役に立てた事例を1つ書き出す": "事例を1つ、書き出す",
  "始める前に必要な貯えを、数字で確かめる": "必要な貯えの目安を、数字で1つ確かめる",
  "源泉徴収票か給与明細で、これまでの年収を3年分確かめる": "3年分の年収を並べる",
  "今の仕事で頼まれることを3つ書き出す": "頼まれることを3つ、書き出す",
};

export function stepGoal(route: Route | undefined, c: Conditions, words: ReturnType<typeof story>,
  funding: boolean, workingYears?: number | null, firstYearWords?: string | null) {
  if (funding) return "大きな出費の時期と条件を確かめるための一歩です。";
  if (route === "check") return "道を選ぶ前に、これまでの伸びを確かめるための一歩です。確かめた数字で、道の比べ方ができます。";
  if (!route) return c.direction_codes.length && !c.direction_codes.includes("undecided") ?
    "残しておきたい可能性『"+c.direction_codes.map(k => directions[k]).join("、")+"』に向けた一歩です。" :
    "進み方を決める前に、足元の材料を揃える一歩です。";
  const first = "選んだ道『"+titles(c)[route]+"』の、1年目『"+(firstYearWords ?? words.milestones[0][0])+"』";
  if (workingYears === 1) return first+"に向けた一歩です。";
  const next = route === "independent" ? starts.independent : starts.transfer;
  // 次の節目よりも先に64歳になる場合は、道の終点を指す。
  const short = workingYears != null && workingYears > 0 && workingYears < next;
  const goal = short ? "64歳の年『"+words.destination[0]+"』" :
    next+"年目『"+words.milestones[next === starts.transfer ? 1 : 2][0]+"』";
  return first+"を通って、"+goal+"へ向かう一歩です。";
}

export function Completion({ label, routed }: { label: string; routed: boolean }) {
  // 同じ題でも、方向だけのときは題を完了形にする。
  const items = routed && Object.hasOwn(completion,label) ? completion[label].split("／") :
    [label.replace(/書き出す$/, "書き出した").replace(/置く$/, "置いた").replace(/おく$/, "おいた")
      .replace(/作る$/, "作った").replace(/見る$/, "見た").replace(/確かめる$/, "確かめた")];
  return <span className="completion">
    {items.map(item => <span className="step-item" key={item}>{item}</span>)}
  </span>;
}

export function StepGuide({ label, reason, routed, selected, choose }: {
  label: string; reason: string; routed: boolean; selected: boolean; choose: () => void;
}) {
  return <div className="step-option">
    <button className="mp-row" aria-pressed={selected} onClick={choose}>
      <span className="step-guide"><strong>{label}</strong>
        <small>終わると見えるもの</small>{reason}</span>
    </button>
    <details><summary>ここまでできたら完了</summary>
      <Completion label={label} routed={routed} />
    </details>
  </div>;
}
