import {
  amountDefinition,
  buying,
  negative,
  review,
  ruleFor,
  selected,
  validCodes,
  money,
  type Field,
  type Key,
  type Definition,
  type Slot,
} from "./fieldDisplay";
import {
  FIELD_KEYS,
  FIELD_CODE_RULES,
  type FieldChange,
  type FieldCode,
  type ApplyFieldChangeRPC,
} from "./fieldStates";
import { parseNumberInput, NUMBER_SPECS, percentLabel } from "./format";
import { SESSION_EXPIRED, type Submit } from "./submission";
import { validVersion, type Snapshot, type QueryResult } from "./userData";

type Timing = FieldCode<"timing_code">;
type State = "confirmed" | "unknown" | "unset" | "undecided";
export type Draft = {
  state: State;
  codes: string[];
  words: string;
  text: string;
  month: string;
  items: string[];
  timing: Timing | null;
  child: 1 | 2 | 3 | null;
  raw: Record<Slot, string | null>;
  touched: Partial<Record<Slot, boolean>>;
  range?: number;
  manual: boolean;
  living?: "in" | "out";
};
const wish = (k: Key) => k === "housing" || k.startsWith("wish_");
const decision = (k: Key) => k === "income_after_60" || k === "education_abroad";
export function definitionValid(d: Definition) {
  const k = d.key;
  const kind = wish(k)
    ? "wish"
    : ruleFor(k)
      ? "choice"
      : k === "values" || k === "next_step"
        ? k
        : k === "scene" || k.startsWith("story_")
          ? "text"
          : "number";
  return (
    FIELD_KEYS.includes(k) &&
    !["route", "income_growth", "chat_sentence", "document_invite"].includes(k) &&
    kind === d.kind &&
    (!d.undecided || wish(k) || decision(k)) &&
    !(k === "age" && d.unknown) &&
    !(k.startsWith("milestone_") && (d.unknown || d.remove)) &&
    !(d.words && (decision(k) || kind === "text")) &&
    [...(d.options ?? []).map((o) => o.code), ...Object.keys(d.byCode ?? {})].every((c) => validCodes(k, [c]))
  );
}
function rawNumber(v: number | null, k?: Key) {
  return v === null ? null : k === "age" ? String(v) : k === "annual_return_rate" ? percentLabel(v) : money(v);
}
export function draftOf(f: Field): Draft {
  const codes = [...selected(f)];
  const home = f.key === "housing" ? f : null;
  const amount = "value" in f ? f.value : "budgetYen" in f ? f.budgetYen : null;
  return {
    state:
      f.state === "unknown" || (f.state === "undecided" && (wish(f.key) || decision(f.key)))
        ? f.state
        : "confirmed",
    codes,
    words: f.ownWords ?? "",
    text: "text" in f ? (f.text ?? "") : "",
    month: "month" in f ? (f.month ?? "") : "",
    items: "items" in f ? [...f.items] : [],
    child: "childCount" in f ? f.childCount : null,
    timing: "timing" in f ? f.timing : null,
    raw: {
      main: rawNumber(amount, f.key),
      rent: rawNumber(home?.rentMonthlyYen ?? null),
      until: rawNumber(home?.rentUntilPurchaseMonthlyYen ?? null),
      current: rawNumber(home?.currentHomeMonthlyYen ?? null),
    },
    touched: {},
    manual: false,
  };
}
export function toggle(d: Definition, x: Draft, code: string): Draft {
  const r = ruleFor(d.key)!;
  const codes = x.codes.includes(code)
    ? x.codes.filter((c) => c !== code)
    : r.single || r.exclusive.includes(code)
      ? [code]
      : [...x.codes.filter((c) => !r.exclusive.includes(c)), code];
  return { ...x, codes, state: "confirmed", range: undefined };
}
export function slots(d: Definition, x: Draft): Slot[] {
  if (x.state !== "confirmed" || negative(x.codes)) return [];
  if (d.kind === "number") return ["main"];
  if (d.kind !== "wish") return [];
  if (d.key !== "housing") return ["main"];
  if (x.codes.includes("rent")) return ["rent"];
  if (x.codes.includes("stay_current")) return ["current"];
  if (buying(x.codes)) return ["main", "until"];
  return x.codes.length || x.words.trim() ? ["main"] : [];
}
export function numberEdit(x: Draft, slot: Slot, raw: string | null, range?: number): Draft {
  return {
    ...x,
    raw: { ...x.raw, [slot]: raw },
    touched: { ...x.touched, [slot]: true },
    manual: x.manual || (range === undefined && raw !== null),
    range: slot === "main" ? range : x.range,
  };
}
export function parseSlot(d: Definition, x: Draft, s: Slot, saved = false) {
  const raw = x.raw[s];
  if (raw === null) return { value: null, error: "" };
  const suffix = saved ? "保存してある値は、そのままです。" : "";
  if (d.key === "age") {
    const t = raw.normalize("NFKC").trim();
    if (/^\d+$/.test(t) && +t >= 18 && +t <= 85) return { value: +t, error: "" };
    return { value: null, error: "18歳から85歳の間で入れてください。" + suffix };
  }
  const spec = s === "main" ? d.spec : NUMBER_SPECS.monthlyYen;
  if (!spec) return { value: null, error: "金額として読めませんでした。" + suffix };
  const p = parseNumberInput(raw, { ...spec, rangeLabel: spec.rangeLabel.replace("（1台分）", "") }, "");
  if (p.ok && p.value !== null)
    return { value: spec.kind === "percent" ? Number((p.value / 100).toFixed(4)) : p.value, error: "" };
  const reason =
    p.ok || p.message.startsWith("金額として")
      ? "金額として読めませんでした。3000000、500万円、1.2億円のような形で入れてください。"
      : p.message;
  return { value: null, error: reason + suffix };
}
export const inputError = (error: string, blurred: boolean, submitted: boolean) =>
  blurred || submitted ? error : "";
