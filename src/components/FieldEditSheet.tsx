import { useGoalChoice } from "./GoalChoice";
import type { Goal } from "../lib/goals";
import { useBack } from "./PlanHistory";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { readPlan } from "../lib/readAdapter";
import type { Snapshot } from "../lib/userData";
import {
  estimateText, carPaymentQuestion, carPayments, provisionalPlaceholder, sheetAmountExample, amountHelp, timingHelp, labels, inputText, moneyText, optionsFor, ruleFor, savedAmounts, timings, type Definition,
  type AmountDefinition, type Field, type Slot, type Timing,
} from "../lib/fieldDisplay";
import {
  answer, closeAction, controls, enter, hasAnswer, hints, impactText, inspectDraft, numberError,
  expectedSnapshot, numberFields, numberRules, startDraft, toggleCode, validDefinition, validateNumber,
  type Draft, type FieldClient, type Impact, type Phase,
} from "../lib/fieldSave";
import { FieldStatus } from "./FieldStatus";

type Props = {
  definition: Definition; snapshot: Snapshot; client: FieldClient; impact?: Impact;
  stepOptions?:{goals:Goal[];parent?:string|null;routed:boolean};
  onClose: (notice?: string) => void;
  onTalk?: () => void;
};

function Chip({ selected, muted, click, children }: {
  selected: boolean; muted?: boolean; click: () => void; children: ReactNode;
}) {
  return <button type="button" className="fe-chip" data-muted={muted} aria-pressed={selected}
    onClick={click}>{children}</button>;
}

function NumberEditor({ f, def, d, update, slot, config, attempted }: {
  f: Field; def: Definition; d: Draft; update: (next: Draft) => void; slot: Slot; config: AmountDefinition; attempted: boolean;
}) {
  const [blurred, setBlurred] = useState(false);
  const entry = d.numbers[slot];
  const { required, empty } = numberRules(f, def, slot, config);
  const result = validateNumber(config, entry, savedAmounts(f)[slot] != null, required, empty);
  const help = amountHelp(config, d.timing);
  const example = sheetAmountExample(f.key, config);
  const value = result.ok ? result.value : null;
  const error = numberError(result.ok ? null : result.message, blurred, attempted, entry);
  const change = (raw: string | null, range?: string) => {
    setBlurred(false);
    update(enter(d, slot, raw, range));
  };
  const step = (direction: -1 | 1) => config.step && <button type="button" className="fe-step"
    disabled={value === null || (config.spec === "age" && (value + direction * config.step! < 18 || value + direction * config.step! > 85))} aria-label={direction === 1 ? "増やす" : "減らす"}
    onClick={() => change(inputText(f.key, value! + direction * config.step!))}>{direction === 1 ? "＋" : "−"}</button>;
  const chips = <div className="fe-chips">
    {config.ranges?.map(r => <Chip key={r.label} selected={entry.range === r.label}
      click={() => change(moneyText(r.yen), r.label)}>{r.label}</Chip>)}
    {!required && <Chip muted selected={entry.raw === null}
      click={() => change(null)}>{config.clear ?? "予算はあとで"}</Chip>}
  </div>;
  return <div className="fe-number">
    <div className="fe-label">{config.heading}</div>
    {help && <p>{help}</p>}
    {example && <p>例：3000000／500万円／1.2億円</p>}
    {!config.ranges && chips}
    <div className="fe-stepper">
      {step(-1)}
      <input aria-label={config.heading} inputMode={config.spec !== "age" && config.spec.kind === "percent" ? "decimal" : "numeric"}
        placeholder={example ?? provisionalPlaceholder(f, config)} autoComplete="off" value={entry.raw ?? ""}
        aria-invalid={!!error} onBlur={() => setBlurred(true)} onChange={e => change(e.target.value)} />
      {step(1)}
    </div>
    {example && entry.method === "direct" && value !== null && <p role="status">{moneyText(value)}</p>}
    {error && <p role="alert">{error}</p>}
    {config.ranges && <div className="fe-label">おおよその場合は、下から選んでください</div>}
    {config.ranges && chips}
    {entry.range && value !== null && <p>およそ{config.unit}{moneyText(value)}</p>}
  </div>;
}

