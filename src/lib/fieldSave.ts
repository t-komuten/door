import { FIELD_KEYS, type ApplyFieldChangeRPC, type FieldChange, type FieldValue } from "./fieldStates";
import { readPlan } from "./readAdapter";
import { SESSION_EXPIRED, type Submit } from "./submission";
import { EMPTY_PROFILE, validVersion, type LoadUserDataResult, type Snapshot } from "./userData";
import {
  carPayments, type CarPayment, amountDefinition, inputText, timings, timingVisible, isNegative, isWish, readNumber, ruleFor, savedAmounts, shortName, slots, validCodes,
  type AmountDefinition, type Definition, type EditableKey, type Field, type Slot, type Timing,
} from "./fieldDisplay";

type Answer = "confirmed" | "unknown" | "unset" | "undecided";
export type SavableKey = EditableKey | "route" | "income_growth" | "chat_sentence";
type SavableField = ReturnType<typeof readPlan>["fields"][SavableKey];
export type Change<K extends SavableKey = EditableKey> = FieldChange<K> |
  (K extends "housing" ? Omit<FieldChange<"housing">, "value"> & {
    value?: Pick<FieldValue<"housing">, "current_home_monthly_yen">;
  } : never);
type Entry = { raw: string | null; method?: "range" | "direct"; range?: string };
export type Draft = {
  state: Answer; codes: string[]; words: string; timing: Timing | null; carPaymentCode: CarPayment | null;
  numbers: Record<Slot, Entry>; typed: boolean; living?: "includes" | "excludes";
  text: string; month: string; items: string[]; childCount: 1 | 2 | 3 | null;
};

function allowsUndecided(key: EditableKey) {
  return isWish(key) || key === "education_abroad" || key === "income_after_60";
}

export function validDefinition(def: Definition) {
  const { key, kind } = def;
  if (key === "housing" && (!def.monthly?.rentMonthlyYen || !def.monthly.rentUntilPurchaseMonthlyYen ||
      !def.monthly.currentHomeMonthlyYen)) return false;
  const expected = isWish(key) ? "wish" : ruleFor(key) ? "choice" :
    key === "scene" || key.startsWith("story_") ? "text" :
    key === "values" || key === "next_step" ? key : "number";
  return FIELD_KEYS.includes(key) && !["route", "income_growth", "chat_sentence", "document_invite", "current_job_title"].includes(key)
    && (def.initialMonth === undefined || (key === "next_step" && typeof def.initialMonth === "string" &&
      /^\d{4}-(0[1-9]|1[0-2])$/.test(def.initialMonth)))
    && kind === expected && (!def.undecided || allowsUndecided(key))
    && !(key === "age" && def.unknown)
    && !(key.startsWith("milestone_") && (def.remove || def.unknown))
    && !(def.words && (kind === "text" || key === "education_abroad" || key === "income_after_60"))
    && (!def.options || def.options.every(o => validCodes(key, [o.code])))
    && Object.keys(def.byCode ?? {}).every(code => validCodes(key, [code]))
    && (kind !== "number" && kind !== "wish" || !!def.amount)
    && (key !== "age" || def.amount?.spec === "age")
    && (kind !== "values" || !!def.itemActions) && (kind !== "next_step" || !!def.monthLabel);
}

export function startDraft(f: Field, def?: Definition): Draft {
  const initialMonth = f.key === "next_step" && !f.text && !f.month && def?.key === f.key && validDefinition(def)
    ? def.initialMonth : undefined;
  const amounts = savedAmounts(f);
  const entry = (slot: Slot): Entry => ({
    raw: amounts[slot] == null ? null : inputText(f.key, amounts[slot]),
  });
  const codes = "codes" in f ? [...f.codes] : [];
  const invalid = f.marks.includes("needs_confirmation") || !validCodes(f.key, codes);
  const state = (f.state === "unknown" && f.key !== "age") ||
    (f.state === "undecided" && allowsUndecided(f.key)) ? f.state : "confirmed";
  return {
    state, codes: invalid || state !== "confirmed" || (f.key === "income_after_60" && f.state !== "confirmed") ? [] : codes,
    words: f.ownWords ?? "", timing: "timing" in f ? f.timing : null,
    carPaymentCode: f.key === "wish_car" ? f.carPaymentCode : null,
    numbers: { value: entry("value"), budgetYen: entry("budgetYen"), rentMonthlyYen: entry("rentMonthlyYen"),
      currentHomeMonthlyYen: entry("currentHomeMonthlyYen"), rentUntilPurchaseMonthlyYen: entry("rentUntilPurchaseMonthlyYen") },
    typed: false, text: "text" in f ? f.text ?? "" : "", month: "month" in f ? f.month ?? initialMonth ?? "" : "",
    items: "items" in f && f.items.length ? [...f.items] : [""],
    childCount: f.key === "family" ? f.childCount : null,
  };
}

export function toggleCode(key: EditableKey, d: Draft, code: string): Draft {
  const rule = ruleFor(key)!;
  const exclusive: readonly string[] = rule.exclusive;
  const codes = d.codes.includes(code) ? d.codes.filter(c => c !== code)
    : rule.single || exclusive.includes(code) ? [code] : [...d.codes.filter(c => !exclusive.includes(c)), code];
  return { ...d, state: "confirmed", codes };
}
export function answer(d: Draft, state: Answer): Draft {
  return { ...d, state: d.state === state ? "confirmed" : state, codes: [] };
}
export function enter(d: Draft, slot: Slot, raw: string | null, range?: string): Draft {
  return { ...d, state: "confirmed", typed: d.typed || (raw !== null && range === undefined),
    numbers: { ...d.numbers, [slot]: { raw, method: range === undefined ? "direct" : "range", range } } };
}

