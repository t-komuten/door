import { planYears } from "./annualCashflow";
import { FIELD_CODE_RULES } from "./fieldStates";
import { percentLabel, NUMBER_SPECS as numbers, WISH_BUDGET_SPECS as budgets } from "./format";
import { isNegative, labels, type AmountDefinition, type Definition, type Timing } from "./fieldDisplay";

export const order = [
  "age", "family", "region", "work_style", "current_income", "current_assets", "monthly_living",
  "housing", "wish_car", "wish_travel", "wish_education", "wish_oldage", "wish_big",
] as const;
export type Question = typeof order[number];
export type EntranceKey = Question | "education_abroad" | "values";

export const questions = {
  age: { heading: "今の年齢", title: "今の年齢は？",
    description: "10年後の姿と、65歳まで働く年数を考える目安にします。",
    help: "今の年齢を入れないとどうなる？", why: "今の年齢で、65歳まで働く年数と、85歳までの暮らしの年数が決まります。仮の年齢は置かないので、入れなければ必要な年収は出ません。" },
  family: { heading: "今の家族", title: "今、一緒に暮らしているのは？",
    description: "人数ではなく、一緒に暮らしている人を選んでください。子どもの数は任意です。",
    help: "答えたくないときは？", why: "今一緒に暮らしている人から、これから続けたい暮らしの目安を考えるためです。目安が1つに決まらない形では、数字を発明しません。これからの家族の形を決める質問ではありません。" },
  region: { heading: "今住んでいる地域", title: "今、住んでいる地域は？",
    description: "暮らしの費用の目安を出すときに使います。",
    help: "答えたくないときは？", why: "今住んでいる地域から、これから続けたい暮らしの目安を出すためです。これから住む場所や、家の予算を決める質問ではありません。" },
  work_style: { heading: "今の働き方", title: "今の働き方は？",
    description: "今の現在地として置きます。重なっているものは、そのまま選べます。",
    help: "経歴もここで聞くの？", why: "今の現在地を置くためです。計算には使っていません。経歴は書類から読み取る方が楽なので、ここでは聞きません。" },
  current_income: { heading: "今の年収", title: "今の年収は、だいたいどれくらい？",
    description: "直近1年分の概算で大丈夫です。複数の収入があれば、税金などを引く前の合計で選んでください。",
    help: "答えたくないときは？", why: "今の年収と、選んだ暮らしに必要な年収との差を見るためです。必要な年収そのものの計算には入りません。" },
  current_assets: { heading: "今の資産", title: "今の資産は、だいたいどれくらい？",
    description: "いま持っている預金・投資などの合計です。住宅ローンなどの借入は、ここでは引かずに選んでください。",
    help: "答えたくないときは？", why: "今の資産として、10年後の見込みと、逆算で引く分に使います。" },
  monthly_living: { heading: "これから続けたい暮らし", title: "これから続けたい暮らしは、月にいくらくらい？",
    description: "今の支出の実績ではなく、これから続けたい毎月の暮らしの目安です。家賃や住宅ローンなどの住まいの費用は含めずに選んでください。住まい・旅行・教育などの大きな出費は、あとで別に聞きます。",
    help: "生活費ってどこまで含めるの？", why: "これから続けたい毎月の暮らしが、逆算の土台です。家や旅行・教育などの大きな出費は別に置いて、必要な年収を出します。" },
  housing: { heading: "これからの家", title: "これから、家はどうしたい？",
    description: "買う・買い替える場合は、時期と総額の目安も聞きます。家そのものの総額で、車や家電・家具は含めません。",
    help: "家はまだ決めてないけど大丈夫？", why: "これから買う・買い替えると選んだ場合だけ、その総額を生涯に必要なお金に入れます。決めていなければ入れません。" },
  wish_car: { heading: "これからの車", title: "これから、車はどうしたい？",
    description: "車を持つ場合は、次に買う車の予算を聞きます。2台持ちなら、2台分の合計です。今の車を維持する場合も、次の買い替えの目安で大丈夫です。",
    help: "車はどう数えるの？", why: "これから車を持つと選んだ場合だけ入れます。1台分の目安に、台数と買い替え回数を掛けた前提を内訳に見せます。" },
  wish_travel: { heading: "これからの旅行", title: "これから、旅行は年にどれくらい行きたい？",
    description: "回数は時間軸やイメージ用で、計算は1年あたりの予算だけで出します。数年に1回なら、1年あたりに直した目安で大丈夫です。",
    help: "旅行はどう数えるの？", why: "これからの旅行を、1年あたりの予算×暮らしの年数で入れます。回数は計算に効かせず、毎月の暮らしとも別に数えています。" },
  wish_education: { heading: "これからの子どもの教育", title: "子どもの教育は、これからどこまで応援したい？",
    description: "応援する場合は、留学も含めた子ども全員分の合計を聞きます。対象がいなければ、そのまま選んでください。",
    help: "子どもがいない場合は？", why: "これから応援すると選んだ場合だけ、教育費の総額を入れます。対象がなければ何も入れません。" },
  wish_oldage: { heading: "老後の暮らし", title: "老後は、どう暮らしたい？",
    description: "通常の生活費と旅行を除く、老後全体で上乗せしたいゆとり分も聞きます。",
    help: "ゆとり分ってなに？", why: "通常の生活費と旅行とは別に、老後全体で上乗せする分だけを置くためです。なくても大丈夫です。" },
  wish_big: { heading: "これからやりたい大きなこと", title: "これからやりたい、大きなことは？",
    description: "家・車を除く、起業、学び直し、趣味など。旅行や教育で置いたものも、ここには入れません。",
    help: "特になくても大丈夫？", why: "家・車を除く大きなことがある場合だけ、その合計を入れます。特になければ、そのままで大丈夫です。" },
} satisfies Record<Question, { heading: string; title: string; description: string; help: string; why: string }>;

