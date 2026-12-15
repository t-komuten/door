import type { Assumptions } from "./types";

export const NETWORK_ERROR = "通信で止まりました。少し待って、もう一度試してください。";
export const SESSION_EXPIRED = "ログインが切れました。もう一度ログインリンクを開いてください。";

export type Submit = <T>(send: () => PromiseLike<T>) => Promise<T>;

export function sessionGuard(
  owner: string, read: () => Promise<string | null>,
  current: () => boolean, expire: () => void,
): Submit {
  return async (send) => {
    let id;
    try { id = await read(); }
    catch { throw new Error(NETWORK_ERROR); }
    // セッション取得中に利用者が替わった場合、新しい画面には触れない。
    if (!current()) throw new Error(SESSION_EXPIRED);
    if (id !== owner) {
      expire();
      throw new Error(SESSION_EXPIRED);
    }
    return send();
  };
}

export function publicMessage(value: unknown, fallback = NETWORK_ERROR) {
  return typeof value === "string" && /[ぁ-んァ-ヶ一-龠]/.test(value)
    && !/\b\w*Error:|permission denied/i.test(value) ? value : fallback;
}

export async function aiResponse<T>(send: () => Promise<{ data: unknown; error: unknown }>): Promise<T> {
  let result;
  try { result = await send(); }
  catch { throw new Error(NETWORK_ERROR); }
  const { data, error } = result;
  if (error) {
    const context = (error as { context?: unknown }).context;
    let message: unknown;
    if (context instanceof Response) {
      try { message = (await context.clone().json())?.error; }
      catch { /* 応答本文を読めない場合も通信失敗として扱う */ }
    }
    throw new Error(publicMessage(message));
  }
  const message = (data as { error?: unknown } | null)?.error;
  if (message) throw new Error(publicMessage(message));
  return data as T;
}

type TextFields = NonNullable<Assumptions["exportProfile"]>;
export function exportStatus(local: TextFields, confirmed: TextFields, saving: boolean) {
  const dirty = saving || (["summary", "education", "qualifications", "selfPr"] as const)
    .some((k) => (local[k] ?? "") !== (confirmed[k] ?? ""));
  return { dirty, disabled: saving || !dirty };
}
