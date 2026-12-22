import { useLayoutEffect, useRef, useState } from "react";
import { moneyText, readNumber } from "../lib/fieldDisplay";
import { controls, hints, textError, type Change, type Phase } from "../lib/fieldSave";
import { NUMBER_SPECS } from "../lib/format";
import { localMonth, moneySummary, wishKeys, type MoneySummary } from "../lib/moneySummary";
import { pending } from "../lib/moneyAmounts";
import { starts, planRoutes, routeEstimate, routeFigures, type Route } from "../lib/planRoutes";
import { fundingSteps, story, type Pair } from "../lib/planWords";
import { allowed, conditions, directions, exclusions, flow, growthAnswer, growthChange, jobs, times,
  removalText, routeChange, startsWithBaseline, stepChange, titles, verdict, type Conditions, type Growth, type Step, type YearAnswer } from "../lib/provisionalPlan";
import { PlanRoad, roadLead } from "./PlanRoad";
import { budgetMissing, Estimate, MissingBudgets, PlanScenes } from "./PlanScenes";
import { StepGuide, stepGoal } from "./StepGuide";
import { GrowthQuestion, Questions, RouteCards } from "./PlanChoices";
import { IncomeCard, IncomeChart, MoneyPage, Tag, type MoneyProps, type MoneyView } from "./PlanSummary";

type Props = Pick<MoneyProps,"initial" | "client" | "now"> & Required<Pick<MoneyProps,"onSummary">> & { start: boolean };
type Stage = keyof ReturnType<typeof flow>["names"];
type Edit = { [K in "income_growth" | "route" | "next_step"]: { key: K; change: Change<K> } }["income_growth" | "route" | "next_step"];

function living(m: MoneySummary) {
  type Part = { text: string; chosen?: boolean };
  const lines = new Map<typeof wishKeys[number] | "monthly_living",Part[]>();
  for (const w of m.wishes) {
    const field = m.f[w.key];
    if (pending(field) || field.state === "undecided" || field.state === "unknown") continue;
    const parts: Part[] = [];
    if (w.answer && !field.codes.some(k => k === "other")) {
      parts.push({ text:w.label+"は、" }, { text:w.answer, chosen:true }, { text:"。" });
    }
    for (const text of w.words) {
      parts.push({ text:parts.length ? "\n「" : "「" }, { text, chosen:true }, { text:"」" });
    }
    if (budgetMissing(m,w)) parts.push({ text:"金額はまだ決めていません（決まったら足せます）。" });
    if (parts.length) lines.set(w.key,parts);
  }
  if (m.livingMonthlyYen !== null) lines.set("monthly_living",[
    { text:"これから続けたいのは、" }, { text:"月"+moneyText(m.livingMonthlyYen), chosen:true }, { text:"の暮らしです。" },
  ]);
  return lines;
}

function livingText(m: MoneySummary) {
  return new Map([...living(m)].map(([key,parts]) => [key,parts.map(p => p.text).join("")]));
}

function Life({ view }: { view: MoneyView }) {
  const lines = living(view.m);
  const rest = (["monthly_living",...wishKeys] as const).filter(k => !lines.has(k));
  return <section className="mp-card">
    <small>下線のついた言葉は、押すと直せます。</small>
    {lines.size ? <Tag text="自分で決めた" /> :
      <p>選んだ暮らしは、まだ決めていません。気になるものだけ、下から選べます。そのまま進んでも大丈夫です。</p>}
    {[...lines].map(([k,parts]) => <div className="mp-words" key={k}>
      {view.edit(k,parts.map(({text,chosen},i) => chosen ? <span key={i}>{text}</span> : text),"mp-quote life-edit")}
    </div>)}
    {!!rest.length && <><h3>まだ決めていないこと</h3><p>空けたまま進めます。決めたくなったものだけ、触ってください。</p>
      <div className="mp-chips">{rest.map(k => <span key={k}>{view.edit(k,view.defs[k].shortName ?? view.defs[k].heading,"mp-chip life-edit")}</span>)}</div></>}
  </section>;
}