function options<K extends keyof typeof FIELD_CODE_RULES>(key: K, names: string[]) {
  const rule = FIELD_CODE_RULES[key];
  return rule.codes.map((code, i) => ({ code, label: names[i],
    dashed: code === "other" || isNegative([code]) || (rule.exclusive as readonly string[]).includes(code) }));
}

const choices = {
  family: options("family", ["ひとりで暮らしている", "パートナー", "子ども", "親", "きょうだい・親族", "どれも違う"]),
  region: options("region", ["東京都心", "首都圏（東京郊外・神奈川・埼玉・千葉など）", "地方都市", "地方・郊外", "どれも違う"]),
  work_style: options("work_style", ["会社員", "会社員（管理職）", "会社員（役員）", "副業・事業もしている", "自営業・フリーランス", "経営者", "今は働いていない", "どれも違う"]),
  housing: options("housing", ["買う", "買い替える", "二拠点で買う", "今の家に住み続ける", "賃貸でいく", "買わない", "どれも違う"]),
  wish_car: options("wish_car", ["今の車を維持", "買い替える", "新たに買う", "2台持ち", "持たない（カーシェア等）", "どれも違う"]),
  wish_travel: options("wish_travel", ["年1回", "年2〜3回", "年4回以上", "数年に1回", "行かない", "どれも違う"]),
  wish_education: options("wish_education", ["公立中心", "私立も視野", "大学まで応援", "大学院・専門まで応援", "子どもはいない", "対象なし", "どれも違う"]),
  wish_oldage: options("wish_oldage", ["今の水準で穏やかに", "趣味・旅行を楽しむ", "地方でゆっくり", "働きながら暮らす", "家族の近くで暮らす", "どれも違う"]),
  wish_big: options("wish_big", ["特になし", "家電・家具などの大きな買い替え", "趣味・推し活", "起業・事業への投資", "資格・学び直し", "どれも違う"]),
  education_abroad: options("education_abroad", ["留学させたい", "本人が望めば応援", "考えていない"]),
};

