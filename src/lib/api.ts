import { aiResponse, type Submit } from "./submission";
import { supabase } from "./supabase";
import type { CoachResult, DocKind, ExtractDraft } from "./types";

async function invoke<T>(submit: Submit, fn: string, body: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error("接続設定が入っていません。");
  const client = supabase;
  body = { ...body, idempotencyKey: crypto.randomUUID() };
  return submit(() => aiResponse<T>(() => client.functions.invoke(fn, { body })));
}

export async function extractDocument(submit: Submit, kind: DocKind, file: File): Promise<ExtractDraft> {
  if (file.size > 10 * 1024 * 1024) throw new Error("ファイルが大きすぎます（10MBまで）。");
  const buf = new Uint8Array(await file.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000)
    bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  const { draft } = await invoke<{ draft: ExtractDraft }>(submit, "extract-document", {
    kind, mimeType: file.type, dataBase64: btoa(bin), consent: true,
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