function YearChoice({ title, answer, update, draft, write }: {
  title: string; answer?: YearAnswer; update: (value: YearAnswer) => void;
  draft?: string; write: (draft?: string) => void;
}) {
  const small = "できる範囲で、" + title + "。まずは1つに絞ります。";
  const wide = "一歩広げて、" + title + "。周りの仕事にも、少し広げてみます。";
  return <section className="mp-card">
    <h2>1年目は『{title}』。これで進めますか？</h2>
    <div className="mp-chips">
      {([["これで進める",title],["もう少し小さく",small],["もう少し広く",wide],["まだ決めていない",null]] as const)
        .map(([label,words]) => <button className="mp-chip" key={label} aria-pressed={answer?.words === words}
          onClick={() => { write(undefined); update({ code: words ? "confirmed" : "undecided",words }); }}>{label}</button>)}
    </div>
    {draft === undefined ? <button className="mp-link" onClick={() => write(answer?.words ?? title)}>言葉を少し直す</button> :
      <div><label>1年目の言葉<textarea value={draft} onChange={e => write(e.target.value)} /></label>
        <p>意味を変えずに少し直しても、自分の言葉にしても大丈夫です。</p>
        {textError(draft) && <p>{textError(draft)}</p>}
        <button onClick={() => write(undefined)}>キャンセル</button>
        <button disabled={!!textError(draft)} onClick={() => { update({ code:"confirmed",words:draft }); write(undefined); }}>この言葉にする</button>
      </div>}
  </section>;
}

function StepChoice({ steps, value, set, goal, routed }: { goal: string; routed: boolean; steps: readonly Pair[]; value?: Step; set: (answer: Step) => void }) {
  const text = value && value !== "undecided" ? value.text : null;
  return <section className="mp-card">
    {steps.map(([label,reason]) => <button className="mp-row" key={label}
      aria-pressed={text === label && !!value && value !== "undecided" && value.reason === reason}
      onClick={() => set({text:label,reason})}><StepGuide label={label} reason={reason} goal={goal} routed={routed} />
    </button>)}
    <label>自分の言葉で書く<textarea value={text ?? ""} onChange={e => set({ text:e.target.value })} /></label>
    {text !== null && textError(text) && <p>{textError(text)}</p>}
    <button className="mp-chip" aria-pressed={value === "undecided"} onClick={() => set("undecided")}>まだ決めていない</button>
    <p>今月は、できるところまでで大丈夫です。途中で止まっても、また好きなときに再開できます。</p>
  </section>;
}

function comparison(m: MoneySummary, key: Edit["key"]) {
  if (key === "next_step") return [m.f.next_step.month,m.f.next_step.text,m.f.next_step.reason];
  if (key === "income_growth") return [growthAnswer(m.f.income_growth) === "declining" ? "下がってきている" :
    m.f.income_growth.state === "unknown" ? "分からない" : moneyText(m.f.income_growth.value)];
  const f = m.f.route, c = conditions(f);
  return [f.codes[0] && titles(c)[f.codes[0]],moneyText(f.upliftYen),
    f.firstYearCode === "undecided" ? "この1年は、まだ決めていない" : f.firstYearWords,
    c.job_content_code && jobs[c.job_content_code],c.usable_time_code && times[c.usable_time_code],
    ...f.directionCodes.map(k => directions[k]),...f.exclusionCodes.map(k => exclusions[k]),f.directionWords,f.ownWords];
}

export function ProvisionalPlan(props: Props) {
  return <MoneyPage props={props} hideTapNote>{view => <Wizard view={view} config={props} />}</MoneyPage>;
}

