import { displaySource, type ReadField, type ReadPlan } from "./readAdapter";
import { FIELD_CODE_RULES, originCategory, weakestOrigin, type FieldKey, type FieldCode } from "./fieldStates";
import { percentLabel, type NumberInputSpec } from "./format";
export type Key = Exclude<FieldKey, "route" | "income_growth" | "document_invite" | "chat_sentence">;
export type Field = ReadPlan["fields"][Key];
export type Slot = "main" | "rent" | "until" | "current";
// 4Dの定義は入力前に計算形を明示。旅行は毎年、車は10年ごと（未指定なら5年目から）、
// 住まいは家賃でなく一度きりの総額、老後は65歳、教育・大きなこと・otherは一度きり。
export type AmountDefinition = {
  heading: string;
  unit: string;
  boundary: string;
  ranges?: readonly { label: string; yen: number }[];
};
export function amountDefinition(d: Definition, codes: readonly string[]) {
  const override = codes.length ? codes.map((c) => d.byCode?.[c]).find(Boolean) : d.withoutCode;
  return override ?? { heading: d.title, unit: d.unit, boundary: d.boundary, ranges: d.ranges };
}
export type Definition = {
  withoutCode?: AmountDefinition;
  byCode?: Record<string, AmountDefinition>;
  boundary?: string;
  key: Key;
  title: string;
  description: string;
  kind: "number" | "choice" | "wish" | "text" | "values" | "next_step";
  options?: readonly { code: string; label: string; dashed?: boolean }[];
  ranges?: readonly { label: string; yen: number }[];
  unit?: string;
  spec?: NumberInputSpec;
  step?: number;
  monthly?: Partial<Record<Exclude<Slot, "main">, string>>;
  undecided?: boolean;
  unknown?: boolean;
  remove?: boolean;
  words?: boolean;
  empty?: string;
  calculated: boolean;
  automatic?: boolean;
  related?: { title: string; current: string; open?: () => void };
};
export const timingLabels: Record<FieldCode<"timing_code">, string> = {
  within_1y: "1年以内",
  within_3y: "3年以内",
  within_5y: "5年以内",
  within_10y: "10年以内",
  timing_undecided: "決めていない",
};
export const negative = (codes: readonly string[]) =>
  codes.some((c) => ["not_buy", "no_car", "no_travel", "no_children", "not_applicable", "nothing"].includes(c));
export const buying = (codes: readonly string[]) =>
  codes.some((c) => ["buy", "replace", "second_home"].includes(c));
export const ruleFor = (
  key: Key,
): { codes: readonly string[]; exclusive: readonly string[]; single: boolean } | undefined =>
  Object.hasOwn(FIELD_CODE_RULES, key) ? FIELD_CODE_RULES[key as keyof typeof FIELD_CODE_RULES] : undefined;
