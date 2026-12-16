// AI壁打ち。数字はルール計算値（クライアントの calc.ts）を受け取り、AIは言葉だけ生成する。
// 方針（2026-12-13決定）: 金額アップの提案はしない。「できないよ」につながるため。
// どうしたいか・どうするかを決めやすくし、ギャップの埋め方は本人が考える。AIは映し返し・問い・言葉化を担う。
// 出力中の金額が入力に無い場合は弾いて再生成し、それでもダメなら金額なしの定型に落とす。
// デプロイ: Supabaseダッシュボード Edge Functions にこのファイル全文を貼る（関数名 coach）。
// secret: GEMINI_API_KEY（必須）、GEMINI_MODEL（任意、既定 gemini-3.5-flash-lite）。

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const GEMINI_KEY = Deno.env.get("GEMINI_API_KEY") ?? "";
// gemini-2.5-flash は2026-12-01終了で本番は404だったため、公式推奨置換を明示する。
const GEMINI_MODEL = Deno.env.get("GEMINI_MODEL") ?? "gemini-3.5-flash-lite";
// 日本時間の月上限はDBが判定。入口相談と自由チャットは同じ coach 枠。

async function requireUser(req: Request): Promise<{ id: string; email: string } | Response> {
  if (!SUPABASE_URL || !ANON_KEY || !SERVICE_KEY) {
    return json({ error: "サーバーの接続設定を確認できませんでした。" }, 503);
  }
  const auth = req.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return json({ error: "ログインが必要です。" }, 401);
  let r: Response;
  try {
    r = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: ANON_KEY, Authorization: auth },
    });
  } catch {
    return json({ error: "ログイン状態を確認できませんでした。少し待って、もう一度試してください。" }, 503);
  }
  if (!r.ok) return json({ error: "ログインを確認できませんでした。" }, 401);
  let u: { id?: unknown; email?: unknown };
  try { u = await r.json(); } catch {
    return json({ error: "ログイン状態を確認できませんでした。" }, 503);
  }
  if (typeof u.id !== "string" || u.id === "" || typeof u.email !== "string" || u.email.trim() === "") {
    return json({ error: "ログイン情報を確認できませんでした。" }, 401);
  }
  return { id: u.id, email: u.email };
}
const svc = (path: string, init: RequestInit = {}) =>
  fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`,
      "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
// 招待・上限の判定は DB 関数へ寄せる。取得失敗・不正応答は「許可」にも「0件」にもしない。
async function rpc(name: string, body: Record<string, unknown>): Promise<
  { ok: true; data: unknown } | { ok: false }
> {
  if (!SUPABASE_URL || !SERVICE_KEY) return { ok: false };
  try {
    const r = await svc(`rpc/${name}`, { method: "POST", body: JSON.stringify(body) });
    if (!r.ok) {
      console.error("supabase rpc failed", name, r.status);
      return { ok: false };
    }
    return { ok: true, data: await r.json() };
  } catch {
    console.error("supabase rpc failed", name, "network");
    return { ok: false };
  }
}

// true=招待あり、false=招待なし、null=確認できない（fail-closedで503）。
// is_allowlisted は対象メールだけを大文字小文字を区別せず照会する。空リストは false。
async function checkAllowlist(email: string): Promise<boolean | null> {
  const r = await rpc("is_allowlisted", { p_email: email });
  return r.ok && typeof r.data === "boolean" ? r.data : null;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function reserveAiUsage(
  userId: string, key: string, kind: string, documentKind: string | null = null,
): Promise<{ id: string } | Response> {
  const r = await rpc("reserve_ai_usage_v2", {
    p_user_id: userId, p_key: key, p_kind: kind, p_document_kind: documentKind,
  });
  const data = r.ok ? r.data as { result?: unknown; id?: unknown } | null : null;
  switch (data?.result) {
    case "reserved":
      if (typeof data.id === "string" && uuid.test(data.id)) return { id: data.id };
      break;
    case "limit": return json({ error: "今月の壁打ち上限に達しました。" }, 429);
    case "busy": return json({ error: "別のAI処理が実行中です。完了までお待ちください。" }, 409);
    case "rate": return json({ error: "短時間に試した回数が多すぎます。時間をおいてください。" }, 429);
    case "existing_reserved": return json({ error: "この送信は処理中です。" }, 409);
    case "existing_completed": return json({ error: "この送信は処理済みです。結果は再表示できません。" }, 409);
    case "existing_failed": return json({ error: "この送信は失敗しました。新しく送信してください。" }, 409);
    case "existing_expired": return json({ error: "この送信の期限が切れました。新しく送信してください。" }, 409);
  }
  return json({ error: "利用記録を確認できませんでした。時間をおいて、もう一度試してください。" }, 503);
}

const tokenCount = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v) && v <= 2147483647 && v > 0 ? Math.floor(v) : 0;

async function finalizeAiUsage(
  id: string, status: "completed" | "failed", tokensIn = 0, tokensOut = 0,
): Promise<boolean> {
  const r = await rpc("finalize_ai_usage", {
    p_usage_id: id, p_status: status,
    p_tokens_in: tokenCount(tokensIn), p_tokens_out: tokenCount(tokensOut),
  });
  return r.ok && r.data === true;
}

// src/lib/coachCheck.ts と同じロジック（サーバーで強制する）。
// 全角数字と ¥ 表記も同じ金額として見る。漢数字や「50万」のような
// 円を省いた表記までは機械的には判定し切れない（プロンプト側でも禁止）。
function unknownAmounts(text: string, allowedYen: number[]): number[] {
  const allowed = allowedYen.filter((v) => Number.isFinite(v) && v !== 0);
  const normalized = text
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[，]/g, ",").replace(/．/g, ".").replace(/￥/g, "¥");
  const found: number[] = [];
  const re = /([0-9][0-9,]*(?:\.[0-9]+)?)\s*(億円|万円|円)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(normalized)) !== null) {
    const n = Number(m[1].replace(/,/g, ""));
    found.push(m[2] === "億円" ? n * 1e8 : m[2] === "万円" ? n * 1e4 : n);
  }
  const yenRe = /¥\s*([0-9][0-9,]*)/g;
  while ((m = yenRe.exec(normalized)) !== null) found.push(Number(m[1].replace(/,/g, "")));
  return found.filter(
    (yen) => !allowed.some((v) => Math.abs(yen - v) <= Math.max(10000, Math.abs(v) * 0.01)));
}

const SCHEMA = { type: "OBJECT", properties: {
  mirror: { type: "STRING" },
  questions: { type: "ARRAY", items: { type: "STRING" } },
  next_step_words: { type: "STRING" },
  caution: { type: "STRING", nullable: true },
} };

function buildPrompt(numbers: Record<string, number>, words: Record<string, string>, retry: boolean): string {
  return `あなたはキャリア設計の壁打ち相手です。本人の数字と言葉を受け取り、次を返してください。