// 「1万円」と「10000」の書式差だけでは変更にしない。空欄と明示削除は区別する。
function meaning(def: Definition, d: Draft) {
  const { state, codes, words, timing, childCount, text, month, items } = d;
  const values = numberFields(def, d).map(({ slot, config }) => {
    const { raw } = d.numbers[slot];
    if (!config || raw === null) return raw;
    const parsed = readNumber(raw, config.spec, false);
    return parsed.ok && parsed.value !== null ? parsed.value : raw;
  });
  return JSON.stringify([state, codes, words, timing, d.carPaymentCode, childCount, text, month, items, values]);
}
export function numberFields(def: Definition, d: Draft) {
  return slots(def.key, d.codes, d.words).map(slot => ({
    slot, config: slot === "value" || slot === "budgetYen" ? amountDefinition(def, d.codes) : def.monthly?.[slot],
  }));
}
export function showTiming(def: Definition, d: Draft) {
  return timingVisible(def.key, d.codes, d.words);
}

export const hints = {
  discard: "直した内容は、まだ保存されていません。キャンセルすると、この内容は残りません。",
  remove: "保存すると、この項目の答えは、書いた言葉も含めて消えます。ほかの答えはそのままです。",
  note: "以前の一言は残ります。", abroad: "留学は別の行のまま残ります。",
  age: "保存すると、入れた年齢は消えます。年齢がない間は、必要な年収は出ません。ほかの答えはそのままです。",
  unknown: "保存すると、いま入っている値は消えます。", words: "書いた言葉は残ります。",
  kept: "保存しても、以前入れていた金額は残ります。", later: "決めていない間は、計算に入りません。",
  negative: "計算には入りません。", choice: "保存すると、いま選んでいる答えは消えます。",
  budget: "保存すると、以前入れていた金額は消えます。希望はそのまま残ります。",
  living: "住まいの費用を除いた額に直してください。",
  automatic: "決めると、ほかの答えを直しても、この値は自動では変わりません。",
  select: "どれかを選ぶか、言葉で書いてください。",
  reselect: "選んだ内容のままでは保存できません。選び直してください。",
  children: "この内容で保存すると、入れていた子どもの数は消えます。",
  childCount: "子どもの数は、1人、2人、3人以上から選んでください。",
  blank: "空白だけでは保存できません。",
  long: "500文字までで書いてください。",
  pair: "2台分の合計を入れてください。",
  empty: "数字を入れてください。",
  emptyAge: "年齢を入れないでおくときは、下の「年齢を入れないでおく」からできます。外すと、入れた年齢は消えます。",
  emptyAmount: "この答えを外すときは、下の「この答えを外す」からできます。外すと、入れていた金額も消えます。",
  ageMissing: "年齢がない間は、必要な年収の変わり方は出ません。",
  numberImpact: "数字を入れると、計画のどこが変わるかをここで確認できます。",
  choiceImpact: "選ぶと、計画のどこが変わるかをここで確認できます。",
};
export type Impact = (draft: Draft, change: Change | null, basis?: Snapshot) =>
  `保存すると、${string}` | `保存しても、${string}` | "none" | "ageMissing" | null;
export function impactText(def: Definition, d: Draft, impact?: Impact, change: Change | null = null, basis?: Snapshot) {
  if (!impact) return null;
  const text = impact(d, change, basis);
  if (text === "none") return null;
  return text === "ageMissing" ? hints.ageMissing :
    text ?? (def.kind === "number" ? hints.numberImpact : hints.choiceImpact);
}

export function warnings(f: Field, def: Definition, d: Draft): string[] {
  const amounts = savedAmounts(f);
  const previous = Object.values(amounts).some(v => v != null);
  const notes: string[] = [];
  if (d.state === "unset") {
    notes.push(f.key === "age" ? hints.age : hints.remove);
    if ("legacyNote" in f && f.legacyNote) notes.push(hints.note);
    if (f.key === "wish_education") notes.push(hints.abroad);
  } else if (d.state === "unknown") {
    const clearsValue = previous || ("codes" in f && f.codes.length > 0) ||
      (f.key === "wish_car" && f.carPaymentCode !== null) ||
      ("timing" in f && f.timing !== null) || ("text" in f && f.text !== null) ||
      ("items" in f && f.items.length > 0) || (f.key === "family" && f.childCount !== null) ||
      (f.key === "next_step" && f.month !== null);
    if (clearsValue || d.words) notes.push((clearsValue ? hints.unknown : "") + (d.words ? hints.words : ""));
  } else if (d.state === "undecided") {
    if (isWish(f.key)) notes.push((previous ? hints.kept : "") + hints.later);
    else if ("codes" in f && f.codes.length) notes.push(hints.choice);
  } else if (isNegative(d.codes)) {
    if (previous) notes.push(hints.kept + hints.negative);
  } else {
    const active = slots(f.key, d.codes, d.words);
    if (amounts.budgetYen != null && active.includes("budgetYen") && d.numbers.budgetYen.raw === null) {
      notes.push(hints.budget);
    }
    if (f.key === "housing") {
      const leaves = (Object.keys(amounts) as Slot[]).filter(slot => amounts[slot] != null &&
        (active.includes(slot) ? slot !== "budgetYen" && d.numbers[slot].raw === null :
          !d.codes.includes("stay_current")));
      const lost = leaves.map(slot => shortName(slot === "budgetYen" || slot === "value"
        ? def.amount! : def.monthly![slot]!));
      if (f.timing && !d.codes.includes("stay_current") && (!active.includes("budgetYen") || !d.timing)) lost.push("時期");
      if (lost.length) notes.push("保存すると、" + lost.join("・") + "は消えます。");
    }
    if (f.key === "family" && f.childCount !== null && !d.codes.includes("children")) notes.push(hints.children);
    if (f.state === "auto" && def.automatic) notes.push(hints.automatic);
  }
  return notes;
}