const man = 10_000;
const ranges = (...pairs: [string, number][]) => pairs.map(([label, n]) => ({ label, yen: n * man }));
const amounts = {
  income: ranges(["〜400万円", 350], ["400〜600万円", 500], ["600〜800万円", 700], ["800〜1,000万円", 900], ["1,000〜1,500万円", 1200], ["1,500万円〜", 1800]),
  assets: ranges(["〜100万円", 50], ["100〜500万円", 300], ["500〜1,000万円", 750], ["1,000〜3,000万円", 2000], ["3,000〜5,000万円", 4000], ["5,000万円〜1億円", 7500], ["1億円〜", 12000]),
  living: ranges(["〜25万円", 22], ["25〜35万円", 30], ["35〜50万円", 42], ["50〜70万円", 60], ["70〜100万円", 85], ["100万円〜", 110]),
  house: ranges(["〜3,000万円", 2500], ["3,000〜5,000万円", 4000], ["5,000〜8,000万円", 6500], ["8,000万〜1.2億円", 10000], ["1.2億〜1.6億円", 14000], ["1.6億円〜", 18000]),
  car: ranges(["〜200万円", 150], ["200〜400万円", 300], ["400〜600万円", 500], ["600〜900万円", 750], ["900万円〜", 1100]),
  travel: ranges(["年30万円", 30], ["年50万円", 50], ["年100万円", 100], ["年150万円", 150], ["年300万円", 300]),
  education: ranges(["〜500万円", 400], ["500〜1,000万円", 750], ["1,000〜2,000万円", 1500], ["2,000〜3,000万円", 2500], ["3,000万円〜", 4000]),
  oldage: ranges(["ゆとり費なし", 0], ["500万円", 500], ["1,000万円", 1000], ["3,000万円", 3000], ["5,000万円〜", 6000]),
  big: ranges(["〜300万円", 200], ["300〜500万円", 400], ["500〜1,000万円", 750], ["1,000〜3,000万円", 2000], ["3,000万円〜", 4000]),
  rent: ranges(["〜8万円", 7], ["8〜12万円", 10], ["12〜18万円", 15], ["18〜25万円", 21], ["25万円〜", 30]),
  pair: ranges(["〜400万円", 300], ["400〜700万円", 550], ["700〜1,000万円", 850], ["1,000〜1,500万円", 1200], ["1,500万円〜", 1800]),
};

const years = { within_1y: 1, within_3y: 3, within_5y: 5, within_10y: 10, timing_undecided: null };
const year = (t: Timing | null) => t && years[t];
const once = (t: Timing | null) => year(t) ? "選んだ時期に、一度きりの総額として置きます。" :
  "時期が決まっていなくても、一度きりの総額として生涯に必要なお金に入れています。";
const total = { heading: "全部で、だいたいどれくらい？", boundary: "毎月の額ではなく、全部でいくらかです。", note: once };
const monthly = { spec: numbers.monthlyYen, unit: "月", step: man, ranges: amounts.rent, clear: "入れずに進む" };

