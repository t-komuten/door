import { useGoalChoice } from "./GoalChoice";
import type { GoalService } from "../lib/goals";
import { useBack } from "./PlanHistory";
import { checkpointFigures, Evidence, FundingPoints, IncomePair, incomeRatio, RouteStatus } from "./PlanEvidence";
import { useLayoutEffect, useRef, useState } from "react";
import { moneyText, readNumber } from "../lib/fieldDisplay";
import { controls, hints, textError, type Change, type Phase } from "../lib/fieldSave";
import { NUMBER_SPECS } from "../lib/format";
import { localMonth, moneySummary, wishKeys, type MoneySummary } from "../lib/moneySummary";
import { minimumText, pending } from "../lib/moneyAmounts";
import { planRoutes, routeEstimate, routeFigures, type Route } from "../lib/planRoutes";
import { fundingSteps, stepReason, story, type Pair } from "../lib/planWords";
import { allowed, conditions, directions, exclusions, flow, growthAnswer, growthChange, jobs, times,
  removalText, routeChange, startsWithBaseline, stepChange, titles, type Conditions, type Growth, type Step, type YearAnswer } from "../lib/provisionalPlan";
import { PlanRoad, roadLead } from "./PlanRoad";
import { budgetMissing, Estimate, scenesFor, PlanScenes } from "./PlanScenes";
import { StepGuide, stepGoal } from "./StepGuide";
import { GrowthQuestion, Questions, RouteCards } from "./PlanChoices";
import { MoneyPage, Tag, type MoneyProps, type MoneyView } from "./PlanSummary";

type Props = Pick<MoneyProps,"initial" | "client" | "now"> & Required<Pick<MoneyProps,"onSummary">> & { start: boolean; goals?:GoalService };
type Stage = keyof ReturnType<typeof flow>["names"];
type Edit = { [K in "income_growth" | "route" | "next_step"]: { key: K; change: Change<K> } }["income_growth" | "route" | "next_step"];

// 完了時の変更一覧専用。確認画面に金額を含む回答文は渡さない。
function livingText(m: MoneySummary) {
  const lines = new Map<typeof wishKeys[number] | "monthly_living",string>();
  for (const w of m.wishes) {
    const field = m.f[w.key];
    if (pending(field) || field.state === "undecided" || field.state === "unknown") continue;
    const parts: string[] = [];
    if (w.answer && !field.codes.some(k => k === "other")) {
      parts.push(w.label+"は、"+w.answer+"。");
    }
    for (const text of w.words) {
      parts.push((parts.length ? "\n" : "")+"「"+text+"」");
    }
    if (budgetMissing(m,w)) parts.push("金額はまだ決めていません（決まったら足せます）。");
    if (parts.length) lines.set(w.key,parts.join(""));
  }
  if (m.livingMonthlyYen !== null)
    lines.set("monthly_living","これから続けたいのは、月"+moneyText(m.livingMonthlyYen)+"の暮らしです。");
  return lines;
}

export function livingComparison(ratio: number | null) {
  if (ratio === null) return null;
  if (ratio <= 1.25) return "今と同じくらいの暮らし";
  if (ratio <= 1.5) return "今よりも少し豊かな暮らし";
  return ratio <= 2 ? "今より豊かな暮らし" : "今よりぐっと豊かな暮らし";
}

function Life({ view }: { view: MoneyView }) {
  const {m, edit} = view;
  const scenes = scenesFor(m);
  const rest = (["monthly_living", ...wishKeys] as const).filter(k => !scenes.some(s => s.key === k));
  const comparison = livingComparison(incomeRatio(m));
  function chip(k: typeof rest[number]) {
    return <span key={k}>{edit(k,(m.defs[k].shortName ?? m.defs[k].heading)+" ›","mp-chip life-edit")}</span>;
  }
  const answered = (k: typeof rest[number]) => k === "monthly_living" ? m.livingMonthlyYen !== null :
    !pending(m.f[k]) && (m.f[k].state === "confirmed" || m.f[k].state === "legacy");
  const missing = rest.filter(k => !answered(k));
  return <section className="life-choices">
    {comparison && <h2>{comparison}</h2>}
    <PlanScenes m={m} edit={edit} />
    {rest.some(answered) && <div className="mp-chips">{rest.filter(answered).map(chip)}</div>}
    {!!missing.length && <><h3>まだ決めていないこと</h3><div className="mp-chips">{missing.map(chip)}</div></>}
  </section>;
}