export function textError(s: string) {
  return !s.trim() ? hints.blank : [...s].length > 500 ? hints.long : null;
}
export function hasAnswer(f: Field) { return f.state !== null && f.state !== "unset"; }

export function emptyHint(f: Field, def: Definition) {
  return def.remove && hasAnswer(f) ? f.key === "age" ? hints.emptyAge : hints.emptyAmount : hints.empty;
}

export function optionalHint(config: AmountDefinition) {
  return "金額を入れないときは、「" + (config.clear ?? "予算はあとで") + "」を選んでください。";
}

// 空文字は入力途中。明示的に選んだ null だけを任意欄の削除として扱う。
export function numberRules(f: Field, def: Definition, slot: Slot, config: AmountDefinition) {
  if (slot === "value") return { required: true, empty: emptyHint(f, def) };
  if (slot === "budgetYen" && f.marks.includes("two_car_total_unconfirmed"))
    return { required: true, empty: hints.pair };
  return { required: false, empty: optionalHint(config) };
}

export function validateNumber(config: AmountDefinition, entry: Entry, saved: boolean, required: boolean,
  empty = hints.empty) {
  if (entry.raw === null && !required) return { ok: true as const, value: null };
  if (!entry.raw?.trim()) return { ok: false as const, message: empty };
  const result = readNumber(entry.raw, config.spec, saved);
  return result.ok && result.value === null ? { ok: false as const, message: empty } : result;
}

// 変更項目だけを送らない。肯定時は、触らなかった時期・言葉・金額も含む全体を作る。
export function buildChange<K extends EditableKey>(f: Field & { key: K }, def: Definition, d: Draft):
  { change: Change<K>; error?: never } | { change: null; error: string } {
  const { key } = f;
  const { state, codes } = d;
  const invalid = (error: string) => ({ change: null, error });
  if (!["confirmed", "unknown", "unset", "undecided"].includes(state) ||
      (d.carPaymentCode !== null && (key !== "wish_car" || !Object.hasOwn(carPayments, d.carPaymentCode))) ||
      (d.timing !== null && !Object.hasOwn(timings, d.timing))) return invalid(hints.reselect);
  if (d.childCount !== null && ![1,2,3].includes(d.childCount)) return invalid(hints.childCount);
  if (key !== def.key || !validDefinition(def) || !validCodes(key, codes) ||
      (state !== "confirmed" && codes.length) || (state === "unknown" && !def.unknown) ||
      (state === "undecided" && !def.undecided) || (state === "unset" && (!def.remove || !hasAnswer(f)))) {
    return invalid(hints.reselect);
  }
  const words = state === "unset" || !d.words ? null : d.words;
  const wordError = words && textError(words);
  if (wordError) return invalid(wordError);
  if (words && state === "confirmed" && (def.kind === "text" || key === "income_after_60" ||
      key === "education_abroad")) return invalid(hints.reselect);
  const common = { state, origin: null, confidence: null, choice_codes: codes, own_words: words };
  const finish = (change: Change) => ({ change: change as Change<K> });
  if (state !== "confirmed") return finish({ ...common, choice_codes: [] });
  if (ruleFor(key) && !codes.length && !words) return invalid(hints.select);
  const amounts = savedAmounts(f);
  const numbers: Partial<Record<Slot, number | null>> = {};
  let range = false;
  for (const { slot, config } of numberFields(def, d)) {
    if (!config) return invalid(hints.reselect);
    const entry = d.numbers[slot];
    const { required, empty } = numberRules(f, def, slot, config);
    const parsed = validateNumber(config, entry, amounts[slot] != null, required, empty);
    if (!parsed.ok) return invalid(parsed.message);
    numbers[slot] = parsed.value;
    if (entry.method === "range" && parsed.value !== null &&
        config.ranges?.some(r => r.yen === parsed.value && r.label === entry.range)) range = true;
  }
  if (f.marks.includes("living_housing_unconfirmed") &&
      (!d.living || (d.living === "includes" && numbers.value === amounts.value))) return invalid(hints.living);
  if (f.marks.includes("two_car_total_unconfirmed") && !isNegative(codes) &&
      (!d.numbers.budgetYen.method || numbers.budgetYen == null)) return invalid(hints.pair);
  const origin: "range" | "direct" = range && !d.typed && meaning(def, d) !== meaning(def, startDraft(f, def))
    ? "range" : "direct";
  const confirmed = { ...common, state: "confirmed" as const, origin };
  let value: Change["value"];
  if (def.kind === "number") {
    const n = numbers.value!;
    value = key === "age" ? { age: n } : key === "annual_return_rate" ? { rate: n } : { yen: n };
  } else if (def.kind === "text" || def.kind === "next_step") {
    const error = textError(d.text);
    if (error) return invalid(error);
    if (key === "next_step" && !/^\d{4}-(0[1-9]|1[0-2])$/.test(d.month)) return invalid("年月を選んでください。");
    value = key === "next_step" ? { text: d.text, month: d.month,
      ...("reason" in f && f.text === d.text && f.reason ? { reason: f.reason } : {}) } : { text: d.text };
  } else if (key === "values") {
    if (!d.items.length) return invalid("1つ以上書いてください。");
    if (d.items.length > 10) return invalid("大事にしたいことは10件までです。");
    if (d.items.some(s => !s.trim())) return invalid("空白だけの行は保存できません。");
    if (d.items.some(s => [...s].length > 200)) return invalid("1件は200文字までで書いてください。");
    value = { items: [...d.items] };
  } else if (key === "family") {
    value = { child_count: codes.includes("children") ? d.childCount : null };
  } else if (key === "housing" && codes.includes("stay_current")) {
    if (d.numbers.currentHomeMonthlyYen.method)
      value = { current_home_monthly_yen: numbers.currentHomeMonthlyYen ?? null };
  } else if (isWish(key) && !isNegative(codes)) {
    const wish = { budget_yen: numbers.budgetYen ?? null, timing_code: codes.includes("rent") ? null : d.timing };
    if (key === "wish_car") value = { ...wish, car_payment_code: d.carPaymentCode };
    else if (key !== "housing") value = wish;
    else value = { ...wish, monthly_rent_yen: numbers.rentMonthlyYen ?? null,
      current_home_monthly_yen: null, rent_until_purchase_yen: numbers.rentUntilPurchaseMonthlyYen ?? null };
  }
  // キーごとの許可コードは上で FIELD_CODE_RULES に照合済み。
  return finish({ ...confirmed, ...(value ? { value } : {}) } as Change);
}