export function fieldDefinitions(age: number | null, abroad?: Definition["related"]): Record<EntranceKey, Definition> {
  const base = (key: Question, kind: Definition["kind"]): Definition => ({
    key, kind, heading: questions[key].heading, description: questions[key].description,
    calculated: kind !== "choice", remove: true, unknown: false, undecided: kind === "wish",
    words: kind === "choice" || kind === "wish", options: choices[key as keyof typeof choices],
  });
  function numeric(key: Question, spec: AmountDefinition["spec"], step: number, ranges?: AmountDefinition["ranges"]): Definition {
    return { ...base(key, "number"), amount: { heading: questions[key].title, spec, step, ranges,
      unit: key === "monthly_living" ? "月" : "", boundary: "" } };
  }
  function wish(key: Question, timingHeading: string, amount: AmountDefinition,
    other: Partial<AmountDefinition> = { note: once }, noCode: Partial<AmountDefinition> = amount): Definition {
    return { ...base(key, "wish"), amount, timingHeading, byCode: { other }, noCode };
  }
  const duration = "85歳になるまでの年数分（少なくとも10年分）";
  const ongoing = (subject: string) => (age === null ? "年齢を入れると、" + subject + "が" : subject + "が、") +
    duration + "続くものとして置きます。入れずに進むと、住まいの費用は計算に入りません。";
  function purchase(t: Timing | null) {
    const first = year(t);
    const text = age === null ? "年齢を入れると、買う時期に合わせて生涯に必要なお金へ入れます。" :
      !first ? "時期が決まっていなくても、総額は生涯に必要なお金に入れています。" :
      first < planYears(age).workingYears ? "買う年から、65歳になる前まで均等に割って置きます。" : "買う年に、まとめて置きます。";
    return text + "住宅ローンの金利と、買ったあとの税金・修繕・管理費は含めていません。";
  }
  const car = wish("wish_car", "次に車を買うのは、いつごろ？", {
    heading: "1台分は、だいたいどれくらい？", unit: "", spec: budgets.car, step: 50 * man, ranges: amounts.car,
    boundary: "車1台分の目安です。家の総額や、毎月の暮らしとは別に置きます。",
    note: t => year(t) ? "選んだ時期を最初に、10年ごとに置きます。" : "今年を1年目として5年目から、10年ごとに置きます。",
  }, { heading: total.heading, boundary: "家の総額や、毎月の暮らしとは別に置きます。",
    note: t => once(t) + "10年ごとの買い替えとしては数えません。" });
  return {
    age: numeric("age", "age", 1),
    family: { ...base("family", "choice"), childCounts: [
      { count: 1, label: "1人" }, { count: 2, label: "2人" }, { count: 3, label: "3人以上" }] },
    region: base("region", "choice"), work_style: base("work_style", "choice"),
    current_income: numeric("current_income", numbers.annualIncomeYen, 10 * man, amounts.income),
    current_assets: numeric("current_assets", numbers.assetsYen, 50 * man, amounts.assets),
    monthly_living: numeric("monthly_living", numbers.monthlyYen, man, amounts.living),
    housing: { ...wish("housing", "家は、いつごろ？", {
      heading: "家の総額は、だいたいどれくらい？", shortName: "家の総額", spec: budgets.house, step: 100 * man, ranges: amounts.house, unit: "",
      boundary: "家そのものの総額です。車や、家電・家具などの大きな買い替えは含めません。", note: purchase,
    }, total, total),
    monthly: {
      rentMonthlyYen: { ...monthly, heading: "家賃は、月にいくらくらい？", shortName: "家賃",
        boundary: "これから払っていく家賃の目安です。" + ongoing("同じ額") },
      currentHomeMonthlyYen: { ...monthly, heading: "今の家の費用は、月にいくらくらい？（任意）", shortName: "今の家の費用",
        boundary: "家賃、住宅ローンの返済、維持費など、住まいにかかる毎月の目安です。" + ongoing("入れた額") },
      rentUntilPurchaseMonthlyYen: { ...monthly, heading: "買うまでの家賃は、月にいくらくらい？（任意）", shortName: "買うまでの家賃", boundary: "",
        note: t => !t ? labels.noTiming : t === "timing_undecided" ? labels.laterTiming : t === "within_1y" ?
          "買うのが1年以内なので、それまでの家賃は計算に入れていません。入れた額は残ります。" : "買う時期までだけ、計算に入れます。" },
    } },
    wish_car: { ...car, byCode: { ...car.byCode, two_cars: {
      heading: "2台分を合わせると、買い替え1回でどれくらい？", ranges: amounts.pair,
      boundary: "入れた額をそのまま2台分として、10年ごとに置きます。", note: undefined,
    } } },
    wish_travel: wish("wish_travel", "その旅行は、いつごろ？", {
      heading: "旅行は、1年あたりどれくらい？", unit: "年", spec: budgets.travel, step: 10 * man, ranges: amounts.travel,
      boundary: "毎月の暮らしとは別です。老後のゆとり分にも含めません。",
      note: () => "1年あたりの額を、毎年かかる旅行として置きます。" + (age === null ?
        "年齢を入れると、" + duration + "で数えます。" : "85歳になるまでの年数分で、少なくとも10年分です。"),
    }, { heading: "その旅行は、全部でどれくらい？", unit: "",
      ranges: amounts.travel.map(({ label, yen }) => ({ label: label.slice(1), yen })),
      spec: { ...budgets.travel, rangeLabel: budgets.travel.rangeLabel.replace("（1年分）", "") },
      note: t => once(t) + "毎年の旅行としては数えません。" }),
    wish_education: { ...wish("wish_education", "その教育費は、いつごろ？", {
      heading: "教育費の総額は、だいたいどれくらい？", unit: "", spec: budgets.education, step: 100 * man, ranges: amounts.education,
      boundary: "子ども全員分の合計です。毎月の暮らしとは別に置きます。",
      note: () => "時期を決めずに、一度きりの総額として、生涯に必要なお金に入れています。",
    }), related: abroad ?? { heading: "留学", current: labels.empty } },
    education_abroad: { key: "education_abroad", kind: "choice", heading: "留学は、どう考えていますか？", shortName: "留学",
      description: "このあと聞く教育費の合計に含めるかどうかを考える目安です。", options: choices.education_abroad,
      unknown: false, undecided: true, words: false, remove: true, calculated: false },
    wish_oldage: wish("wish_oldage", "その分は、いつごろ？", {
      heading: "老後のゆとり分は、全部でどれくらい？", unit: "", spec: budgets.oldage, step: 100 * man, ranges: amounts.oldage,
      boundary: "通常の生活費と旅行を除く、老後全体の上乗せ分です。",
      note: () => (age === null ? "年齢を入れると、65歳の年（すでに65歳以上なら今年）" : age < 65 ? "65歳の年" : "今年") +
        "に、一度きりの総額として置きます。",
    }),
    wish_big: wish("wish_big", "大きなことは、いつごろ？", {
      heading: "その総額は、だいたいどれくらい？", unit: "", spec: budgets.big, step: 50 * man, ranges: amounts.big,
      boundary: "家・車を除きます。旅行や教育で置いたものも、ここには入れません。", note: once,
    }),
    values: { key: "values", kind: "values", heading: "大事にしたいこと（任意・いくつでも）", shortName: "大事にしたいこと",
      description: "1つに絞らなくて大丈夫です。書かなくても進めます。", itemActions: { add: "足す", remove: "外す" },
      calculated: false, remove: true, unknown: false, undecided: false, words: false },
  };
}

