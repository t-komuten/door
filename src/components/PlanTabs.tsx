import { conditions, flow, growthAnswer, savedRoute } from "../lib/provisionalPlan";
import { story } from "../lib/planWords";
import { checkpointFigures } from "./PlanEvidence";
import { RoadFlag } from "./PlanRoad";
import { Completion } from "./StepGuide";
import { useState } from "react";
import { outputFacts } from "../lib/exportDocs";
import { loadedOutput } from "../lib/userData";
import type { ExportSave } from "../lib/exportSave";
import ExportDocs from "./ExportDocs";
import { futureYears, type StoryKey } from "../lib/fieldDefinitions";
import { fieldDisplay } from "../lib/fieldDisplay";
import { hasAnswer } from "../lib/fieldSave";
import { pending } from "../lib/moneyAmounts";
import { savedConversation } from "../lib/coachPlan";
import { wishKeys } from "../lib/moneySummary";
import { readPlan } from "../lib/readAdapter";
import type { Career } from "../lib/types";
import { DocumentEntry } from "./DocumentFlow";
import { Hero, IncomeLinks, InputRow, MoneyPage, NextStep, Tag, type MoneyProps, type MoneyView } from "./PlanSummary";

function Values({ view }: { view: MoneyView }) {
  const { m, edit } = view;
  if (!m.values.length) return null;
  return <section className="mp-card">
    <h2>大事にしたいこと</h2>
    {edit("values", <span>{m.values.map((text, i) => <span className="mp-words" key={i}>「{text}」</span>)}
      <Tag text={fieldDisplay(m.f.values, m.defs.values).badge} /></span>)}
  </section>;
}

function Words({ view, field }: { view: MoneyView; field: StoryKey }) {
  const f = view.m.f[field];
  if (!f.text) return null;
  const def = view.defs[field];
  const content = <span>{def.heading}<span className="mp-words">「{f.text}」</span>
    <Tag text={fieldDisplay(f, def).badge} /></span>;
  return [...f.text].length > 500 ?
    <div className="mp-row"><div>{content}<p>以前の文は500文字より長いため、この画面では直せません。文はそのまま残しています。</p></div></div> :
    view.edit(field, content);
}