export function inspectDraft(f: Field, def: Definition, d: Draft, initial = startDraft(f, def)) {
  const built = buildChange(f, def, d);
  const needs = f.marks.includes("needs_confirmation") || ("codes" in f && !validCodes(f.key, f.codes));
  const pair = f.marks.includes("two_car_total_unconfirmed");
  const dirty = meaning(def, initial) !== meaning(def, d) || (pair && !!d.numbers.budgetYen.method);
  // 未確認の直接編集で候補は操作しない。束6の候補画面で計算除外の表示も再検討する。
  const confirm = !dirty && !needs && !pair && !("displayable" in f && !f.displayable) &&
    (f.state === "legacy" || f.state === "auto" || f.state === "unconfirmed");
  const reanswered = !needs || d.state !== "confirmed" || (ruleFor(f.key)
    ? !!d.codes.length || (!!d.words.trim() && d.words !== initial.words)
    : def.kind !== "number" || !!d.numbers.value.method);
  const repairCodes = "codes" in f && !validCodes(f.key, f.codes) && !reanswered;
  const label = d.state === "unset" ? "外して保存" : confirm && built.change ? "このままで決める" : "変更を保存";
  const change = (dirty || confirm) && reanswered ? built.change : null;
  return { dirty, confirm, change, repairCodes, error: repairCodes ? hints.reselect : built.error ?? (!reanswered ? hints.select : null),
    warning: warnings(f, def, d), label };
}

export const conflicts = [
  "プロフィールの更新が競合しました", "計画の更新が競合しました",
  "項目の更新が競合しました", "初回保存が競合しました",
];
type Versions = ApplyFieldChangeRPC["Returns"];
export type StepContext = { p_goal_id: string|null; p_routed: boolean; p_restart: boolean };
type Args = Partial<StepContext> & Omit<ApplyFieldChangeRPC["Args"], "p_field_key" | "p_change"> & {
  p_field_key: SavableKey; p_change: Change<SavableKey>;
};
export function requestFrom(snapshot: Snapshot, key: SavableKey, change: Change<SavableKey>, shared = snapshot): Args {
  return { p_field_key: key, p_change: change, p_expected_field_version: readPlan(snapshot).fields[key].version,
    p_expected_plan_version: shared.plan?.version ?? null, p_expected_profile_version: shared.profileVersion };
}

export type DocumentReload = "conflict" | "uncertain";
type ReloadReason = DocumentReload | "saved";
type Failure = { kind: "expired" | "before" | "uncertain" | "conflict" | "stale" } |
  { kind: "rejected"; reason: string };
type Result = Failure | { kind: "saved"; versions: Versions };
export type Phase = Failure | { kind: "clean" | "dirty" | "saving" | "success" | "same" | "unchanged" | "compare" }
  | { kind: "loading" | "loadFailed"; reason: ReloadReason };