export const provisionalRate = 0.05;
export const pensionEnded = "年金は84歳の年までで数えているので、この計算には入っていません。";
export function moneyDefinitions(age: number | null, initialMonth: string) {
  const rate = "年" + percentLabel(provisionalRate) + "（仮案）";
  function number(key: Definition["key"], heading: string, shortName: string, description: string,
    spec: AmountDefinition["spec"], unit: string, unknown = false): Definition {
    return { key, heading, shortName, description, kind: "number", calculated: key !== "target_assets",
      remove: true, unknown, amount: { heading: shortName, spec, unit, boundary: "" } };
  }
  const annual_return_rate = number("annual_return_rate", "資産の育ち方は、年どれくらい？", "資産の育ち方",
    "資産の見込みだけに使います。必要な年収には入れていません。実際にどう育つかは分からないので、目安として置いてください。決めていなければ、" +
    rate + "で数えます。", numbers.annualReturnPercent, "");
  annual_return_rate.amount!.provisionalText = rate;
  return {
    income_after_60: { key: "income_after_60", heading: "60歳以降の収入は、どう置きますか？", shortName: "60歳以降の収入",
      description: "60歳から64歳までの年収を、60歳前と比べてどう置くかです。65歳からは本人の収入なしで数えます。決めていなければ、7割（仮案）で数えます。",
      kind: "choice", calculated: true, options: options("income_after_60", ["保つ", "7割", "5割"]), undecided: true, remove: true },
    target_assets: number("target_assets", "10年後に持っていたい資産は、どれくらい？", "資産目標",
      "資産目標は、10年後に持っていたい額です。「老後のゆとり」とは別のもので、必要な年収には足していません。", numbers.assetsYen, ""),
    monthly_saving: number("monthly_saving", "毎月の積立は、いまどれくらい？（任意）", "毎月の積立",
      "いま積み立てている額を、そのまま入れてください。入れなければ、積立なしの見込みのままです。", numbers.monthlyYen, "月"),
    annual_return_rate,
    pension_monthly: number("pension_monthly", "年金は、月にいくらくらい？（任意）", "年金",
      (age !== null && age >= 65 ? "いま受け取っている" : "65歳から受け取る") + "年金の、毎月の目安です。分からなければ、「分からない」で大丈夫です。" +
      (age !== null && age >= 85 ? pensionEnded : ""), numbers.monthlyYen, "月", true),
    spouse_income: number("spouse_income", "配偶者の手取りは、年にいくらくらい？（任意）", "配偶者の手取り",
      "働く年数のあいだ、入れた額をそのまま足します。いなければ、入れなくて大丈夫です。", numbers.annualIncomeYen, "年", true),
    next_step: { key: "next_step", heading: "今月は、どんな一歩にしますか？", shortName: "今月の一歩",
      description: "", kind: "next_step", monthLabel: "年月", initialMonth, calculated: false, remove: true, unknown: true },
  } satisfies Record<string, Definition>;
}

