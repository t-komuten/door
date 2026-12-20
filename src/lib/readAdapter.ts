import { FIELD_CODE_RULES, type FieldCode, type FieldKey, type FieldStateRow,
  type DisplaySource, type FieldState } from "./fieldStates";
import type { Assumptions, Profile, WishKey } from "./types";
import type { LifePlanInput } from "./lifePlanMapping";
import { wishNotes } from "./wishNotes";

type Rule = keyof typeof FIELD_CODE_RULES;
type Labels<K extends Rule> = Record<string, readonly FieldCode<K>[] | null>;

// [] は未決定、null は要確認。空の留学回答は照合前に未回答として扱う。
const childCounts = new Map<string, 1 | 2 | 3>([
  ["夫婦＋子1人", 1], ["夫婦＋子2人", 2], ["夫婦＋子3人以上", 3],
]);
const labels = {
  family: {
    "単身": ["alone"],
    "夫婦のみ": ["partner"],
    "夫婦＋子1人": ["partner", "children"],
    "夫婦＋子2人": ["partner", "children"],
    "夫婦＋子3人以上": ["partner", "children"],
    "決めていない": [],
  } satisfies Labels<"family">,
  region: {
    "東京都心": ["tokyo_center"],
    "首都圏（東京近郊）": ["greater_tokyo"],
    "地方都市": ["regional_city"],
    "地方・郊外": ["rural_suburb"],
    "決めていない": [],
  } satisfies Labels<"region">,
  work_style: {
    "会社員": ["employee"],
    "会社員（管理職）": ["manager"],
    "会社員（役員）": ["executive"],
    "会社員＋副業・事業": ["side_business"],
    "自営業・フリーランス": ["freelance"],
    "経営者": ["business_owner"],
    "決めていない": [],
  } satisfies Labels<"work_style">,
  housing: {
    "買う": ["buy"],
    "買い替える": ["replace"],
    "二拠点で買う": ["second_home"],
    "今の家に住み続ける": ["stay_current"],
    "賃貸でいく": ["rent"],
    "買わない": ["not_buy"],
    "決めていない": [],
    "どれも違う": null,
    "買いたい": null,
    "ある": null,
  } satisfies Labels<"housing">,
  wish_car: {
    "今の車を維持": ["maintain"],
    "買い替える": ["replace"],
    "新たに買う": ["buy_new"],
    "2台持ち": ["two_cars"],
    "持たない（カーシェア等）": ["no_car"],
    "持たない": ["no_car"],
    "決めていない": [],
    "どれも違う": null,
    "持ちたい": null,
    "ある": null,
  } satisfies Labels<"wish_car">,
  wish_travel: {
    "年1回": ["yearly_1"],
    "年2〜3回": ["yearly_2_3"],
    "年4回以上": ["yearly_4_plus"],
    "数年に1回": ["every_few_years"],
    "行かない": ["no_travel"],
    "決めていない": [],
    "どれも違う": null,
    "年1回は行きたい": null,
    "たまにでいい": null,
    "ある": null,
  } satisfies Labels<"wish_travel">,
  wish_education: {
    "公立中心": ["public"],
    "私立も視野": ["private_option"],
    "大学まで応援": ["through_university"],
    "大学院・専門まで応援": ["through_graduate"],
    "子どもはいない": ["no_children"],
    "対象なし": ["not_applicable"],
    "決めていない": [],
    "どれも違う": null,
    "しっかりかけたい": null,
    "ほどほどに": null,
    "ある": null,
  } satisfies Labels<"wish_education">,
  wish_oldage: {
    "今の水準で穏やかに": ["current_level"],
    "趣味・旅行を楽しむ": ["hobbies_travel"],
    "地方でゆっくり": ["rural_slow"],
    "働きながら暮らす": ["keep_working"],
    "家族の近くで暮らす": ["near_family"],
    "決めていない": [],
    "どれも違う": null,
    "ゆとりを持ちたい": null,
    "質素でいい": null,
    "ある": null,
  } satisfies Labels<"wish_oldage">,
  wish_big: {
    "特になし": ["nothing"],
    "今はない": ["nothing"],
    "車・家電などの買い替え": ["large_replacement"],
    "趣味・推し活": ["hobby"],
    "起業・事業への投資": ["business_investment"],
    "資格・学び直し": ["learning"],
    "決めていない": [],
    "どれも違う": null,
    "ある": null,
  } satisfies Labels<"wish_big">,
  timing_code: {
    "1年以内": ["within_1y"],
    "3年以内": ["within_3y"],
    "5年以内": ["within_5y"],
    "10年以内": ["within_10y"],
    "決めていない": ["timing_undecided"],
  } satisfies Labels<"timing_code">,
  education_abroad: {
    "留学させたい": ["want"],
    "本人が望めば応援": ["if_wished"],
    "考えていない": ["not_thinking"],
    "決めていない": [],
    "": [],
  } satisfies Labels<"education_abroad">,
} as const;

