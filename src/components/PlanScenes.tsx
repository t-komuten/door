import type { MoneyView } from "./PlanSummary";
import type { ReactNode } from "react";
import { moneyText } from "../lib/fieldDisplay";
import { pending } from "../lib/moneyAmounts";
import { wishKeys, type MoneySummary } from "../lib/moneySummary";

type Wish = typeof wishKeys[number];
const captions: Record<Wish, Record<string, readonly [string,string]>> = {
  housing: {
    buy: ["家を買って暮らす", "自分の家が、毎日の帰る場所になる。"],
    replace: ["新しい家に住み替える", "暮らしに合う家で、毎日を過ごす。"],
    second_home: ["二つの拠点で暮らす", "行き来しながら、好きな場所で過ごす。"],
    stay_current: ["今の家に住み続ける", "住み慣れた場所で、毎日を重ねる。"],
    rent: ["賃貸で、身軽に暮らす", "住む場所を、暮らしに合わせて選べる。"],
  },
  wish_car: {
    maintain: ["今の車と付き合う", "乗り慣れた車で、出かける。"],
    replace: ["車を買い替える", "新しい車で、出かける楽しみが増える。"],
    buy_new: ["車を持つ暮らし", "行きたい場所へ、自分の車で。"],
    two_cars: ["車は2台持ち", "使い方に合わせて、乗り分ける。"],
    no_car: ["車は持たず、必要なときに", "カーシェアで、軽やかに出かける。"],
  },
  wish_travel: {
    yearly_1: ["年に1回、旅に出る", "見たことのない景色へ出かける。"],
    yearly_2_3: ["年2〜3回、旅に出る", "いつもと違う景色の中で、過ごす時間。"],
    yearly_4_plus: ["年4回以上、旅に出る", "旅のある一年を過ごす。"],
    every_few_years: ["数年に1回、大きな旅へ", "楽しみにしていた旅に出る。"],
  },
  wish_education: {
    public: ["子どもの学びを応援", "公立を中心に、学びたい気持ちを支える。"],
    private_option: ["子どもの選択肢を広げる", "私立も含めて、合う学びを選べる。"],
    through_university: ["子どもは大学まで応援", "学びたい気持ちに、応えられる。"],
    through_graduate: ["大学院・専門まで応援", "深く学びたい気持ちを、支える。"],
  },
  wish_oldage: {
    current_level: ["老後は今の水準で穏やかに", "落ち着いた毎日を続ける。"],
    hobbies_travel: ["老後は趣味と旅を楽しむ", "好きなことを、ずっと続ける毎日。"],
    rural_slow: ["老後は地方でゆっくり", "静かな場所で、自分のペースで。"],
    keep_working: ["老後も働きながら暮らす", "役割を持ちながら、毎日を過ごす。"],
    near_family: ["家族の近くで暮らす", "近くの安心と一緒に暮らす。"],
  },
  wish_big: {
    large_replacement: ["大きな買い替えも計画のうち", "家電・家具を新しくして、暮らしを整える。"],
    hobby: ["趣味・推し活を楽しむ", "好きなことに、時間とお金を使う。"],
    business_investment: ["起業・事業に挑む", "自分の事業を、自分の手で育てていく。"],
    learning: ["学び直しに挑む", "新しい学びで、進み方を広げる。"],
  },
};

export function scenesFor(m: MoneySummary) {
  const abroad = m.f.education_abroad;
  const study = pending(abroad) || (abroad.state !== "confirmed" && abroad.state !== "legacy") ? "" :
    abroad.codes[0] === "want" ? "留学の希望も、応援する。" :
    abroad.codes[0] === "if_wished" ? "本人が望めば、留学も応援する。" : "";
  return wishKeys.flatMap(key => {
    const field = m.f[key];
    if (pending(field) || (field.state !== "confirmed" && field.state !== "legacy")) return [];
    const codes: readonly string[] = field.codes;
    return codes.flatMap(code => {
      const [title, line] = code === "other" ? [field.ownWords?.trim(), ""] : captions[key][code] ?? [];
      return title ? [{ key, code, title, text: line + (key === "wish_education" ? study : "") }] : [];
    });
  });
}