const textOk = (s: string, max = 500) => !!s.trim() && [...s].length <= max;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export function changed(f: Field, x: Draft, d?: Definition) {
  const base = draftOf(f);
  const data = (draft: Draft) => {
    const { manual, range, touched, living, ...rest } = draft;
    if (!d) return rest;
    // 同じ金額の表記だけを変えても再保存しない。入力途中の文字列は破棄確認の対象。
    const raw = { ...rest.raw };
    for (const slot of slots(d, x)) {
      const parsed = parseSlot(d, draft, slot);
      if (!parsed.error) raw[slot] = rawNumber(parsed.value, slot === "main" ? f.key : undefined);
    }
    return { ...rest, raw };
  };
  return !same(data(x), data(base));
}
export function removable(f: Field) {
  return f.source !== "absent" && f.state !== "unset";
}
export type Change<K extends Key = Key> =
  | FieldChange<K>
  | (K extends "housing"
      ? {
          state: "confirmed";
          origin: "direct";
          confidence: null;
          choice_codes: ["stay_current"];
          own_words: string | null;
          value?: { current_home_monthly_yen: number | null };
        }
      : never);

export function buildChange<K extends Key>(d: Definition & { key: K }, f: Field, x: Draft): Change<K> | null {
  const k = d.key,
    c = x.codes,
    state = x.state;
  if (
    !["confirmed", "unset", "unknown", "undecided"].includes(state) ||
    !definitionValid(d) ||
    k !== f.key ||
    !validCodes(k, c)
  )
    return null;
  const words = state === "unset" ? null : x.words || null;
  if (words !== null && (!textOk(words) || decision(k) || d.kind === "text")) return null;
  const base = { state, choice_codes: c, own_words: words, confidence: null };
  if (state !== "confirmed") {
    if (
      c.length ||
      (state === "unknown" && !d.unknown) ||
      (state === "undecided" && !d.undecided) ||
      (state === "unset" && (!d.remove || !removable(f)))
    )
      return null;
    return { ...base, origin: null } as Change<K>;
  }
  if (ruleFor(k) && !c.length && !words) return null;
  if (k === "family" && x.child !== null && ![1, 2, 3].includes(x.child)) return null;
  const active = slots(d, x);
  if (active.some((s) => parseSlot(d, x, s).error)) return null;
  const valueOf = (s: Slot) => (active.includes(s) ? parseSlot(d, x, s).value : null);
  const main = valueOf("main");
  const ranged =
    changed(f, x, d) &&
    !x.manual &&
    main !== null &&
    x.range === main &&
    amountDefinition(d, c).ranges?.some((r) => r.yen === main);
  const answer = { ...base, origin: ranged ? "range" : "direct" };
  let value: unknown;
  if (d.kind === "number") {
    if (main === null) return null;
    if (
      f.key === "monthly_living" &&
      f.marks.includes("living_housing_unconfirmed") &&
      (!x.living || (x.living === "in" && f.value === main))
    )
      return null;
    value = k === "age" ? { age: main } : k === "annual_return_rate" ? { rate: main } : { yen: main };
  } else if (d.kind === "wish") {
    if (x.timing !== null && !FIELD_CODE_RULES.timing_code.codes.includes(x.timing)) return null;
    if (
      f.marks.includes("two_car_total_unconfirmed") &&
      c.includes("two_cars") &&
      (!x.touched.main || main === null)
    )
      return null;
    if (c.includes("stay_current"))
      value = x.touched.current ? { current_home_monthly_yen: valueOf("current") } : undefined;
    else if (!negative(c)) {
      value = {
        budget_yen: main,
        timing_code: active.includes("main") ? x.timing : null,
        ...(k === "housing"
          ? {
              monthly_rent_yen: valueOf("rent"),
              current_home_monthly_yen: null,
              rent_until_purchase_yen: valueOf("until"),
            }
          : {}),
      };
    }
  } else if (k === "family") value = { child_count: c.includes("children") ? x.child : null };
  else if (k === "values") {
    if (!x.items.length || x.items.length > 10 || !x.items.every((i) => textOk(i, 200))) return null;
    value = { items: x.items };
  } else if (d.kind === "text" || k === "next_step") {
    if (!textOk(x.text) || (k === "next_step" && !/^\d{4}-(0[1-9]|1[0-2])$/.test(x.month))) return null;
    value = k === "next_step" ? { text: x.text, month: x.month } : { text: x.text };
  }
  return { ...answer, ...(value === undefined ? {} : { value }) } as Change<K>;
}
// 未確認の本人編集は候補に触れない。束6で計算除外の伝え方も再検討。
export function sheetState(d: Definition, f: Field, x: Draft) {
  const dirty = changed(f, x, d);
  const check =
    !dirty &&
    !review(f) &&
    !f.marks.includes("two_car_total_unconfirmed") &&
    ["legacy", "auto", "unconfirmed"].includes(f.state ?? "") &&
    x.state === "confirmed";
  const change = dirty || check ? buildChange(d, f, x) : null;
  const notes: string[] = [];
  const before = "budgetYen" in f && f.budgetYen !== null;
  if (x.state === "unset")
    notes.push(
      f.key === "age"
        ? "保存すると、入れた年齢は消えます。年齢がない間は、必要な年収は出ません。ほかの答えはそのままです。"
        : "保存すると、この項目の答えは、書いた言葉も含めて消えます。ほかの答えはそのままです。" +
            ("legacyNote" in f && f.legacyNote ? "以前の一言は残ります。" : "") +
            (f.key === "wish_education" ? "留学は別の行のまま残ります。" : ""),
    );
  else if (x.state === "unknown")
    notes.push("保存すると、いま入っている値は消えます。" + (x.words ? "書いた言葉は残ります。" : ""));
  else if (x.state === "undecided") {
    if (wish(f.key))
      notes.push((before ? "保存しても、前の金額は残ります。" : "") + "決めていない間は、計算に入りません。");
    else if (selected(f).length) notes.push("保存すると、いま選んでいる答えは消えます。");
  } else {
    if (negative(x.codes) && before) notes.push("保存しても、前の金額は残ります。計算には入りません。");
    const active = slots(d, x);
    if (
      f.key === "housing" &&
      active.includes("current") &&
      f.currentHomeMonthlyYen !== null &&
      x.raw.current === null
    )
      notes.push("保存すると、今の家の月額は消えます。");
    if (before && active.includes("main") && x.raw.main === null)
      notes.push("保存すると、前の金額は消えます。希望はそのまま残ります。");
    if (f.key === "housing" && !negative(x.codes) && !x.codes.includes("stay_current")) {
      const lost = [
        before && !active.includes("main") && "予算",
        f.timing && !active.includes("main") && "時期",
        f.currentHomeMonthlyYen !== null && "今の家の月額",
        f.rentMonthlyYen !== null && !active.includes("rent") && "家賃",
        f.rentUntilPurchaseMonthlyYen !== null && !active.includes("until") && "買うまでの家賃",
      ].filter(Boolean);
      if (lost.length) notes.push("保存すると、" + lost.join("・") + "は消えます。");
    }
    if (check && f.state === "auto" && d.automatic)
      notes.push("決めると、ほかの答えを直しても、この値は自動では変わりません。");
    if (check && f.state === "unconfirmed") notes.push("決めると、計算に入ります。");
    if (f.key === "monthly_living" && x.living === "in" && parseSlot(d, x, "main").value === f.value)
      notes.push("住まいの費用を除いた額に直してください。");
  }
  const active = slots(d, x);
  const blank = active.some((s) => x.raw[s]?.trim() === "" || (d.kind === "number" && x.raw[s] === null));
  const invalidNumber = active.some((s) => parseSlot(d, x, s).error);
  return {
    dirty,
    check,
    change,
    canSubmit: !blank && (!!change || (invalidNumber && dirty)),
    notes,
    button: x.state === "unset" ? "外して保存" : check ? "このままで決める" : "変更を保存",
  };
}