export function validCodes(key: Key, codes: readonly string[]) {
  const r = ruleFor(key);
  return (
    !codes.length ||
    (!!r &&
      codes.every((c) => r.codes.includes(c)) &&
      new Set(codes).size === codes.length &&
      (codes.length === 1 || (!r.single && !codes.some((c) => r.exclusive.includes(c)))))
  );
}
export function review(f: Field) {
  return f.marks.includes("needs_confirmation") || ("codes" in f && !validCodes(f.key, f.codes));
}
export function selected(f: Field): readonly string[] {
  if (!("codes" in f) || review(f) || (f.key === "income_after_60" && f.state !== "confirmed")) return [];
  return f.codes;
}
export function money(n: number | null, auto = false) {
  if (n === null) return "";
  const fmt = (x: number) => x.toLocaleString("ja-JP");
  const oku = Math.floor(n / 1e8),
    man = (n % 1e8) / 1e4;
  return (
    (auto ? "約" : "") +
    (n === 0 || n % 10000 ? fmt(n) : (oku ? fmt(oku) + "億" : "") + (man ? fmt(man) + "万" : "")) +
    "円"
  );
}
function category(f: ReadField) {
  const source = displaySource(f);
  return source ? originCategory(source) : "未確認";
}
export function combined(fields: readonly ReadField[]) {
  const weakest = weakestOrigin(fields.map(category));
  return !fields.length || weakest === "実績" ? weakest : weakest + "を含む";
}
export const labels = {
  empty: "まだ答えていない",
  unset: "置かないことにした",
  unknown: "分からない",
  undecided: "決めていない",
  unconfirmed: "未確認",
  auto: "仮案",
  confirmed: "",
  legacy: "以前の入力",
};
const zero = {
  empty: "入っていないので、",
  unset: "置かないことにしたので、",
  unknown: "分からない間は、",
  undecided: "決めていない間は、",
  unconfirmed: "確かめるまで、",
};
export function display(f: Field, d: Definition) {
  const codes = selected(f),
    bad = review(f),
    two = f.marks.includes("two_car_total_unconfirmed");
  const state = f.state ?? "empty",
    pending = f.state === "unconfirmed";
  const after = f.key === "income_after_60" && !codes.length;
  const mark = after
    ? labels.auto
    : bad || two
      ? labels.unconfirmed
      : state === "unset" && f.key === "age"
        ? "入れないことにした"
        : state === "empty"
          ? (d.empty ?? labels.empty)
          : labels[state];
  const source = f.origin === "range" && category(f) === "回答" ? "回答（範囲から）" : category(f);
  const budget = "budgetYen" in f ? f.budgetYen : "value" in f ? f.value : null;
  const rent = codes.includes("rent"),
    stay = codes.includes("stay_current");
  const amount =
    f.key === "housing" && (rent || stay) ? (rent ? f.rentMonthlyYen : f.currentHomeMonthlyYen) : budget;
  const active = !bad && !two && !negative(codes) && ["legacy", "auto", "confirmed"].includes(state);
  const included = active && d.calculated && amount !== null;
  const previous =
    (!active || rent || stay) && budget !== null && f.key !== "age" && f.key !== "annual_return_rate"
      ? "前の金額 " + money(budget)
      : "";
  const parts = codes.map((c) => d.options?.find((o) => o.code === c)?.label);
  if ("text" in f) parts.push("month" in f ? (f.month ?? "") : "", f.text ?? "");
  if ("items" in f) parts.push(...f.items);
  if (!after) parts.push(f.ownWords ?? "");
  if (f.key === "family" && f.childCount) parts.push(f.childCount + "人");
  if (amount !== null && (active || f.key === "age" || f.key === "annual_return_rate")) {
    const match = amountDefinition(d, codes).ranges?.filter((r) => r.yen === amount);
    if (f.origin === "range" && match?.length === 1) parts.push(match[0].label);
    const unit = rent ? d.monthly?.rent : stay ? d.monthly?.current : amountDefinition(d, codes).unit;
    parts.push(
      f.key === "age"
        ? amount + "歳"
        : f.key === "annual_return_rate"
          ? percentLabel(amount)
          : (unit ? unit + " " : "") + money(amount, state === "auto"),
    );
  }
  if (active && "timing" in f && f.timing && !rent && !stay) parts.push(timingLabels[f.timing]);
  const notes: string[] = [];
  if (after) notes.push("60歳以降の収入は、それまでの7割として仮に置いています。保つ・7割・5割から選べます。");
  if (bad) {
    notes.push(
      "以前の入力は、書いてあったまま残しています。確かめるまで、計算には入れていません。答え直すと、計算に入ります。",
    );
    for (const raw of [f.legacyText, "legacyTimingText" in f && f.legacyTimingText])
      if (raw) notes.push("以前の入力：「" + raw + "」");
  } else if (two)
    notes.push(
      "以前の入力は1台分の額でした。いまは2台分を合わせて計算するので、合計が入るまで、車は計算に入れていません。",
    );
  else if (!after && pending && !f.marks.includes("zero_for_calculation"))
    notes.push(
      (amount !== null || parts.some(Boolean) ? "いま見えているのは以前の入力です。" : "") +
        "確かめるまで、計算には入れていません。",
    );
  else if (f.marks.includes("living_housing_unconfirmed"))
    notes.push(
      "この額に家賃などの住まいの費用が入っているかは、まだ確かめていません。この額のまま計算に入れています。",
    );
  else if (f.source === "legacy")
    notes.push(
      state === "undecided"
        ? "質問の形が変わる前の答えです。"
        : "質問の形が変わる前に入れた値です。" + (d.calculated && active ? "このまま計算に入れています。" : ""),
    );
  if (previous && state === "undecided")
    notes.push("前の金額は残しています。決めていない間は、計算に入れていません。");
  if (previous && negative(codes)) notes.push("前の金額は残しています。計算には入れていません。");
  if (active && f.marks.includes("budget_later")) notes.push("金額はまだ置いていません（決まったら足せます）");
  if (active && f.key === "housing") {
    if (buying(codes) && f.rentUntilPurchaseMonthlyYen !== null)
      notes.push(
        (d.monthly?.until ?? "買うまでの家賃") + " " + money(f.rentUntilPurchaseMonthlyYen, state === "auto"),
      );
    if (f.marks.includes("amount_unreflected"))
      notes.push(
        rent
          ? "家賃が入っていないので、住まいの費用は計算に入れていません。"
          : stay
            ? "今の家の月々の費用が入っていないので、住まいの費用は計算に入れていません。"
            : f.timing === "timing_undecided"
              ? "買う時期を決めていない間は、それまでの家賃は計算に入れていません。"
              : "買う時期が入っていないので、それまでの家賃は計算に入れていません。",
      );
  }
  if (f.marks.includes("zero_for_calculation"))
    notes.push(
      (bad ? zero.unconfirmed : state in zero ? zero[state as keyof typeof zero] : zero.empty) +
        "計算では0円として置いています。",
    );
  return { mark, source, value: parts.filter(Boolean).join("・"), previous, notes, included };
}
