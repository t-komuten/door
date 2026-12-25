import { conditions, flow, growthAnswer, savedRoute } from "../lib/provisionalPlan";
import { distinctAchievements } from "../lib/draftImport";
import { story } from "../lib/planWords";
import { checkpointFigures } from "./PlanEvidence";
import { RoadFlag } from "./PlanRoad";
import { useEffect, useState } from "react";
import { MeOverview } from "./MeOverview";
import type { MeData } from "../lib/me";
import { NETWORK_ERROR } from "../lib/submission";
import { outputFacts } from "../lib/exportDocs";
import { loadedOutput } from "../lib/userData";
import type { ExportSave } from "../lib/exportSave";
import ExportDocs from "./ExportDocs";
import { futureYears, type StoryKey } from "../lib/fieldDefinitions";
import { fieldDisplay } from "../lib/fieldDisplay";
import { hasAnswer } from "../lib/fieldSave";
import { pending } from "../lib/moneyAmounts";
import { wishKeys } from "../lib/moneySummary";
import { readPlan } from "../lib/readAdapter";
import type { Career } from "../lib/types";
import { DocumentEntry } from "./DocumentFlow";
import { IncomeLinks, InputRow, MoneyPage, Tag, type MoneyProps, type MoneyView } from "./PlanSummary";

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
          <details>
            <summary>
              {/* 年齢は道に統一。本人の年次目標の対象年齢は編集シートで示す。 */}
              {point ? <div className="stage-time">{point.year}年目・{point.age}歳の年</div> : time(year)}
              <h2>{!point ? stages[year] : year === 1 ? firstTitle : words.milestones[futureYears.indexOf(year)][0]}</h2>
              {point && <div className="stage-income">年収　{point.chosen ?? point.continued} <Tag text="仮案" /></div>}
            </summary>
            {saved.length > 0 && <div className="stage-rows">{saved.map(key =>
              <InputRow view={view} field={key} key={key} label={point ? year+"年後の"+(key.endsWith("_income") ? "年収" : "資産") : undefined} />)}</div>}
            {empty.length > 0 && <div className="stage-actions" role="group" aria-label={point || age === null ? year + "年後" : (age + year) + "歳の年"}>
              {empty.map(key => <span key={key}>
                {view.edit(key, key.endsWith("_income") ? "年収を置く" : "資産を置く", "stage-add")}
              </span>)}
            </div>}
          </details>
        </section>;
      })}
      <section data-set={!!tenYears.primary || (!funding && f.target_income.value !== null) || f.target_assets.value !== null}>
        <details>
          <summary>
            {goal ? <>
              <RoadFlag />
              <div className="stage-time">10年目・{goal.age}歳の年</div>
              <h2>10年後の暮らし</h2>
              <div className="stage-income">年収　{goal.chosen ?? goal.continued} <Tag text="仮案" /></div>
            </> : <>{time(10)}<h2>10年後の暮らし</h2></>}
          </summary>
          {tenYears.primary && <Words view={view} field={tenYears.primary} />}
          <div className="stage-rows">
            {!funding && <InputRow view={view} field="target_income" />}
            <InputRow view={view} field="target_assets" label="10年後の資産目標" />
          </div>
        </details>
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
    const wish = view.m.wishes.find(w => w.key === key);
    const display = fieldDisplay(field, view.m.defs[key]);
    const value = key === "monthly_living" ? display.value : wish?.answer;
    const answer = wish?.chip || (value ? label+"・"+value : label);
    return view.edit(key, <>{answer}{hasAnswer(field) && <Tag text={display.badge} />}</>, decided ? "mp-chip" : "mp-chip unanswered");
  }
  return <MoneyPage props={props}>{view => <>
    <div className="tab-heading"><h1>これから</h1></div>
    <Timeline view={view} />
    <IncomeLinks view={view} />
    {view.m.income && <button className="mp-link basis-link" onClick={view.details}>根拠とグラフを見る</button>}
    <section className="mp-card future-life"><h2>これからの暮らし</h2>
      <div className="mp-chips">
        {chip(view,"monthly_living","続けたい暮らし")}
        {wishKeys.map(key => <span key={key}>
          {chip(view,key,livingLabels[key])}
          {view.m.wishes.find(w => w.key === key)?.words.map((line,i) =>
            <span key={i} className="mp-words">「{line}」</span>)}
        </span>)}
      </div>
      <LivingNote view={view} />
      {view.talk && <button className="mp-link" onClick={() => view.talk!({ topic: "living" })}>続けたい暮らしについて話す</button>}
    </section>
  </>}</MoneyPage>;
}