// 必要な年収とは別に、本人が置いた数字と言葉だけを扱う。
export const futureYears = [1, 3, 5] as const;
type Year = typeof futureYears[number];
export type MilestoneKey = `milestone_${Year}_${"income" | "assets"}`;
export type StoryKey = "scene" | "story_origin" | "story_now" | "story_next" | "story_ten_years";
export type FutureKey = "target_income" | MilestoneKey | StoryKey;

function milestone(year: Year, kind: "income" | "assets"): Definition {
  const assets = kind === "assets";
  const heading = year + "年後の" + (assets ? "資産" : "年収");
  return {
    key: `milestone_${year}_${kind}`, heading, kind: "number", calculated: false,
    description: (assets ? year + "年後に置く目安です。10年後の資産目標とは別に直せます。" : "") +
      "この数字は、必要な年収の計算には入れていません。",
    amount: { heading, spec: assets ? numbers.assetsYen : numbers.annualIncomeYen,
      step: (assets ? 50 : 10) * man, unit: "", boundary: "" },
  };
}

function story(key: StoryKey, heading: string): Definition {
  return { key, heading, kind: "text", calculated: false, remove: true,
    description: "この言葉は、必要な年収の計算には入れていません。" };
}

export const futureDefinitions: Record<FutureKey, Definition> = {
  target_income: { key: "target_income", kind: "number", heading: "自分で置いた10年後の年収",
    calculated: false, remove: true, empty: "まだ決めていない",
    description: "10年後に置く、あなたが決める年収です。この数字は、必要な年収の計算には入れていません。",
    amount: { heading: "自分で置いた10年後の年収", spec: numbers.annualIncomeYen, step: 10 * man, unit: "", boundary: "" } },
  milestone_1_income: milestone(1, "income"), milestone_1_assets: milestone(1, "assets"),
  milestone_3_income: milestone(3, "income"), milestone_3_assets: milestone(3, "assets"),
  milestone_5_income: milestone(5, "income"), milestone_5_assets: milestone(5, "assets"),
  scene: story("scene", "10年後の場面"), story_origin: story("story_origin", "設計の原点"),
  story_now: story("story_now", "いま"), story_next: story("story_next", "次の一歩"),
  story_ten_years: story("story_ten_years", "10年後"),
};
