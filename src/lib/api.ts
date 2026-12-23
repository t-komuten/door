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