export type UnreadableCode = {
  slot: "choice" | "timing" | "car_payment" | "job_content" | "usable_time" | "exclusion" | "direction" | "first_year";
  code: string;
};
export type AdapterMark = "needs_confirmation" | "living_housing_unconfirmed" |
  "two_car_total_unconfirmed" | "amount_unreflected" | "budget_later" | "zero_for_calculation";

export type ReadField<K extends FieldKey = FieldKey> = {
  key: K;
  source: "row" | "legacy" | "absent";
  state: FieldState | "legacy" | null;
  origin: FieldStateRow["origin"];
  confidence: FieldStateRow["confidence"];
  version: number | null;
  ownWords: string | null;
  legacyText: string | null;
  marks: readonly AdapterMark[];
  // 画面では印と旧ラベル・旧時期の原文で要確認を示し、内部コード自体は本人に見せない。
  unreadableCodes: readonly UnreadableCode[];
};

export function displaySource(field: ReadField): DisplaySource | null {
  if (field.source === "legacy") return "legacy";
  if (field.state === null || field.state === "legacy") return null;
  return { state: field.state, origin: field.origin };
}

function calculable(state: ReadField["state"]) {
  return state === "legacy" || state === "auto" || state === "confirmed";
}

function amount(field: ReadField & { value: number | null }) {
  return calculable(field.state) && !field.marks.includes("needs_confirmation") ? field.value : null;
}

function body(raw: unknown) {
  return typeof raw === "string" && raw.trim() ? raw : null;
}

function lookup<K extends Rule>(table: Labels<K>, label: string) {
  return Object.hasOwn(table, label) ? table[label] : null;
}

// 1項目ごとに読み取り可否と異常値を管理する。入力や状態行への書き戻しはしない。
function reader<K extends FieldKey>(key: K, row?: FieldStateRow, wish = false) {
  const legacy = !row || row.state === "unconfirmed";
  const read = legacy || calculable(row.state) || (wish && row.state === "undecided");
  // 状態行のコードを検査するかと、そのコードを回答として採用するかは別。
  const inspectChoices = row && row.state !== "unset" && row.state !== "unknown";
  const marks = new Set<AdapterMark>();
  const unreadableCodes: UnreadableCode[] = [];
  let legacyText: string | null = null;
  let undecided = false;
  const mark = (name: AdapterMark) => marks.add(name);
  function invalid() {
    mark("needs_confirmation");
    return null;
  }
  function number(raw: unknown) {
    if (!read || raw == null) return null;
    return typeof raw === "number" && Number.isFinite(raw) ? raw : invalid();
  }
  function text(raw: unknown, exact = false) {
    if (!read || raw == null || raw === "") return null;
    return typeof raw !== "string" ? invalid() : exact ? raw : body(raw);
  }
  function code<R extends Rule>(rule: R, raw: unknown, slot: UnreadableCode["slot"]): FieldCode<R> | null {
    if (slot !== "choice" && !read) return null;
    if (typeof raw !== "string") return invalid();
    const allowed: readonly string[] = FIELD_CODE_RULES[rule].codes;
    if (allowed.includes(raw)) return raw as FieldCode<R>;
    unreadableCodes.push({ slot, code: raw });
    return invalid();
  }
  function list<R extends Rule>(rule: R, raw: unknown, slot: UnreadableCode["slot"]): readonly FieldCode<R>[] {
    if ((slot !== "choice" && !read) || raw === undefined) return [];
    if (!Array.isArray(raw)) {
      invalid();
      return [];
    }
    return raw.flatMap(item => {
      const value = code(rule, item, slot);
      return value === null ? [] : [value];
    });
  }
  function choices<R extends Rule>(rule: R, raw?: unknown, table?: Labels<R>): readonly FieldCode<R>[] {
    const allowed = inspectChoices ? list(rule, row.choice_codes, "choice") : [];
    if (!legacy) return row.state === "undecided" ? [] : allowed;
    legacyText = text(raw, true);
    if (!legacyText || !table) return [];
    const found = lookup(table, legacyText);
    if (found === null) invalid();
    else if (!found.length) undecided = true;
    return found ?? [];
  }
  // 選択欄を持たない項目では、混入したコードはすべて許可外。
  if (inspectChoices && !Object.hasOwn(FIELD_CODE_RULES, key)) {
    for (const code of row.choice_codes) {
      if (typeof code === "string") unreadableCodes.push({ slot: "choice", code });
      invalid();
    }
  }
  function common(present: boolean): ReadField<K> {
    const existing = present || legacyText !== null || marks.has("needs_confirmation");
    return {
      key, source: row ? "row" : existing ? "legacy" : "absent",
      state: row?.state ?? (!existing ? null : undecided ? "undecided" : "legacy"),
      origin: row?.origin ?? null, confidence: row?.confidence ?? null,
      ownWords: body(row?.own_words), version: row?.version ?? null,
      legacyText, marks: [...marks], unreadableCodes,
    };
  }
  return { legacy, read, marks, mark, invalid, number, text, code, list, choices, common };
}

