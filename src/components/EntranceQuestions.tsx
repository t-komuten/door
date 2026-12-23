import { useBack } from "./PlanHistory";
import { Fragment, useLayoutEffect, useMemo, useRef, useState } from "react";
import { adjust, afterSheet, askOne, begin, choose, copy, draftText, EntranceSave, entranceView, reconsider,
  progress, prompt, skip, step, valuesDraft, type Mode, type Session } from "../lib/entrance";
import { order, questions, type EntranceKey, type Question } from "../lib/fieldDefinitions";
import { carPayments, moneyText, optionsFor, ruleFor, timings, type Definition, type Timing } from "../lib/fieldDisplay";
import { controls, enter, hasAnswer, hints, optionalHint, startDraft, textError, validateNumber, type Draft, type FieldClient } from "../lib/fieldSave";
import type { Snapshot } from "../lib/userData";
import { FieldEditSheet, FieldNotice } from "./FieldEditSheet";
import { DocumentGate, DocumentFlow } from "./DocumentFlow";
import type { Documents } from "../lib/documentService";
import { entranceTopic } from "../lib/coachPlan";
import { EntranceConsult, type Consultation } from "./EntranceConsult";
import { FieldStatus } from "./FieldStatus";

type Callback = (snapshot: Snapshot) => void;
type Props = {
  initial: Snapshot; client: FieldClient; mode: Mode;
  consultation?: Consultation; documents?: Documents; startKey?: Question; single?: boolean;
  onPlan?: Callback; onComplete?: Callback; onLeave?: Callback; onSummary?: Callback;
};

function Choices({ def, draft, pick }: { def: Definition; draft: Draft; pick: (code: string) => void }) {
  // 選択中の表示だけを区別し、保存値・自由記述には持ち込まない。
  const [area, setArea] = useState<string>();
  return <div className="fe-chips">{optionsFor(def).map(o => {
    const active = o.code === "undecided" ? draft.state === "undecided" : draft.codes.includes(o.code);
    if (def.key === "region" && o.code === "greater_tokyo") {
      return ["東京郊外（多摩など23区外）", "首都圏（神奈川・埼玉・千葉など）"].map(label =>
        <button type="button" className="fe-chip" key={label} aria-pressed={active && area === label}
          onClick={() => {
            setArea(label);
            if (!active || area === label) pick(o.code);
          }}>{label}</button>);
    }
    return <button type="button" className="fe-chip" key={o.code} data-muted={o.dashed}
      aria-pressed={active} onClick={() => pick(o.code)}>{o.label}</button>;
  })}</div>;
}

type NumberPrompt = Extract<ReturnType<typeof prompt>, { kind: "number" }>;
function Amount({ question, session, update, submit, omit }: {
  question: NumberPrompt; session: Session; update: (d: Draft) => void; submit: (d: Draft) => void; omit: () => void;
}) {
  const { slot, config, fallback } = question;
  const { draft, key } = session;
  const entry = draft.numbers[slot];
  const raw = entry.raw ?? "";
  const [direct, setDirect] = useState(!config.ranges || !!entry.method && !entry.range);
  const [blurred, setBlurred] = useState(false);
  const parsed = validateNumber(config, entry, false, true, slot === "value" ? hints.empty : optionalHint(config));
  const error = parsed.ok ? null : parsed.message;
  const clear = slot !== "value" && <button className="fe-chip" data-muted="true"
    onClick={() => submit(enter(draft, slot, null))}>{fallback}</button>;
  const button = (direction: number) => {
    const next = adjust(key!, config, raw, direction);
    return <button type="button" className="fe-step" disabled={next === null}
      aria-label={direction > 0 ? "増やす" : "減らす"} onClick={() => update(enter(draft, slot, next))}>
      {direction > 0 ? "＋" : "−"}</button>;
  };
  return <>
    {direct ? <>
      <div className="fe-stepper">
        {button(-1)}
        <input aria-label={question.heading} inputMode="numeric" autoComplete="off" placeholder="—"
          value={raw} aria-invalid={!!error && blurred} onBlur={() => setBlurred(true)}
          onChange={e => update(enter(draft, slot, e.target.value))} />
        {key === "age" && "歳"}{button(1)}
      </div>
      {blurred && error && <p role="alert">{error}</p>}
      <button className="primary" disabled={!!error} onClick={() => submit(draft)}>これで進む</button>
      {clear}
      {config.ranges && <button className="fe-link" onClick={() => setDirect(false)}>レンジに戻る</button>}
    </> : <>
      <div className="fe-chips">{config.ranges?.map(r =>
        <button className="fe-chip" key={r.label} aria-pressed={entry.range === r.label}
          onClick={() => submit(enter(draft, slot, moneyText(r.yen), r.label))}>{r.label}</button>)}
        {clear}
      </div>
      <button className="fe-link" onClick={() => setDirect(true)}>数字で入れる</button>
    </>}
    {entry.range && <p>{entry.range}　{config.unit}{raw}で置きます</p>}
    {slot === "value" && <button className="fe-link" onClick={omit}>{fallback}</button>}
  </>;
}

