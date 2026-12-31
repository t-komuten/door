import { FIELD_CODE_RULES, originCategory, weakestOrigin, type FieldCode, type FieldKey } from "./fieldStates";
import { displaySource, type ReadField, type ReadPlan } from "./readAdapter";
import { parseNumberInput, percentLabel, type NumberInputSpec } from "./format";
import { usesCarPayment } from "./lifePlanMapping";

export type EditableKey = Exclude<FieldKey, "route" | "income_growth" | "chat_sentence" | "document_invite" | "current_job_title">;
export type Field = ReadPlan["fields"][EditableKey];
export type CarPayment = FieldCode<"car_payment_code">;
export const carPayments = {
  cash: "現金", loan_3y: "3年ローン", loan_5y: "5年ローン", loan_7y: "7年ローン",
} satisfies Record<CarPayment, string>;
export const carPaymentQuestion = {
  heading: "車のお金は、どう払う形で置きますか？",
  description: (codes: readonly string[], timing: Timing | null) => usesCarPayment(codes, timing) ?
    "選ばなければ5年ローンの仮案で置きます。金利は含めていません。" : "時期が決まれば、選んだ支払い方を使います。",
  codes: FIELD_CODE_RULES.car_payment_code.codes,
};
export const carPaymentText = (code: CarPayment | null) => code ? carPayments[code] : "5年ローン（仮案）";
export type Timing = FieldCode<"timing_code">;
export const timings = {
  within_1y: "1年以内", within_3y: "3年以内", within_5y: "5年以内",
  within_10y: "10年以内", timing_undecided: "決めていない",
} satisfies Record<Timing, string>;
// 計算結果の見出し・説明・編集時のプレビューを画面用の呼び方に揃える。
export function estimateText(text: string) {
  return text.replaceAll("計算したライン","計算上の目安");
}

export type Slot = "value" | "budgetYen" | "rentMonthlyYen" | "currentHomeMonthlyYen" | "rentUntilPurchaseMonthlyYen";
export type Range = { label: string; yen: number };
export type AmountDefinition = {
  heading: string; shortName?: string; unit: string; boundary: string; ranges?: readonly Range[];
  note?: (timing: Timing | null) => string | null;
  provisionalText?: string;
  spec: NumberInputSpec | "age"; step?: number; clear?: string;
};
export type Definition = {
  key: EditableKey; heading: string; shortName?: string; description: string;
  kind: "number" | "choice" | "wish" | "text" | "values" | "next_step";
  options?: readonly { code: string; label: string; dashed?: boolean }[];
  amount?: AmountDefinition;
  monthly?: Partial<Record<Exclude<Slot, "value" | "budgetYen">, AmountDefinition>>;
  // 4Dの定義では入力時に計算形を明示する。旅行は毎年、車は10年ごと（時期なしは
  // 5年目から）、住まいは家賃でなく一度きりの総額、老後は65歳の年。other は一度きり。
  noCode?: Partial<AmountDefinition>;
  byCode?: Record<string, Partial<AmountDefinition>>;
  unknown?: boolean; undecided?: boolean; remove?: boolean; words?: boolean;
  empty?: string; calculated: boolean; automatic?: boolean;
  related?: { heading: string; current: string; open?: () => void };
  childCounts?: readonly { count: 1 | 2 | 3; label: string }[];
  itemActions?: { add: string; remove: string };
  // next_step の保存済み年月・本文がどちらも無い場合だけ使用。
  initialMonth?: string;
  monthLabel?: string; timingHeading?: string;
};

// 見出しが質問文のときは、警告・通知には項目名だけを使う。
export function shortName(def: Definition | AmountDefinition) {
  return def.shortName ?? def.heading;
}

export function amountDefinition(def: Definition, codes: readonly string[]) {
  const override = codes.length ? def.byCode?.[codes[0]] : def.noCode;
  return { ...def.amount!, ...override };
}

export function optionsFor(def: Definition) {
  const choices = [...(def.options ?? [])];
  if (def.undecided) {
    const at = choices.findIndex(c => c.code === "other");
    choices.splice(at < 0 ? choices.length : at, 0, { code: "undecided", label: "決めていない", dashed: true });
  }
  return choices;
}