function validResponse(value: unknown): value is Versions {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Partial<Versions>;
  return validVersion(v.field_version) && (v.plan_version === null || validVersion(v.plan_version))
    && (v.profile_version === null || validVersion(v.profile_version));
}
type Reply = { data: unknown; error: unknown };
// 0007 の検査関数と 0010 の固定例外。未知の本文は日本語でも表示しない。
const fallback = "この内容では保存できませんでした。内容を見直して、もう一度お試しください。";
const reasons = new Map([
  ["選択コードは配列で指定してください", hints.reselect],
  ["選択コードまたは組み合わせが不正です", hints.reselect],
  ["文章の形式・長さ・空白を確認してください", "書いた文章を保存できませんでした。空白だけになっていないか、長さを見直してください。"],
  ["連絡先を含む文章は保存できません", "電話番号やメールアドレスのような連絡先は、ここには書けません。連絡先を消してから保存してください。"],
  ["計画の保存先がオブジェクトではありません", fallback],
  ["計画の金額・利率または形式が不正です", "金額を保存できませんでした。数字を見直してください。"],
  ["計画の項目の形式が不正です", fallback],
  ["年収の増減は数値で指定してください", "年収の増減は、数字で入れてください。"],
  ["年収の増減が範囲外または整数ではありません", "年収の増減を保存できませんでした。数字を見直してください。"],
  ["子どもの人数が不正です", hints.childCount],
  ["家賃または上乗せ額が範囲外または整数ではありません", "金額を保存できませんでした。数字を見直してください。"],
  ["一歩の年月または本文が不正です", "年月と、書いた内容を見直してください。"],
  ["大事にしたいことは配列で指定してください", fallback],
  ["大事にしたいことの件数が不正です", "大事にしたいことは、1件から10件までです。"],
  ["節目の手修正印が不正です", fallback],
  ["項目・状態または保存形式が不正です", fallback],
  ["出どころまたは確度が不正です", fallback],
  ["この項目または出どころでは自動保存できません", fallback],
  ["否定の選択は本人の確定が必要です", hints.reselect],
  ["状態または否定の選択と値が一致しません", hints.reselect],
  ["この項目に値は指定できません", fallback],
  ["子どもが未選択です", "子どもの数を入れるには、「子ども」を選んでください。"],
  ["今の家の月額は住み続ける場合のみ指定できます", hints.reselect],
  ["住まいの選択と家賃が一致しません", hints.reselect],
  ["方向と条件は配列で指定してください", fallback],
  ["未対応の項目です", fallback],
  ["値に未対応のキーがあります", fallback],
  ["この項目に別の言葉は保存できません", "この項目には、言葉を足せません。言葉を消してから保存してください。"],
  ["値が必要です", "数字を入れてから保存してください。"],
  ["選択または言葉が必要です", hints.select],
  ["年齢または金額が範囲外または整数ではありません", "数字を保存できませんでした。年齢は18歳から85歳の間で、金額は数字を見直してください。"],
  ["年齢が範囲外です", "年齢は18歳から85歳の間で入れてください。"],
  ["保存する値の形式または範囲が不正です", fallback],
]);
export function classify({ data, error }: Reply): Result {
  if (error === null && validResponse(data)) return { kind: "saved", versions: data };
  const message = (error as { message?: unknown } | null)?.message;
  if (typeof message === "string") {
    if (conflicts.includes(message)) return { kind: "conflict" };
    if (message === "ログインが必要です") return { kind: "expired" };
    // RPC の固定された日本語の理由だけを出す。詳細・ヒントや通信例外を転記しない。
    const reason = message.replace(/。$/, "");
    const explanation = reasons.get(reason);
    if (explanation) return { kind: "rejected", reason: explanation };
  }
  return { kind: "uncertain" };
}

type Clock = (expire: () => void, ms: number) => () => void;
const clock: Clock = (expire, ms) => {
  const id = setTimeout(expire, ms);
  return () => clearTimeout(id);
};
export type Services = {
  submit: Submit;
  rpc: (name: "apply_field_change", args: Args) => PromiseLike<Reply>;
  current: () => boolean;
  load: () => Promise<LoadUserDataResult<Snapshot>>;
  publish: (snapshot: Snapshot, plan: ReturnType<typeof readPlan>) => void;
  timer?: Clock;
};

export async function sendChange(service: Services, args: Args): Promise<Result> {
  if (!service.current()) return { kind: "stale" };
  let sent = false, done = false;
  const timer = service.timer ?? clock;
  const result = await new Promise<Result>(resolve => {
    const finish = (value: Result) => {
      if (done) return;
      done = true;
      cancel();
      resolve(value);
    };
    const expire = () => finish({ kind: sent ? "uncertain" : "before" });
    let cancel = () => {};
    cancel = timer(expire, 15000);
    void (async () => {
      try {
        const reply = await service.submit(() => {
          if (done || !service.current() || sent) throw Error();
          cancel();
          sent = true;
          cancel = timer(expire, 15000);
          if (done) throw Error();
          return service.rpc("apply_field_change", args);
        });
        if (!done) finish(classify(reply));
      } catch (e) {
        if (e instanceof Error && e.message === SESSION_EXPIRED) finish({ kind: "expired" });
        else expire();
      }
    })();
  });
  return service.current() ? result : { kind: "stale" };
}

// 同じ値を別の画面で保存した場合も「同じ」とだけ伝える。保持された葉は照合しない。
function leaves(f: SavableField): Record<string, unknown> {
  if (f.key === "income_growth") return { yen_per_year: f.value };
  if (f.key === "next_step") return { month: f.month, text: f.text, reason: f.reason };
  if (f.key === "route") return {
    uplift_yen: f.upliftYen, job_content_code: f.jobContentCode, usable_time_code: f.usableTimeCode,
    exclusion_codes: f.exclusionCodes, direction_codes: f.directionCodes, direction_words: f.directionWords,
    first_year_code: f.firstYearCode, first_year_words: f.firstYearWords,
  };
  if ("value" in f) return { [f.key === "age" ? "age" : f.key === "annual_return_rate" ? "rate" : "yen"]: f.value };
  if (f.key === "family") return { child_count: f.childCount };
  if ("budgetYen" in f) return { budget_yen: f.budgetYen, timing_code: f.timing,
    ...(f.key === "wish_car" && { car_payment_code: f.carPaymentCode }),
    ...(f.key === "housing" && { current_home_monthly_yen: f.currentHomeMonthlyYen,
      monthly_rent_yen: f.rentMonthlyYen, rent_until_purchase_yen: f.rentUntilPurchaseMonthlyYen }) };
  if ("items" in f) return { items: f.items };
  if ("text" in f) return { text: f.text };
  return {};
}
// 旧保存は項目版を進めずに値を変更できる。unset/unknown でも全葉を照合する。
// 節目の displayable は他項目に依存する表示条件なので含めない。
function fingerprint(f: SavableField) {
  return JSON.stringify([f.source, f.state, f.origin, f.confidence, f.version, f.ownWords,
    f.legacyText, f.marks, f.unreadableCodes, "codes" in f ? f.codes : [], leaves(f),
    "manual" in f ? f.manual : null]);
}