- mirror: 本人が書いた言葉と数字の状況を、短く映し返す（評価しない）
- questions: 本人が「どうしたいか・どうするか」を決めやすくなる問いを2〜3個
- next_step_words: 本人が決めたことを、動き出せる具体の言葉にした一文
- caution: あれば一言。なければ null

守ること:
- 金額を増やす提案・指示をしない（年収や積立を上げよ、と言わない）。ギャップは事実として置くだけ
- 新しい金額を作らない。金額に触れる場合は、下の数字をそのまま引用する
- 数字に無い項目は未入力。0円だと推測したり、未入力の項目の金額に触れたりしない。必要な年収（required_income_yen、逆算）と本人の年収目標（target_income_yen）は別の数字として扱う
- 「〇〇しません」式の言い訳文を書かない。本人に語りかける文体で
- 無理な一気案を勧めない。段階と時間軸（1年・3年・5年・10年）の感覚を大切にする
${retry ? "- 前回の出力に入力に無い金額が含まれていました。金額は一切書かずに返してください\n" : ""}
数字（円）: ${JSON.stringify(numbers)}
本人の言葉: ${JSON.stringify(words)}`;
}

async function callGemini(prompt: string) {
  let r: Response;
  try {
    r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
    { method: "POST", signal: AbortSignal.timeout(60_000),
      headers: { "Content-Type": "application/json", "x-goog-api-key": GEMINI_KEY },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: "application/json", responseSchema: SCHEMA },
      }) },
    );
  } catch {
    console.error("gemini coach failed", "network");
    return null;
  }
  if (!r.ok) {
    console.error("gemini coach failed", r.status);
    return null;
  }
  let out: Record<string, any>;
  try { out = await r.json(); } catch { return null; }
  const parts = out?.candidates?.[0]?.content?.parts;
  const text = Array.isArray(parts) && parts.every(p => typeof p?.text === "string")
    ? parts.map(p => p.text).join("") : "";
  try {
    const parsed = JSON.parse(text) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    return { parsed: parsed as Record<string, unknown>,
      tokensIn: tokenCount(out?.usageMetadata?.promptTokenCount),
      tokensOut: tokenCount(out?.usageMetadata?.candidatesTokenCount) };
  } catch { return null; }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ error: "POSTのみ" }, 405);
  if (!GEMINI_KEY) return json({ error: "AIの設定がまだ入っていません（GEMINI_API_KEY）。" }, 503);
  const user = await requireUser(req);
  if (user instanceof Response) return user;
  const allowlisted = await checkAllowlist(user.email);
  if (allowlisted === null)
    return json({ error: "招待リストを確認できませんでした。少し待って、もう一度試してください。" }, 503);
  if (!allowlisted)
    return json({ error: "このメールアドレスは招待リストに入っていません。" }, 403);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "リクエストが読めません。" }, 400); }
  if (typeof body !== "object" || body === null || Array.isArray(body))
    return json({ error: "リクエストが読めません。" }, 400);
  if (body.consent !== true)
    return json({ error: "AIに送ることへの同意が必要です。" }, 400);
  // 画面の材料一覧（src/lib/coachMaterials.ts）にある項目だけを受け取る。
  // 任意のキーや巨大な入力でプロンプトを膨らませたり、材料表示にない
  // ものを送ったりしない。数字は本人の申告値であり、サーバー再計算ではない。
  const NUMBER_KEYS = [
    "current_income_yen", "required_income_yen", "target_income_yen", "income_gap_yen",
    "current_assets_yen", "monthly_saving_yen", "projected_assets_10y_yen",
    "target_assets_yen", "asset_gap_yen",
  ];
  const WORD_KEYS = [
    "scene", "origin", "decision_earn", "decision_use", "decision_time", "decision_goal",
  ];
  const numbers: Record<string, number> = {};
  if (body.numbers && typeof body.numbers === "object" && !Array.isArray(body.numbers)) {
    for (const k of NUMBER_KEYS) {
      const v = (body.numbers as Record<string, unknown>)[k];
      if (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 10_000_000_000_000)
        numbers[k] = v;
    }
  }
  if (Object.keys(numbers).length === 0)
    return json({ error: "壁打ちの数字がありません。" }, 400);
  const words: Record<string, string> = {};
  if (body.words && typeof body.words === "object" && !Array.isArray(body.words)) {
    for (const k of WORD_KEYS) {
      const v = (body.words as Record<string, unknown>)[k];
      if (typeof v === "string" && v.trim()) words[k] = v.trim().slice(0, 2000);
    }
  }
  const allowed = Object.values(numbers);
  // 入力と同意を検証してから予約する。金額検査の再生成も1回の壁打ちとして同じ予約に含める。
  const key = body.idempotencyKey;
  if (typeof key !== "string" || !uuid.test(key))
    return json({ error: "送信キーの形式が正しくありません。" }, 400);
  const reservation = await reserveAiUsage(user.id, key, "coach");
  if (reservation instanceof Response) return reservation;
  let tokensIn = 0;
  let tokensOut = 0;

  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await callGemini(buildPrompt(numbers, words, attempt > 0));
    if (!res) {
      await finalizeAiUsage(reservation.id, "failed", tokensIn, tokensOut);
      return json({ error: "壁打ちで止まりました。少し待って、もう一度試してください。" }, 502);
    }
    tokensIn += res.tokensIn;
    tokensOut += res.tokensOut;
    const p = res.parsed;
    const result = {
      mirror: typeof p.mirror === "string" ? p.mirror.slice(0, 2000) : "",
      questions: Array.isArray(p.questions)
        ? p.questions.filter((x): x is string => typeof x === "string")
          .slice(0, 3).map((x) => x.slice(0, 500)) : [],
      next_step_words: typeof p.next_step_words === "string" ? p.next_step_words.slice(0, 1000) : "",
      caution: typeof p.caution === "string" ? p.caution.slice(0, 500) : null,
    };
    const allText = [result.mirror, ...result.questions, result.next_step_words, result.caution ?? ""].join("\n");
    if (!allText.trim()) {
      // 空の結果を成功として返さない。
      await finalizeAiUsage(reservation.id, "failed", tokensIn, tokensOut);
      return json({ error: "壁打ちで止まりました。少し待って、もう一度試してください。" }, 502);
    }
    if (unknownAmounts(allText, allowed).length === 0) {
      if (!(await finalizeAiUsage(reservation.id, "completed", tokensIn, tokensOut))) {
        return json({ error: "利用記録を確認できませんでした。時間をおいて、もう一度試してください。" }, 503);
      }
      return json({ result });
    }
    // 入力に無い金額 → 金額なしで再生成（2回目もダメなら下の定型へ）
  }
  if (!(await finalizeAiUsage(reservation.id, "failed", tokensIn, tokensOut))) {
    return json({ error: "利用記録を確認できませんでした。時間をおいて、もう一度試してください。" }, 503);
  }
  return json({ result: {
    mirror: "数字と言葉、受け取りました。ギャップは事実としてここに置いておきます。",
    questions: ["どうしたいか、一番大事なのはどれですか？", "まず何から決めると動き出せそうですか？"],
    next_step_words: "決めたことを一つ、「やること」に書いてみてください。",
    caution: null,
  } });
});