export function ruleFor(key: EditableKey) {
  return Object.hasOwn(FIELD_CODE_RULES, key)
    ? FIELD_CODE_RULES[key as EditableKey & keyof typeof FIELD_CODE_RULES] : null;
}
export function validCodes(key: EditableKey, codes: readonly string[]) {
  const rule = ruleFor(key);
  if (!rule) return !codes.length;
  return codes.every(code => (rule.codes as readonly string[]).includes(code))
    && new Set(codes).size === codes.length
    && (codes.length < 2 || (!rule.single && !codes.some(c => (rule.exclusive as readonly string[]).includes(c))));
}
export const isWish = (key: EditableKey) => key === "housing" || key.startsWith("wish_");
export const isNegative = (codes: readonly string[]) =>
  codes.some(c => ["no_car", "no_children", "not_applicable", "nothing", "no_travel", "not_buy"].includes(c));

export function slots(key: EditableKey, codes: readonly string[], words: string): Slot[] {
  if (!isWish(key)) return ruleFor(key) || ["values", "next_step", "scene"].includes(key)
    || key.startsWith("story_") ? [] : ["value"];
  if (isNegative(codes) || (!codes.length && !words.trim())) return [];
  if (key !== "housing") return ["budgetYen"];
  if (codes.includes("rent")) return ["rentMonthlyYen"];
  if (codes.includes("stay_current")) return ["currentHomeMonthlyYen"];
  return codes.some(c => ["buy","replace","second_home"].includes(c))
    ? ["budgetYen", "rentUntilPurchaseMonthlyYen"] : ["budgetYen"];
}

export function timingVisible(key: EditableKey, codes: readonly string[], words: string) {
  return slots(key, codes, words).includes("budgetYen") &&
    (key === "housing" || key === "wish_car" || key === "wish_big" || codes.includes("other"));
}

export function timingHelp(key: EditableKey, codes: readonly string[], words: string) {
  if (!timingVisible(key, codes, words)) return null;
  return "時期で、必要な年収も変わります。決めていなくても大丈夫です。" +
    (key === "wish_car" && !codes.includes("other") ? "決めていなければ、今年を1年目として5年目から10年ごとに置きます。" : "");
}

export function amountHelp(config: AmountDefinition, timing: Timing | null) {
  return config.boundary + (config.note?.(timing) ?? "");
}

// 編集シートだけに表示する例。入口質問の案内・年利の仮案とは分ける。
const examplesInMan: Partial<Record<EditableKey, number>> = {
  current_income: 500, current_assets: 800, monthly_living: 25, monthly_saving: 5,
  spouse_income: 300, pension_monthly: 15, target_assets: 5000, target_income: 700,
  housing: 4000, wish_car: 300, wish_travel: 30, wish_education: 1000,
  wish_oldage: 2000, wish_big: 500,
};

export function sheetAmountExample(key: EditableKey, config: AmountDefinition) {
  if (config.spec === "age" || config.spec.kind !== "yen") return undefined;
  const man = key === "housing" && config.unit === "月" ? 10 :
    examplesInMan[key] ?? (key.endsWith("_assets") ? 1000 : 500);
  return `例：${man}万円`;
}

export function moneyText(value: number | null, auto = false) {
  if (value === null) return "";
  const fmt = (n: number) => n.toLocaleString("ja-JP");
  const man = value / 10000;
  const text = !value || value % 10000 ? fmt(value) :
    man < 10000 ? fmt(man) + "万" : fmt(Math.floor(man / 10000)) + "億" +
      (man % 10000 ? fmt(man % 10000) + "万" : "");
  return (auto ? "約" : "") + text + "円";
}
export function inputText(key: EditableKey, value: number | null) {
  if (value === null) return "";
  if (key === "age") return String(value);
  if (key === "annual_return_rate") return percentLabel(value);
  return moneyText(value);
}
export function readNumber(raw: string, spec: AmountDefinition["spec"], saved: boolean) {
  const kept = saved ? "保存してある値は、そのままです。" : "";
  if (spec === "age") {
    const text = raw.normalize("NFKC").trim();
    return /^\d+$/.test(text) && +text >= 18 && +text <= 85
      ? { ok: true as const, value: +text }
      : { ok: false as const, message: "18歳から85歳の間で入れてください。" + kept };
  }
  const result = parseNumberInput(raw, spec, reason => {
    if (reason === "yen") return "金額として読めませんでした。3000000、500万円、1.2億円のような形で入れてください。" + kept;
    if (reason === "percent") return "利回りとして読めませんでした。5 や 4.5% のように、小数第2位までの％で入れてください。" + kept;
    if (reason === "integer") return "円は整数で入れてください。" + kept;
    return spec.rangeLabel.replace(/（.*）$/, "") + "で入れてください。" + kept;
  });
  return result.ok && result.value !== null && spec.kind === "percent"
    ? { ok: true as const, value: Number((result.value / 100).toFixed(4)) } : result;
}
export function rangeLabel(def: AmountDefinition, value: number) {
  const found = def.ranges?.filter(r => r.yen === value);
  return found?.length === 1 ? found[0].label : null;
}