function Wizard({ view, config }: { view: MoneyView; config: Props }) {
  const { m, snapshot, refresh } = view;
  const { client } = config;
  const month = localMonth(config.now);
  const { stages, names, resume, marks, funding, workTitle } = flow(m);
  const [at, move] = useState<Stage>(config.start ? "life" : resume);
  const [original] = useState(m);
  const [phase, setPhase] = useState<Phase>({kind:"clean"});
  const busy = useRef(false);
  const top = useRef<HTMLDivElement>(null);
  const [growth, choose] = useState<Growth>();
  const [draft, change] = useState<Conditions>();
  const [choice, select] = useState<Route | null>();
  const [removed, warn] = useState("");
  const [raw, typeAmount] = useState<string>();
  const [yearDraft, writeYear] = useState<string>();
  const [answer, confirm] = useState<YearAnswer>();
  const [step, setStep] = useState<Step>();
  const [savedHere, recordSave] = useState<Stage>();
  const [revision, reset] = useState(0);
  const done = at === "done";
  const index = done ? stages.length : stages.findIndex(k => k === at);
  const next = stages[index+1] ?? "done";
  const ui = controls(phase,names[at],true);
  const saved = m.f.route;
  const c = draft ?? conditions(saved);
  const g = growth ?? growthAnswer(m.f.income_growth);
  const input = growth === undefined ? m.input : { ...m.input, incomeGrowthYenPerYear: typeof growth === "number" ? growth : null };
  const candidate = at === "income" ? undefined : choice === undefined ?
    saved.state === "confirmed" && !pending(saved) ? saved.codes[0] : undefined : choice ?? undefined;
  const parsed = readNumber(raw ?? "",NUMBER_SPECS.annualIncomeYen,false);
  const stored = candidate && candidate === saved.codes[0] ? saved.upliftYen : null;
  const edited = raw === undefined ? stored : parsed.ok ? parsed.value : null;
  const invalid = raw !== undefined && (!parsed.ok || !raw.trim());
  const r = planRoutes(m.result,input,invalid ? undefined : candidate,edited);
  const figures = routeFigures(m.result,input,r);
  const baseline = startsWithBaseline(r);
  const selected = funding || m.retired || at === "income" ? undefined :
    candidate && allowed(candidate,c,r) ? candidate : choice === null ? undefined :
    baseline ? "baseline" : r.kind === "undetermined" || r.kind === "unavailable" ? "check" : undefined;
  const key = selected && selected !== "baseline" && selected !== "check" ? selected : undefined;
  const estimate = key ? routeEstimate(r,key) : null;
  const hideDestinationDetail = (estimate?.kind === "unavailable" && estimate.reason === "outside") ||
    (selected === "baseline" && r.kind === "undetermined");
  const conditionAboveCards = at === "routes" && r.kind === "uplift" && r.enough && !key;
  const accepts = estimate && !(estimate.kind === "unavailable" && estimate.reason === "outside");
  const amount = !accepts ? null : estimate.kind === "uplift" ? estimate.offered : edited || null;
  // 自動で置いた額にも、本人が入力した額と同じ範囲の検証を使う。
  const checked = raw === undefined && amount !== null ? readNumber(String(amount),NUMBER_SPECS.annualIncomeYen,false) : parsed;
  const error = accepts && !checked.ok ? checked.message : estimate?.kind === "uplift" && invalid ? hints.empty : "";
  const storyKey = r.kind === "unavailable" ? undefined : selected;
  const words = story(storyKey,c.direction_codes,c.exclusion_codes.includes("no_management"),workTitle,g);
  const year = answer ?? (selected === saved.codes[0] && saved.firstYearCode ?
    { code:saved.firstYearCode, words:saved.firstYearWords } : undefined);
  const current: Step | undefined = step ?? (m.step.current ?
    { text:m.step.current, ...(m.step.reason && {reason:m.step.reason}) } : m.f.next_step.state === "undecided" ? "undecided" : undefined);
  const fromDocument = m.f.income_growth.state==="confirmed" && m.input.incomeGrowthYenPerYear !== null &&
    ["document_actual","document_estimate"].includes(m.f.income_growth.origin ?? "");
  const needGrowth = !fromDocument && !m.retired && !funding && r.kind !== "unavailable";
  const ready = at === "income" ? !needGrowth || g !== undefined || input.incomeGrowthYenPerYear !== null :
    at === "routes" ? !!selected && !error : at === "years" ? !!selected && !!year && yearDraft === undefined :
    at === "step" ? !!current && (current === "undecided" || !textError(current.text)) : true;
  const lead = { life:"選んだ暮らしを、文章にしました。",
    income:"望む暮らしに必要な年収と、今の仕事を続けた場合の見込みです。", funding:"",
    routes:baseline ? "今の仕事を基準に、ほかの道も比べられます。どの道にするかは、選んでください。" :
      r.kind === "uplift" ? "今の仕事を基準に、不足の埋め方を比べます。どの道にするかは、選んでください。" : "",
    years:"",step:"まずは、足元の一歩から。今月は、この中から1つだけ選びます。",done:"" };
  const action = { life:names.income+"を見る",income:next === "routes" ? "道を選ぶ" : names[next],routes:"道筋を見る",
    years:"今月の一歩へ",funding:"今月の一歩へ",step:"この一歩にする",done:"まとめで見る" };
  const wait = { life:"",funding:"",done:"",income:"これまでの伸びを1つ選ぶと、次へ進めます。「分からない」でも大丈夫です。",
    routes:"道を1つ選ぶと、道筋に反映して進めます。今の仕事のままでも大丈夫です。",years:"この1年を確認すると、次へ進めます。",
    step:"今月の一歩を1つ選ぶと、完成できます。「まだ決めていない」でも大丈夫です。" };
  useLayoutEffect(() => { top.current?.scrollIntoView({block:"start"}); },[at]);
  function clear(keepStep = false) {
    choose(undefined); change(undefined); select(undefined); typeAmount(undefined); confirm(undefined); writeYear(undefined);
    if (!keepStep) setStep(undefined);
    warn(""); setPhase({kind:"clean"}); reset(n=>n+1);
  }
  function replace(next: Conditions) {
    if (selected && !allowed(selected,next,r)) {
      warn(removalText(selected,c,next));
      select(null); typeAmount(undefined);
    }
    change(next);
    if (step && step !== "undecided" && step.reason) setStep(undefined);
  }
  // 1段階で送るのは1項目。保存と再取得を終えた段階だけを進める。
  function edit(): Edit | null {
    if (at === "income" && needGrowth && growth !== undefined)
      return { key:"income_growth", change:growthChange(growth) };
    if (at === "routes" && selected)
      return { key:"route", change:routeChange(saved,c,selected,amount) };
    if (at === "years" && selected && year)
      return { key:"route", change:routeChange(saved,c,selected,saved.upliftYen,year) };
    if (at === "step" && current && step !== undefined)
      return { key:"next_step", change:stepChange(month,current) };
    return null;
  }
  async function advance(reload = false) {
    if (busy.current || !(reload ? ui.reload : (ui.editable || ui.compare) && ready)) return;
    if (done) { config.onSummary(snapshot); return; }
    const item = edit();
    if (item) {
      busy.current = true;
      const loading = (reason: "saved" | "uncertain" | "conflict") => setPhase({kind:"loading",reason});
      if (reload) loading(phase.kind === "loadFailed" ? phase.reason : phase.kind === "conflict" ? "conflict" : "uncertain");
      else setPhase({kind:"saving"});
      const result = reload ? await client.reload() :
        await client.save(ui.compare && client.latest ? client.latest : snapshot,item.key,item.change,loading);
      busy.current = false;
      if (result.kind === "stale") return;
      if (!controls(result,"",true).close || !client.latest) {
        if (result.kind === "unchanged" && client.latest) refresh(client.latest);
        setPhase(result); return;
      }
      refresh(client.latest);
      recordSave(at);
      // 再取得で前提や道が変わったときは古い段階列で進めない。
      const latest = flow(moneySummary(client.latest, month));
      if (latest.funding !== funding || latest.stages.length !== stages.length) {
        clear(); move("life"); return;
      }
      if (at === "routes" || at === "years") {
        if (latest.resume === "routes" || latest.resume === "life" || (at === "years" && latest.resume === "years")) {
          clear(); move(latest.resume); return;
        }
      }
    }
    const keepStep = at !== "step" && !(at === "routes" && selected !== saved.codes[0] &&
      step && step !== "undecided" && step.reason);
    clear(keepStep); move(next);
  }
  const summary = at === "years" || done;
  const comparisonView = !!m.income?.goal && (at === "income" || at === "routes" || summary);
  const heading = at === "years" && selected ? titles(c)[selected] : names[at];
  const road = !funding && !m.retired && (at === "income" || at === "routes" || at === "years");
  const opening = road && !error && roadLead(r,selected,c);
  const noun = { internal:c.exclusion_codes.includes("no_management") ? "社内での専門性の深化" : "社内での役割拡大",
    combo:titles(c).combo, transfer:"転職", independent:"起業・独立" };
  const explanation = at === "years" && key && (estimate?.kind === "uplift" && !estimate.difference ||
    estimate?.kind === "reaches" && r.chosen?.length) ?
    starts[key]+"年目の"+noun[key]+"で年収が上がった場合の、仮の見込みです。" : undefined;
  const count = Math.min(index+1,stages.length);
  const item = edit();
  const changes = new Map<string,string>();
  if (done) {
    const old = livingText(original);
    const updated = livingText(m);
    for (const [k,text] of updated) if (old.get(k) !== text) changes.set(k,text);
    for (const k of old.keys()) if (!updated.has(k)) changes.set(k,m.defs[k].heading);
    const before = original.f.route;
    if (!funding && !m.retired) {
      if (selected && before.codes[0] !== selected && (before.codes.length || (selected !== "check" && !(selected === "baseline" && baseline)))) changes.set("route",titles(c)[selected]);
      if (amount !== null && amount !== before.upliftYen && (before.upliftYen !== null || estimate?.kind !== "uplift" || amount !== estimate.required)) changes.set("amount","上乗せ　"+moneyText(amount));
      if (year?.words && year.words !== before.firstYearWords && (before.firstYearCode || year.words !== words.milestones[0][0])) changes.set("year",year.words);
      if (before.directionCodes.join() !== c.direction_codes.join() && c.direction_codes.length)
        changes.set("direction",c.direction_codes.map(k=>directions[k]).join("、"));
      if (before.exclusionCodes.join() !== c.exclusion_codes.join() && c.exclusion_codes.length)
        changes.set("exclusion",c.exclusion_codes.map(k=>exclusions[k]).join("、"));
    }
  }
  const fundingCard = (at === "funding" || done) && m.income?.funding && <section className="mp-card">
    {done && <h2>この時期のお金</h2>}
    {!done && <p>{m.income.message}</p>}<p>{m.income.funding.premise}</p><p>{m.income.funding.question}</p>
  </section>;
  const destination = selected && (at === "routes" || summary) && <section className="mp-card">
    <h2>{workTitle}</h2>
    <Tag text={!storyKey && c.direction_codes.includes("undecided") ? "まだ決めていない" : "仮案"} />
    <div className="mp-lead">{words.destination[0]}</div>
    {!hideDestinationDetail && <p>{words.destination[1]}</p>}
    {!!c.direction_codes.length && <p>残している可能性　{c.direction_codes.map(k => directions[k]).join("、")}</p>}
    {!!c.exclusion_codes.length && <p>外した条件　{c.exclusion_codes.map(k => exclusions[k]).join("、")}</p>}
    {[saved.directionWords,saved.ownWords].map((s,i) => s && <p key={i} className="mp-words">「{s}」</p>)}
  </section>;
  function milestone(i: number) {
    const first = i === 0 && year;
    const [title,desc] = words.milestones[i];
    return <>
      <Tag text={!first ? "仮案" : first.words ? "自分で決めた" : "まだ決めていない"} />
      <div className="mp-words">{first ? first.words ?? "この1年は、まだ決めていない" : title}</div>
      {(!first || first.words === title) && <p>{desc}</p>}
    </>;
  }
  const evidence = <>
    {(at === "income" || done || !comparisonView) && <>
      {done && <h2>{names.income}{selected && "と選んだ道"}</h2>}
      <IncomeCard view={view} compact figures={figures} />
      {m.retired && <p>65歳からの年収の目安は、この計画では出していません。空けたまま、この先へ進めます。</p>}
    </>}
    {comparisonView && <section className="mp-card">
      {selected && <h2>選んだ道：{titles(c)[selected]}</h2>}
      {summary && amount !== null && <p>上乗せ　年 {moneyText(amount)}</p>}
      {(figures || m.income?.chart) && <IncomeChart m={m} routes={r} />}
      {figures && <small>これまでの伸びは、{r.kind === "uplift" || r.kind === "reaches" ?
        r.h === 10 ? "10年目" : "64歳の年" : ""}まで続き、その後は保つ置き方です。</small>}
      {done && <p>{verdict(r,selected,c,g)}</p>}
    </section>}
  </>;
  return <div className="proposal" ref={top} data-stage={at}>
    <fieldset disabled={!ui.editable} key={revision}>
      <div className="mp-head">
        <button className="mp-link" onClick={() => config.onSummary(snapshot)}>‹ まとめに戻る</button>
        <span className="progress-count">{count} / {stages.length}</span>
      </div>
      <div className="progress"><div style={{width:count/stages.length*100+"%"}} /></div>
      <div className="tab-heading">
        {done && <svg className="celebration" aria-hidden="true" viewBox="0 0 100 30">
          {[25,16,10,6,5,6,10,16,25].map((y,i) => <circle key={i} cx={6+i*11} cy={y} r="2.5" />)}
        </svg>}
        <h1>{heading}</h1>
        {opening ? <p className="road-lead">{opening}</p> : lead[at] && <p>{lead[at]}</p>}
        {road && at !== "income" && <p>途中の細かいことは、あとからで大丈夫です。まずは、次のチェックポイントだけ見てみてください。</p>}
      </div>
      {at === "life" && <Life view={view} />}
      {road && <PlanRoad m={m} income={at === "income"} explanation={explanation} marks={marks} figures={error ? null : figures}
        milestone={at === "years" ? (i,last) => <>
          {marks[i] && milestone(i)}
          {last && <>
            {!marks[i] && <Tag text="仮案" />}
            <div className="mp-words">{words.destination[0]}</div>
            {!hideDestinationDetail && <p>{words.destination[1]}</p>}
          </>}
        </> : undefined} />}
      {at === "income" && g === undefined && m.income?.pill && <p>{m.income.pill}</p>}
      {road && comparisonView && !explanation && !error && !conditionAboveCards && <p>{at === "income" && g === undefined && !m.f.income_growth.state ?
        "これまでの年収の伸びが分かると、今のままで届くか判定できます。" : verdict(r,selected,c,g)}</p>}
      {road && m.income && <details className="plan-details">
        <summary>根拠とグラフを見る</summary>
        {evidence}
      </details>}
      {at === "income" && (!road || !m.income) && <IncomeCard view={view} compact figures={figures} />}
      {at === "income" && m.retired && <p>65歳からの年収の目安は、この計画では出していません。空けたまま、この先へ進めます。</p>}
      {at === "income" && fromDocument && <p>書類から読み取った伸び　{moneyText(m.input.incomeGrowthYenPerYear)}
        （{m.f.income_growth.origin==="document_actual" ? "実績" : "推定"}）</p>}
      {at === "income" && needGrowth && <GrowthQuestion value={g} choose={choose} />}
      {at === "funding" && fundingCard}
      {at === "routes" && <>
        {opening && lead.routes && <p>{lead.routes}</p>}
        <Questions c={c} change={replace} />
        {removed && <p role="status">{removed}</p>}
        <RouteCards c={c} routes={r} figures={figures} selected={selected} growth={input.incomeGrowthYenPerYear}
          select={k => { if (k !== selected) { select(k); typeAmount(undefined); warn(""); } }} />
        {accepts && <section className="mp-card">
          <label>上乗せ（年額）<input inputMode="text" value={raw ?? (amount === null ? "" : moneyText(amount))}
            onChange={e=>typeAmount(e.target.value)} /></label>
          <small>{m.age! < 60 ? "60歳前の年収（額面）です。60歳から64歳までは「60歳以降の収入」の割合を当てます。" :
            "今からの年収（額面）です。"}</small>
          {error && <p role="alert">{error}</p>}
        </section>}
      </>}
      {at === "routes" && destination}
      {at === "years" && <YearChoice title={words.milestones[0][0]} answer={year} update={confirm} draft={yearDraft} write={writeYear} />}
      {at === "step" && <StepChoice steps={funding ? fundingSteps : words.steps} value={current} set={setStep}
        routed={!!storyKey && !funding} goal={stepGoal(storyKey,c,words,funding,m.workingYears,year?.words)} />}
      {done && <>
        <section className="mp-card done-scenes"><PlanScenes m={m} done /></section>
        {current && <section className="mp-next"><h2>今月の一歩</h2>
          {current === "undecided" ? "まだ決めていない" : <>
            <div className="mp-lead">{current.text}</div>{current.reason && <p>終わると見えるもの: {current.reason}</p>}
          </>}
        </section>}
        <Estimate m={m} route={selected && titles(c)[selected]} required={figures?.figures.required}>
          <MissingBudgets m={m} />
          <details className="plan-details">
            <summary>根拠とグラフを見る</summary>
            {evidence}
            {fundingCard}
            {destination}
            {selected && <section className="mp-card">
              <h2>{names.years}</h2>
              {marks.map((y,i) => <div key={y}>
                <h3>{y}年目{m.age !== null && "・"+(m.age+y-1)+"歳の年"}</h3>
                {milestone(i)}
              </div>)}
            </section>}
            {!!changes.size && <section className="mp-card"><h2>今回、変えたところ</h2>
              {[...changes].map(([k,s]) => <p className="mp-words" key={k}>{s}</p>)}</section>}
          </details>
        </Estimate>
      </>}
      {!ready && !error && <small>{wait[at]}</small>}
      <button className="primary" disabled={!ready} onClick={() => advance()}>{action[at]}</button>
      {index > 0 && <button className="mp-link" onClick={() => {
        if (ui.editable && !busy.current) { setPhase({kind:"clean"}); writeYear(undefined); move(done ? "life" : stages[index-1]); }
      }}>{done ? "直しに戻る" : "戻る"}</button>}
    </fieldset>
    {ui.message && <div className="mp-card" role="status">
      {at === "routes" && savedHere === "income" && <p>{controls({kind:"success"},"これまでの伸び",false).message}</p>}
      {at === "years" && savedHere === "routes" && <p>{controls({kind:"success"},"選んだ道",false).message}</p>}
      {at === "step" && savedHere === "years" &&
        <p>{controls({kind:"success"},"この1年",false).message}</p>}
      <p>{ui.message}</p>
      {ui.reload && <button onClick={() => advance(true)}>{ui.reload}</button>}
      {ui.compare && item && client.latest && <>
        <h3>保存されている方</h3>
        {comparison(moneySummary(client.latest,month),item.key).map((s,i)=>s && <p key={i}>{s}</p>)}
        <button onClick={() => { refresh(client.latest!); clear(); move("life"); }}>保存されている方にする</button>
        <button onClick={() => advance()}>直した内容を保存</button>
      </>}
    </div>}
  </div>;
}
