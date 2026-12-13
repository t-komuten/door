// AI壁打ち。数字はルール計算値（クライアントの calc.ts）を受け取り、AIは言葉だけ生成する。
// 方針（2026-12-13決定）: 金額アップの提案はしない。「できないよ」につながるため。
// どうしたいか・どうするかを決めやすくし、ギャップの埋め方は本人が考える。AIは映し返し・問い・言葉化を担う。
// 出力中の金額が入力に無い場合は弾いて再生成し、それでもダメなら金額なしの定型に落とす。
// デプロイ: Supabaseダッシュボード Edge Functions にこのファイル全文を貼る（関数名 coach）。
// secret: GEMINI_API_KEY（必須）、GEMINI_MODEL（任意、既定 gemini-2.5-flash）。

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
const GEMINI_MODEL = Deno.env.get("GEMINI_MODEL") ?? "gemini-2.5-flash";
const MONTHLY_LIMIT = 30;

async function requireUser(req: Request): Promise<{ id: string; email: string } | Response> {
  const auth = req.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return json({ error: "ログインが必要です。" }, 401);
  const r = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: ANON_KEY, Authorization: auth },
  });
  if (!r.ok) return json({ error: "ログインを確認できませんでした。" }, 401);
  const u = await r.json();
  return { id: u.id, email: u.email ?? "" };
}
const svc = (path: string, init: RequestInit = {}) =>
  fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`,
      "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
async function checkAllowlist(email: string): Promise<boolean> {
  const r = await svc("allowlist?select=email");
  if (!r.ok) return true;
  const rows = await r.json();
  if (!Array.isArray(rows) || rows.length === 0) return true;
  return rows.some((x: { email: string }) => x.email.toLowerCase() === email.toLowerCase());
}
async function underLimit(userId: string, kind: string, limit: number): Promise<boolean> {
  const since = new Date(); since.setUTCDate(1); since.setUTCHours(0, 0, 0, 0);
  const r = await svc(
    `ai_usage?select=id&user_id=eq.${userId}&kind=eq.${kind}&created_at=gte.${since.toISOString()}`,
    { headers: { Prefer: "count=exact", Range: "0-0" } },
  );
  const count = Number((r.headers.get("content-range") ?? "*/0").split("/")[1] ?? 0);
  return count < limit;
}

// src/lib/coachCheck.ts と同じロジック（サーバーで強制する）。
function unknownAmounts(text: string, allowedYen: number[]): number[] {
  const allowed = allowedYen.filter((v) => Number.isFinite(v) && v !== 0);
  const out: number[] = [];
  const re = /([0-9][0-9,]*(?:\.[0-9]+)?)\s*(億円|万円|円)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const n = Number(m[1].replace(/,/g, ""));
    const yen = m[2] === "億円" ? n * 1e8 : m[2] === "万円" ? n * 1e4 : n;
    if (!allowed.some((v) => Math.abs(yen - v) <= Math.max(10000, Math.abs(v) * 0.01))) out.push(yen);
  }
  return out;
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
- 「〇〇しません」式の言い訳文を書かない。本人に語りかける文体で
- 無理な一気案を勧めない。段階と時間軸（1年・3年・5年・10年）の感覚を大切にする
${retry ? "- 前回の出力に入力に無い金額が含まれていました。金額は一切書かずに返してください\n" : ""}
数字（円）: ${JSON.stringify(numbers)}
本人の言葉: ${JSON.stringify(words)}`;
}

async function callGemini(prompt: string) {
  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
    { method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": GEMINI_KEY },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: "application/json", responseSchema: SCHEMA },
      }) },
  );
  if (!r.ok) { console.error("gemini coach failed", r.status); return null; }
  const out = await r.json();
  const text = out?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("") ?? "";
  try {
    return { parsed: JSON.parse(text) as Record<string, unknown>,
      tokensIn: out?.usageMetadata?.promptTokenCount ?? 0,
      tokensOut: out?.usageMetadata?.candidatesTokenCount ?? 0 };
  } catch { return null; }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ error: "POSTのみ" }, 405);
  if (!GEMINI_KEY) return json({ error: "AIの設定がまだ入っていません（GEMINI_API_KEY）。" }, 503);
  const user = await requireUser(req);
  if (user instanceof Response) return user;
  if (!(await checkAllowlist(user.email)))
    return json({ error: "このメールアドレスは招待リストに入っていません。" }, 403);
  if (!(await underLimit(user.id, "coach", MONTHLY_LIMIT)))
    return json({ error: "今月の壁打ち上限に達しました。" }, 429);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "リクエストが読めません。" }, 400); }
  if (body.consent !== true)
    return json({ error: "AIに送ることへの同意が必要です。" }, 400);
  const numbers: Record<string, number> = {};
  if (body.numbers && typeof body.numbers === "object") {
    for (const [k, v] of Object.entries(body.numbers as Record<string, unknown>)) {
      if (typeof v === "number" && Number.isFinite(v)) numbers[k.slice(0, 40)] = v;
    }
  }
  const words: Record<string, string> = {};
  if (body.words && typeof body.words === "object") {
    for (const [k, v] of Object.entries(body.words as Record<string, unknown>)) {
      if (typeof v === "string" && v.trim()) words[k.slice(0, 40)] = v.slice(0, 2000);
    }
  }
  const allowed = Object.values(numbers);

  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await callGemini(buildPrompt(numbers, words, attempt > 0));
    if (!res) return json({ error: "壁打ちで止まりました。少し待って、もう一度試してください。" }, 502);
    const p = res.parsed;
    const result = {
      mirror: typeof p.mirror === "string" ? p.mirror : "",
      questions: Array.isArray(p.questions)
        ? p.questions.filter((x) => typeof x === "string").slice(0, 3) : [],
      next_step_words: typeof p.next_step_words === "string" ? p.next_step_words : "",
      caution: typeof p.caution === "string" ? p.caution : null,
    };
    const allText = [result.mirror, ...result.questions, result.next_step_words, result.caution ?? ""].join("\n");
    if (unknownAmounts(allText, allowed).length === 0) {
      await svc("ai_usage", { method: "POST", body: JSON.stringify({
        user_id: user.id, kind: "coach", tokens_in: res.tokensIn, tokens_out: res.tokensOut }) });
      return json({ result });
    }
    // 入力に無い金額 → 金額なしで再生成（2回目もダメなら下の定型へ）
  }
  return json({ result: {
    mirror: "数字と言葉、受け取りました。ギャップは事実としてここに置いておきます。",
    questions: ["どうしたいか、一番大事なのはどれですか？", "まず何から決めると動き出せそうですか？"],
    next_step_words: "決めたことを一つ、「やること」に書いてみてください。",
    caution: null,
  } });
});
