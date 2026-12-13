// 書類 → 構造化JSON下書き。原本は保存しない（この関数を通過するだけ）。
// 認証確認 → allowlist → 明示同意 → 回数制限(ai_usage) → Gemini呼び出し → 整合チェック → 下書き返却。
// 保存はしない。ユーザーが画面で承認してから、クライアントが通常の保存で入れる。
// デプロイ: Supabaseダッシュボード Edge Functions にこのファイル全文を貼る（関数名 extract-document）。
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
const MONTHLY_LIMIT = 10;
const SKILL_CODES = ["sales","cs","hr_org","product","engineering","design","marketing","bizdev","finance","legal","operations","management","other"];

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

// allowlist に行があるときだけ招待制として強制する（空の間はログイン済み全員可）。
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
async function recordUsage(userId: string, kind: string, tokensIn: number, tokensOut: number) {
  await svc("ai_usage", { method: "POST",
    body: JSON.stringify({ user_id: userId, kind, tokens_in: tokensIn, tokens_out: tokensOut }) });
}

const CONF = { type: "STRING", enum: ["high", "medium", "low"] };
const SCHEMAS: Record<string, unknown> = {
  resume: { type: "OBJECT", properties: {
    careers: { type: "ARRAY", items: { type: "OBJECT", properties: {
      company_name: { type: "STRING", nullable: true }, title: { type: "STRING", nullable: true },
      start_ym: { type: "STRING", nullable: true }, end_ym: { type: "STRING", nullable: true },
      summary: { type: "STRING" }, achievements: { type: "ARRAY", items: { type: "STRING" } },
      confidence: CONF } } },
    skills: { type: "ARRAY", items: { type: "OBJECT", properties: {
      category_code: { type: "STRING", enum: SKILL_CODES }, note: { type: "STRING" }, confidence: CONF } } },
    current_job_title: { type: "STRING", nullable: true },
    unreadable_notes: { type: "ARRAY", items: { type: "STRING" } },
  } },
  payslip: { type: "OBJECT", properties: {
    period_ym: { type: "STRING", nullable: true },
    gross_yen: { type: "INTEGER", nullable: true },
    social_insurance_yen: { type: "INTEGER", nullable: true },
    tax_yen: { type: "INTEGER", nullable: true },
    take_home_yen: { type: "INTEGER", nullable: true },
    confidence: CONF, unreadable_notes: { type: "ARRAY", items: { type: "STRING" } },
  } },
  withholding: { type: "OBJECT", properties: {
    year: { type: "INTEGER", nullable: true },
    gross_yen: { type: "INTEGER", nullable: true },
    social_insurance_yen: { type: "INTEGER", nullable: true },
    tax_yen: { type: "INTEGER", nullable: true },
    take_home_yen: { type: "INTEGER", nullable: true },
    confidence: CONF, unreadable_notes: { type: "ARRAY", items: { type: "STRING" } },
  } },
};
const PROMPTS: Record<string, string> = {
  resume: `これは履歴書または職務経歴書です。書かれている内容だけを転記してください。
- 書かれていないことは推測しない。読めない項目は null、unreadable_notes に理由を書く
- 氏名・住所・電話番号・メールアドレス・生年月日などの識別情報は抽出しない
- 経歴は会社ごとに分け、期間は YYYY-MM 形式（在職中は end_ym を null）
- スキルは次の汎用カテゴリに当てはめる: ${SKILL_CODES.join(", ")}。本人固有の造語カテゴリを作らない
- 各項目に confidence（high/medium/low）を付ける`,
  payslip: `これは給与明細です。書かれている金額だけを転記してください。
- 対象年月（period_ym, YYYY-MM）、総支給額（gross_yen）、社会保険料合計（social_insurance_yen）、
  税金合計（tax_yen、所得税＋住民税）、差引支給額（take_home_yen）を円の整数で
- 氏名・社員番号などの識別情報は抽出しない。読めない項目は null
- confidence を付ける`,
  withholding: `これは源泉徴収票です。書かれている金額だけを転記してください。
- 対象年（year）、支払金額（gross_yen）、社会保険料等の金額（social_insurance_yen）、
  源泉徴収税額（tax_yen）を円の整数で。take_home_yen は書かれていなければ null
- 氏名・住所などの識別情報は抽出しない。読めない項目は null
- confidence を付ける`,
};

const intOrNull = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : null;
const strOrNull = (v: unknown): string | null =>
  typeof v === "string" && v.trim() !== "" ? v.trim() : null;
const conf = (v: unknown): string => (v === "high" || v === "medium" || v === "low" ? v : "low");

