import { FIELD_CODE_RULES } from "./fieldStates";

// ダッシュボードに単体で貼る coach と同じ検査。tests/aiEdge.mjs で両方を照合する。
// 億・万・円の順で一度だけ読む。¥が付くときだけ末尾の「円」を省ける。
const digits = String.raw`(\d[\d,]*(?:\.\d+)?)`;
// 同じ行の空白は許す。改行をまたぐ億・万は、次の桁・単位や金額の終わりを確認する。
// 次の行の「万全」「万年筆」などを金額に連結しない。「万が一」は改行がなくても別の語。
const unitGap = /(?:[^\S\r\n]*|\s+(?=[億万]\s*(?:[0-9０-９万円、。！？,!?）」』]|です|$)))/;
const okuUnit = String.raw`${unitGap.source}億`;
const manUnit = String.raw`${unitGap.source}万(?!が一)`;
const yenPattern = new RegExp(
  String.raw`(?:(¥)\s*)?(?=\d)(?:${digits}${okuUnit}\s*)?(?:${digits}${manUnit}\s*)?(?:${digits}\s*)?(円)?`,
  "g",
);
const nextUnit = new RegExp(String.raw`^(?:\s*円|${okuUnit}|${manUnit})`);

// 小数を先に浮動小数へ変換してから掛けると、1.13万円などの円単位の完全一致が崩れる。
function scaledYen(part: string | undefined, scale: number): number {
  return part === undefined ? 0 : Number(part.replace(/,/g, "") + "e" + scale);
}

export function extractAmountsYen(text: string): number[] {
  const normalized = text
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[，]/g, ",").replace(/．/g, ".").replace(/￥/g, "¥");
  const out: number[] = [];
  for (const match of normalized.matchAll(yenPattern)) {
    const [whole, prefix, oku, man, yen, suffix] = match;
    if (!prefix && !suffix) continue;
    // 「￥5万5千円」のように解釈できない単位が続くときも、手前までの断片は採らない。
    if (!suffix && normalized[match.index! + whole.length] === "千") continue;
    out.push(scaledYen(oku, 8) + scaledYen(man, 4) + scaledYen(yen, 0));
  }
  return out;
}

export function unknownAmounts(text: string, allowedYen: number[]): number[] {
  const allowed = allowedYen.filter(Number.isFinite);
  return extractAmountsYen(text).filter(a => !allowed.some(v =>
    // 0円を根拠に少額を通さず、逆に少額を根拠に0円も通さない。
    a === 0 || v === 0 ? a === v : Math.abs(a - v) <= Math.max(10000, Math.abs(v) * 0.01),
  ));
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

// 円で終わる金額は途中で切れると抽出されない。¥表記だけは残った桁も金額に見える。
// 切断位置は検査用。JSONに出さず、制限外の文字は保持・金額換算しない。
const cutYen = Symbol("cutYen");
type Message = { role: "user" | "assistant"; text: string; [cutYen]?: number };

function cutYenStart(visible: string, rest: string): number | undefined {
  if (!rest) return;
  // 改行が切り取り位置の直前にあっても、金額抽出と同じ判定にする。
  const unitFollows = nextUnit.test(/[\r\n]\s*$/.test(visible) ? "\n" + rest : rest);
  // 「億」「万」と次の桁の間には空白も入る。単独の¥金額と次の数字は空白で区切れる。
  const digitFollows = /[億万]\s*$/.test(visible)
    ? /^\s*[0-9０-９]/.test(rest)
    : !/\s$/.test(visible) && /^[,，.．]?[0-9０-９]/.test(rest);
  if (!unitFollows && !digitFollows) return;
  const fragment = /[¥￥]\s*[0-9０-９][0-9０-９,，.．]*\s*(?:[億万]\s*[0-9０-９,，.．]*\s*){0,2}$/;
  return visible.match(fragment)?.index;
}

// 不正な要素を除いてから直近40件。サロゲートペアの途中では切らない。
export function coachHistory(rows: unknown[]): Message[] {
  const recent: Message[] = [];
  for (let i = rows.length - 1; i >= 0 && recent.length < 40; i--) {
    const row = rows[i];
    if (!row || typeof row !== "object" || !("role" in row) || !("text" in row)) continue;
    const { role, text } = row;
    if ((role === "user" || role === "assistant") && typeof text === "string") {
      const visible = Array.from(text.slice(0, 4000)).slice(0, 2000).join("");
      const message: Message = { role, text: visible };
      const cut = cutYenStart(visible, text.slice(visible.length));
      if (cut !== undefined) message[cutYen] = cut;
      recent.push(message);
    }
  }
  return recent.reverse();
}

export function coachAmounts(numbers: Record<string, number>, history: Message[]): number[] {
  // 本人の発言からは円単位で正確に表せる金額だけを採る。端数を丸めて別の金額にしない。
  const spoken = history.flatMap(m =>
    m.role === "user" ? extractAmountsYen(m.text.slice(0, m[cutYen])) : [],
  );
  return [...new Set([...Object.values(numbers), ...spoken.filter(Number.isSafeInteger)])];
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
// 「転職するのが」「副業を始めることを」など、名詞化を挟む明示的な勧め。
const recommendation = /(?:する|す|る)(?:の|こと)[がを](?:おすすめ|お勧め|お薦め|推奨)(?:します|(?=です|でしょう|[。！!]|$))/;
// 「〜すべきですか？」など本人の問いの引用や、映し返しは区別する。
// 「か」は疑問の終わりでのみ除外する。「ですから」のような接続は勧めとして検査する。
const questionOrEcho = /(?:でしょう|です)?か(?=[?？。」』]|$)|(?:です)?(?:[?？]|」と|と(?:いう|感じて|考えて|思って))/;
const directive = new RegExp(
  `(?:${increase.source}|${route.source}を?)(?:${advice.source}|${recommendation.source})(?!${questionOrEcho.source})`,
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
  // 欄をまたいで「1億」と別の欄の「2,000万円」を連結しない。
  if (texts.some(allText => unknownAmounts(allText, allowed).length || hasCoachDirective(allText))) {
    return { status: "retry" } as const;
  }
  const proposal = checkProposal(raw, allowed, itemKey);
  return { status: "ok", result: { mirror, questions, next_step_words, caution, proposal } } as const;
}