const tree = <g><path fill="#8fa3e8" d="M0 0Q-20 0 0-33Q20 0 0 0Z"/><path d="M0 8v-24m0 11-4-4"/></g>;
const house = <g>
  <path fill="white" d="M0 0v-24l18-15 18 15V0Z"/>
  <path fill="#5b7bc7" d="M18-39h27l16 15H36Zm18 15h21V0H36Z"/>
  <path d="M-4-21 18-40l21 19M9-18h8v8H9zM22-18h8v8h-8z"/>
  <path stroke="white" d="M43-16h7m-7 5h7"/>
</g>;
const car = <g>
  <path fill="#8fa3e8" d="M0 0v-15l8-15q2-4 8-4h27q5 0 9 5l9 12 14 3q6 2 6 8v6z"/>
  <path fill="white" d="M8-17l6-12h15v12zm26 0v-12h11l10 12z"/>
  <path d="M35-11h6m33 2h6M2-11h4"/>
  {[16,64].map(x => <circle key={x} cx={x} r="6" fill="white" strokeWidth="4"/>)}
</g>;

function Illustration({ category, code }: { category: Wish; code: string }) {
  const art = {
    housing: <>
      <g transform="translate(109 62)">{tree}</g>
      {code === "second_home" && <g transform="translate(15 60) scale(.72)">{house}</g>}
      <g transform="translate(41 70) scale(1.1)">{house}</g>
      <g transform="translate(29 67) scale(.72)">{tree}</g>
      <path d="M15 73h111M69 73l-8 6m17-6 4 6"/>
    </>,
    wish_car: <>
      <path stroke="#5b7bc7" d="M8 49q29-36 68-8 31-28 55-3M14 72h112"/>
      {code === "two_cars" ? <g transform="translate(9 52) scale(.72)">{car}</g> :
        <g transform="translate(22 59)">{tree}</g>}
      <g transform="translate(38 63)">{car}</g>
    </>,
    wish_travel: <>
      <path fill="#8fa3e8" d="M11 67 45 33l32 34z"/>
      <path fill="white" d="m39 67 44-44 45 44ZM67 39l12-2 6 6 4-7 9 2"/>
      <path d="M25 73h85m-64 5h30"/>
      <path fill="#34519e" d="m21 20 18 2L58 9q8-3 6 3L48 28l-1 16-5 3-4-16-9 4-6-4 9-5Z"/>
    </>,
    wish_education: <>
      <path fill="#8fa3e8" d="M15 40q31-6 55 6 26-12 55-6v33q-30-6-55 4-25-10-55-4Z"/>
      <path fill="white" d="M22 32q26-3 48 9 22-12 48-9v34q-25-3-48 9-22-12-48-9ZM70 41v34"/>
      <path stroke="#5b7bc7" d="M33 44q12 0 25 5M33 52q12 0 25 5m23-8q12-5 25-5m-25 13q12-5 25-5"/>
      <path d="M70 24V10M59 26l-7-9m29 9 7-9"/>
    </>,
    wish_oldage: <>
      <path d="M12 70h117"/>
      <path fill="#8fa3e8" d="M19 66q-9-13 2-19 1-17 14-13 9 2 7 13 10 9 1 19Z"/><path d="M31 70V47m0 12-5-5"/>
      <path fill="white" d="M47 42h41q0 26-12 27H59Q47 66 47 42ZM88 48q22-4 6 10l-9 2"/>
      <path d="M62 36q5-5 1-10m7 10q5-5 1-10M102 69q-1-27 17-41m-15 23q-13-3-9-17 12 4 9 17Zm5-9q12-8 17 0-10 8-17 0Z"/>
    </>,
    wish_big: <>
      <path fill="#8fa3e8" d="M48 50h41l-5 21H53Zm19 0Q42 53 39 31q25-1 28 19Zm2 0q3-28 31-28-3 25-31 28Z"/>
      <path fill="white" d="m64 5 4 10 11 1-9 6 3 10-9-6-9 6 3-10-9-6 11-1Z"/>
      <path d="M64 26l4 24M18 71h104M26 21v16m-8-8h16m72 11v14m-7-7h14"/>
    </>,
  };
  return <svg className="scene-art" viewBox="0 0 140 86" fill="none" stroke="#1e2a5a" strokeWidth="1.9"
    strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
    <circle cx="105" cy="20" r="10" stroke="none" fill="#8fa3e8"/>
    {art[category]}
  </svg>;
}