export const conflicts = [
  "プロフィールの更新が競合しました",
  "計画の更新が競合しました",
  "項目の更新が競合しました",
  "初回保存が競合しました",
];
type Reason = "conflict" | "unknown" | "saved";
type Outcome = { kind: Reason | "expired" | "before" | "stale" } | { kind: "rejected"; message: string };
export type Phase =
  | Outcome
  | {
      kind:
        | "clean"
        | "dirty"
        | "saving"
        | "loading"
        | "loadFailed"
        | "savedLoadFailed"
        | "same"
        | "unchanged"
        | "compare";
    };
type Args = Omit<ApplyFieldChangeRPC["Args"], "p_change" | "p_field_key"> & {
  p_field_key: Key;
  p_change: Change;
};
type Rpc = (name: "apply_field_change", args: Args) => PromiseLike<QueryResult<unknown>>;
export function classify({ data, error }: QueryResult<unknown>): Outcome {
  if (error) {
    const m = error.message;
    if (conflicts.includes(m)) return { kind: "conflict" };
    if (m === "ログインが必要です") return { kind: "expired" };
    if (
      typeof m === "string" &&
      /^[ぁ-んァ-ヶ一-龠々ー、。・「」０-９0-9（）％〜]+$/u.test(m) &&
      /[ぁ-ん]/.test(m)
    )
      return { kind: "rejected", message: m.replace(/。*$/, "。") };
    return { kind: "unknown" };
  }
  const optional = (n: unknown) => n === null || validVersion(n);
  if (
    error === null &&
    data &&
    typeof data === "object" &&
    "field_version" in data &&
    "profile_version" in data &&
    "plan_version" in data &&
    validVersion(data.field_version) &&
    optional(data.profile_version) &&
    optional(data.plan_version)
  )
    return { kind: "saved" };
  return { kind: "unknown" };
}
function leaves(f: Field): Record<string, unknown> {
  if ("budgetYen" in f)
    return {
      budget_yen: f.budgetYen,
      timing_code: f.timing,
      ...(f.key === "housing"
        ? {
            current_home_monthly_yen: f.currentHomeMonthlyYen,
            rent_until_purchase_yen: f.rentUntilPurchaseMonthlyYen,
            monthly_rent_yen: f.rentMonthlyYen,
          }
        : {}),
    };
  if ("value" in f)
    return { [f.key === "age" ? "age" : f.key === "annual_return_rate" ? "rate" : "yen"]: f.value };
  if ("items" in f) return { items: f.items };
  if ("text" in f) return { text: f.text, ...("month" in f ? { month: f.month } : {}) };
  if ("childCount" in f) return { child_count: f.childCount };
  return {};
}
export function reconcile(args: Args, f: Field): "same" | "unchanged" | "compare" {
  if (f.version === args.p_expected_field_version) return "unchanged";
  if (review(f)) return "compare";
  const x = args.p_change,
    values = leaves(f);
  return f.version !== null &&
    f.state === x.state &&
    f.ownWords === x.own_words &&
    same("codes" in f ? f.codes : [], x.choice_codes) &&
    Object.entries(x.value ?? {}).every(([k, v]) => same(v, values[k]))
    ? "same"
    : "compare";
}
// セッション確認と送信にはそれぞれ独立の期限を設ける。期限後のガード完了では送信しない。
async function timed<T>(run: (live: () => boolean, restart: () => void) => Promise<T>, ms: number) {
  let active = true,
    timer: ReturnType<typeof setTimeout> | undefined;
  let restart: () => void;
  const timeout = new Promise<never>((_, fail) => {
    restart = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        active = false;
        fail(new Error());
      }, ms);
    };
    restart();
  });
  try {
    return await Promise.race([timeout, run(() => active, restart!)]);
  } finally {
    active = false;
    clearTimeout(timer);
  }
}
type Options = {
  submit: Submit;
  rpc: Rpc;
  current: () => boolean;
  reload: () => Promise<Snapshot>;
  publish: (snapshot: Snapshot) => void;
  timeout?: number;
};
// 利用者・世代単位。失敗時の再送はシートで本人が選んだときだけ。
export class FieldSaver {
  private queue = Promise.resolve();
  private busy = new Set<Key>();
  private blocked?: { args: Args; reason: Reason };
  private reading?: Promise<Phase>;
  constructor(
    public snapshot: Snapshot,
    private io: Options,
  ) {}
  save(key: Key, change: Change, notify: (p: Phase) => void = () => {}): Promise<Phase> {
    if (this.busy.has(key) || !this.io.current()) return Promise.resolve({ kind: "stale" });
    this.busy.add(key);
    const initial = this.snapshot;
    const task = this.queue
      .then(async (): Promise<Phase> => {
        if (!this.io.current()) return { kind: "stale" };
        if (this.blocked)
          return {
            kind:
              this.blocked.args.p_field_key === key && this.blocked.reason === "saved"
                ? "savedLoadFailed"
                : "loadFailed",
          };
        const args: Args = {
          p_field_key: key,
          p_change: structuredClone(change),
          p_expected_field_version: initial.read.fields[key].version,
          p_expected_plan_version: this.snapshot.plan?.version ?? null,
          p_expected_profile_version: this.snapshot.profileVersion,
        };
        let sent = false,
          result: Outcome;
        try {
          result = await timed(
            async (live, restart) =>
              this.io.submit(async () => {
                if (!live() || !this.io.current()) return { kind: "stale" } as Outcome;
                restart();
                sent = true;
                return classify(await this.io.rpc("apply_field_change", args));
              }),
            this.io.timeout ?? 15000,
          );
        } catch (e) {
          result = {
            kind: e instanceof Error && e.message === SESSION_EXPIRED ? "expired" : sent ? "unknown" : "before",
          };
        }
        if (!this.io.current()) return { kind: "stale" };
        if (result.kind === "saved" || result.kind === "unknown" || result.kind === "conflict") {
          this.blocked = { args, reason: result.kind };
          if (result.kind === "saved") {
            notify({ kind: "loading" });
            return this.refresh();
          }
        }
        return result;
      })
      .finally(() => this.busy.delete(key));
    this.queue = task.then(
      () => {},
      () => {},
    );
    return task;
  }
  async refresh(forKey?: Key): Promise<Phase> {
    const prior = this.blocked?.args.p_field_key;
    const phase = await this.readLatest();
    // 先行項目の再取得は後続の下書きの保存成功ではない。
    if (forKey && prior && prior !== forKey && phase.kind !== "stale") {
      return {
        kind: phase.kind === "loadFailed" || phase.kind === "savedLoadFailed" ? "loadFailed" : "compare",
      };
    }
    return phase;
  }
  private readLatest(): Promise<Phase> {
    if (this.reading) return this.reading;
    const block = this.blocked;
    if (!block || !this.io.current()) return Promise.resolve({ kind: "stale" });
    this.reading = this.read(block).finally(() => {
      this.reading = undefined;
    });
    return this.reading;
  }
  private async read({ args, reason }: { args: Args; reason: Reason }): Promise<Phase> {
    try {
      const snapshot = await timed(() => this.io.reload(), this.io.timeout ?? 15000);
      if (!this.io.current()) return { kind: "stale" };
      this.snapshot = snapshot;
      this.io.publish(snapshot);
      this.blocked = undefined;
      return {
        kind:
          reason === "saved"
            ? "saved"
            : reason === "conflict"
              ? "compare"
              : reconcile(args, snapshot.read.fields[args.p_field_key]),
      };
    } catch {
      return { kind: !this.io.current() ? "stale" : reason === "saved" ? "savedLoadFailed" : "loadFailed" };
    }
  }
}
export const discard = "直した内容は、まだ保存されていません。キャンセルすると、この内容は残りません。";
export const canClose = (dirty: boolean, warned: boolean, cancel: boolean) => !dirty || (warned && cancel);
const remains = "直した内容は、この画面に残っています。";
const messages = {
  clean: "",
  dirty: "",
  stale: "",
  saving: "保存しています…",
  loading: "最新の内容を読み込んでいます…",
  before: "保存できませんでした。" + remains,
  unknown: "保存できたか確かめられませんでした。" + remains + "最新の内容を読み込んで確かめてください。",
  same: "いま保存されている内容は、直した内容と同じです。",
  unchanged: "保存されていませんでした。" + remains,
  conflict:
    "この項目は、別の画面で先に保存されていました。" + remains + "最新の内容を読み込んで、見比べてください。",
  compare:
    "いま保存されている内容を読み込みました。あなたが直した内容も残っています。見比べて、どちらにするか選んでください。",
  loadFailed: "最新の内容を読み込めませんでした。" + remains + "通信を確かめて、もう一度読み込んでください。",
  savedLoadFailed:
    "保存はできました。ただ、最新の表示を読み込めませんでした。読み込めるまで、入力と保存は止めています。",
};
// 4D/4Fではセッションガードによる初期化の後にも失効通知を残す。
export function controls(p: Phase, title: string, dirty: boolean) {
  const k = p.kind;
  const message =
    p.kind === "rejected"
      ? p.message + "　" + remains
      : p.kind === "saved"
        ? title + "を保存しました"
        : p.kind === "expired"
          ? dirty
            ? "ログインが切れました。直していた内容は保存されていません。もう一度ログインリンクを開いてください。"
            : SESSION_EXPIRED
          : messages[p.kind];
  const reload = ["conflict", "unknown", "loadFailed", "savedLoadFailed"].includes(k);
  const edit = ["clean", "dirty", "rejected", "before", "unchanged"].includes(k);
  return {
    message,
    edit,
    cancel: edit || (reload && k !== "savedLoadFailed") || k === "compare" || k === "expired",
    reload,
    action: reload
      ? k === "conflict" || k === "unknown"
        ? "最新の内容を読み込む"
        : "もう一度読み込む"
      : k === "compare"
        ? "直した内容で保存"
        : k === "before" || k === "unchanged"
          ? "もう一度保存する"
          : null,
  };
}
