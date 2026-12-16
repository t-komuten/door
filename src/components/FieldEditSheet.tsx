import { useEffect, useRef, useState, useId } from "react";
import { FieldStatus } from "./FieldStatus";
import {
  amountDefinition,
  labels,
  money,
  ruleFor,
  timingLabels,
  type Definition,
  type Slot,
} from "../lib/fieldDisplay";
import {
  canClose,
  controls,
  definitionValid,
  discard,
  draftOf,
  inputError,
  numberEdit,
  parseSlot,
  removable,
  sheetState,
  slots,
  toggle,
  type Draft,
  type FieldSaver,
  type Phase,
} from "../lib/fieldSave";

// 呼び出し元は close の通知を操作した行の近くで role=status として2400ms表示する。
type Props = {
  definition: Definition;
  saver: FieldSaver;
  close: (notice?: string) => void;
  impact?: (draft: Draft) => `保存すると、${string}` | null;
};
// 開くごとにマウント。4Fで実機の戻るを確認し、履歴を使う場合も同じ未保存ガードを通す。
export function FieldEditSheet({ definition: d, saver, close, impact }: Props) {
  const [original] = useState(() => saver.snapshot.read.fields[d.key]);
  const [draft, set] = useState(() => draftOf(original));
  const [phase, status] = useState<Phase>({ kind: "clean" });
  const [warned, warn] = useState(false);
  const [expanded, expand] = useState(!!draft.words);
  const [blurred, blur] = useState<Slot[]>([]);
  const [attempt, submit] = useState(false);
  const undo = useRef(draft);
  const dialog = useRef<HTMLDialogElement>(null),
    id = useId();
  const live = useRef(false);
  useEffect(() => {
    const el = dialog.current!,
      last = document.activeElement,
      overflow = document.body.style.overflow;
    live.current = true;
    el.showModal();
    document.body.style.overflow = "hidden";
    const size = () => el.style.setProperty("--view", window.visualViewport?.height + "px");
    size();
    window.visualViewport?.addEventListener("resize", size);
    return () => {
      live.current = false;
      window.visualViewport?.removeEventListener("resize", size);
      el.close();
      document.body.style.overflow = overflow;
      if (last instanceof HTMLElement) last.focus({ preventScroll: true });
    };
  }, []);
  if (!definitionValid(d)) throw new Error("項目の定義を確認してください。");
  const state = sheetState(d, original, draft),
    ui = controls(phase, d.title, state.dirty);
  const active = slots(d, draft),
    rule = ruleFor(d.key),
    amount = amountDefinition(d, draft.codes);
  const removing = draft.state === "unset";
  function patch(p: Partial<Draft>) {
    const next = { ...draft, ...p };
    set(next);
    warn(false);
    submit(false);
    status({ kind: sheetState(d, original, next).dirty ? "dirty" : "clean" });
  }
  function cancel(explicit = false) {
    if (!ui.cancel) return;
    if (canClose(state.dirty || phase.kind !== "clean", warned, explicit)) close();
    else warn(true);
  }
  async function save() {
    submit(true);
    if (!ui.reload && !state.change) return;
    status({ kind: ui.reload ? "loading" : "saving" });
    const result = await (ui.reload
      ? saver.refresh(d.key)
      : saver.save(d.key, state.change!, (p) => live.current && status(p)));
    if (!live.current || result.kind === "stale") return;
    if (result.kind === "saved" || result.kind === "same") close(controls(result, d.title, false).message);
    else status(result);
  }
  function chip(label: string, on: boolean, click: () => void, dashed = false) {
    return (
      <button type="button" key={label} className={dashed ? "dashed" : ""} aria-pressed={on} onClick={click}>
        {label}
      </button>
    );
  }
  function numeric(s: Slot) {
    const title =
      s === "main"
        ? amount.heading
        : (d.monthly?.[s] ?? { current: "今の家の月額", until: "買うまでの家賃", rent: "家賃" }[s]);
    const { value, error } = parseSlot(d, draft, s, draftOf(original).raw[s] !== null);
    const edit = (raw: string | null, range?: number) => {
      blur(blurred.filter((i) => i !== s));
      patch(numberEdit(draft, s, raw, range));
    };
    const step = d.key === "age" ? 1 : s === "main" ? d.step : undefined;
    const adjust = (sign: number) =>
      edit(String(Number(((value ?? 0) * (d.spec?.kind === "percent" ? 100 : 1) + sign * step!).toFixed(2))));
    return (
      <div key={s}>
        <strong>
          {title} {s === "main" && amount.unit}
        </strong>
        {s === "main" && (
          <>
            <p>{amount.boundary}</p>
            {amount.ranges?.map((r) =>
              chip(r.label + "　" + money(r.yen), draft.range === r.yen, () => edit(money(r.yen), r.yen)),
            )}
          </>
        )}
        {d.kind === "wish" &&
          chip(s === "main" ? "予算はあとで" : title + "を外す", draft.raw[s] === null, () => edit(null), true)}
        {d.kind === "wish" && <p>数字でも入れられます</p>}
        <div className="field-step">
          {step && (
            <button aria-label="減らす" disabled={value === null} onClick={() => adjust(-1)}>
              −
            </button>
          )}
          <input
            aria-label={title}
            inputMode="numeric"
            value={draft.raw[s] ?? ""}
            onChange={(e) => edit(e.target.value)}
            onBlur={() => blur([...blurred, s])}
          />
          {step && (
            <button aria-label="増やす" disabled={value === null} onClick={() => adjust(1)}>
              ＋
            </button>
          )}
        </div>
        <div role="alert">{inputError(error, blurred.includes(s), attempt)}</div>
        {d.kind === "number" && !draft.raw[s] && d.remove && removable(original) && (
          <small>空にして外したいときは、下のリンクから外せます。</small>
        )}
      </div>
    );
  }
  const compare = phase.kind === "compare";
  const related = d.related;
  const relatedText = related && related.title + "は別の行で直せます（いま：" + related.current + "）。";

  return (
    <dialog
      ref={dialog}
      aria-modal="true"
      aria-labelledby={id}
      className="field-sheet"
      onCancel={(e) => {
        e.preventDefault();
        cancel();
      }}
      onClick={(e) => {
        if (e.target === dialog.current) cancel();
      }}
    >
      <section>
        <div className="field-handle" />
        <h2 id={id}>{d.title}</h2>
        <p>{d.description}</p>
        <FieldStatus definition={d} field={compare ? saver.snapshot.read.fields[d.key] : original} sheet />
        <fieldset disabled={!ui.edit}>
          {!removing && (
            <>
              {d.kind === "wish" && <p>金額がなくても、希望はそのまま残ります。</p>}
              {d.kind === "number" && <p>直すと、まとめの表示も変わります。</p>}
              {rule && !rule.single && <p>あてはまるものをいくつでも</p>}
              {d.options?.map((o) =>
                chip(
                  o.label,
                  draft.codes.includes(o.code),
                  () => patch(toggle(d, draft, o.code)),
                  o.dashed || rule?.exclusive.includes(o.code),
                ),
              )}
              {(["unknown", "undecided"] as const).map(
                (k) =>
                  d[k] &&
                  chip(
                    labels[k],
                    draft.state === k,
                    () => patch({ state: draft.state === k ? "confirmed" : k, codes: [] }),
                    true,
                  ),
              )}
              {draft.state === "confirmed" && (
                <>
                  {draft.codes.includes("children") &&
                    ([1, 2, 3] as const).map((n) =>
                      chip(n + "人", draft.child === n, () => patch({ child: draft.child === n ? null : n })),
                    )}
                  {active.map(numeric)}
                  {original.marks.includes("living_housing_unconfirmed") && (
                    <div>
                      {chip("住まいの費用を含まない", draft.living === "out", () => patch({ living: "out" }))}
                      {chip("含んでいる", draft.living === "in", () => patch({ living: "in" }))}
                    </div>
                  )}
                  {d.kind === "wish" && active.includes("main") && (
                    <div>
                      <strong>いつごろ？</strong>
                      <p>
                        時期によって、必要な年収も変わります。早い時期ほど、それまでに費用を用意する前提で計算します。決めていなければ、選ばなくて大丈夫です。
                      </p>
                      {(Object.keys(timingLabels) as (keyof typeof timingLabels)[]).map((t) =>
                        chip(
                          timingLabels[t],
                          draft.timing === t,
                          () => patch({ timing: draft.timing === t ? null : t }),
                          t === "timing_undecided",
                        ),
                      )}
                      {draft.timing && (
                        <button className="quiet" onClick={() => patch({ timing: null })}>
                          時期を外す
                        </button>
                      )}
                    </div>
                  )}
                  {d.kind === "next_step" && (
                    <input
                      type="month"
                      aria-label={d.title}
                      value={draft.month}
                      onChange={(e) => patch({ month: e.target.value })}
                    />
                  )}
                  {(d.kind === "text" || d.kind === "next_step") && (
                    <textarea
                      aria-label={d.title}
                      autoComplete="off"
                      value={draft.text}
                      onChange={(e) => patch({ text: e.target.value })}
                    />
                  )}
                  {d.kind === "values" &&
                    Array.from(
                      { length: Math.max(draft.items.length, Math.min(10, draft.items.length + 1)) },
                      (_, i) => (
                        <input
                          key={i}
                          aria-label={d.title + (i + 1)}
                          autoComplete="off"
                          value={draft.items[i] ?? ""}
                          onChange={(e) => {
                            const items = [...draft.items];
                            items[i] = e.target.value;
                            patch({ items: items.filter(Boolean) });
                          }}
                        />
                      ),
                    )}
                </>
              )}
              {d.words &&
                (expanded ? (
                  <label>
                    言葉で足す（任意）
                    <textarea
                      aria-label="言葉で足す（任意）"
                      autoFocus
                      autoComplete="off"
                      placeholder="そのままの言葉で"
                      value={draft.words}
                      onChange={(e) => patch({ words: e.target.value })}
                    />
                    書かなくても大丈夫です。言葉に書いた数字は、金額には入りません。
                  </label>
                ) : (
                  <button className="quiet" onClick={() => expand(true)}>
                    ＋言葉で足す
                  </button>
                ))}
            </>
          )}
          {related &&
            (related.open ? (
              <button
                className="quiet"
                onClick={() => {
                  if (state.dirty || phase.kind !== "clean") warn(true);
                  else {
                    close();
                    related.open?.();
                  }
                }}
              >
                {relatedText}
              </button>
            ) : (
              <p>{relatedText}</p>
            ))}
          {impact && (
            <div className="field-impact">
              {impact(draft) ??
                (!saver.snapshot.read.fields.age.value
                  ? "年齢がない間は、必要な年収の変わり方は出ません。"
                  : d.kind === "number"
                    ? "数字を入れると、計画のどこが変わるかをここで確認できます。"
                    : "選ぶと、計画のどこが変わるかをここで確認できます。")}
            </div>
          )}
          {state.notes.map((note) => (
            <p key={note}>{note}</p>
          ))}
          {d.remove && removable(original) && (
            <button
              className="quiet"
              onClick={() => {
                if (removing) patch(undo.current);
                else {
                  undo.current = draft;
                  patch({ state: "unset", codes: [] });
                }
              }}
            >
              {removing ? "外すのをやめる" : d.key === "age" ? "年齢を入れないでおく" : "この答えを外す"}
            </button>
          )}
        </fieldset>
        <footer>
          <div role="status">
            {ui.message}
            {warned && discard}
          </div>
          <div className="field-actions">
            <button disabled={!ui.cancel} onClick={() => cancel(true)}>
              キャンセル
            </button>
            {compare && <button onClick={() => close()}>保存されている方にする</button>}
            <button
              className={state.check || compare ? "" : "primary"}
              disabled={!ui.reload && ((!ui.edit && !compare) || !state.canSubmit)}
              onClick={save}
            >
              {ui.action ?? state.button}
            </button>
          </div>
        </footer>
      </section>
    </dialog>
  );
}