// 0012 door8_change の profile_item / state_only と同じ分類（編集対象のみ）。
function sharedKind(key: SavableKey) {
  switch (key) {
    case "age": case "current_income": case "current_assets": case "monthly_saving": return "profile";
    case "region": case "work_style": case "education_abroad": case "income_after_60": return null;
    default: return "plan";
  }
}

// null は送信せず見比べ。通常は対象の共有版が進んだ場合にだけ全体を照合する。
// キャンセル後の再取得では項目版だけの項目も照合し、同じ項目は必ず見比べる。
export function saveBasis(draft: Snapshot, latest: Snapshot | null, before: SavableField, abandoned: SavableField | null = null) {
  if (!latest) return draft;
  if (abandoned?.key === before.key) return null;
  const kind = sharedKind(before.key);
  const newer = kind === "plan" ? (latest.plan?.version ?? 0) > (draft.plan?.version ?? 0) :
    kind === "profile" && (latest.profileVersion ?? 0) > (draft.profileVersion ?? 0);
  if (!newer && !abandoned) return draft;
  if (fingerprint(before) !== fingerprint(readPlan(latest).fields[before.key])) return null;
  return newer ? latest : draft;
}

function keepCarValues(change: Change<SavableKey>) {
  const codes: readonly string[] = change.choice_codes ?? [];
  return change.state === "undecided" || codes.includes("no_car");
}

// 全体を書き換える3項目では、省略による削除も結果不明時の照合対象。
function comparedLeaves(f: SavableField, change: Change<SavableKey>, expected = false) {
  const actual = leaves(f);
  const keys = ["route","next_step","income_growth"].includes(f.key) ? Object.keys(actual) : Object.keys(change.value ?? {});
  const source: Record<string, unknown> = expected ? change.value ?? {} : actual;
  return keys.map(k => source[k] ?? (k === "direction_codes" || k === "exclusion_codes" ? [] : null));
}
function projection(f: SavableField, change: Change<SavableKey>) {
  return [f.state, f.origin, f.confidence, f.ownWords, "codes" in f ? f.codes : [],
    comparedLeaves(f, change), f.unreadableCodes];
}
export function resolveUncertain(before: SavableField, now: SavableField, change: Change<SavableKey>): "same" | "unchanged" | "compare" {
  if (before.key === "wish_car" && now.key === "wish_car" &&
      (now.version === before.version || keepCarValues(change)) &&
      JSON.stringify(leaves(before)) !== JSON.stringify(leaves(now))) return "compare";
  const current = JSON.stringify(projection(now, change));
  if (now.version === before.version)
    return current === JSON.stringify(projection(before, change)) ? "unchanged" : "compare";
  const expected = [change.state, change.origin ?? null, change.confidence ?? null, change.own_words ?? null,
    change.choice_codes ?? [], comparedLeaves(now, change, true), []];
  return now.version !== null && !now.marks.includes("needs_confirmation") &&
    current === JSON.stringify(expected) ? "same" : "compare";
}

type Attempt = { before: SavableField; change: Change<SavableKey>; reason: ReloadReason; versions?: Versions };

// 読み直しが今回のコミットより古ければ、もう一度取得する。null は照合の下限にしない。
function reflectsSave(versions: Versions, now: SavableField, snapshot: Snapshot) {
  return now.version !== null && now.version >= versions.field_version &&
    (versions.profile_version === null ||
      (snapshot.profileVersion !== null && snapshot.profileVersion >= versions.profile_version)) &&
    (versions.plan_version === null || (snapshot.plan !== null && snapshot.plan.version >= versions.plan_version));
}
async function refresh(service: Services) {
  let cancel = () => {};
  try {
    const timeout = new Promise<null>(resolve => {
      cancel = (service.timer ?? clock)(() => resolve(null), 15000);
    });
    const result = await Promise.race([service.load(), timeout]);
    if (!result?.ok || !service.current()) return null;
    return { snapshot: result.data, plan: readPlan(result.data) };
  } catch { return null; }
  finally { cancel(); }
}

// 利用者・世代ごとに1つ。再取得待ちの間は、別項目も古い版で送らない。
export class FieldClient {
  private tail = Promise.resolve();
  private pending = new Set<SavableKey>();
  private blocked: Attempt | null = null;
  private reloading = false;
  latest: Snapshot | null = null;
  // キャンセル後も、結果不明・競合を解消する前に古い版で再送させない。
  // 同一項目は必ず見比べ、別項目は再取得した内容と編集開始時の内容を照合する。
  private abandoned: SavableField | null = null;
  abandon(key: SavableKey) {
    if (this.blocked?.before.key !== key || this.blocked.reason === "saved") return;
    this.abandoned = this.blocked.before;
    this.blocked = null;
  }
  constructor(private service: Services) {}