const wishNames = {
  housing: "house", wish_car: "car", wish_travel: "travel",
  wish_education: "education", wish_oldage: "oldage", wish_big: "big",
} as const satisfies Record<string, WishKey>;
type Wish = keyof typeof wishNames;

function readWish<K extends Wish>(key: K, a: Assumptions, row: FieldStateRow | undefined, table: Labels<K>) {
  const r = reader(key, row, true);
  const name: WishKey = wishNames[key] as WishKey;
  const detail = a.wantDetails?.[name] ?? {};
  const codes = r.choices(key, detail.choice, table);
  const budgetYen = r.number(detail.budgetYen);
  const legacyNote = r.text(wishNotes(name, detail).note);
  const legacyTimingText = r.legacy ? r.text(detail.timing, true) : null;
  const rent = name === "house" ? a.housingRent : undefined;
  const raw = name === "house" ? rent?.timingCode : a.wishTiming?.[name];
  let timing: FieldCode<"timing_code"> | null = null;
  if (raw !== undefined) timing = r.code("timing_code", raw, "timing");
  else if (legacyTimingText) timing = lookup<"timing_code">(labels.timing_code, legacyTimingText)?.[0] ?? r.invalid();

  const home = {
    rentMonthlyYen: r.number(rent?.monthlyRentYen),
    rentUntilPurchaseMonthlyYen: r.number(rent?.rentUntilPurchaseYen),
    currentHomeMonthlyYen: r.number(rent?.currentHomeMonthlyYen),
  };
  const hasMonthly = Object.values(home).some(v => v !== null);
  const hasAmount = budgetYen !== null || hasMonthly;
  const carPaymentCode = key === "wish_car" && a.carPaymentCode != null ?
    r.code("car_payment_code", a.carPaymentCode, "car_payment") : null;
  const present = hasAmount || timing !== null || carPaymentCode !== null || legacyNote !== null;
  const state = r.common(present).state;
  // 許可外コードを落とした結果の空配列や旧一言を、本人の確定と取り違えない。
  const wordsOnly = row?.state === "confirmed" && !row.choice_codes.length && !!body(row.own_words);
  const missingChoice = r.legacy ? !detail.choice : calculable(state) && !codes.length;
  if (missingChoice && (hasMonthly || (!wordsOnly && (budgetYen !== null || timing !== null || carPaymentCode !== null)))) r.invalid();
  const has = (value: string) => (codes as readonly string[]).includes(value);
  const twoCarTotalConfirmed = !(r.legacy && has("two_cars"));
  if (!twoCarTotalConfirmed && (budgetYen ?? 0) > 0) r.mark("two_car_total_unconfirmed");

  if (calculable(state)) {
    // 計算の rentMissing / currentHomeCostMissing は実額0円でも真。未回答の表示には使わない。
    if ((has("rent") && home.rentMonthlyYen === null) ||
        (has("stay_current") && home.currentHomeMonthlyYen === null) ||
        (["buy", "replace", "second_home"].some(has) && (home.rentUntilPurchaseMonthlyYen ?? 0) > 0 &&
          (!timing || timing === "timing_undecided"))) r.mark("amount_unreflected");
    const withoutBudget = ["rent", "stay_current", "not_buy", "no_car", "no_travel",
      "no_children", "not_applicable", "nothing"];
    const expectsBudget = codes.length ? !withoutBudget.some(has) : wordsOnly && name !== "house";
    if (expectsBudget && budgetYen === null && !r.marks.has("needs_confirmation")) {
      r.mark("budget_later");
    }
  }
  const field = { ...r.common(present), codes, budgetYen, timing, legacyTimingText, legacyNote };
  return { field, home, twoCarTotalConfirmed, carPaymentCode };
}