const stages = {
  1: "まず1年、道を確かめる", 3: "暮らしに近づいているか見る", 5: "道の真ん中で、確かめる",
};
function Timeline({ view }: { view: MoneyView }) {
  const { snapshot, m } = view;
  const { tenYears, currentJobTitle } = readPlan(snapshot);
  const { f, age } = m;
  const { key: route, routes } = savedRoute(m);
  const figures = checkpointFigures(m,routes);
  const c = conditions(f.route);
  const words = story(route,c.direction_codes,c.exclusion_codes.includes("no_management"),flow(m).workTitle,growthAnswer(f.income_growth));
  const funding = !!m.income?.funding;
  const onRoad = route && route !== "check" && !funding && !m.retired;
  const goal = onRoad && figures?.rows.find(p => p.year === 10);
  const firstTitle = f.route.firstYearWords ?? (f.route.firstYearCode === "undecided" ?
    "この1年は、まだ決めていない" : words.milestones[0][0]);
  const manualIncome = futureYears.some(y => {
    const field = f[`milestone_${y}_income`];
    return field.manual === true && field.value !== null;
  });
  const remaining: StoryKey[] = ["story_origin", "story_now", "story_next"];
  if (tenYears.secondary) remaining.push(tenYears.secondary);
  function time(y: number) {
    return <div className="stage-time">{age !== null ? (age + y) + "歳の年" : y ? y + "年後" : "いま"}</div>;
  }
  return <>
    {funding && (f.target_income.value !== null || manualIncome) &&
      <p>自分で置いた数字は、そのまま残しています。</p>}
    <section className="mp-card next-stop">
      <strong>次はここ</strong>
      <h2>{route && !funding && !m.retired ? firstTitle : m.step.current ?? "まだ決めていない"}</h2>
      {route && !funding && !m.retired && !f.route.firstYearCode && <Tag text="仮案" />}
    </section>
    <div className="timeline">
      <section>{time(0)}<h2>{currentJobTitle || "いまの現在地"}</h2>

        <div className="stage-rows">
          <InputRow view={view} field="current_income" />
          <InputRow view={view} field="current_assets" />
        </div>
      </section>
      {futureYears.map(year => {
        const keys = [`milestone_${year}_income`, `milestone_${year}_assets`] as const;
        const visible = keys.filter(key => !funding || key.endsWith("_assets"));
        const saved = visible.filter(key => f[key].manual === true && f[key].value !== null);
        const empty = visible.filter(key => !saved.includes(key));
        const point = onRoad && figures?.rows.find(p => p.year === year);
        return <section key={year} data-year={year} data-set={!!saved.length}>
          {/* 年齢は道に統一。本人の年次目標の対象年齢は編集シートで示す。 */}
          {point ? <div className="stage-time">{point.year}年目・{point.age}歳の年</div> : time(year)}
          <h2>{!point ? stages[year] : year === 1 ? firstTitle : words.milestones[futureYears.indexOf(year)][0]}</h2>
          {point && <div className="stage-income">年収　{point.chosen ?? point.continued} <Tag text="仮案" /></div>}
          {saved.length > 0 && <div className="stage-rows">{saved.map(key =>
            <InputRow view={view} field={key} key={key} label={point ? year+"年後の"+(key.endsWith("_income") ? "年収" : "資産") : undefined} />)}</div>}
          {empty.length > 0 && <div className="stage-actions" role="group" aria-label={point || age === null ? year + "年後" : (age + year) + "歳の年"}>
            {empty.map(key => <span key={key}>
              {view.edit(key, key.endsWith("_income") ? "年収を置く" : "資産を置く", "stage-add")}
            </span>)}
          </div>}
        </section>;
      })}
      <section data-set={!!tenYears.primary || (!funding && f.target_income.value !== null) || f.target_assets.value !== null}>
        {goal ? <>
          <RoadFlag />
          <div className="stage-time">10年目・{goal.age}歳の年</div>
          <h2>10年後の暮らし</h2>
          <div className="stage-income">年収　{goal.chosen ?? goal.continued} <Tag text="仮案" /></div>
        </> : <>{time(10)}<h2>10年後の暮らし</h2></>}
        {tenYears.primary && <Words view={view} field={tenYears.primary} />}
        <div className="stage-rows">
          {!funding && <InputRow view={view} field="target_income" />}
          <InputRow view={view} field="target_assets" label="10年後の資産目標" />
        </div>
      </section>
    </div>
    {remaining.some(key => f[key].text) && <section className="mp-card"><h2>書いた言葉</h2>
      {remaining.map(field => <Words key={field} view={view} field={field} />)}
    </section>}
  </>;
}

const livingLabels = {
  housing: "家", wish_car: "車", wish_travel: "旅行", wish_education: "子どもの教育",
  wish_oldage: "老後", wish_big: "大きなやりたいこと",
};

function LivingNote({ view }: { view: MoneyView }) {
  // 4Eと同じ予算未設定の判定を、合計の有無にかかわらず使う。
  const names = view.m.wishes.filter(w => w.budget).map(w => livingLabels[w.key]);
  return <>
    <p>決めていないものは、計算に入れていません。</p>
    {names.length > 0 && <p>金額を置いていない希望（{names.join("・")}）は、希望として残しています。</p>}
  </>;
}

export function Future(props: MoneyProps) {
  function chip(view: MoneyView, key: "monthly_living" | keyof typeof livingLabels, label: string) {
    const field = view.m.f[key];
    const decided = hasAnswer(field) && !pending(field) && field.state !== "undecided" && field.state !== "unknown";
    return view.edit(key, label, decided ? "mp-chip" : "mp-chip unanswered");
  }
  return <MoneyPage props={props}>{view => <>
    <div className="tab-heading"><h1>これから</h1></div>
    <Timeline view={view} />
    <IncomeLinks view={view} />
    <section className="mp-card future-life"><h2>これからの暮らし</h2>
      <div className="mp-chips">
        {chip(view,"monthly_living","続けたい暮らし")}
        {wishKeys.map(key => <span key={key}>
          {chip(view,key,livingLabels[key])}
          {view.m.f[key].legacyNote && <span className="mp-words">「{view.m.f[key].legacyNote}」</span>}
        </span>)}
      </div>
      <LivingNote view={view} />
    </section>
  </>}</MoneyPage>;
}