  // 書類も通常保存と同じ列で実行。明細・候補・正本が揃うまでは publish しない。
  document(snapshot: Snapshot, action: (() => Promise<Phase & {profileVersion?:number|null;planVersion?:number|null}>) | DocumentReload,
    lists: () => Promise<() => void>): Promise<Phase> {
    const job = this.tail.then(async (): Promise<Phase> => {
      if (!this.service.current()) return { kind: "stale" };
      if (this.blocked || this.reloading) return { kind: "before" };
      const sending = typeof action === "function";
      if (sending && (this.abandoned || this.latest && this.latest !== snapshot)) return { kind: "conflict" };
      try {
        const phase = sending ? await action() : null;
        if (phase && phase.kind !== "success") return phase;
        const [latest, publishLists] = await Promise.all([refresh(this.service), lists()]);
        if (!this.service.current()) return { kind: "stale" };
        if (!latest || (latest.snapshot.profileVersion ?? 0) < (phase?.profileVersion ?? 0) ||
          (latest.snapshot.plan?.version ?? 0) < (phase?.planVersion ?? 0)) throw Error();
        this.latest = latest.snapshot;
        this.abandoned = null;
        publishLists();
        this.service.publish(latest.snapshot, latest.plan);
        return { kind: sending ? "success" : "compare" };
      } catch {
        if (!this.service.current()) return { kind: "stale" };
        return sending ? { kind: "uncertain" } : { kind: "loadFailed", reason: action };
      }
    });
    this.tail = job.then(() => {}, () => {});
    return job;
  }

  save(snapshot: Snapshot, key: SavableKey, change: Change<SavableKey>, loading?: (reason: ReloadReason) => void, step?: StepContext): Promise<Phase> {
    if (this.pending.has(key)) return Promise.resolve({ kind: "stale" });
    this.pending.add(key);
    const job = this.tail.then(async (): Promise<Phase> => {
      if (!this.service.current()) return { kind: "stale" };
      // 先行項目の再取得待ち。後続は未送信として呼び出し元に返す。
      // 入力を保持し、先行項目の解決後に本人が再試行する。先行項目の結果は流用しない。
      if (this.blocked) return { kind: "before" };
      const before = readPlan(snapshot).fields[key];
      const abandoned = this.abandoned;
      if (abandoned) {
        loading?.("conflict");
        const latest = await refresh(this.service);
        if (!this.service.current()) return { kind: "stale" };
        // 未送信。次の再試行でも先に読み直す。
        if (!latest) return { kind: "before" };
        this.latest = latest.snapshot;
        this.service.publish(latest.snapshot, latest.plan);
        this.abandoned = null;
      }
      const shared = saveBasis(snapshot, this.latest, before, abandoned);
      if (!shared) {
        if (abandoned) return { kind: "compare" }; // 直前に読み直し済み
        this.blocked = { before, change, reason: "conflict" };
        loading?.("conflict");
        return this.reload();
      }
      const args = requestFrom(snapshot, key, change, shared);
      if (key === "next_step" && step) Object.assign(args,step);
      const result = await sendChange(this.service, args);
      if (result.kind !== "saved" && result.kind !== "uncertain" && result.kind !== "conflict") return result;
      this.blocked = { reason: result.kind, change, before };
      if (result.kind !== "saved") return result;
      this.blocked.versions = result.versions;
      loading?.("saved");
      return this.reload();
    }).finally(() => this.pending.delete(key));
    this.tail = job.then(() => {}, () => {});
    return job;
  }

  async reload(): Promise<Phase> {
    const attempt = this.blocked;
    if (!attempt || !this.service.current() || this.reloading) return { kind: "stale" };
    this.reloading = true;
    try {
      const latest = await refresh(this.service);
      if (!this.service.current()) return { kind: "stale" };
      if (!latest) return { kind: "loadFailed", reason: attempt.reason };
      const now = latest.plan.fields[attempt.before.key];
      if (attempt.versions && !reflectsSave(attempt.versions, now, latest.snapshot))
        return { kind: "loadFailed", reason: "saved" };
      this.latest = latest.snapshot;
      this.service.publish(latest.snapshot, latest.plan);
      this.blocked = null;
      if (attempt.reason === "saved") return { kind: "success" };
      return { kind: attempt.reason === "conflict" ? "compare" : resolveUncertain(attempt.before, now, attempt.change) };
    } finally { this.reloading = false; }
  }
}

export function expectedSnapshot(current: Snapshot, phase: Phase, latest: Snapshot | null) {
  return latest && (phase.kind === "compare" || phase.kind === "unchanged") ? latest : current;
}

const notices = {
  clean: "", dirty: "", stale: "",
  saving: "保存しています…",
  before: "保存できませんでした。直した内容は、この画面に残っています。",
  uncertain: "保存できたか確かめられませんでした。直した内容は、この画面に残っています。最新の内容を読み込んで確かめてください。",
  same: "いま保存されている内容は、直した内容と同じです。",
  unchanged: "保存されていませんでした。直した内容は、この画面に残っています。",
  conflict: "この項目は、別の画面で先に保存されていました。直した内容は、この画面に残っています。最新の内容を読み込んで、見比べてください。",
  compare: "いま保存されている内容を読み込みました。直した内容も残っています。見比べて、どちらにするか選んでください。",
  loading: "最新の内容を読み込んでいます…",
  loadFailed: "最新の内容を読み込めませんでした。直した内容は、この画面に残っています。通信を確かめて、もう一度読み込んでください。",
  savedLoadFailed: "保存はできました。ただ、最新の表示を読み込めませんでした。読み込めるまで、入力と保存は止めています。",
  expired: SESSION_EXPIRED,
  expiredDirty: "ログインが切れました。直していた内容は保存されていません。もう一度ログインリンクを開いてください。",
};
export function controls(p: Phase, target: Definition | string, dirty: boolean) {
  const heading = typeof target === "string" ? target : shortName(target);
  const k = p.kind;
  const savedFailure = p.kind === "loadFailed" && p.reason === "saved";
  const message = p.kind === "rejected" ? p.reason + "　直した内容は、この画面に残っています。" :
    p.kind === "success" ? heading + "を保存しました" : savedFailure ? notices.savedLoadFailed :
    k === "expired" && dirty ? notices.expiredDirty : notices[p.kind];
  const close = k === "success" || k === "same";
  const editable = ["clean", "dirty", "rejected", "before", "unchanged"].includes(k);
  const cancel = !(close || savedFailure || ["saving","loading","stale"].includes(k));
  const reload = k === "conflict" || k === "uncertain" ? "最新の内容を読み込む" :
    k === "loadFailed" ? "もう一度読み込む" : null;
  const retry = k === "before" || k === "unchanged" ? "もう一度保存する" : null;
  return { message, close, editable, cancel, reload, retry, compare: k === "compare" };
}