function readFields(profile: Profile | null, a: Assumptions, rows: readonly FieldStateRow[]) {
  const byKey = new Map(rows.map(row => [row.field_key, row]));
  const start = <K extends FieldKey>(key: K) => reader(key, byKey.get(key));
  function numeric<K extends FieldKey>(key: K, raw: unknown) {
    const r = start(key);
    const value = r.number(raw);
    if (key === "monthly_living" && r.legacy && value !== null) r.mark("living_housing_unconfirmed");
    if ((key === "pension_monthly" || key === "spouse_income") &&
        amount({ ...r.common(value !== null), value }) === null) r.mark("zero_for_calculation");
    return { ...r.common(value !== null), value };
  }
  function prose<K extends FieldKey>(key: K, raw: unknown) {
    const r = start(key);
    const text = r.text(raw);
    return { ...r.common(text !== null), text };
  }
  function selection<K extends "region" | "work_style" | "education_abroad" | "income_after_60">(
    key: K, raw?: unknown, table?: Labels<K>,
  ) {
    const r = start(key);
    const codes = r.choices(key, raw, table);
    return { ...r.common(false), codes };
  }
  function family() {
    const r = start("family");
    const label = profile?.family_type;
    const codes = r.choices("family", label, labels.family);
    let childCount: 1 | 2 | 3 | null = null;
    if (r.legacy && label) {
      childCount = childCounts.get(label) ?? null;
    } else if (r.read && a.familyChildCount !== undefined) {
      const n = a.familyChildCount;
      if (n === 1 || n === 2 || n === 3) childCount = n;
      else r.invalid();
      if (r.legacy) r.invalid();
    }
    return { ...r.common(childCount !== null), codes, childCount };
  }
  const current_income = numeric("current_income", profile?.current_income_yen);
  const current_assets = numeric("current_assets", profile?.current_assets_yen);
  const target_income = numeric("target_income", a.targetIncomeYen);
  const target_assets = numeric("target_assets", a.targetAssetsYen);
  function milestone<Y extends 1 | 3 | 5, T extends "income" | "assets">(year: Y, kind: T) {
    const r = start(`milestone_${year}_${kind}` as const);
    const value = r.number(a.milestones?.[year]?.[kind === "income" ? "incomeYen" : "assetsYen"]);
    const raw = r.read ? a.milestonesManual?.[year]?.[kind] : null;
    const manual = raw == null ? null : typeof raw === "boolean" ? raw : r.invalid();
    const common = r.common(value !== null || manual !== null);
    const current = amount(kind === "income" ? current_income : current_assets);
    const target = amount(kind === "income" ? target_income : target_assets);
    const displayable = value !== null && (common.source === "row" || manual === true ||
      ((current ?? 0) > 0 && (target ?? 0) > 0));
    return { ...common, value, manual, displayable };
  }
  function growth() {
    const r = start("income_growth");
    const codes = r.choices("income_growth");
    const value = r.number(a.incomeGrowthYenPerYear);
    const row = byKey.get("income_growth");
    if (codes.length && (value !== null || row?.state !== "confirmed" || row.origin !== "range")) r.invalid();
    if (value !== null && (!Number.isSafeInteger(value) || Math.abs(value) > 1e10)) r.invalid();
    return { ...r.common(value !== null || codes.length > 0), value, codes };
  }
  function route() {
    const r = start("route");
    const plan = a.routePlan;
    const codes = r.choices("route");
    const upliftYen = r.number(plan?.upliftYen);
    const jobContentCode = plan?.jobContentCode === undefined ? null :
      r.code("job_content_code", plan.jobContentCode, "job_content");
    const usableTimeCode = plan?.usableTimeCode === undefined ? null :
      r.code("usable_time_code", plan.usableTimeCode, "usable_time");
    const exclusionCodes = r.list("exclusion_codes", plan?.exclusionCodes, "exclusion");
    const directionCodes = r.list("direction_codes", plan?.directionCodes, "direction");
    const directionWords = r.text(plan?.directionWords);
    const firstYearCode = plan?.firstYearCode === undefined ? null :
      r.code("first_year_code", plan.firstYearCode, "first_year");
    const firstYearWords = r.text(plan?.firstYearWords);
    if ((firstYearCode === "confirmed") !== !!firstYearWords || (firstYearCode && !codes.length)) r.invalid();
    const present = upliftYen !== null || !!(jobContentCode || usableTimeCode ||
      exclusionCodes.length || directionCodes.length || directionWords);
    return { ...r.common(present), codes, upliftYen, jobContentCode, usableTimeCode,
      exclusionCodes, directionCodes, directionWords, firstYearCode, firstYearWords };
  }
  function nextStep() {
    const r = start("next_step");
    const month = r.text(a.nextStep?.month, true);
    if (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) r.invalid();
    const text = r.text(a.nextStep?.text);
    const reason = r.text(a.nextStep?.reason);
    if (reason && !(month && text)) r.invalid();
    return { ...r.common(!!(month || text)), month, text, reason };
  }
  function values() {
    const r = start("values");
    const raw = r.read ? a.importantValues : null;
    const items: string[] = [];
    if (Array.isArray(raw)) {
      for (const item of raw) {
        if (typeof item === "string") items.push(item);
        else r.invalid();
      }
    } else if (raw != null) r.invalid();
    return { ...r.common(items.length > 0), items: items as readonly string[] };
  }

  const house = readWish("housing", a, byKey.get("housing"), labels.housing);
  const car = readWish("wish_car", a, byKey.get("wish_car"), labels.wish_car);
  const title = profile?.current_job_title;
  const oldStyle = !byKey.has("current_job_title") && title && Object.hasOwn(labels.work_style, title) ? title : null;
  const abroad = wishNotes("education", a.wantDetails?.education ?? {}).studyAbroadChoice;
  return {
    age: numeric("age", profile?.age), current_income, current_assets, target_income, target_assets,
    monthly_saving: numeric("monthly_saving", profile?.monthly_saving_yen),
    income_growth: growth(),
    monthly_living: numeric("monthly_living", a.monthlyLivingYen),
    pension_monthly: numeric("pension_monthly", a.pensionMonthlyYen),
    spouse_income: numeric("spouse_income", a.spouseIncomeYen),
    annual_return_rate: numeric("annual_return_rate", a.annualReturnRate),
    family: family(), region: selection("region", profile?.region, labels.region),
    work_style: selection("work_style", oldStyle ?? profile?.legacy_work_style, labels.work_style),
    current_job_title: prose("current_job_title", oldStyle ? null : title),
    education_abroad: selection("education_abroad", abroad, labels.education_abroad),
    income_after_60: selection("income_after_60"),
    housing: { ...house.field, ...house.home },
    wish_car: { ...car.field, carPaymentCode: car.carPaymentCode, twoCarTotalConfirmed: car.twoCarTotalConfirmed },
    wish_travel: readWish("wish_travel", a, byKey.get("wish_travel"), labels.wish_travel).field,
    wish_education: readWish("wish_education", a, byKey.get("wish_education"), labels.wish_education).field,
    wish_oldage: readWish("wish_oldage", a, byKey.get("wish_oldage"), labels.wish_oldage).field,
    wish_big: readWish("wish_big", a, byKey.get("wish_big"), labels.wish_big).field,
    milestone_1_income: milestone(1, "income"), milestone_1_assets: milestone(1, "assets"),
    milestone_3_income: milestone(3, "income"), milestone_3_assets: milestone(3, "assets"),
    milestone_5_income: milestone(5, "income"), milestone_5_assets: milestone(5, "assets"),
    route: route(), next_step: nextStep(), values: values(),
    scene: prose("scene", a.scene), chat_sentence: prose("chat_sentence", a.chatSentence),
    story_origin: prose("story_origin", a.story?.origin), story_now: prose("story_now", a.story?.now),
    story_next: prose("story_next", a.story?.next), story_ten_years: prose("story_ten_years", a.story?.tenYears),
    document_invite: start("document_invite").common(false),
  } satisfies { [K in FieldKey]: ReadField<K> & Record<string, unknown> };
}

