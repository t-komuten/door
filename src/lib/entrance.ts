import { fieldDefinitions, order, type EntranceKey, type Question } from "./fieldDefinitions";
import { amountHelp, fieldDisplay, isWish, ruleFor, slots, timingVisible, validCodes,
  type AmountDefinition, type Field, type Slot } from "./fieldDisplay";
import { answer, toggleCode, buildChange, controls, hasAnswer, startDraft, type Draft, type FieldClient, type Phase } from "./fieldSave";
import { lifePlanInputFrom, readPlan, type ReadPlan } from "./readAdapter";
import type { Snapshot } from "./userData";

export const copy = {
  hello: "こんにちは、D.O.O.R.です。",
  start: "一緒に、選んだ暮らしから道を置いていきましょう。まず、今のことから聞きます。選ぶだけで大丈夫です。分からないところは飛ばして、あとからでも。",
  divider: "ここからは、これから望む暮らしを聞きます。今の実績ではなく、望む形で大丈夫です。",
  thanks: "ありがとうございます。",
  reflected: "ありがとうございます。まとめに反映しました。",
  first: ["最初から、チャットで答えてみる", "選ぶだけ。途中でまとめにも行けます。"],
  resume: ["チャットのつづき", "答えたものは残っています。答えていない質問から、1つずつ聞きます。"],
  review: ["チャットを見直す", "答えた吹き出しを触ると、その1つだけ直せます。"],
  one: ["足りないものを1つだけ聞く", "飛ばした質問に、あとから答えられます。"],
  skip: "飛ばす", omit: "入れずに進む", later: "予算はあとで",
} as const;
export type Mode = "resume" | "review";
type Fields = ReadPlan["fields"];
export function sequence(fields: Fields, mode: Mode) {
  return order.filter(k => mode === "review" || !hasAnswer(fields[k]));
}

export function revisit(fields: Fields) {
  const missing = sequence(fields, "resume");
  const answered = order.length - missing.length;
  const review = order.filter(k => {
    const f = fields[k];
    return f.marks.some(m => m === "needs_confirmation" || m === "two_car_total_unconfirmed" ||
      m === "living_housing_unconfirmed") || ("codes" in f && !validCodes(k, f.codes));
  });
  const priority: Question[] = ["age", "monthly_living", "current_income", "housing", "current_assets"];
  const one = priority.find(k => k === "housing" ?
    fields.housing.state !== "undecided" && fields.housing.marks.includes("amount_unreflected") :
    missing.includes(k)) ?? missing[0] ?? null;
  const banner = !answered ? copy.first : missing.length ? copy.resume : null;
  const completion = !missing.length ? "答えたものは残っています。答えた吹き出しを触ると、その1つだけ直せます。" :
    (answered ? "答えたものは残っています。" : "") + "飛ばしたものは、あとから1つずつで大丈夫です。";
  return { missing, answered, review, banner, completion, one };
}

export function followups(key: Question, d: Draft): ("timing" | "abroad" | Slot)[] {
  if (!isWish(key) || d.state !== "confirmed") return [];
  const amounts = slots(key, d.codes, d.words);
  if (timingVisible(key, d.codes, d.words)) return ["timing", ...amounts];
  if (key === "wish_education" && amounts.length && d.codes.length) return ["abroad", ...amounts];
  return amounts;
}

export function budgetPrompt(key: Question, d: Draft, config: AmountDefinition) {
  const excluded: readonly string[] = ruleFor(key)?.exclusive ?? [];
  const count = d.codes.filter(c => !excluded.includes(c)).length + Number(!!d.words.trim());
  const multiple = key !== "wish_car" && count > 1;
  const heading = multiple ? "選んだこと（" + count + "つ）にあわせて、だいたいいくらくらい見込みますか？" : config.heading;
  const lead = multiple ? "カテゴリの合計1つで大丈夫です。項目ごとに分けなくて構いません。" : "だいたいで大丈夫です。";
  return { heading, description: lead + amountHelp(config, d.timing) + "決めていなければ、予算はあとで大丈夫です。" };
}

export function definitions(plan: ReadPlan, open?: () => void) {
  const defs = fieldDefinitions(lifePlanInputFrom(plan).age);
  const abroad = fieldDisplay(plan.fields.education_abroad, defs.education_abroad);
  defs.wish_education.related = { heading: "留学", current: abroad.value || abroad.badge || "", open };
  return defs;
}

type Part = "question" | "timing" | "abroad" | Slot;
export type Session = {
  snapshot: Snapshot; mode: Mode; key: Question | null; part: Part;
  draft: Draft; abroad: Draft | null; partial: boolean; phase: Phase;
  single: boolean; reflected: boolean;
};

