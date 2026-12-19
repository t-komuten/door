import { FIELD_CODE_RULES } from "./fieldStates";

// ダッシュボードに単体で貼る coach と同じ検査。tests/aiEdge.mjs で両方を照合する。
export function extractAmountsYen(text: string): number[] {
  // 全角数字と ¥ 表記も同じ金額として見る（coach 関数側と同じ）。
  const normalized = text
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[，]/g, ",").replace(/．/g, ".").replace(/￥/g, "¥")
    // 「￥40万円」の40を別の40円として許可しない。
    .replace(/¥\s*(?=[0-9][0-9,]*(?:\.[0-9]+)?\s*(?:億円|万円|円))/g, "");
  const out: number[] = [];
  const re = /([0-9][0-9,]*(?:\.[0-9]+)?)\s*(億円|万円|円)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(normalized)) !== null) {
    // 1.13万円などは小数の乗算誤差で円の完全一致が崩れないようにする。
    const scale = m[2] === "億円" ? "e8" : m[2] === "万円" ? "e4" : "";
    out.push(Number(m[1].replace(/,/g, "") + scale));
  }
  const yenRe = /¥\s*([0-9][0-9,]*)/g;
  while ((m = yenRe.exec(normalized)) !== null) out.push(Number(m[1].replace(/,/g, "")));
  return out;
}
export function unknownAmounts(text: string, allowedYen: number[]): number[] {
  const allowed = allowedYen.filter((v) => Number.isFinite(v) && v !== 0);
  return extractAmountsYen(text).filter(
    (a) => !allowed.some((v) => Math.abs(a - v) <= Math.max(10000, Math.abs(v) * 0.01)),
  );
}

const CHOICE_FIELDS = [
  "family", "region", "work_style", "housing", "wish_car", "wish_travel",
  "wish_education", "education_abroad", "wish_oldage", "wish_big", "income_after_60",
] as const;
const AMOUNT_FIELDS = [
  "current_income", "current_assets", "monthly_saving", "monthly_living",
  "target_income", "target_assets", "pension_monthly", "spouse_income",
] as const;

export type Proposal =
  | { field_key: typeof CHOICE_FIELDS[number]; kind: "choice"; choice_codes: string[] }
  | { field_key: typeof AMOUNT_FIELDS[number]; kind: "amount"; yen: number }
  | { field_key: "next_step"; kind: "text"; text: string };

type Message = { role: "user" | "assistant"; text: string };

// 不正な要素を除いてから直近40件。サロゲートペアの途中では切らない。
export function coachHistory(rows: unknown[]): Message[] {
  const recent: Message[] = [];
  for (let i = rows.length - 1; i >= 0 && recent.length < 40; i--) {
    const row = rows[i];
    if (!row || typeof row !== "object" || !("role" in row) || !("text" in row)) continue;
    const { role, text } = row;
    if ((role === "user" || role === "assistant") && typeof text === "string") {
      recent.push({ role, text: Array.from(text.slice(0, 4000)).slice(0, 2000).join("") });
    }
  }
  return recent.reverse();
}

export function coachAmounts(numbers: Record<string, number>, history: Message[]): number[] {
  return [...new Set([...Object.values(numbers),
    ...history.flatMap(m => m.role === "user" ? extractAmountsYen(m.text) : []),
  ])];
}

function checkProposal(value: unknown, allowed: number[], itemKey: string | null): Proposal | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const p = value as Record<string, unknown>;
  // field_key・kind・該当する値の3つだけ。出どころ・状態・候補IDや月も渡さない。
  if (Object.keys(p).length !== 3 || (itemKey !== null && itemKey !== p.field_key)) return null;
  if (p.kind === "choice") {
    const field = CHOICE_FIELDS.find(k => k === p.field_key);
    const codes = p.choice_codes;
    if (!field || !Array.isArray(codes) || !codes.length || new Set(codes).size !== codes.length) return null;
    const rule = FIELD_CODE_RULES[field];
    const choices: readonly string[] = rule.codes;
    if (!codes.every(code => choices.includes(code))) return null;
    if (codes.length > 1 && (rule.single || rule.exclusive.some(code => codes.includes(code)))) return null;
    return { field_key: field, kind: "choice", choice_codes: codes };
  }
  if (p.kind === "amount") {
    const field = AMOUNT_FIELDS.find(k => k === p.field_key);
    // 金額の提案は本文の概算許容を使わず、円単位の完全一致。
    if (!field || typeof p.yen !== "number" || !Number.isSafeInteger(p.yen)
        || p.yen < 0 || !allowed.includes(p.yen)) return null;
    return { field_key: field, kind: "amount", yen: p.yen };
  }
  if (p.kind === "text" && p.field_key === "next_step" && typeof p.text === "string" && p.text.trim()) {
    return { field_key: "next_step", kind: "text", text: p.text };
  }
  return null;
}

// 明示的な指示の固定パターンだけを検出する。言い換えを網羅する意味判定ではない。
const increase = /(?:年収|収入|積み?立て?|貯蓄|貯金|資産|金額)[^。！？?!「」]{0,40}(?:増や|引き?上げ|上げ|高め|アップ)/;
const route = /(?:転職|独立|起業|副業)(?:の開始|を開始|を始め|をスタート)?/;
const advice = /(?:しましょう|ましょう|してください|てください|した(?:ほう|方)が(?:いい|良い)|た(?:ほう|方)が(?:いい|良い)|すべき|るべき|(?:すること|すこと|ること)?を?(?:おすすめ|お勧め|お薦め|推奨)します|がおすすめ)/;
// 「〜すべきですか？」など本人の問いの引用や、映し返しは区別する。
const questionOrEcho = /(?:です)?(?:か|[?？]|」と|と(?:いう|感じて|考えて|思って))/;
const directive = new RegExp(
  `(?:${increase.source}|${route.source}を?)${advice.source}(?!${questionOrEcho.source})`,
);

export function hasCoachDirective(text: string): boolean {
  return directive.test(text.replace(/\s/g, ""));
}

// 空応答は失敗。本文・提案文の検査落ちは再生成。構造だけの不備は提案のみ外す。
export function inspectCoachResult(value: unknown, allowed: number[], itemKey: string | null) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { status: "empty" } as const;
  const p = value as Record<string, unknown>;
  const mirror = typeof p.mirror === "string" ? p.mirror.slice(0, 2000) : "";
  const questions = Array.isArray(p.questions)
    ? p.questions.filter((x): x is string => typeof x === "string")
      .slice(0, 3).map(x => x.slice(0, 500)) : [];
  const next_step_words = typeof p.next_step_words === "string" ? p.next_step_words.slice(0, 1000) : "";
  const caution = typeof p.caution === "string" ? p.caution.slice(0, 500) : null;
  const texts = [mirror, ...questions, next_step_words, caution ?? ""];
  if (!texts.some(text => text.trim())) return { status: "empty" } as const;
  const raw = p.proposal;
  if (raw && typeof raw === "object" && "text" in raw && typeof raw.text === "string") texts.push(raw.text);
  const allText = texts.join("\n");
  if (unknownAmounts(allText, allowed).length || texts.some(hasCoachDirective)) {
    return { status: "retry" } as const;
  }
  const proposal = checkProposal(raw, allowed, itemKey);
  return { status: "ok", result: { mirror, questions, next_step_words, caution, proposal } } as const;
}