export function closeAction(dirty: boolean, warned: boolean, via: "cancel" | "background" | "related") {
  return !dirty || (warned && via === "cancel") ? "close" : "warn";
}

export function numberError(message: string | null, blurred: boolean, attempted: boolean, entry?: Entry) {
  const invalidSavedValue = !!entry?.raw?.trim() && !entry.method;
  return blurred || attempted || invalidSavedValue ? message : null;
}

// 表示専用。状態行を差し替え、項目の変更を複製へ反映する。
// 0012 の保存先と対照。旧値を採用するかは readPlan が決める。
export function previewSnapshot(snapshot: Snapshot, key: EditableKey, change: Change): Snapshot | null {
  const wish = (name: string) => ({
    budget_yen: ["assumptions", "wantDetails", name, "budgetYen"],
    timing_code: ["assumptions", "wishTiming", name],
  });
  const paths: Partial<Record<EditableKey, Record<string, string[]>>> = {
    monthly_living: { yen: ["assumptions", "monthlyLivingYen"] },
    current_income: { yen: ["profile", "current_income_yen"] },
    current_assets: { yen: ["profile", "current_assets_yen"] },
    monthly_saving: { yen: ["profile", "monthly_saving_yen"] },
    annual_return_rate: { rate: ["assumptions", "annualReturnRate"] },
    pension_monthly: { yen: ["assumptions", "pensionMonthlyYen"] },
    spouse_income: { yen: ["assumptions", "spouseIncomeYen"] },
    income_after_60: {},
    housing: {
      ...wish("house"), timing_code: ["assumptions", "housingRent", "timingCode"],
      monthly_rent_yen: ["assumptions", "housingRent", "monthlyRentYen"],
      current_home_monthly_yen: ["assumptions", "housingRent", "currentHomeMonthlyYen"],
      rent_until_purchase_yen: ["assumptions", "housingRent", "rentUntilPurchaseYen"],
    },
    wish_car: { ...wish("car"), car_payment_code: ["assumptions", "carPaymentCode"] },
    wish_travel: wish("travel"), wish_education: wish("education"),
    wish_oldage: wish("oldage"), wish_big: wish("big"),
  };
  const object = (v: unknown): v is Record<string, unknown> =>
    typeof v === "object" && v !== null && !Array.isArray(v);
  const map = paths[key];
  if (!map || !Object.hasOwn(paths, key) || !object(snapshot.assumptions) ||
      !Array.isArray(snapshot.fieldStates) || (snapshot.profile !== null && !object(snapshot.profile)) ||
      (change.value != null && !object(change.value))) return null;
  const copy = structuredClone(snapshot);
  const old = copy.fieldStates.find(r => r.field_key === key);
  copy.fieldStates = copy.fieldStates.filter(r => r.field_key !== key);
  copy.fieldStates.push({
    user_id: "", version: 1, updated_at: "", approved_at: null, ...old,
    field_key: key, state: change.state, choice_codes: [...(change.choice_codes ?? [])],
    own_words: change.own_words ?? null, origin: change.origin ?? null, confidence: change.confidence ?? null,
  });
  const leaves: Record<string, unknown> = change.value ?? {};
  if (Object.keys(leaves).some(name => !Object.hasOwn(map, name))) return null;
  // 車は項目単位で置換。持たない・未決のときだけ旧値を保持する。
  const keepCar = key === "wish_car" && keepCarValues(change);
  pathsLoop: for (const [name, path] of Object.entries(map)) {
    const supplied = Object.hasOwn(leaves, name);
    const value = leaves[name];
    const ancestors: [Record<string, unknown>, string][] = [];
    let parent: Record<string, unknown> = copy;
    for (const part of path.slice(0, -1)) {
      if (!Object.hasOwn(parent, part) || (part === "profile" && copy.profile === null)) {
        if (!supplied || value === null) continue pathsLoop;
        parent[part] = part === "profile" ? { ...EMPTY_PROFILE } : {};
      }
      const next = parent[part];
      if (!object(next)) return null;
      if (part !== "assumptions") ancestors.push([parent, part]);
      parent = next;
    }
    if (keepCar || (!supplied && key !== "wish_car")) continue;
    const leaf = path[path.length - 1];
    if (!supplied || value === null) {
      if (!Object.hasOwn(parent, leaf)) continue;
      delete parent[leaf];
      if (key === "wish_car") {
        for (const [container, part] of ancestors.reverse()) {
          if (Object.keys(parent).length) break;
          delete container[part];
          parent = container;
        }
      }
    } else parent[leaf] = value;
  }
  return copy;
}