export function Me({ careers, saveText, ...props }: MoneyProps & { careers: Career[]; saveText?: ExportSave }) {
  const [output, showOutput] = useState(false);
  return <MoneyPage props={output ? {...props, tabs:undefined} : props}>{view => {
    const { m, edit } = view;
    const { currentJobTitle } = readPlan(view.snapshot);
    if (output && saveText && view.documents) {
      const { job, saved } = loadedOutput(view.snapshot);
      const facts = outputFacts(careers, view.documents.lists.skills, job, saved);
      return <ExportDocs facts={facts} close={() => showOutput(false)}
        read={() => { showOutput(false); view.openDocuments?.(false); }}
        save={async action => {
          const result = await saveText(view.snapshot, action);
          if ((result.kind==="success" || result.kind==="compare") && props.client.latest)
            view.refresh(props.client.latest);
          return result;
        }} />;
    }
    const showAge = !pending(m.f.age) && m.age !== null;
    const facts = (["family", "region"] as const).flatMap(key => {
      const f = m.f[key];
      return !pending(f) && hasAnswer(f) ? fieldDisplay(f, m.defs[key]).value || [] : [];
    });
    return <>
      <div className="tab-heading"><h1>いまの私</h1></div>
      <div className="stats">
        {(["current_income","current_assets","monthly_saving"] as const).map(key => {
          const field = m.f[key];
          const d = fieldDisplay(field, m.defs[key]);
          return <div key={key}>{edit(key, <>
            <span>{key === "monthly_saving" ? "毎月の積立" : m.defs[key].heading}</span>
            <strong className={hasAnswer(field) ? undefined : "unanswered"}>{d.value || (hasAnswer(field) ? d.badge : "まだ答えていない")}</strong>
            {hasAnswer(field) && <Tag text={d.origin || d.badge} />}
          </>, "stat")}</div>;
        })}
      </div>
      <section className="mp-card position-card">
        <h2>{showAge && edit("age", <>今の年齢　{fieldDisplay(m.f.age,m.defs.age).value}</>, "edit-age")}
          {showAge && facts.length > 0 && " ・ "}{facts.join(" ・ ") || (!showAge && "チャットで答えた現在地")}</h2>
        <div>{currentJobTitle || "いまの現在地"}</div>
        {!showAge && <InputRow view={view} field="age" />}
        {(["family","region","work_style"] as const).map(field => <InputRow key={field} view={view} field={field} />)}
      </section>
      <Hero view={view} />
      {view.documents && view.openDocuments && <DocumentEntry open={view.openDocuments} />}
      {saveText && view.documents && <section className="mp-card">
        <h2>今の材料</h2>
        <button className="mp-row" onClick={() => showOutput(true)}>
          実績の1枚・職務経歴書<span aria-hidden>›</span>
        </button>
      </section>}
      {!!careers.length && <section className="mp-card"><h2>ここまでの道</h2>
        <div className="careers">{careers.map((c,i) => <section key={c.id ?? i}>
          <div className="stage-time">{[c.start_ym, c.end_ym].filter(Boolean).join(" 〜 ")}</div>
          <strong>{[c.company_name, c.title].filter(Boolean).join(" ・ ")}</strong>
          {c.summary && <p className="mp-words">{c.summary}</p>}
          {c.achievements.map((line,j) => <p className="mp-words" key={j}>{line}</p>)}
        </section>)}</div>
      </section>}
    </>;
  }}</MoneyPage>;
}

export function Actions(props: MoneyProps) {
  return <MoneyPage props={props}>{view => {
    const { sentence, changes } = savedConversation(view.m);
    return <>
      <div className="tab-heading"><h1>やること</h1></div>
      <NextStep view={view} />
      {view.m.step.current && view.m.step.reason && <section className="mp-card">
        <h2>ここまでできたら完了</h2>
        <Completion label={view.m.step.current} routed={!!savedRoute(view.m).key && !view.m.income?.funding} />
      </section>}
      {(sentence || changes.length > 0) && <section className="mp-card">
        <h2>話して残したこと</h2>
        {sentence && <p className="mp-words">「{sentence}」</p>}
        {changes.length > 0 && <ul>{changes.map(line => <li key={line}>{line}</li>)}</ul>}
        <small>ここに残るのは、承認した変更と、選んだ一文だけです。会話の本文は、D.O.O.R.には残していません。</small>
      </section>}
      <Values view={view} />
    </>;
  }}</MoneyPage>;
}