export function combinedSource(fields: readonly ReadField[]) {
  const sources = fields.map(displaySource);
  if (sources.every(source => source === null)) return "未確認";
  const categories = sources.map(s => s ? originCategory(s) : "未確認");
  const category = weakestOrigin(categories);
  return category === "実績" ? category : category + "を含む";
}

export const labels = {
  empty: "まだ答えていない", removed: "まだ答えていない", ageRemoved: "まだ答えていない",
  unknown: "分からない", undecided: "決めていない", pending: "未確認", auto: "仮案", legacy: "以前の入力",
  legacyHelp: "質問の形が変わる前に入れた値です。", counted: "このまま計算に入れています。",
  legacyUndecided: "質問の形が変わる前の答えです。",
  needsAnswer: "以前の入力は、書いてあったまま残しています。答え直すと、いまの答えとして置かれます。",
  pendingAnswer: "いま見えているのは以前の入力です。この項目を開いて決めるまで、いまの答えとしては置いていません。",
  pendingEmpty: "この項目を開いて決めるまで、いまの答えとしては置いていません。",
  stayPrevious: "以前入れていた金額と時期は残していますが、計算には入れていません。",
  pendingValue: "いま見えているのは以前の入力です。", pendingHelp: "この項目を開いて決めるまで、計算に入れていません。",
  needs: "以前の入力は、書いてあったまま残しています。計算には入れていません。答え直すと、計算に入れられます。",
  living: "この額に家賃などの住まいの費用が入っているかは、まだ選んでいません。この額のまま計算に入れています。",
  pair: "以前は1台分の額を聞いていました。2台分の合計を入れ直すまで、車は計算に入れていません。",
  rent: "家賃が入っていないので、住まいの費用は計算に入れていません。",
  stay: "今の家の毎月の費用が入っていないので、住まいの費用は計算に入れていません。",
  noTiming: "買う時期が入っていないので、それまでの家賃は計算に入れていません。",
  laterTiming: "買う時期を決めていない間は、それまでの家賃は計算に入れていません。",
  budget: "金額はまだ置いていません（決まったら足せます）",
  zero: "入っていないので、計算に入れていません。",
  zeroRemoved: "入っていないので、計算に入れていません。",
  zeroUnknown: "分からない間は、計算に入れていません。",
  zeroUndecided: "決めていない間は、計算に入れていません。",
  zeroPending: "この項目を開いて決めるまで、計算に入れていません。",
  after: "60歳以降の収入は、それまでの7割として仮に置いています。保つ・7割・5割から選べます。",
  later: "以前入れていた金額は残しています。決めていない間は、計算に入れていません。",
  negative: "以前入れていた金額は残しています。計算には入れていません。",
};

export function savedAmounts(f: Field): Partial<Record<Slot, number | null>> {
  if ("displayable" in f && !f.displayable) return {};
  if ("value" in f) return { value: f.value };
  if (!("budgetYen" in f)) return {};
  if (f.key !== "housing") return { budgetYen: f.budgetYen };
  return { budgetYen: f.budgetYen, rentMonthlyYen: f.rentMonthlyYen,
    currentHomeMonthlyYen: f.currentHomeMonthlyYen, rentUntilPurchaseMonthlyYen: f.rentUntilPurchaseMonthlyYen };
}

