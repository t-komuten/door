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

export async function coach(
  submit: Submit, numbers: Record<string, number>, words: Record<string, string>,
): Promise<CoachResult> {
  const { result } = await invoke<{ result: CoachResult }>(submit, "coach", {
    numbers, words, consent: true,
  });
  return result;
}
