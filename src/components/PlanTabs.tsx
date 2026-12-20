import { useState } from "react";
import { outputFacts } from "../lib/exportDocs";
import { loadedOutput } from "../lib/userData";
import type { ExportSave } from "../lib/exportSave";
import ExportDocs from "./ExportDocs";
import { futureYears, type StoryKey } from "../lib/fieldDefinitions";
import { fieldDisplay, labels } from "../lib/fieldDisplay";
import { hasAnswer } from "../lib/fieldSave";
import { pending } from "../lib/moneyAmounts";
import { savedConversation } from "../lib/coachPlan";
import { wishKeys } from "../lib/moneySummary";
import { readPlan } from "../lib/readAdapter";
import type { Career } from "../lib/types";
import { DocumentEntry } from "./DocumentFlow";
import { IncomeCard, InputRow, MoneyPage, NextStep, Tag, type MoneyProps, type MoneyView } from "./PlanSummary";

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
  const funding = !!m.income?.funding;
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
    <div className="stage-key"><span>自分で決めた</span><span>まだ決めていない</span></div>
    <div className="timeline">
      <section>{time(0)}<h2>{currentJobTitle || "いまの現在地"}</h2>
        <p>ここが道のはじまりです。</p>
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
        return <section key={year} data-year={year} data-set={!!saved.length}>
          {time(year)}<h2>{stages[year]}</h2>
          {year === 1 && <p>途中の数字は、置きたくなったときで大丈夫です。</p>}
          {saved.length > 0 && <div className="stage-rows">{saved.map(key =>
            <InputRow view={view} field={key} key={key} />)}</div>}
          {empty.length > 0 && <div className="stage-actions" role="group" aria-label={age === null ? year + "年後" : (age + year) + "歳の年"}>
            {empty.map(key => <span key={key}>
              {view.edit(key, key.endsWith("_income") ? "年収を置く" : "資産を置く", "stage-add")}
            </span>)}
          </div>}
        </section>;
      })}
      <section data-set={!!tenYears.primary || (!funding && f.target_income.value !== null) || f.target_assets.value !== null}>
        {time(10)}<h2>10年後の暮らし</h2>
        {tenYears.primary && <Words view={view} field={tenYears.primary} />}
        <div className="stage-rows">
          {!funding && <InputRow view={view} field="target_income" />}
          <InputRow view={view} field="target_assets" label="10年後の資産目標" />
        </div>
      </section>
    </div>
    {remaining.some(key => f[key].text) && <section className="mp-card"><h2>あなたの言葉</h2>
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
    <p>チャットで答えたことが、そのままここに並びます。触るとその1つだけ直せます。決めていないものは、計算に入れていません。</p>
    {names.length > 0 && <p>金額を置いていない希望（{names.join("・")}）は、希望として残しています。</p>}
  </>;
}

export function Future(props: MoneyProps) {
  return <MoneyPage props={props} hideTapNote>{view => <>
    <div className="tab-heading"><h1>これから</h1>
      <p>いまから10年後までの道です。途中の点は、未来の時点。気になる数字だけ、触って直せます。</p></div>
    <IncomeCard view={view} future />
    <Timeline view={view} />
    <section className="mp-card"><h2>これからの暮らし</h2>
      <InputRow view={view} field="monthly_living" label="続けたい暮らし" />
      {wishKeys.map(key => <div key={key}>
        <InputRow view={view} field={key} label={livingLabels[key]} />
        {view.m.f[key].legacyNote && <p className="mp-words">「{view.m.f[key].legacyNote}」</p>}
      </div>)}
      <LivingNote view={view} />
    </section>
  </>}</MoneyPage>;
}

export function Me({ careers, saveText, ...props }: MoneyProps & { careers: Career[]; saveText?: ExportSave }) {
  const [output, showOutput] = useState(false);
  return <MoneyPage props={output ? {...props, tabs:undefined} : props} hideTapNote>{view => {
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
    const facts = (["age", "family", "region"] as const).flatMap(key => {
      const f = m.f[key];
      return !pending(f) && hasAnswer(f) ? fieldDisplay(f, m.defs[key]).value || [] : [];
    });
    return <>
      <div className="tab-heading"><h1>いまの私</h1><p>道のはじまり、いまの現在地です。</p></div>
      <section className="mp-next position-card">
        <h2>{facts.join(" ・ ") || "チャットで答えた現在地"}</h2>
        <div className="mp-lead">{currentJobTitle || "いまの現在地"}</div>
        <p>今のことが、ここに集まります。直したくなったら、触った1つだけ直せます。</p>
      </section>
      {view.documents && view.openDocuments && <DocumentEntry open={view.openDocuments} />}
      {saveText && view.documents && <section className="mp-card">
        <h2>今の材料</h2>
        <button className="mp-row" onClick={() => showOutput(true)}>
          実績の1枚・職務経歴書<span aria-hidden>›</span>
        </button>
      </section>}
      <div className="stats">
        {(["current_income","current_assets","monthly_saving"] as const).map(key => {
          const field = m.f[key];
          const d = fieldDisplay(field, m.defs[key]);
          return <div key={key}>{edit(key, <>
            <span>{key === "monthly_saving" ? "今の月の積立" : m.defs[key].heading}</span>
            <strong>{d.value || (hasAnswer(field) ? d.badge : "まだ")}</strong>
            <Tag text={hasAnswer(field) ? d.origin || d.badge : labels.pending} />
          </>, "stat")}</div>;
        })}
      </div>
      <section className="mp-card"><h2>今のこと</h2>
        {(["age","family","region","work_style"] as const).map(field =>
          <InputRow key={field} view={view} field={field} />)}
      </section>
      <Values view={view} />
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
  return <MoneyPage props={props} hideTapNote>{view => {
    const { sentence, changes } = savedConversation(view.m);
    return <>
      <div className="tab-heading"><h1>やること</h1><p>道の先ではなく、足元の一歩から。</p></div>
      <NextStep view={view} />
      {(sentence || changes.length > 0) && <section className="mp-card">
        <h2>話して残したこと</h2>
        {sentence && <p className="mp-words">「{sentence}」</p>}
        {changes.length > 0 && <ul>{changes.map(line => <li key={line}>{line}</li>)}</ul>}
        <small>ここに残るのは、承認した変更と、あなたが選んだ一文だけです。会話の本文は、D.O.O.R.には残していません。</small>
      </section>}
      <Values view={view} />
    </>;
  }}</MoneyPage>;
}