export function fieldDisplay(f: Field, def: Definition) {
  const { state, marks, key } = f;
  const source = displaySource(f);
  const category = source && originCategory(source);
  const origin = category === "回答" && f.origin === "range" ? "回答（範囲から）" : category;
  const codes: readonly string[] = "codes" in f ? f.codes : [];
  const needs = marks.includes("needs_confirmation") || !validCodes(key, codes);
  const pair = marks.includes("two_car_total_unconfirmed");
  const after = key === "income_after_60" && (state !== "confirmed" || needs || !codes.length);
  const eligible = !needs && !pair && !after && (state === "confirmed" || state === "legacy" || state === "auto");
  const amounts = savedAmounts(f);
  const entries = Object.entries(amounts) as [Slot, number | null][];
  const active = slots(key, codes, f.ownWords ?? "");
  const parts: string[] = [], previous: string[] = [], help: string[] = [];
  if (!after && !needs) {
    for (const code of codes) {
      const option = def.options?.find(o => o.code === code);
      if (option) parts.push(option.label);
    }
    if (f.key === "family" && f.childCount) {
      const count = def.childCounts?.find(c => c.count === f.childCount);
      if (count) parts.push(count.label);
    }
    if ("timing" in f && f.timing && (key !== "wish_car" || state !== "undecided") &&
        timingVisible(key, codes, f.ownWords ?? "")) parts.push(timings[f.timing]);
  }
  if ("month" in f && f.month) parts.push(f.month);
  if ("text" in f && f.text) parts.push(f.text);
  if ("items" in f) parts.push(...f.items);
  if (!after && f.ownWords) parts.push(f.ownWords);
  let included = false;
  for (const [slot, n] of entries) {
    if (n === null) continue;
    const numeric = key === "age" || key === "annual_return_rate";
    const text = numeric ? inputText(key, n) + (key === "age" ? "歳" : "") : moneyText(n, state === "auto");
    const config = slot === "value" || slot === "budgetYen" ? amountDefinition(def, codes) : def.monthly?.[slot];
    const unit = numeric ? "" : config?.unit ?? "";
    if (!eligible || !active.includes(slot) || (slot === "rentUntilPurchaseMonthlyYen" &&
        (marks.includes("amount_unreflected") || (f.key === "housing" && f.timing === "within_1y")))) {
      previous.push(numeric ? text : "以前入れていた金額 " + unit + text);
      continue;
    }
    included = def.calculated;
    const range = !numeric && f.origin === "range" && (active.length === 1 || (config && rangeLabel(config, n)));
    parts.push((range ? "およそ" : "") + unit + text);
  }
  if (eligible && f.key === "wish_car" && active.includes("budgetYen") && usesCarPayment(codes, f.timing)) {
    parts.push(carPaymentText(f.carPaymentCode));
    if (f.carPaymentCode !== "cash") help.push("金利は含めていません。");
  }
  let badge: string | null = null;
  const zero = marks.includes("zero_for_calculation");
  if (after) {
    badge = labels.auto;
    help.push(labels.after);
  } else if (needs || pair || state === "unconfirmed") {
    badge = labels.pending;
    if (!zero) {
      const hasValue = parts.length > 0 || previous.length > 0;
      if (pair) help.push(labels.pair);
      else if (needs) help.push(def.calculated ? labels.needs : labels.needsAnswer);
      else if (def.calculated) help.push((hasValue ? labels.pendingValue : "") + labels.pendingHelp);
      else help.push(hasValue ? labels.pendingAnswer : labels.pendingEmpty);
    }
    if (needs) {
      for (const raw of [f.legacyText, "legacyTimingText" in f && f.legacyTimingText]) {
        if (raw) help.push("以前の入力：「" + raw + "」");
      }
    }
  } else if (state === null) badge = def.empty ?? labels.empty;
  else if (state === "unset") badge = key === "age" ? labels.ageRemoved : labels.removed;
  else if (state === "unknown") badge = labels.unknown;
  else if (state === "undecided") {
    badge = labels.undecided;
    if (f.source === "legacy") help.push(labels.legacyUndecided);
    if (previous.length) help.push(labels.later);
  } else if (state === "auto") badge = labels.auto;
  else if (state === "legacy") {
    badge = labels.legacy;
    help.push(marks.includes("living_housing_unconfirmed") ? labels.living :
      labels.legacyHelp + (included ? labels.counted : ""));
  }
  if (eligible && f.key === "housing" && codes.includes("stay_current")) {
    if (f.timing) previous.push(timings[f.timing]);
    if (previous.length) help.push(labels.stayPrevious);
  }
  if (eligible && previous.length && isNegative(codes)) help.push(labels.negative);
  if (zero) help.push(state === "unset" ? labels.zeroRemoved : state === "unknown" ? labels.zeroUnknown :
    state === "undecided" ? labels.zeroUndecided : needs || previous.length ? labels.zeroPending : labels.zero);
  const homeWordsLater = f.key === "housing" && state === "confirmed" && !codes.length &&
    !!f.ownWords?.trim() && f.budgetYen === null && !needs;
  if (marks.includes("budget_later") || homeWordsLater) help.push(labels.budget);
  if (marks.includes("amount_unreflected") && f.key === "housing") help.push(
    codes.includes("rent") ? labels.rent : codes.includes("stay_current") ? labels.stay :
    f.timing === "timing_undecided" ? labels.laterTiming : labels.noTiming);
  return { badge, value: parts.join("・"), previous, help, included, origin, category };
}

export function provisionalPlaceholder(f: Field, config: AmountDefinition) {
  return f.key === "annual_return_rate" && f.value === null ? config.provisionalText : undefined;
}