// 同時に1項目。利用者・世代が替わるときはシートも破棄する。
export function FieldEditSheet(props: Props) {
  if (!validDefinition(props.definition)) throw Error(hints.reselect);
  return <Editor key={props.definition.key} {...props} />;
}

function Editor({ definition: def, snapshot, client, impact, onClose, onTalk, stepOptions }: Props) {
  const [opened] = useState(() => snapshot);
  // 旧自動値は初期入力にも無操作の確定にも使わない。版の照合には元のsnapshotを渡す。
  const [f] = useState(() => {
    const field = readPlan(opened).fields[def.key];
    return "manual" in field && field.manual !== true ? { ...field, displayable: false } : field;
  });
  const [initial] = useState(() => startDraft(f, def));
  const [d, setDraft] = useState(initial);
  const parent=useGoalChoice(d.month,stepOptions?.goals,stepOptions?.parent);
  const needsGoal=def.key==="next_step" && d.state==="confirmed" && !parent.ready;
  const [phase, setPhase] = useState<Phase>({ kind: "clean" });
  const [warned, setWarned] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [textBlurred, setTextBlurred] = useState(false);
  const [adding, setAdding] = useState(!!d.words);
  const [undo, setUndo] = useState<Draft | null>(null);
  const title = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const busy = useRef(false);
  const expected = useRef(opened);
  const model = inspectDraft(f, def, d, initial);
  const numbers = numberFields(def, d);
  const emptyError = numbers.some(({ slot, config }) => config && !d.numbers[slot].raw?.trim() &&
    model.error === numberRules(f, def, slot, config).empty);
  const ui = controls(phase, def, model.dirty);
  const removing = !!undo;
  const related = def.related;
  const preview = impactText(def, d, impact, model.change, expected.current);
  const choices = ruleFor(f.key);
  const editors = numbers.map(({ slot, config }) => config &&
    <NumberEditor key={slot} {...{ f, def, d, update, slot, config, attempted }} />);
  const timing = timingHelp(f.key, d.codes, d.words);
  const fallbackChips = def.unknown && <Chip muted selected={d.state === "unknown"}
    click={() => update(answer(d, "unknown"))}>{labels.unknown}</Chip>;
  const current = readPlan(expected.current).fields[def.key];

  useLayoutEffect(() => {
    const el = dialog.current!;
    const opener = document.activeElement;
    const root = document.documentElement;
    const old = root.style.overflow;
    root.style.overflow = "hidden";
    el.showModal();
    el.querySelector("h2")?.focus({ preventScroll: true });
    const viewport = window.visualViewport;
    function resize() {
      if (!viewport) return;
      el.style.height = viewport.height + "px";
      el.style.top = viewport.offsetTop + "px";
    }
    resize();
    viewport?.addEventListener("resize", resize);
    viewport?.addEventListener("scroll", resize);
    return () => {
      viewport?.removeEventListener("resize", resize);
      viewport?.removeEventListener("scroll", resize);
      el.close();
      root.style.overflow = old;
      if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
    };
  }, []);

  function update(next: Draft) {
    setDraft(next);
    setWarned(false);
    setAttempted(false);
    setTextBlurred(false);
    setPhase({ kind: inspectDraft(f, def, next, initial).dirty ? "dirty" : "clean" });
  }
  function close(via: "cancel" | "background" | "related") {
    if (!ui.cancel || ui.reload || busy.current) return;
    if (closeAction(model.dirty, warned, via) === "warn") return setWarned(true);
    client.abandon(def.key);
    onClose();
    if (via === "related") related?.open?.();
  }
  useBack("sheet", true, () => close("cancel"));
  async function run(reload = false) {
    if (busy.current) return;
    setAttempted(true);
    if (!reload && (!model.change || needsGoal)) return;
    busy.current = true;
    setWarned(false);
    const loading = (reason: "conflict" | "uncertain" | "saved") => setPhase({ kind: "loading", reason });
    if (reload) setPhase({ kind: "loading", reason: phase.kind === "loadFailed" ? phase.reason :
      phase.kind === "conflict" ? "conflict" : "uncertain" });
    else setPhase({ kind: "saving" });
    const next = reload ? await client.reload() : await client.save(expected.current, def.key, model.change!, loading,
      stepOptions?{p_goal_id:parent.parent,p_routed:stepOptions.routed,p_restart:false}:undefined);
    busy.current = false;
    if (!dialog.current || next.kind === "stale") return;
    expected.current = expectedSnapshot(expected.current, next, client.latest);
    // 4D/4Fではガードによる初期化後にもログイン切れの知らせを残す。
    const result = controls(next, def, model.dirty);
    if (result.close) onClose(result.message);
    else setPhase(next);
  }
  return <dialog ref={dialog} className="fe-dialog" aria-labelledby={title} aria-modal="true"
    onCancel={e => { e.preventDefault(); close("background"); }}
    onClick={e => { if (e.target === dialog.current) close("background"); }}>
    <section className="fe-sheet">
      <div className="fe-body">
        <div className="fe-handle" />
        <h2 id={title} tabIndex={-1}>{def.heading}</h2>
        <p>{def.description}</p>
        {(!("manual" in current) || current.manual === true) &&
          <FieldStatus field={current} definition={def} sheet />}
        {ui.compare && <h3>直した内容</h3>}
        <fieldset disabled={!ui.editable} onBlur={e => {
          if (e.target instanceof HTMLTextAreaElement || (e.target instanceof HTMLInputElement && e.target.type === "month"))
            setTextBlurred(true);
        }}>
          {!removing && <>
            {def.kind === "wish" && <p>金額がなくても、希望はそのまま残ります。</p>}
            {def.kind === "number" && (def.calculated || def.key === "target_assets") && <p>直すと、計画の表示も変わります。</p>}
            {choices && !choices.single && <p>あてはまるものをいくつでも</p>}
            <div className="fe-chips">
              {optionsFor(def).map(o => o.code === "undecided" ?
                <Chip key={o.code} muted selected={d.state === "undecided"}
                  click={() => update(answer(d, "undecided"))}>{o.label}</Chip> :
                <Chip key={o.code} selected={d.codes.includes(o.code)}
                  muted={o.dashed || (choices?.exclusive as readonly string[] | undefined)?.includes(o.code)}
                  click={() => update(toggleCode(f.key, d, o.code))}>{o.label}</Chip>)}
              {choices && fallbackChips}
            </div>
            {d.codes.includes("children") && <>
              <div className="fe-label">子どもの人数</div>
              <div className="fe-chips">
                {def.childCounts?.map(c => <Chip key={c.count} selected={d.childCount === c.count}
                  click={() => update({ ...d, childCount: d.childCount === c.count ? null : c.count })}>{c.label}</Chip>)}
              </div>
            </>}
            {(d.state === "confirmed" || !choices) && <>
              {f.key !== "wish_car" && editors}
              {f.marks.includes("living_housing_unconfirmed") && <div className="fe-chips">
                <Chip selected={d.living === "excludes"} click={() => update({ ...d, living: "excludes" })}>住まいの費用を含まない</Chip>
                <Chip selected={d.living === "includes"} click={() => update({ ...d, living: "includes" })}>含んでいる</Chip>
              </div>}
              {timing && <>
                <div className="fe-label">{def.timingHeading ?? "いつごろ？"}</div>
                <p>{timing}</p>
                <div className="fe-chips">
                  {(Object.keys(timings) as Timing[]).map(t => <Chip key={t} muted={t === "timing_undecided"}
                    selected={d.timing === t} click={() => update({ ...d, state: "confirmed", timing: d.timing === t ? null : t })}>
                    {timings[t]}</Chip>)}
                </div>
                {d.timing && <button className="fe-link" onClick={() => update({ ...d, timing: null })}>時期を外す</button>}
              </>}
              {f.key === "wish_car" && timing && <>
                {editors}
                <div className="fe-label">{carPaymentQuestion.heading}</div>
                <p>{carPaymentQuestion.description(d.codes, d.timing)}</p>
                <div className="fe-chips">{carPaymentQuestion.codes.map(code =>
                  <Chip key={code} selected={d.carPaymentCode === code}
                    click={() => update({ ...d, carPaymentCode: d.carPaymentCode === code ? null : code })}>
                    {carPayments[code]}</Chip>)}</div>
              </>}
              {def.kind === "next_step" && <input type="month" aria-label={def.monthLabel} value={d.month}
                onChange={e => update({ ...d, state: "confirmed", month: e.target.value })} />}
              {(def.kind === "text" || def.kind === "next_step") &&
                <textarea aria-label={def.heading} autoComplete="off" value={d.text}
                  onChange={e => update({ ...d, state: "confirmed", text: e.target.value })} />}
              {def.kind==="next_step" && parent.controls}
              {def.kind === "values" && <>
                {d.items.map((item, i) => <div key={i}>
                  <textarea aria-label={def.heading + " " + (i + 1)} autoComplete="off" value={item}
                    onChange={e => update({ ...d, state: "confirmed", items: d.items.map((v, j) => i === j ? e.target.value : v) })} />
                  {d.items.length > 1 && <button className="fe-link" onClick={() =>
                    update({ ...d, state: "confirmed", items: d.items.filter((_, j) => j !== i) })}>{def.itemActions!.remove}</button>}
                </div>)}
                {d.items.length < 10 && <button className="fe-link" onClick={() =>
                  update({ ...d, state: "confirmed", items: [...d.items, ""] })}>{def.itemActions!.add}</button>}
              </>}
            </>}
            {def.words && (adding ? <>
              <label>言葉で足す（任意）
                <textarea aria-label="言葉で足す（任意）" placeholder="そのままの言葉で" autoComplete="off"
                  autoFocus={!initial.words} value={d.words}
                  onChange={e => update({ ...d, words: e.target.value })} />
              </label>
              <p>書かなくても大丈夫です。言葉に書いた数字は、金額には入りません。</p>
            </> : <button className="fe-link" onClick={() => setAdding(true)}>＋言葉で足す</button>)}
            {!choices && fallbackChips && <div className="fe-chips">{fallbackChips}</div>}
            {related && <p>{related.open ? <button className="fe-link" onClick={() => close("related")}>
              {related.heading}</button> : related.heading}は別の行で直せます（いま：{related.current}）。</p>}
            {def.remove && hasAnswer(f) && <button className="fe-link" onClick={() => {
              setUndo(d); update({ ...d, codes: [], state: "unset" });
            }}>{f.key === "age" ? "年齢を入れないでおく" : "この答えを外す"}</button>}
          </>}
          {preview && <div className="fe-impact">{estimateText(preview)}</div>}
          {model.warning.map(line => <p key={line}>{line}</p>)}
          {undo && <button className="fe-link" onClick={() => { update(undo); setUndo(null); }}>外すのをやめる</button>}
          {model.error && !emptyError && (model.error === hints.living ? d.living === "includes" :
            model.repairCodes || f.marks.includes("needs_confirmation") || textBlurred || attempted) &&
            <p role="alert">{model.error}</p>}
        </fieldset>
        {onTalk && phase.kind === "clean" && !model.dirty &&
          <button type="button" className="coach-link" onClick={onTalk}>この項目について話す</button>}
      </div>
      <div className="fe-footer">
        <div role="status">{ui.message}{warned && <div>{hints.discard}</div>}</div>
        {ui.compare && <div className="fe-actions">
          <button onClick={() => onClose()}>保存されている方にする</button>
          <button disabled={needsGoal} onClick={() => run()}>直した内容で保存</button>
        </div>}
        <div className="fe-actions">
          <button disabled={!ui.cancel || !!ui.reload} onClick={() => close("cancel")}>キャンセル</button>
          {ui.reload ? <button onClick={() => run(true)}>{ui.reload}</button> :
            !ui.compare && <button className={model.confirm ? "" : "fe-save"} disabled={!ui.editable || !model.change || needsGoal}
              onClick={() => run()}>{ui.retry ?? model.label}</button>}
        </div>
      </div>
    </section>
  </dialog>;
}

// 4D以降は onClose の通知を触った行の近くに置く。再通知時は key を替える。
export function FieldNotice({ message }: { message: string }) {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(false), 2400);
    return () => window.clearTimeout(timer);
  }, []);
  return visible ? <div role="status">{message}</div> : null;
}
