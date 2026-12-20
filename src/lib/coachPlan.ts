import { canDiscuss, entranceAnswer, type Proposal } from "./coachCheck";
import { buildCoachMaterials, type CoachMaterials } from "./coachMaterials";
import { fieldDisplay, moneyText, shortName, type Definition } from "./fieldDisplay";
import { futureDefinitions, questions, type Question } from "./fieldDefinitions";
import type { entranceView, Session } from "./entrance";
import { buildChange, enter, previewSnapshot, startDraft, warnings } from "./fieldSave";
import { minimumText, pending, usable } from "./moneyAmounts";
import { moneySummary, type MoneySummary } from "./moneySummary";
import { readPlan } from "./readAdapter";
import { EMPTY_PROFILE, type Snapshot } from "./userData";

type Item = Proposal["field_key"];
export type Topic = { topic: "monthly_step" | "target_income" | "living" | "assets" }
  | { topic: "item"; item_key: Item };

// 自由チャットの開始文・カードには入口の文脈を渡さない。
export type EntranceTopic = ReturnType<typeof entranceTopic>;
export type CoachTopic = Topic | EntranceTopic;

export function entranceTopic(s: Session, view: ReturnType<typeof entranceView>) {
  const q = s.key && questions[s.key];
  const visible: Question[] = s.single ? [] : [...view.log];
  if (s.key && (view.review || s.partial)) visible.push(s.key);
  // 吹き出しの回答部分だけ。下書き、以前の金額、状態の説明や推定を混ぜない。
  const answers = visible.flatMap(key => {
    const field = view.fields[key];
    if (field.state !== "confirmed" || (field.origin !== "direct" && field.origin !== "range") ||
      view.status.review.includes(key)) return [];
    const { value } = fieldDisplay(field, view.defs[key]);
    return value ? [{ key, heading: questions[key].heading, ...entranceAnswer(value) }] : [];
  });
  return { topic: "entrance" as const, item_key: null, entrance: {
    question_key: s.key, question_heading: q?.heading ?? null,
    help: q?.help ?? null, why: q?.why ?? null, answers,
  } };
}

function definition(m: MoneySummary, key: Item): Definition {
  return key === "target_income" ? futureDefinitions[key] : m.defs[key];
}

function name(m: MoneySummary, key: Item) {
  return key === "monthly_living" ? "続けたい暮らし" : shortName(definition(m, key));
}

// 正本から許可された材料だけを組む。未確定の値、仮の年齢、未算出の見込みを補わない。
export function materialsFor(snapshot: Snapshot, m: MoneySummary) {
  const { f, assets, input } = m;
  const decisions = readPlan(snapshot).legacyDecisions;
  return buildCoachMaterials({
    profile: { ...EMPTY_PROFILE, current_income_yen: input.currentIncomeYen,
      current_assets_yen: assets.current, monthly_saving_yen: assets.saving },
    assumptions: {
      targetIncomeYen: usable(f.target_income) ?? undefined, targetAssetsYen: assets.goal ?? undefined,
      scene: pending(f.scene) ? undefined : f.scene.text ?? undefined,
      story: { origin: pending(f.story_origin) ? undefined : f.story_origin.text ?? undefined },
      decisions: Object.fromEntries(Object.entries(decisions).filter(([, value]) => value !== null)),
    },
    requiredIncomeYen: m.income ? m.result.actual!.requiredYen : null,
    projectedAssets10yYen: assets.forecast?.raw.totalYen ?? null,
    assetGapYen: assets.forecast?.diff ?? null,
  });
}