export function Me({ careers, saveText, readMe, signOut, onFuture, ...props }: MoneyProps & {
  careers: Career[]; saveText?: ExportSave; readMe?:()=>Promise<MeData>; signOut?:()=>void; onFuture?:()=>void;
}) {
  const [history, expand]=useState(false);
  const [editing, correct]=useState(false);
  const [extra, setExtra]=useState<MeData|null>();
  useEffect(()=>{
    if (!readMe) return;
    let live=true;
    readMe().then(data=>{if(live) setExtra(data);},()=>{if(live) setExtra(null);});
    return ()=>{live=false;};
  },[readMe]);
  const [output, showOutput] = useState(false);
  return <MoneyPage className={output ? "mp-flow" : "me-page"} props={output ? {...props, tabs:undefined} : props}>{view => {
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
    const stats = ["current_income","current_assets","monthly_saving"] as const;
    const heading = (key: typeof stats[number]) => key === "monthly_saving" ? "毎月の積立" : m.defs[key].heading;
    const unanswered = stats.filter(key => !hasAnswer(m.f[key]));
    const showAge = !pending(m.f.age) && m.age !== null;
    return <>
      {extra===null && <p className="msg error" role="alert">{NETWORK_ERROR}</p>}
      <MeOverview view={view} now={props.now} careers={careers} data={extra??undefined}
        role={pending(m.f.current_job_title) ? null : currentJobTitle}
        plan={()=>props.onSummary?.(view.snapshot)} future={onFuture} signOut={signOut}
        history={<>
          <button className="me-details" aria-expanded={history} onClick={()=>expand(!history)}>経歴を詳しく ›</button>
          <div hidden={!history}><div className="mp-flow">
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
                {distinctAchievements(c.summary, c.achievements).map((line,j) => <p className="mp-words" key={j}>{line}</p>)}
              </section>)}</div>
            </section>}
          </div></div>
        </>}
        corrections={<>
          <button className="me-correct" aria-expanded={editing} onClick={()=>correct(!editing)}>
            <svg viewBox="0 0 24 24" aria-hidden><path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5c-1.2 0-2.4-.25-3.4-.7L3 20l.8-5.6A8.5 8.5 0 1 1 21 11.5z"/></svg>
            いまの私と違うところを伝える
          </button>
          {editing && <div className="mp-flow">
            <div className="stats">
              {stats.filter(key => hasAnswer(m.f[key])).map(key => {
                const field = m.f[key];
                const d = fieldDisplay(field, m.defs[key]);
                return <div key={key}>{edit(key, <>
                  <span>{heading(key)}</span>
                  <strong>{d.value || d.badge}</strong>
                  <Tag text={d.origin || d.badge} />
                </>, "stat")}</div>;
              })}
            </div>
            {!!unanswered.length && <small className="missing-stats">まだ答えていない：{unanswered.map((key,i) =>
              <span key={key}>{i > 0 && "・"}{edit(key,heading(key),"mp-link")}</span>)}</small>}
            <section className="mp-card position-card">
              <h2>{showAge && edit("age", <>今の年齢　{fieldDisplay(m.f.age,m.defs.age).value}</>, "edit-age")}
                {!showAge && "チャットで答えた現在地"}</h2>
              <div>{currentJobTitle || "いまの現在地"}</div>
              {!showAge && <InputRow view={view} field="age" />}
              {(["family","region","work_style"] as const).map(field => <InputRow key={field} view={view} field={field} />)}
            </section>
          </div>}
        </>}
      />
    </>;
  }}</MoneyPage>;
}