function sanitize(kind: string, raw: Record<string, unknown>): Record<string, unknown> {
  const notes = Array.isArray(raw.unreadable_notes)
    ? raw.unreadable_notes.filter((x) => typeof x === "string").slice(0, 10) : [];
  if (kind === "resume") {
    const careers = (Array.isArray(raw.careers) ? raw.careers : []).slice(0, 20).map((c) => {
      const o = c as Record<string, unknown>;
      return {
        company_name: strOrNull(o.company_name), title: strOrNull(o.title),
        start_ym: strOrNull(o.start_ym), end_ym: strOrNull(o.end_ym),
        summary: strOrNull(o.summary),
        achievements: Array.isArray(o.achievements)
          ? o.achievements.filter((x) => typeof x === "string").slice(0, 20) : [],
        confidence: conf(o.confidence),
      };
    });
    const skills = (Array.isArray(raw.skills) ? raw.skills : []).slice(0, 20)
      .filter((s) => SKILL_CODES.includes((s as Record<string, unknown>).category_code as string))
      .map((s) => { const o = s as Record<string, unknown>;
        return { category_code: o.category_code, note: strOrNull(o.note) ?? "", confidence: conf(o.confidence) }; });
    return { kind, careers, skills, current_job_title: strOrNull(raw.current_job_title),
      unreadable_notes: notes };
  }
  const gross = intOrNull(raw.gross_yen), si = intOrNull(raw.social_insurance_yen),
    tax = intOrNull(raw.tax_yen), take = intOrNull(raw.take_home_yen);
  let confidence = conf(raw.confidence);
  // 整合チェック: 額面 − 社保 − 税 ≒ 手取り（±2%）。外れたら信頼度を下げる。数字は直させない。
  if (gross && si != null && tax != null && take != null) {
    if (Math.abs(gross - si - tax - take) > gross * 0.02) {
      confidence = "low";
      notes.push("金額のつじつまが合わないため、確認してください。");
    }
  }
  const base = { kind, gross_yen: gross, social_insurance_yen: si, tax_yen: tax,
    take_home_yen: take, confidence, unreadable_notes: notes };
  if (kind === "payslip") {
    return { ...base, period_ym: strOrNull(raw.period_ym),
      annual_estimate: gross ? { gross_yen: gross * 12, is_estimate: true } : null };
  }
  return { ...base, year: intOrNull(raw.year) };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ error: "POSTのみ" }, 405);
  if (!GEMINI_KEY) return json({ error: "AIの設定がまだ入っていません（GEMINI_API_KEY）。" }, 503);
  const user = await requireUser(req);
  if (user instanceof Response) return user;
  if (!(await checkAllowlist(user.email)))
    return json({ error: "このメールアドレスは招待リストに入っていません。" }, 403);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "リクエストが読めません。" }, 400); }
  const kind = body.kind as string;
  const mimeType = body.mimeType as string;
  const data = body.dataBase64 as string;
  if (!SCHEMAS[kind]) return json({ error: "書類の種類が不正です。" }, 400);
  if (body.consent !== true)
    return json({ error: "AIに送ることへの同意が必要です。" }, 400);
  if (!["application/pdf", "image/png", "image/jpeg", "image/webp"].includes(mimeType))
    return json({ error: "PDFか画像（PNG/JPEG/WebP）で送ってください。" }, 400);
  if (typeof data !== "string" || data.length === 0 || data.length > 14_000_000)
    return json({ error: "ファイルが大きすぎます（10MBまで）。" }, 413);
  if (!(await underLimit(user.id, "extract", MONTHLY_LIMIT)))
    return json({ error: "今月の読み取り上限に達しました。" }, 429);

  // 同意の記録（原本は保存しない。storage_path は null）
  await svc("documents", { method: "POST", body: JSON.stringify({
    user_id: user.id, kind, storage_path: null, status: "extracted",
    consent_at: new Date().toISOString() }) });

  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
    { method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": GEMINI_KEY },
      body: JSON.stringify({
        contents: [{ parts: [
          { text: PROMPTS[kind] },
          { inlineData: { mimeType, data } },
        ] }],
        generationConfig: { responseMimeType: "application/json", responseSchema: SCHEMAS[kind] },
      }) },
  );
  if (!r.ok) {
    // 書類内容はログに出さない。ステータスのみ。
    console.error("gemini extract failed", r.status);
    return json({ error: "読み取りで止まりました。少し待って、もう一度試してください。" }, 502);
  }
  const out = await r.json();
  const text = out?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("") ?? "";
  let parsed: Record<string, unknown>;
  try { parsed = JSON.parse(text); }
  catch { return json({ error: "読み取り結果を解釈できませんでした。写真の撮り直しを試してください。" }, 502); }
  await recordUsage(user.id, "extract",
    out?.usageMetadata?.promptTokenCount ?? 0, out?.usageMetadata?.candidatesTokenCount ?? 0);
  return json({ draft: sanitize(kind, parsed) });
});