type SceneKey = "scene" | "story_ten_years" | null;
export type ReadPlan = {
  fields: ReturnType<typeof readFields>;
  currentJobTitle: string | null;
  legacyDecideFirst: string | null;
  legacyDecisions: Record<"earn" | "use" | "time" | "goal", string | null>;
  onboarded: boolean | null;
  tenYears: { primary: SceneKey; secondary: SceneKey };
};

export function readPlan(input: {
  profile: Profile | null; assumptions: Assumptions | null; fieldStates: readonly FieldStateRow[];
}): ReadPlan {
  const a = input.assumptions ?? {};
  const fields = readFields(input.profile, a, input.fieldStates);
  const scene = fields.scene.text;
  const story = fields.story_ten_years.text;

  const d = a.decisions;
  return {
    fields, currentJobTitle: fields.current_job_title.text,
    legacyDecideFirst: body(a.decideFirst),
    legacyDecisions: { earn: body(d?.earn), use: body(d?.use), time: body(d?.time), goal: body(d?.goal) },
    onboarded: typeof a.onboarded === "boolean" ? a.onboarded : null,
    tenYears: { primary: scene ? "scene" : story ? "story_ten_years" : null,
      secondary: scene && story && scene !== story ? "story_ten_years" : null },
  };
}

export function lifePlanInputFrom({ fields: f }: ReadPlan): LifePlanInput {
  const after = f.income_after_60;
  const rates = { keep: 1, seventy_percent: 0.7, fifty_percent: 0.5 } as const;
  const input: LifePlanInput = {
    age: amount(f.age), currentIncomeYen: amount(f.current_income), currentAssetsYen: amount(f.current_assets),
    incomeGrowthYenPerYear: amount(f.income_growth), targetAssetsYen: amount(f.target_assets),
    livingMonthlyYen: amount(f.monthly_living), pensionMonthlyYen: amount(f.pension_monthly) ?? 0,
    spouseIncomeYen: amount(f.spouse_income) ?? 0,
    incomeAfter60: after.state === "confirmed" && !after.marks.includes("needs_confirmation")
      ? rates[after.codes[0]] ?? null : null,
  };
  function item<C extends string>({ state, marks, codes, budgetYen, timing, ownWords }:
    ReadField & { codes: readonly C[]; budgetYen: number | null; timing: FieldCode<"timing_code"> | null }) {
    const invalid = marks.includes("needs_confirmation");
    const confirmedWords = !invalid && state === "confirmed" && !codes.length && !!ownWords;
    return { state: state!, codes: invalid ? [] : codes, budgetYen, timing,
      ...(confirmedWords ? { confirmedWords: true } : {}) };
  }
  const { housing, wish_car } = f;
  if (housing.state) input.housing = { ...item(housing), rentMonthlyYen: housing.rentMonthlyYen,
    currentHomeMonthlyYen: housing.currentHomeMonthlyYen, rentUntilPurchaseMonthlyYen: housing.rentUntilPurchaseMonthlyYen };
  if (wish_car.state) input.car = { ...item(wish_car), carPaymentCode: wish_car.carPaymentCode,
    twoCarTotalConfirmed: wish_car.twoCarTotalConfirmed };
  if (f.wish_travel.state) input.travel = item(f.wish_travel);
  if (f.wish_education.state) input.education = item(f.wish_education);
  if (f.wish_oldage.state) input.retirement = item(f.wish_oldage);
  if (f.wish_big.state) input.big = item(f.wish_big);
  return input;
}