function YearChoice({ title, answer, update, draft, write }: {
  title: string; answer?: YearAnswer; update: (value: YearAnswer) => void;
  draft?: string; write: (draft?: string) => void;
}) {
  const small = "できる範囲で、" + title + "。まずは1つに絞ります。";
  const wide = "一歩広げて、" + title + "。周りの仕事にも、少し広げてみます。";
  return <section className="mp-card">
    <h2>1年目は、これで進めますか？</h2>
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

export function StepChoice({ steps, value, set, goal, routed }: { goal: string | null; routed: boolean; steps: readonly Pair[]; value?: Step; set: (answer: Step) => void }) {
  const text = value && value !== "undecided" ? value.text : null;
  return <section className="mp-card">
    {goal === null ? <h2>次の一歩</h2> : <>
      <h2>この一歩がつながる先</h2><p className="step-goal" data-checkpoint={goal.startsWith("1年目")}>{goal}</p>
    </>}
    {steps.map(([label,reason]) => <StepGuide key={label} label={label} reason={stepReason(reason)} routed={routed}
      selected={text === label && !!value && value !== "undecided" && stepReason(value.reason ?? "") === stepReason(reason)}
      choose={() => set({text:label,reason})} />)}
    <label>自分の言葉で書く<textarea rows={2} value={text ?? ""} onChange={e => set({ text:e.target.value })} /></label>
    {text !== null && textError(text) && <p>{textError(text)}</p>}
    <button className="mp-chip" aria-pressed={value === "undecided"} onClick={() => set("undecided")}>まだ決めていない</button>
    <p>今月は、できるところまでで大丈夫です。</p>
  </section>;
}

function comparison(m: MoneySummary, key: Edit["key"]) {
  if (key === "next_step") return [m.f.next_step.month,m.f.next_step.text,stepReason(m.f.next_step.reason ?? "")];
  if (key === "income_growth") return [growthAnswer(m.f.income_growth) === "declining" ? "下がってきている" :
    m.f.income_growth.state === "unknown" ? "分からない" : moneyText(m.f.income_growth.value)];
  const f = m.f.route, c = conditions(f);
  return [f.codes[0] && titles(c)[f.codes[0]],moneyText(f.upliftYen),
    f.firstYearCode === "undecided" ? "この1年は、まだ決めていない" : f.firstYearWords,
    c.job_content_code && jobs[c.job_content_code],c.usable_time_code && times[c.usable_time_code],
    ...f.directionCodes.map(k => directions[k]),...f.exclusionCodes.map(k => exclusions[k]),f.directionWords,f.ownWords];
}

export function ProvisionalPlan(props: Props) {
  return <MoneyPage props={props}>{view => <Wizard view={view} config={props} />}</MoneyPage>;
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
  const [details, showDetails] = useState(false);
  const done = at === "done";
  const index = done ? stages.length : stages.findIndex(k => k === at);
  const next = stages[index+1] ?? "done";
  const stageTitle = at === "step" ? "何から始める？" : names[at];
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
  const figures = at === "years" ? checkpointFigures(m,r) : routeFigures(m.result,input,r);
  const baseline = startsWithBaseline(r);
  const selected = funding || m.retired || at === "income" ? undefined :
    candidate && allowed(candidate,c,r) ? candidate : choice === null ? undefined :
    baseline ? "baseline" : r.kind === "undetermined" || r.kind === "unavailable" ? "check" : undefined;
  const key = selected && selected !== "baseline" && selected !== "check" ? selected : undefined;
  const estimate = key ? routeEstimate(r,key) : null;
  const hideDestinationDetail = (estimate?.kind === "unavailable" && estimate.reason === "outside") ||
    (selected === "baseline" && r.kind === "undetermined");

  const accepts = estimate && !(estimate.kind === "unavailable" && estimate.reason === "outside");
  const amount = !accepts ? null : estimate.kind === "uplift" ? estimate.offered : edited || null;
  const preview = raw === undefined ? amount : edited;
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
  const parent=useGoalChoice(month,at==="step"?config.goals:undefined);
  const ready = at === "income" ? !needGrowth || g !== undefined || input.incomeGrowthYenPerYear !== null :
    at === "routes" ? !!selected && !error : at === "years" ? !error && !!selected && !!year && yearDraft === undefined :
    at === "step" ? !!current && (current === "undecided" || (parent.ready && !textError(current.text))) : true;
  const toStep = "何から始めるか決める";
  const action = { life:names.income+"を見る",income:next === "step" ? toStep : names[next],routes:"道を見る",
    years:toStep,funding:toStep,step:"この一歩にする",done:"計画で見る" };
  const wait = { life:"",funding:"",income:"これまでの伸びを1つ選ぶと、次へ進めます。「分からない」でも大丈夫です。",
    routes:"道を1つ選ぶと、道に反映して進めます。今の仕事のままでも大丈夫です。",years:"この1年を確認すると、次へ進めます。",
    done:"" };
  useLayoutEffect(() => { top.current?.scrollIntoView({block:"start"}); },[at,details]);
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
      return { key:"route", change:routeChange(saved,c,selected,raw === undefined ? saved.upliftYen : amount,year) };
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
        await client.save(ui.compare && client.latest ? client.latest : snapshot,item.key,item.change,loading,item.key==="next_step" ?
          {p_goal_id:parent.parent,p_routed:!!storyKey && !funding,p_restart:false} : undefined);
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
  const heading = at === "years" && selected ? titles(c)[selected] : stageTitle;
  const road = !funding && !m.retired && (at === "income" || at === "years");
  const opening = at === "years" && !error && roadLead(r,selected,c);
  const showStatus = road && !error && (at === "income" ? r.kind === "undetermined" :
    !opening || (estimate?.kind === "uplift" && estimate.difference > 0));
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
      if (amount !== null && amount !== before.upliftYen && (before.upliftYen !== null || estimate?.kind !== "uplift" || amount !== estimate.required)) changes.set("amount","伸ばす分　"+moneyText(amount));
      if (year?.words && year.words !== before.firstYearWords && (before.firstYearCode || year.words !== words.milestones[0][0])) changes.set("year",year.words);
      if (before.directionCodes.join() !== c.direction_codes.join() && c.direction_codes.length)
        changes.set("direction",c.direction_codes.map(k=>directions[k]).join("、"));
      if (before.exclusionCodes.join() !== c.exclusion_codes.join() && c.exclusion_codes.length)
        changes.set("exclusion",c.exclusion_codes.map(k=>exclusions[k]).join("、"));
    }
  }
  const fundingCard = (at === "funding" || done) && m.income?.funding && <section className="mp-card">
    {done && <h2>この時期のお金</h2>}
    {!done && <FundingPoints text={m.income.message} />}
    <p>{m.income.funding.premise}</p>
    <FundingPoints text={m.income.funding.question} />
  </section>;
  const destination = selected && summary && <section className="destination">
    {(done || workTitle !== "10年目の仕事") && <h2>{workTitle}</h2>}
    <Tag text={!storyKey && c.direction_codes.includes("undecided") ? "まだ決めていない" : "仮案"} />
    <div className="mp-words">{words.destination[0]}</div>
    {!hideDestinationDetail && selected === "check" && <small>{words.destination[1]}</small>}
    {!!c.direction_codes.length && <p>残している可能性　{c.direction_codes.map(k => directions[k]).join("、")}</p>}
    {!!c.exclusion_codes.length && <p>外した条件　{c.exclusion_codes.map(k => exclusions[k]).join("、")}</p>}
    {[saved.directionWords,saved.ownWords].map((s,i) => s && <p key={i} className="mp-words">「{s}」</p>)}
  </section>;
  function milestone(i: number) {
    const first = i === 0 && year;
    const [title] = words.milestones[i];
    return <>
      <Tag text={!first ? "仮案" : first.words ? "自分で決めた" : "まだ決めていない"} />
      <div className="mp-words">{first ? first.words ?? "この1年は、まだ決めていない" : title}</div>

    </>;
  }
  function back() {
    if (!ui.editable || busy.current) return;
    if (index === 0) return config.onSummary(snapshot);
    setPhase({kind:"clean"});
    writeYear(undefined);
    typeAmount(undefined);
    move(done ? "life" : stages[index-1]);
  }
  // 再開時に、まだ開いていない前段階の履歴をまとめて作らない。
  const first = useRef(index);
  useLayoutEffect(() => { first.current = Math.min(first.current, index); }, [index]);
  useBack("page", 1 + Math.max(0,index - first.current), back);
  useBack("details", details, () => showDetails(false));
  const basisButton = <button className="mp-link basis-link" onClick={() => showDetails(true)}>根拠とグラフを見る</button>;
  if (details) return <div className="proposal" ref={top} data-stage={at}>
    <button className="mp-link" onClick={() => showDetails(false)}>戻る</button>
    <Evidence m={m} routes={r} selected={selected} growth={g} c={c} amount={amount}>
      {done && <>
        {fundingCard}
        <div className="mp-card">{destination}</div>
        {selected && <section className="mp-card">
          <h2>{names.years}</h2>
          {marks.map((y,i) => <div key={y}><h3>{y}年目{m.age !== null && "・"+(m.age+y-1)+"歳の年"}</h3>{milestone(i)}</div>)}
        </section>}
        {!!changes.size && <section className="mp-card"><h2>今回、変えたところ</h2>
          {[...changes].map(([k,s]) => <p className="mp-words" key={k}>{s}</p>)}</section>}
      </>}
    </Evidence>
  </div>;
  return <div className="proposal" ref={top} data-stage={at}>
    <fieldset disabled={!ui.editable} key={revision}>
      <div className="mp-head">
        <button className="mp-link" onClick={() => config.onSummary(snapshot)}>‹ 計画に戻る</button>
        <span className="progress-count">{count} / {stages.length}</span>
      </div>
      <div className="progress"><div style={{width:count/stages.length*100+"%"}} /></div>
      <div className="tab-heading">
        {done && <svg className="celebration" aria-hidden="true" viewBox="0 0 100 30">
          {[25,16,10,6,5,6,10,16,25].map((y,i) => <circle key={i} cx={6+i*11} cy={y} r="2.5" />)}
        </svg>}
        <h1>{heading}</h1>
        {opening && <p className="road-lead">{opening}</p>}
      </div>
      {at === "life" && <Life view={view} />}
      {at === "income" && <IncomePair m={m} required={figures?.figures.required} />}
      {road && <PlanRoad m={m} income={at === "income"} marks={marks} figures={error ? null : figures}
        milestone={at === "years" ? (i,last) => <>
          {marks[i] && milestone(i)}
          {last && destination}
        </> : undefined} />}
      {at === "income" && r.kind === "uplift" && <small>今の仕事のままでは、まだ届かない見込みです。</small>}
      {showStatus &&
        <RouteStatus routes={r} selected={selected} c={c} growth={g} />}
      {at === "income" && m.retired && <p>65歳からの年収の目安は、この計画では出していません。空けたまま、この先へ進めます。</p>}
      {at === "income" && fromDocument && <p>書類から読み取った伸び　{moneyText(m.input.incomeGrowthYenPerYear)}
        （{m.f.income_growth.origin==="document_actual" ? "実績" : "推定"}）</p>}
      {at === "income" && needGrowth && <GrowthQuestion value={g} choose={choose} />}
      {road && m.income && !error && basisButton}
      {at === "income" && next === "routes" && <div className="road-preview">
        <svg width="78" height="34" viewBox="0 0 78 34" aria-hidden="true">
          <path d="M7 26Q26 26 34 18T66 13" stroke="#5b7bc7" fill="none" strokeWidth="2" strokeDasharray="4 3"/>
          <circle cx="7" cy="26" r="5" fill="#5b7bc7"/><path d="M64 23V2l13 5-11 5v11Z" fill="#1e2a5a"/>
        </svg>ここからの道を、次に選びます。
      </div>}
      {at === "funding" && fundingCard}
      {at === "routes" && <>
        {removed && <p role="status">{removed}</p>}
        <RouteCards c={c} routes={r} figures={figures} selected={selected} growth={input.incomeGrowthYenPerYear}
          select={k => { if (k !== selected) { select(k); typeAmount(undefined); warn(""); } }} />
        <Questions c={c} change={replace} />
        {error && <p role="alert">{error}</p>}
      </>}
      {at === "years" && accepts && <section className="mp-card adjustment">
          <label>伸ばす分（年額）<span className="uplift-editor">
            {/* 入力欄の実額を丸めず、フォーカスがない間だけ概算を重ねる。 */}
            <input inputMode="text" value={raw ?? (amount === null ? "" : moneyText(amount))}
              onChange={e=>typeAmount(e.target.value)} />
            {!invalid && preview !== null &&
              <span aria-hidden="true">{figures?.upliftText(preview) ?? minimumText(preview)}</span>}
          </span></label>
          <small>効き始めの年から3年かけて、この額まで効いていきます</small>
          {error && <p role="alert">{error}</p>}
      </section>}
      {at === "years" && <YearChoice title={words.milestones[0][0]} answer={year} update={confirm} draft={yearDraft} write={writeYear} />}
      {at === "step" && <StepChoice steps={funding ? fundingSteps : words.steps} value={current} set={setStep}
        routed={!!storyKey && !funding} goal={stepGoal(storyKey,c,words,funding,m.workingYears,year?.words)} />}
      {at==="step" && current!=="undecided" && parent.controls}
      {done && <>
        <section className="mp-card done-scenes"><PlanScenes m={m} done /></section>
        {current && <section className="mp-next"><h2>何から始める？</h2>
          {current === "undecided" ? "まだ決めていない" : <>
            <div className="mp-lead">{current.text}</div>{current.reason && <p>終わると見えるもの: {stepReason(current.reason)}</p>}
          </>}
        </section>}
        <Estimate m={m} required={figures?.figures.required}>{basisButton}</Estimate>
      </>}
      {at !== "step" && !ready && !error && <small>{wait[at]}</small>}
      <button className="primary" disabled={!ready} onClick={() => advance()}>{action[at]}</button>
      {index > 0 && <button className="mp-link" onClick={back}>{done ? "直しに戻る" : "戻る"}</button>}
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