export function PlanScenes({ m, done = false, edit, compact }: { m: MoneySummary; compact?:boolean; done?: boolean; edit?: MoneyView["edit"] }) {
  const scenes = scenesFor(m);
  if (compact) return <div className="scene-grid">{wishKeys.map(key=>{
    const answers=scenes.filter(s=>s.key===key);
    return answers.length ? <div key={key}>
      <Illustration category={key} code={answers[0].code}/>
      {answers.map(a=><h3 key={a.code}>{a.title}</h3>)}
    </div> : null;
  })}</div>;
  if (!scenes.length) return done ? <p>{m.intro}</p> : null;
  return <>
    {done && <><p>ここに並ぶのは、選んだ暮らしです。この絵に向かって、一歩ずつ進んでいきましょう。</p>
      <small>描いた暮らし</small>
      <h2>こんな毎日を、送りたい</h2></>}
    <div className="scene-grid">{scenes.map(({ key, code, title, text }) =>
      <div key={key+code}>{edit ? edit(key, <>
        <Illustration category={key} code={code} />
        <strong>{code === "other" && /[円¥￥万億]|[0-9０-９]{3}/u.test(title) ? (m.defs[key].shortName ?? m.defs[key].heading) : title} ›</strong>
        {text && <span>{text}</span>}
      </>, "scene-choice life-edit") : <>
        <Illustration category={key} code={code} />
        <h3>{title.split(/(?<=老後は)/u).map((part,i) => <span key={i}>{part}</span>)}</h3>
        {text && <p>{text.split(/(?<=、|。)/u).map((part,i) => <span key={i}>{part}</span>)}</p>}
      </>}</div>)}</div>
  </>;
}

// 家賃・今の家の費用は予算欄とは別。購入時期だけの未定や明示0円とは区別する。
export function budgetMissing(m: MoneySummary, wish: MoneySummary["wishes"][number]) {
  const home = m.f.housing;
  return wish.budget || (wish.key === "housing" && home.marks.includes("amount_unreflected") &&
    (home.codes.includes("rent") || home.codes.includes("stay_current")));
}

export function MissingBudgets({ m }: { m: MoneySummary }) {
  return <>{m.wishes.filter(w => w.excluded && budgetMissing(m,w)).map(w =>
    <p key={w.key}>{w.label}は、金額がまだ決まっていないため、この目安には入っていません。</p>)}</>;
}

export function Estimate({ m, route, required = m.income?.required, children }: {
  m: MoneySummary; route?: string; required?: string | null; children?: ReactNode;
}) {
  const monthly = m.livingMonthlyYen;
  return <section className="mp-card life-estimate">
    {!route && <h2>この暮らしの目安</h2>}
    {monthly !== null && <p>{m.f.monthly_living.origin === "range" ? "およそ月" + moneyText(monthly) : "月" + moneyText(monthly) + "ほど"}{required && <>（必要な年収 {required}）</>}</p>}
    {!required && !m.income?.required && <p>必要な年収　{m.income?.covered || "まだ"}</p>}
    {route && <p>選んだ道：{route}</p>}
    {monthly === null && required && <p>必要な年収 {required}</p>}
    {children}
  </section>;
}
