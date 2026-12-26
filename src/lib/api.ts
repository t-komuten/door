import { coachHistory, inspectReflection, type ReflectionInput } from "./coachCheck";
import type { CoachMaterials } from "./coachMaterials";
import type { CoachTopic } from "./coachPlan";
import { prepareDocument } from "./documentFile";
import { aiResponse, type Submit } from "./submission";
import { supabase } from "./supabase";
import type { CoachResult, DocKind, ExtractDraft } from "./types";

async function invoke<T>(submit: Submit, fn: string, body: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error("接続設定が入っていません。");
  const client = supabase;
  if (!body.idempotencyKey) body = { ...body, idempotencyKey: crypto.randomUUID() };
  return submit(() => aiResponse<T>(() => client.functions.invoke(fn, { body })));
}

export async function extractDocument(submit: Submit, kind: DocKind, file: File, idempotencyKey = crypto.randomUUID()): Promise<ExtractDraft> {
  const prepared = await prepareDocument(file);
  const { draft } = await invoke<{ draft: ExtractDraft }>(submit, "extract-document", {
    kind, ...prepared, consent: true, idempotencyKey,
  });
  return draft;
}

export async function coach<T extends CoachTopic>(
  submit: Submit, topic: T, materials: T["topic"] extends "entrance" ? null : CoachMaterials, history: ReturnType<typeof coachHistory>,
  idempotencyKey: string,
): Promise<CoachResult> {
  const { result } = await invoke<{ result: CoachResult }>(submit, "coach", {
    ...(topic.topic === "entrance" ? {
      topic: topic.topic, item_key: null, entrance: topic.entrance, numbers: {}, words: {},
    } : {
      topic: topic.topic, ...(topic.topic === "item" && { item_key: topic.item_key }),
      numbers: materials?.numbers, words: materials?.words,
    }),
    consent: true, idempotencyKey,
    history: coachHistory(history).map(({ role, text }) => ({ role, text })),
  });
  return result;
}

// チャットの表示可否とは独立。材料の提示後に本人がAIを選んだ場合だけ呼ぶ。
export async function reflectionDraft(submit: Submit, reflection: ReflectionInput, idempotencyKey: string) {
  const { result } = await invoke<{result: unknown}>(submit, "coach", {
    topic: "reflection", reflection, consent: true, idempotencyKey,
  });
  return inspectReflection(result, reflection);
}

export type HomeTopic = "home_comment"|"milestone_draft";
// Free comments never share the plan context or history of the chat screen.
export function safeWords(text:string) {
  const plain=text.normalize("NFKC").replace(/[\s\p{Cf}]/gu,"");
  return /[¥$€£円万億兆萬百千壱弐参]|[0-9]{3}|[0-9][,.][0-9]/u.test(plain) ? "" : text.trim();
}
export async function homeResponse(submit:Submit,topic:HomeTopic,material:Record<string,unknown>) {
  const {result}=await invoke<{result?:{text?:unknown}}>(submit,"coach",{topic,material,consent:true});
  const text=result?.text;
  if (typeof text!=="string" || !safeWords(text) || /あなた|Will|Must|重要な結果|トラッキング|KR|Good|More|達成率|[0-9]/i.test(text.normalize("NFKC")) ||
    (topic==="milestone_draft" && !/^[^。.!?！？]+ている。?$/.test(text))) throw Error();
  return text;
}
