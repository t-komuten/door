import { estimateText, fieldDisplay, labels, moneyText } from "../lib/fieldDisplay";
import { pending } from "../lib/moneyAmounts";
import { AssetGoal, InputRow, MoneyPage, Tag, type MoneyProps, type MoneyView } from "./PlanSummary";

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
    {m.retired && m.showCurrentIncome && <InputRow view={view} field="current_income" />}
    {m.wishes.map(w => <div key={w.key}>
      <InputRow view={view} field={w.key} />
      {f[w.key].legacyNote && <p className="mp-words">「{f[w.key].legacyNote}」</p>}
    </div>)}
  </section>;
  return <section className="mp-card">
    <h2>生涯に必要なお金</h2>
    <div className="mp-amount">{moneyText(total)}</div>
    <small>{m.lifetimeSource}</small>
    <div className="mp-stack" aria-hidden>{expenses.map(r => <span key={r.key}
      style={{ width: 100 * r.yen / total + "%", background: colors[r.field] }} />)}</div>
    {expenses.map(({ key, field, label, yen, note }, i) => <div key={key}>
      {edit(field, <><span><i className="mp-dot" style={{ background: colors[field] }} />{label}
        {expenses.findIndex(r => r.field === field) === i && <Tag text={fieldDisplay(f[field], defs[field]).badge} />}</span>
        <span>{moneyText(yen)}</span></>)}
      {note && <p>{note}</p>}
      {field === "monthly_living" && <><p>{m.assumptions!.living}</p>
        {f.monthly_living.marks.includes("living_housing_unconfirmed") && <p>{labels.living}</p>}</>}
    </div>)}
    {m.livingMonthlyYen === 0 && <InputRow view={view} field="monthly_living" />}
    {m.excluded.length > 0 && <>
      <h3>合計に入れていないもの</h3>
      <p>するか決めていないものと、金額を置いていない希望は、合計に入れていません。希望はそのまま残しています。</p>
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
  const { income: i, assumptions, retired } = m;
  if (!assumptions) return null;
  return <section className="mp-card">
    <h2>{retired ? "選んだ暮らしと、いま置いている分" : "必要な年収は、こう出ています"}</h2>
    <p>{retired ? m.reason : "必要な年収は、次のものを年ごとの収支に並べて出しています。"}</p>
    <div className="mp-row">生涯に必要なお金　{moneyText(m.total)}</div>
    {assumptions.rows.map(r => <div key={r.key}>
      {edit(r.key, <><span>{r.label}<Tag text={r.badge} /></span><span>{r.value}</span></>)}
      {r.note && <p>{r.note}</p>}
    </div>)}
    {!retired && <div className="mp-row">働く年数　{m.workingYears}年（65歳まで）</div>}
    {m.shortage && <p>{m.shortage}</p>}
    {i && <div className="mp-result">
      {i.required ? <>必要な年収　{i.required}{m.age! < 60 && "（60歳前の基準）"}</> : i.covered}
      <small>{i.source}</small>
      {i.funding && <>
        <p>{i.message}</p>
        <p>{i.funding.question}</p>
      </>}
      {i.noGoal && <p>{estimateText(i.noGoal)}</p>}
      {i.after && <p>{i.after}</p>}
      {i.covered && i.stepNote && <p>{estimateText(i.stepNote)}</p>}
      {!i.covered && <p>{i.definition}</p>}
    </div>}
    {m.timing.map(line => <p key={line}>{line}</p>)}
    <p>{assumptions.text}</p>
    {m.showCurrentIncome && <InputRow view={view} field="current_income" />}
    {i && <>
      {i.goal && <div className="mp-result">{estimateText(i.heading)}　{i.goal}（今の年収 {moneyText(m.f.current_income.value)}から）
        <small>{i.targetSource}</small><p>{m.result.actual!.destinationAge}歳の年に到達後も、その水準を保つ前提です。</p></div>}
      {i.shortNote && <p>{i.shortNote}</p>}
    </>}
  </section>;
}

function Projection({ view }: { view: MoneyView }) {
  const { m, edit } = view;
  const { forecast, rateText, reason } = m.assets;
  const rate = m.f.annual_return_rate;
  return <section className="mp-card">
    <h2>資産の見込みの前提</h2>
    <InputRow view={view} field="current_assets" />
    <InputRow view={view} field="monthly_saving" />
    {edit("annual_return_rate", <>育ち方　{rateText}
      {!rateText.includes("仮案") && <Tag text={fieldDisplay(rate,m.defs.annual_return_rate).badge} />}</>)}
    {pending(rate) && <p>{labels.pendingHelp}</p>}
    <p>{reason}</p>
    {forecast && <>
      <div className="mp-result">10年後の見込み　{forecast.text}{m.age !== null && "（" + (m.age + 10) + "歳の年）"}<small>{forecast.source}</small></div>
      {forecast.rows.map(([name, value]) => <div className="mp-row" key={name}><span>{name}</span><span>{value}</span></div>)}
    </>}
    <AssetGoal view={view} />
  </section>;
}

export function MoneyBreakdown(props: MoneyProps) {
  return <MoneyPage props={props}>{view => <>
    {props.onSummary && <button className="mp-link" onClick={() => props.onSummary!(view.snapshot)}>‹ まとめ</button>}
    <h1>お金の内訳</h1>
    {view.m.total !== null && <p>{view.m.retired ? "生涯に必要なお金と、資産の見込みが、どこから出てきたかを見られます。" :
      "必要な年収が、どこから出てきたかを見られます。"}</p>}
    <Lifetime view={view} />
    <Explanation view={view} />
    <Projection view={view} />
  </>}</MoneyPage>;
}
