import { supabase } from "./supabase";
import type { CoachResult, DocKind, ExtractDraft } from "./types";

async function invoke<T>(fn: string, body: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error("接続設定が入っていません。");
  const { data, error } = await supabase.functions.invoke(fn, { body });
  if (error) {
    // Edge Function が返した日本語メッセージを拾う
    const ctx = (error as { context?: Response }).context;
    if (ctx) {
      try {
        const j = await ctx.clone().json();
        if (j?.error) throw new Error(j.error);
      } catch (e) {
        if (e instanceof Error && e.message) throw e;
      }
    }
    throw new Error("通信で止まりました。少し待って、もう一度試してください。");
  }
  if (data?.error) throw new Error(data.error);
  return data as T;
}

export async function extractDocument(kind: DocKind, file: File): Promise<ExtractDraft> {
  if (file.size > 10 * 1024 * 1024) throw new Error("ファイルが大きすぎます（10MBまで）。");
  const buf = new Uint8Array(await file.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000)
    bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  const { draft } = await invoke<{ draft: ExtractDraft }>("extract-document", {
    kind, mimeType: file.type, dataBase64: btoa(bin), consent: true,
  });
  return draft;
}

export async function coach(
  numbers: Record<string, number>, words: Record<string, string>,
): Promise<CoachResult> {
  const { result } = await invoke<{ result: CoachResult }>("coach", {
    numbers, words, consent: true,
  });
  return result;
}
