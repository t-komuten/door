import { SavedEvidence } from "./PlanEvidence";
import { fieldDisplay, labels, moneyText } from "../lib/fieldDisplay";
import { minimumText, pending } from "../lib/moneyAmounts";
import { AssetGoal, IncomeLinks, InputRow, Tag, type MoneyView } from "./PlanSummary";

const colors = {
  monthly_living: "#1e2a5a", housing: "#34519e", wish_car: "#8fa3e8", wish_travel: "#5b7bc7",
  wish_education: "#5b7bc7", wish_oldage: "#a9bce0", wish_big: "#c3cfe0",
};

function Lifetime({ view }: { view: MoneyView }) {
  const { m, edit } = view;
  const { expenses, total, f, defs } = m;
  if (!total) return <section className="mp-card">
    {m.detailReason && m.detailReason !== m.reason && <p>{m.detailReason}</p>}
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
  const { assumptions } = m;
  if (!assumptions) return null;
  const omitted = assumptions.rows.filter(r => (r.key === "pension_monthly" || r.key === "spouse_income")
    && r.note === r.label+"は"+labels.zero);
  const combine = omitted.length === 2;
  return <section className="mp-card">
    <h2>{m.income ? "内訳を直す" : "前提"}</h2>
    {assumptions.rows.map(r => <div key={r.key}>
      {edit(r.key, <><span>{r.label}<Tag text={r.badge} /></span><span>{r.key === "income_after_60" && r.value === "保つ" ? "60歳前と同じ" : r.value}</span></>)}
      {r.note && !(combine && omitted.includes(r)) && <p>{r.note}</p>}
      {combine && r === omitted[1] && <p>年金・配偶者の手取りは計算に入れていません。</p>}
    </div>)}

    {m.timing.map(line => <p key={line}>{line}</p>)}
  </section>;
}

export function Difference({ view, requiredText }: { view: MoneyView; requiredText?: string | null }) {
  const {m} = view;
  const current = m.input.currentIncomeYen;
  const required = m.income?.required ? m.result.actual?.requiredYen : null;
  const scale = Math.max(current ?? 0, required ?? 0);
  const bars = required != null && current !== null && scale > 0;
  return <section className="mp-card income-gap" id="income" tabIndex={-1}>
    {m.income && <h2>必要な年収と今の年収の差</h2>}
    {required != null && current !== null && <div className="mp-amount">
      {current < required ? "年 "+minimumText(required-current) : "今の年収で足りる"}</div>}
    {m.showCurrentIncome && <InputRow view={view} field="current_income" />}
    {requiredText && <div className={bars ? "mp-bars" : undefined}>
      {bars && <div aria-hidden><span style={{width:current / scale * 100 + "%"}} />
        <span style={{width:Math.max(0,required-current) / scale * 100 + "%"}} /></div>}
      <div className="mp-row"><strong>必要な年収</strong><strong className="field-status">{requiredText}</strong></div>
      {bars && <div aria-hidden><span style={{width:required / scale * 100 + "%"}} /></div>}
    </div>}
    <IncomeLinks view={view} />
    {view.talk && <button className="mp-link" onClick={() => view.talk!({topic:"target_income"})}>この数字について話す</button>}
  </section>;
}

export function MoneyBreakdown({ view }: { view: MoneyView }) {
  const { m, edit } = view;
  const { forecast, saving } = m.assets;
  return <>
    <Lifetime view={view} />
    {m.income && <SavedEvidence m={m} inlineBreakdown />}
    <Explanation view={view} />
    <section className="mp-card">
      {edit("annual_return_rate", <>育ち方　{m.assets.rateText}
        {!m.assets.rateText.includes("仮案") && <Tag text={fieldDisplay(m.f.annual_return_rate,m.defs.annual_return_rate).badge} />}</>)}
      {pending(m.f.annual_return_rate) && <p>{labels.pendingHelp}</p>}
      {forecast && saving !== null && forecast.rows.map(([name,value]) =>
        <div key={name} className="mp-row"><span>{name}</span><span>{value}</span></div>)}
      {!m.assumptions && (!forecast && !pending(m.f.current_assets) && m.f.current_assets.state !== "unknown" ?
        edit("current_assets", "今の資産を入れる", "mp-chip") : <InputRow view={view} field="current_assets" />)}
      <InputRow view={view} field="monthly_saving" />

      <AssetGoal view={view} />
    </section>
  </>;
}
