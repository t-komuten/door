import { FundingPoints } from "./PlanEvidence";
import { fieldDisplay, labels, moneyText } from "../lib/fieldDisplay";
import { minimumText, pending } from "../lib/moneyAmounts";
import { Assets, InputRow, MoneyPage, Tag, type MoneyProps, type MoneyView } from "./PlanSummary";

const colors = {
  monthly_living: "#1e2a5a", housing: "#34519e", wish_car: "#8fa3e8", wish_travel: "#5b7bc7",
  wish_education: "#5b7bc7", wish_oldage: "#a9bce0", wish_big: "#c3cfe0",
};

function Lifetime({ view }: { view: MoneyView }) {
  const { m, edit } = view;
  const { expenses, total, f, defs } = m;
  if (!total) return <section className="mp-card">
    <h2>必要な年収</h2>
    {m.detailReason && <p>{m.detailReason}</p>}
    <InputRow view={view} field="monthly_living" />

    {m.wishes.map(w => <div key={w.key}>
      <InputRow view={view} field={w.key} />
      {f[w.key].legacyNote && <p className="mp-words">「{f[w.key].legacyNote}」</p>}
    </div>)}
  </section>;
  return <section className="mp-card">
    <h2>生涯に必要なお金</h2>
    <div className="mp-amount">{moneyText(total)}</div>
    <small>{m.lifetimeSource}</small>
    {expenses.map(({ key, field, label, yen, note }, i) => <div key={key}>
      {edit(field, <><span><i className="mp-dot" style={{ background: colors[field] }} />{label}
        {expenses.findIndex(r => r.field === field) === i && <Tag text={fieldDisplay(f[field], defs[field]).badge} />}</span>
        <span>{moneyText(yen)}</span></>)}
      {note && <p>{note}</p>}
      {field === "monthly_living" && <>
        {f.monthly_living.marks.includes("living_housing_unconfirmed") && <p>{labels.living}</p>}</>}
    </div>)}
    {m.livingMonthlyYen === 0 && <InputRow view={view} field="monthly_living" />}
    {m.excluded.length > 0 && <>
      <h3>合計に入れていないもの</h3>
      {m.excluded.map(w => <div key={w.key}>
        {edit(w.key, <><span>{w.label}<Tag text={w.badge} /></span><span>{w.answer}</span></>)}
        {w.help.map(line => <p key={line}>{line}</p>)}
        {w.words.map((line,i) => <p key={i} className="mp-words">「{line}」</p>)}
      </div>)}
    </>}
  </section>;
}

function Explanation({ view }: { view: MoneyView }) {
  const { m, edit } = view;
  const { income: i, assumptions } = m;
  if (!assumptions) return null;
  const omitted = assumptions.rows.filter(r => (r.key === "pension_monthly" || r.key === "spouse_income")
    && r.note === r.label+"は"+labels.zero);
  const combine = omitted.length === 2;
  return <section className="mp-card">
    <h2>前提</h2>
    {assumptions.rows.map(r => <div key={r.key}>
      {edit(r.key, <><span>{r.label}<Tag text={r.badge} /></span><span>{r.key === "income_after_60" && r.value === "保つ" ? "60歳前と同じ" : r.value}</span></>)}
      {r.note && !(combine && omitted.includes(r)) && <p>{r.note}</p>}
      {combine && r === omitted[1] && <p>年金・配偶者の手取りは計算に入れていません。</p>}
    </div>)}

    {m.shortage && <p>{m.shortage}</p>}
    {i?.funding && <><FundingPoints text={i.message} /><FundingPoints text={i.funding.question} /></>}
    {m.timing.map(line => <p key={line}>{line}</p>)}
  </section>;
}

function Difference({ view }: { view: MoneyView }) {
  const {m} = view;
  const current = m.input.currentIncomeYen;
  const required = m.income?.required ? m.result.actual?.requiredYen : null;
  return <section className="mp-card income-gap">
    {m.income && <h2>必要な年収と今の年収の差</h2>}
    {required != null && current !== null && <div className="mp-amount">
      {current < required ? "年 "+minimumText(required-current) : "今の年収で足りる"}</div>}
    {m.income?.required ? <div>必要な年収　{m.income.required}</div> : m.income?.covered || (m.total && <><h2>必要な年収</h2>{m.reason}</>)}
    {m.showCurrentIncome && <InputRow view={view} field="current_income" />}
    {m.income && <button className="mp-link basis-link" onClick={view.details}>根拠とグラフを見る</button>}
    {view.talk && <button className="mp-link" onClick={() => view.talk!({topic:"target_income"})}>この数字について話す</button>}
  </section>;
}

export function MoneyBreakdown(props: MoneyProps) {
  return <MoneyPage props={props}>{view => <>
    {props.onSummary && <button className="mp-link" onClick={() => props.onSummary!(view.snapshot)}>‹ まとめ</button>}
    <h1>お金の内訳</h1>
    <Difference view={view} />
    <Lifetime view={view} />
    <Explanation view={view} />
    <Assets view={view} />
  </>}</MoneyPage>;
}
