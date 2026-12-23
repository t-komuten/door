import { fieldDefinitions, order, questions, type EntranceKey, type Question } from "./fieldDefinitions";
import { amountDefinition, amountHelp, fieldDisplay, inputText, isWish, labels, optionsFor, readNumber, ruleFor, slots,
  carPaymentQuestion, carPayments, timingHelp, timings, timingVisible, validCodes, type Definition,
  type AmountDefinition, type Field, type Slot } from "./fieldDisplay";
import { answer, toggleCode, buildChange, controls, hasAnswer, startDraft, type Draft, type FieldClient, type Phase } from "./fieldSave";
import { lifePlanInputFrom, readPlan, type ReadPlan } from "./readAdapter";
import { usesCarPayment } from "./lifePlanMapping";
import type { Snapshot } from "./userData";

export const copy = {
  hello: "こんにちは、D.O.O.R.です。",
  start: "一緒に、選んだ暮らしから道を置いていきましょう。まず、今のことから聞きます。選ぶだけで大丈夫です。分からないところは飛ばして、あとからでも。",
  divider: "ここからは、これから望む暮らしを聞きます。今の実績ではなく、望む形で大丈夫です。",
  thanks: "ありがとうございます。",
  reflected: "ありがとうございます。これからに反映しました。",
  first: ["最初から、チャットで答えてみる", "選ぶだけ。途中でこれからにも行けます。"],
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

export function followups(key: Question, d: Draft): Exclude<Part, "question">[] {
  if (!isWish(key) || d.state !== "confirmed") return [];
  const amounts = slots(key, d.codes, d.words);
  if (key === "wish_car" && amounts.includes("budgetYen")) return ["timing", "budgetYen", "payment"];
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

type Part = "question" | "payment" | "timing" | "abroad" | Slot;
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
  if (s.key === edited || (!s.key && edited === "values") || (s.key && hasAnswer(fields[s.key]))) {
    const next = begin(snapshot, "review", s.key ? order.indexOf(s.key) : order.length, s.single);
    return { ...next, mode: s.mode };
  }
  return { ...s, snapshot, abroad: edited === "education_abroad" || hasAnswer(fields.education_abroad) ? null : s.abroad };
}

export function choose(key: EntranceKey, d: Draft, code: string) {
  const next = code === "undecided" ? answer(d, "undecided") : toggleCode(key, d, code);
  return next.codes.includes("children") ? next : { ...next, childCount: null };
}

// 途中で選び直すときに、以前の分岐の金額や時期を新しい選択に流用しない。
export function reconsider(s: Session): Session {
  if (!s.key) return s;
  const { words, codes, state } = s.draft;
  return { ...s, draft: { ...startDraft(readPlan(s.snapshot).fields[s.key]), words, codes, state },
    part: "question", phase: { kind: "dirty" }, abroad: null };
}

export function draftText(d: Draft, def: Definition) {
  const picked = optionsFor(def).filter(o => d.codes.includes(o.code)).map(o => o.label);
  const count = def.childCounts?.find(c => c.count === d.childCount)?.label;
  const amounts = slots(def.key, d.codes, d.words).map(k => d.numbers[k].raw);
  return [...picked, count, d.words, d.state === "undecided" && labels.undecided, d.timing && timings[d.timing],
    ...amounts, def.key === "wish_car" && d.state === "confirmed" && amounts.length > 0 &&
      usesCarPayment(d.codes, d.timing) && d.carPaymentCode && carPayments[d.carPaymentCode],
    ...(def.kind === "values" ? d.items : [])].filter(Boolean).join("・");
}

export function step(s: Session, draft = s.draft, abroad = s.abroad) {
  const key = s.key;
  if (!key || reviewing(s, readPlan(s.snapshot).fields)) return { next: advance(s), save: false };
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
function reviewing(s: Session, fields: Fields) {
  return !!s.key && hasAnswer(fields[s.key]) && s.phase.kind === "clean" && !s.partial;
}

export function pending(s: Session, plan = readPlan(s.snapshot), defs = definitions(plan)) {
  const key: EntranceKey = s.partial ? "education_abroad" : s.key ?? "values";
  const draft = s.partial ? s.abroad! : s.key ? s.draft : valuesDraft(s.draft);
  const field: Field = plan.fields[key];
  const def = defs[key];
  const built = buildChange(field, def, draft);
  return { key, draft, def, field, ...built };
}

export function prompt(s: Session, defs: ReturnType<typeof fieldDefinitions>) {
  const { key, draft: d, part } = s;
  if (!key) return null;
  const def = defs[key];
  const fallback = skipLabel(key, part);
  if (part === "payment") return { kind: "payment", ...carPaymentQuestion,
    description: carPaymentQuestion.description(d.codes, d.timing), fallback } as const;
  if (part === "abroad") {
    const { heading, description } = defs.education_abroad;
    return { kind: "abroad", fallback, heading, description } as const;
  }
  if (part === "timing") return { kind: "timing", heading: def.timingHeading!,
    description: timingHelp(key, d.codes, d.words), fallback } as const;
  const question = { heading: questions[key].title, description: def.description };
  if (part === "question" && def.kind !== "number") return { kind: "choice", ...question, fallback } as const;
  const slot = part === "question" ? "value" : part;
  const config = slot === "value" || slot === "budgetYen" ? amountDefinition(def, d.codes) : def.monthly![slot]!;
  const text = slot === "value" ? question : slot === "budgetYen" ? budgetPrompt(key, d, config) :
    { heading: config.heading, description: amountHelp(config, d.timing) };
  return { kind: "number", slot, config, fallback, ...text } as const;
}

export function adjust(key: Question, config: AmountDefinition, raw: string, direction: number) {
  const age = config.spec === "age";
  if (!raw.trim()) return age ? null : inputText(key, direction > 0 ? config.step! : 0);
  const parsed = readNumber(raw, config.spec, false);
  if (!parsed.ok || parsed.value === null) return null;
  const next = inputText(key, parsed.value + direction * config.step!);
  return readNumber(next, config.spec, false).ok ? next : null;
}

export function entranceView(s: Session, openAbroad?: () => void) {
  const plan = readPlan(s.snapshot);
  const { fields } = plan;
  const defs = definitions(plan, openAbroad);
  const target = pending(s, plan, defs);
  const ui = controls(s.phase, target.def, true);
  const hasValues = hasAnswer(fields.values) && !target.draft.items.length;
  const editable = ui.editable && !s.partial;
  return { fields, defs, target, ui, hasValues, editable, review: reviewing(s, fields),
    q: prompt(s, defs), status: revisit(fields), details: draftText(target.draft, target.def),
    canFinish: !target.draft.items.length || !!target.change,
    editBubble: editable && s.phase.kind !== "rejected" && !ui.retry,
    log: order.slice(0, s.key ? progress(s) - 1 : order.length) };
}

type Action = "save" | "reload" | "keep";
export class EntranceSave {
  private busy = false;
  constructor(private client: FieldClient) {}

  leave(s: Session, navigate: (snapshot: Snapshot) => void) {
    if (this.busy || !controls(s.phase, "", true).cancel) return;
    // 競合・結果不明は次の保存前に再取得する。教育の部分保存後は留学が対象。
    this.client.abandon(pending(s).key);
    navigate(s.snapshot);
  }

  // 同じ操作からの二重送信を防ぎ、教育と留学の間にも再取得を挟む。
  async run(s: Session, publish: (s: Session) => void, action: Action = "save"): Promise<Session | null> {
    const ui = controls(s.phase, "", true);
    if (this.busy || (action === "reload" ? !ui.reload : action === "keep" ? !ui.compare :
      !ui.editable && !ui.compare)) return null;
    this.busy = true;
    try {
      for (;;) {
        const { key, change, field, draft } = pending(s);
        if ((!s.key && !draft.items.length) || action === "keep" || reviewing(s, readPlan(s.snapshot).fields)) {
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