// 開始文は表示専用。履歴・許可金額には含めない。未設定時と項目別は文言レビュー用の仮置き。
export function opening(topic: Topic, m: MoneySummary, materials: CoachMaterials) {
  const { numbers, words } = materials;
  switch (topic.topic) {
    case "monthly_step": {
      const quote = words.scene ?? words.origin;
      return { title: "今月の一歩", chips: ["今月、何から始めよう", "10年後の姿がまだぼんやりしている", "仕事の幅を広げたい"],
        text: "こんにちは。あなたの計画を見ながら話せます。\n" +
          (quote ? "「" + quote + "」——" : "") + "いま、この道のどこが気になっていますか？" };
    }
    case "target_income": {
      const income = m.income;
      const current = numbers.current_income_yen;
      const source = fieldDisplay(m.f.current_income, m.defs.current_income).category;
      return { title: "10年後の目標年収", chips: ["この数字はどこから出ているの？", "差はどう見ればいい？", "正直、遠く感じる"],
        text: income?.required && income.goal && !income.shortNote && current != null
          ? "10年後の目標年収は、計算では" + income.goal + "です。平均して必要な年収は" + income.required +
            "で、今の年収は" + moneyText(current) + "（" + source + "）。\n数字は計算が持っています。ここでは、この数字をどう受け取るかを一緒に言葉にしましょう。どこが引っかかっていますか？"
          : income?.shortNote || income?.message || m.reason || "必要な年収は、まだ出していません。" };
    }
    case "living": {
      const source = fieldDisplay(m.f.monthly_living, m.defs.monthly_living).category;
      return { title: "続けたい暮らし", chips: ["暮らしの置き方に迷っている", "今の置き方でいいか確かめたい"],
        text: m.livingMonthlyYen === null ? "続けたい暮らしは、まだ置いていません。どんな暮らしを続けたいですか？" :
          "続けたい暮らしは、月" + moneyText(m.livingMonthlyYen) + "（" + source + "）で置いています。\n" +
          "変えたくなったら、あなたの言葉で額を書いてください。変える前に、計画のどこが変わるかをカードで見せます。" };
    }
    case "assets":
      return { title: "10年後の資産", chips: ["目標の置き方に迷っている", "見込みとの差が気になる"],
        text: (m.assets.forecast ? "いまのペースの見込みは、計算では" + m.assets.forecast.text + "です。" : m.assets.reason) +
          "\n" + (numbers.target_assets_yen == null ? "目標は、置きたくなったときで大丈夫です。" :
            "自分で決めた目標は" + moneyText(numbers.target_assets_yen) + "です。\n置き直したくなったら、あなたの言葉で額を書いてください。") };
    case "item": {
      const title = name(m, topic.item_key);
      return { title, chips: ["今の置き方でいいか確かめたい", "どこから考えよう"],
        text: "「" + title + "」について、いま、どこが気になっていますか？" };
    }
  }
}

// moneySummary の不足判定と同じ正本を使う。複数の不足や逆算の対象外では一つに絞らない。
export function emptyConversation(m: MoneySummary) {
  if (!m.retired && !m.emptyExpenses) {
    if (m.age === null && m.livingMonthlyYen !== null)
      return "話を始めるには、年齢が要ります。「いまの私」タブの「" + m.defs.age.heading + "」で入れると、ここで話せるようになります。";
    if (m.age !== null && m.livingMonthlyYen === null)
      return "話を始めるには、続けたい暮らしが要ります。まとめの「続けたい暮らし」で入れると、ここで話せるようになります。";
  }
  return "話を始めるには、計画の数字が要ります。まとめで計画を入れると、ここで話せるようになります。";
}

function currentValue(m: MoneySummary, key: Item) {
  const display = fieldDisplay(m.f[key], definition(m, key));
  return display.value || display.badge || "まだ";
}

export function savedConversation(m: MoneySummary) {
  const changes = Object.keys(m.f).filter(canDiscuss).flatMap(key => {
    const f = m.f[key];
    if (f.origin !== "chat" || f.state !== "confirmed" || pending(f)) return [];
    return [name(m, key) + "を、" + currentValue(m, key) + "に変えた"];
  });
  const sentence = pending(m.f.chat_sentence) ? null : m.f.chat_sentence.text;
  return { sentence, changes };
}

// 提案は既存の編集と同じ項目単位で検証する。変更しない予算・時期・本人の言葉も引き継ぐ。
export function approval(snapshot: Snapshot, m: MoneySummary, month: string, proposal: Proposal) {
  const key = proposal.field_key;
  const f = m.f[key];
  const def = definition(m, key);
  let draft = startDraft(f, def);
  draft.state = "confirmed";
  let candidate: string;
  if (proposal.kind === "choice") {
    draft.codes = proposal.choice_codes;
    candidate = draft.codes.map(code => def.options?.find(o => o.code === code)?.label).join("、");
  } else if (proposal.kind === "amount") {
    draft = enter(draft, "value", moneyText(proposal.yen));
    candidate = (def.amount?.unit ?? "") + moneyText(proposal.yen);
  } else {
    draft.text = proposal.text;
    draft.month = month;
    candidate = proposal.text;
  }
  const built = buildChange(f, def, draft);
  const change = built.change && { ...built.change, origin: "chat" as const, state: "confirmed" as const };
  const preview = change && def.calculated && previewSnapshot(snapshot, key, change);
  const after = preview ? moneySummary(preview, month) : null;
  const beforeYen = m.income?.required && m.result.actual?.requiredYen;
  const afterYen = after?.income?.required && after.result.actual?.requiredYen;
  // 切り上げで前後が同額に見えないよう、互いの実額とも比較する。
  const required = beforeYen && afterYen && beforeYen !== afterYen
    ? { before: minimumText(beforeYen, afterYen, m.input.currentIncomeYen),
        after: minimumText(afterYen, beforeYen, after.input.currentIncomeYen) } : null;
  return { key, title: name(m, key), current: currentValue(m, key), candidate,
    notes: warnings(f, def, draft), required, change, error: built.error };
}