function Values({ def, draft, update, error }: {
  def: Definition; draft: Draft; update: (draft: Draft) => void; error?: string;
}) {
  const add = () => update(valuesDraft(draft));
  return <>
    <h3>{def.heading}</h3><p>{def.description}</p>
    {draft.items.map((item, i) => <div key={i}>「{item}」
      <button className="fe-link" onClick={() => update({ ...draft, items: draft.items.filter((_, j) => j !== i) })}>
        {def.itemActions!.remove}</button></div>)}
    <input aria-label={def.heading} autoComplete="off" placeholder="そのままの言葉で" value={draft.text}
      onChange={e => update({ ...draft, text: e.target.value })}
      onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing && draft.text && !error) add(); }} />
    <button className="fe-chip" onClick={add} disabled={!draft.text || !!error}>{def.itemActions!.add}</button>
    {error && draft.text && <p role="alert">{error}</p>}
  </>;
}

// 利用者・世代が変わるときは呼び出し側でシートと一緒に破棄する。
export function EntranceQuestions({ consultation, documents, initial, client, mode, startKey, single = false, onPlan, onComplete, onLeave, onSummary }: Props) {
  const [s, set] = useState(() => begin(initial, mode, startKey ? order.indexOf(startKey) : 0, single));
  const [gate, setGate] = useState<"ready"|"read"|"done">("ready");
  const [placed, setPlaced] = useState<string[]>([]);
  const save = useMemo(() => new EntranceSave(client), [client]);
  const [sheet, open] = useState<EntranceKey | null>(null);
  const [initialText, consult] = useState<string | null>(null);
  const [notice, notify] = useState<{ key: EntranceKey; message: string }>();
  const [adding, setAdding] = useState(false);
  const top = useRef<HTMLElement>(null);
  const { key, draft: d, partial } = s;
  const view = entranceView(s, () => open("education_abroad"));
  const { fields, defs, target, ui: controlsForStep, hasValues, editable, review, q, status, details, canFinish, editBubble, log } = view;
  const ui = { ...controlsForStep, cancel: controlsForStep.cancel && !controlsForStep.reload && !controlsForStep.compare && !sheet };
  const abroad = s.abroad ?? startDraft(fields.education_abroad);
  const finish = onComplete ?? onSummary;
  useBack("page", true, () => {
    if (ui.cancel && onSummary) save.leave(s, onSummary);
  });
  useBack("consult", initialText !== null && !sheet, () => consult(null));

  useLayoutEffect(() => {
    setAdding(false);
    top.current?.focus({ preventScroll: true });
    (key === "age" ? top.current?.parentElement : top.current)?.scrollIntoView({ block: "start" });
  }, [key, s.part, gate]);

  function update(draft: Draft) { set({ ...s, draft, phase: { kind: "dirty" } }); }
  function submit(draft: Draft, study = s.abroad) {
    const { next, save: required } = step(s, draft, study);
    if (required) void save.run(next, set);
    else set(next);
  }
  async function complete(action?: Callback, one = false) {
    const next = hasValues ? s : await save.run(s, set);
    if (next && one) set(askOne(next));
    else if (next && action) save.leave(next, action);
  }
  function bubble(k: EntranceKey) {
    return <div className="eq-reply">
      <button disabled={!editBubble} onClick={() => open(k)}>
        {k === "region" && fields.region.codes.includes("greater_tokyo") && "いまの地域: "}
        <FieldStatus field={fields[k]} definition={defs[k]} /> ✎
      </button>
      {notice?.key === k && <FieldNotice message={notice.message} />}
    </div>;
  }
  if (documents && gate !== "done" && !single && key === "work_style" && mode === "resume") {
    const proceed = () => setGate("done");
    return <div className="entrance">{gate === "ready" ?
      <DocumentGate documents={documents} skip={proceed} read={()=>setGate("read")} /> :
      <DocumentFlow documents={documents} client={client} snapshot={s.snapshot} close={items=>{
        setPlaced(items);
        set(begin(client.latest ?? s.snapshot,mode,order.indexOf("work_style")));
        proceed();
      }} />}</div>;
  }
  const consulting = initialText !== null && !sheet;
  const blocked = !!sheet || !controlsForStep.editable;
  return <>
  <div className="entrance" inert={consulting}>
    <header>
      {onLeave && <button className="fe-link" disabled={!ui.cancel} onClick={() => save.leave(s, onLeave)}>‹ これからに戻る</button>}
      <strong>チャットで答える</strong>
      {key && onSummary && <button className="fe-link" disabled={!ui.cancel} onClick={() => save.leave(s, onSummary)}>これからへ ›</button>}
      {!single && <div className="progress-row">
        <div className="progress"><div style={{ width: progress(s) / order.length * 100 + "%" }} /></div>
        <span className="progress-count">{progress(s)} / 13</span>
      </div>}
    </header>
    {!single && <div className="card"><strong>{copy.hello}</strong><p>{copy.start}</p></div>}
    {!single && log.map(k => <Fragment key={k}>
      {k === "monthly_living" && <p>{copy.divider}</p>}
      <div className="card"><strong>{questions[k].title}</strong>{k !== "region" && <p>{questions[k].description}</p>}</div>
      {hasAnswer(fields[k]) ? bubble(k) :
        <div className="eq-reply"><button disabled={!editBubble} onClick={() => open(k)}>
          {k === "age" ? "入れずに進みました" : "飛ばしました"} ✎</button></div>}
      {k === "wish_education" && hasAnswer(fields.education_abroad) && bubble("education_abroad")}
    </Fragment>)}
    <section className="card" ref={top} tabIndex={-1}>
      {!!placed.length && key === "work_style" && <div role="status">
        <p>書類で確かめて、承認済みの分を置きました。読めなかったものは、質問として残っています。</p>
        {placed.map(name=><p key={name}>{name}　書類から確かめた分です。</p>)}
      </div>}
      {!single && key === "monthly_living" && <p>{copy.divider}</p>}
      {key && q ? <>
        {!partial && <>
          {s.part !== "question" && <>
            <strong>{questions[key].title}</strong>
            <div className="eq-reply"><button disabled={!editable} onClick={() => set(reconsider(s))}>
              {details} {s.abroad && draftText(s.abroad, defs.education_abroad)} ✎</button></div>
          </>}
          <h2>{q.heading}</h2>{key !== "region" && <p>{q.description}</p>}
        </>}
        {review ? <>
          {bubble(key)}
          <button className="primary" onClick={() => submit(d)}>次へ</button>
        </> : partial ? <>
          <FieldStatus field={fields.wish_education} definition={defs.wish_education} />
          <p>{controls({ kind: "success" }, defs.wish_education, false).message}</p>
          <h3>{defs.education_abroad.heading}</h3>
          <fieldset disabled={!ui.editable}><Choices def={defs.education_abroad} draft={abroad}
            pick={code => set({ ...s, abroad: choose("education_abroad", abroad, code), phase: { kind: "dirty" } })} />
            <button className="primary" disabled={!target.change}
              onClick={() => save.run(s, set)}>{ui.retry ?? "変更を保存"}</button></fieldset>
        </> : <fieldset disabled={!editable}>
          {q.kind === "choice" && <>
            {!ruleFor(key)?.single && <p>あてはまるものをいくつでも</p>}
            <Choices key={key} def={defs[key]} draft={d} pick={code => update(choose(key, d, code))} />
            {d.codes.includes("children") && <>
              <p>子どもの数（任意）</p><div className="fe-chips">
                {defs[key].childCounts?.map(c => <button className="fe-chip" key={c.count}
                  aria-pressed={d.childCount === c.count} onClick={() =>
                    update({ ...d, childCount: d.childCount === c.count ? null : c.count })}>{c.label}</button>)}
              </div>
            </>}
            {adding || d.words ? <>
              <label>言葉で足す（任意）<textarea placeholder="そのままの言葉で" autoComplete="off"
                value={d.words} onChange={e => update({ ...d, words: e.target.value })} /></label>
              <p>書かずに進んでも大丈夫です。言葉の中の数字は、金額にはしません。</p>
              {d.words && textError(d.words) && <p role="alert">{textError(d.words)}</p>}
            </> : <button className="fe-link" onClick={() => setAdding(true)}>＋言葉で足す</button>}
            <button className="primary" disabled={!target.change} onClick={() => submit(d)}>選んだ内容で次へ</button>
            <button className="fe-link" onClick={() => set(skip(s))}>{q.fallback}</button>
          </>}
          {q.kind === "timing" && <div className="fe-chips">
            {(Object.keys(timings) as Timing[]).map(t => <button key={t} className="fe-chip"
              data-muted={t === "timing_undecided"} aria-pressed={d.timing === t}
              onClick={() => submit({ ...d, timing: t })}>{timings[t]}</button>)}
          </div>}
          {q.kind === "payment" && <>
            <div className="fe-chips">{q.codes.map(code => <button key={code} className="fe-chip"
              aria-pressed={d.carPaymentCode === code}
              onClick={() => submit({ ...d, carPaymentCode: code })}>{carPayments[code]}</button>)}</div>
            <button className="fe-link" onClick={() => submit({ ...d, carPaymentCode: null })}>{q.fallback}</button>
          </>}
          {q.kind === "abroad" && <>
            {hasAnswer(fields.education_abroad) ? <>{bubble("education_abroad")}
              <button className="primary" onClick={() => submit(d, null)}>次へ</button></> :
              <Choices def={defs.education_abroad} draft={abroad}
                pick={code => submit(d, choose("education_abroad", abroad, code))} />}
            <button className="fe-link" onClick={() => submit(d, null)}>{q.fallback}</button>
          </>}
          {q.kind === "number" && <Amount key={key + q.slot} question={q} session={s} update={update}
            submit={submit} omit={() => set(skip(s))} />}
        </fieldset>}
      </> : single ? <>
        {s.reflected && <h2>{copy.reflected}</h2>}
        {finish && <button className="primary" disabled={!ui.cancel}
          onClick={() => save.leave(s, finish)}>これからを見る</button>}
      </> : <>
        <h2>{s.reflected ? copy.reflected : copy.thanks}</h2>
        <p>{!onPlan ? status.completion : status.missing.length ?
          "答えたところまでで、計画の仮案が出せます。飛ばしたものは、あとから1つずつで大丈夫です。" :
          "全部答えましたね。答えたことから、計画の仮案を置いてみましょう。"}</p>
        {hasValues ? bubble("values") : <fieldset disabled={!editable}>
          <Values def={defs.values} draft={d} update={update} error={target.error} />
          {!finish && !onPlan && target.change && <button className="primary" onClick={() => complete()}>変更を保存</button>}
        </fieldset>}
        {onPlan && <button className="primary" disabled={!editable || !canFinish || !!sheet}
          onClick={() => complete(onPlan)}>計画の仮案を見る</button>}
        {finish && <button className={onPlan ? "fe-link" : "primary"} disabled={!editable || !canFinish || !!sheet} onClick={() => complete(finish)}>これからを見る</button>}
        {status.one && <button className="fe-link" disabled={!editable || !canFinish}
          onClick={() => complete(undefined, true)}>{copy.one[0]}</button>}
      </>}
      <div role="status">{ui.message}</div>
      {ui.reload && <button className="primary" onClick={() => save.run(s, set, "reload")}>{ui.reload}</button>}
      {ui.retry && !partial && <button className="primary" onClick={() => save.run(s, set)}>{ui.retry}</button>}
      {ui.compare && <>
        <FieldStatus field={target.field} definition={target.def} sheet />
        <h3>直した内容</h3><p>{details}</p>
        {target.error && <p role="alert">{target.error}</p>}
        <button className="fe-link" onClick={() => save.run(s, set, "keep")}>保存されている方にする</button>
        <button className="primary" disabled={!target.change} onClick={() => save.run(s, set)}>直した内容で保存</button>
      </>}
      {consultation?.send && key && <div className="consult-chips">
        <p>聞いてみる</p>
        <div className="fe-chips">{[questions[key].help, "なぜ聞くの？"].map(line =>
          <button key={line} className="fe-chip" disabled={blocked} onClick={() => consult(line)}>{line}</button>)}</div>
      </div>}
    </section>
    {consultation?.send && !single && <div className="consult-bar">
      <button className="fe-chip" disabled={blocked} onClick={() => consult("")}>分からないことを、D.O.O.R.に質問する</button>
    </div>}
    {sheet && <FieldEditSheet definition={defs[sheet]} snapshot={s.snapshot} client={client} onClose={message => {
      open(null);
      if (client.latest && client.latest !== s.snapshot) set(afterSheet(s, client.latest, sheet));
      if (message) notify({ key: sheet, message });
    }} />}
  </div>
  {consulting && consultation && <EntranceConsult initial={initialText} topic={entranceTopic(s, view)}
    client={consultation} close={() => consult(null)} />}
  </>;
}