export function begin(snapshot: Snapshot, mode: Mode, index = 0, single = false): Session {
  const fields = readPlan(snapshot).fields;
  const start = Math.max(0, Math.min(order.length, Math.trunc(index) || 0));
  const key = sequence(fields, mode).find(k => order.indexOf(k) >= start) ?? null;
  const draft = startDraft(fields[key ?? "values"]);
  if (!key) draft.items = [];
  return { snapshot, mode, key, part: "question", draft, abroad: null, partial: false,
    single, reflected: false, phase: { kind: "clean" } };
}
export function progress(s: Session) {
  return s.key ? order.indexOf(s.key) + 1 : order.length;
}
export function askOne(s: Session) {
  const key = revisit(readPlan(s.snapshot).fields).one;
  return key ? begin(s.snapshot, "review", order.indexOf(key), true) : s;
}
function advance(s: Session, snapshot = s.snapshot, saved = false): Session {
  const next = begin(snapshot, s.mode, s.single || !s.key ? order.length : progress(s));
  return { ...next, reflected: s.single && saved };
}

// 関連項目をシートで直しても、別の質問の入力途中の内容は維持する。
export function afterSheet(s: Session, snapshot: Snapshot, edited: EntranceKey): Session {
  const fields = readPlan(snapshot).fields;
  if (s.key === edited || (!s.key && edited === "values")) {
    const next = begin(snapshot, "review", s.key ? order.indexOf(s.key) : order.length, s.single);
    return { ...next, mode: s.mode };
  }
  return { ...s, snapshot, abroad: edited === "education_abroad" ? null : s.abroad,
    draft: s.key && hasAnswer(fields[s.key]) ? startDraft(fields[s.key]) : s.draft };
}

export function choose(key: EntranceKey, d: Draft, code: string) {
  const next = code === "undecided" ? answer(d, "undecided") : toggleCode(key, d, code);
  return next.codes.includes("children") ? next : { ...next, childCount: null };
}

export function step(s: Session, draft = s.draft, abroad = s.abroad) {
  const key = s.key;
  if (!key || hasAnswer(readPlan(s.snapshot).fields[key])) return { next: advance(s), save: false };
  const parts = followups(key, draft);
  const part = parts[s.part === "question" ? 0 : parts.indexOf(s.part) + 1];
  return { next: { ...s, draft, abroad, part: part ?? s.part }, save: !part };
}

export const skip = (s: Session) => advance(s);
export function skipLabel(key: Question, part: Part) {
  if (part === "timing") return null;
  if (part === "budgetYen") return copy.later;
  return key === "age" || (part !== "question" && part !== "abroad" && part !== "value") ? copy.omit : copy.skip;
}
export function valuesDraft(d: Draft) {
  return d.text === "" ? d : { ...d, items: [...d.items, d.text], text: "" };
}
export function pending(s: Session) {
  const key: EntranceKey = s.partial ? "education_abroad" : s.key ?? "values";
  const draft = s.partial ? s.abroad! : s.key ? s.draft : valuesDraft(s.draft);
  const plan = readPlan(s.snapshot);
  const field: Field = plan.fields[key];
  const def = definitions(plan)[key];
  const built = buildChange(field, def, draft);
  return { key, draft, def, field, ...built };
}

type Action = "save" | "reload" | "keep";
export class EntranceSave {
  private busy = false;
  constructor(private client: FieldClient) {}

  // 同じ操作からの二重送信を防ぎ、教育と留学の間にも再取得を挟む。
  async run(s: Session, publish: (s: Session) => void, action: Action = "save"): Promise<Session | null> {
    if (this.busy) return null;
    this.busy = true;
    try {
      for (;;) {
        const { key, change, field, draft } = pending(s);
        if ((!s.key && !draft.items.length) || action === "keep") {
          const next = advance(s);
          publish(next);
          return next;
        }
        if (!change) return null;
        const show = (phase: Phase) => publish({ ...s, phase });
        const loading = (reason: "conflict" | "uncertain" | "saved") => show({ kind: "loading", reason });
        let result: Phase;
        if (action === "reload") {
          loading(s.phase.kind === "loadFailed" ? s.phase.reason : s.phase.kind === "conflict" ? "conflict" : "uncertain");
          result = await this.client.reload();
        } else {
          show({ kind: "saving" });
          result = await this.client.save(s.snapshot, key, change, loading);
        }
        if (result.kind === "stale") return null;
        const latest = this.client.latest;
        if (!controls(result, "", true).close || !latest) {
          const updated = result.kind === "compare" || result.kind === "unchanged";
          publish({ ...s, phase: result, snapshot: updated && latest ? latest : s.snapshot });
          return null;
        }
        if (field.key === "wish_education" && s.abroad) {
          s = { ...s, snapshot: latest, partial: true, phase: { kind: "clean" } };
          // 教育の再取得で別の回答が現れたら、留学を上書きする前に見比べる。
          if (hasAnswer(readPlan(latest).fields.education_abroad)) {
            publish({ ...s, phase: { kind: "compare" } });
            return null;
          }
          action = "save";
          continue;
        }
        const next = advance(s, latest, true);
        publish(next);
        return next;
      }
    } finally { this.busy = false; }
  }
}
