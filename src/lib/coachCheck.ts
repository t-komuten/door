import { FIELD_CODE_RULES } from "./fieldStates";

// ダッシュボードに単体で貼る coach と同じ検査。tests/aiEdge.mjs で両方を照合する。
// 億・万・円の順に、数字とその直後の単位を一組ずつ読む。切り取り前の位置を保つため
// 全角のまま境界を判定し、可視範囲に収まった金額だけを円に換算する。
type Part = { start: number; end: number; prefix: boolean; digits: string; unit: string; suffix: boolean };
type Reading = { values: number[]; fused: number[] };

function* amountParts(text: string): Generator<Part> {
  const digits = /[0-9０-９]+(?:[,，][0-9０-９]+)*(?:[.．][0-9０-９]+)?/;
  // 改行の先が独立した語ならつながない。同じ行の「万が一」「万全」「万年筆」も除く。
  const gap = /(?:[^\S\r\n]*|\s+(?=[億万千]\s*(?:[0-9０-９万円、。！？,!?）」』]|です|$)))/;
  const unit = /億(?!劫)|万(?!が一|全|年筆|一の|歩計)|千(?:\s*[万億])?/;
  // 「千500円」など数字が千の後だけにある場合も、後半だけを読み直さない。
  const pattern = new RegExp(
    String.raw`([¥￥]\s*)?(${digits.source})(?:${gap.source}(${unit.source}))?(\s*円)?|千(?=\s*[0-9０-９])`, "g",
  );
  for (const match of text.matchAll(pattern)) {
    yield {
      start: match.index, end: match.index + match[0].length, prefix: !!match[1],
      digits: match[2] ?? "", unit: match[2] ? match[3] ?? "" : "千", suffix: !!match[4],
    };
  }
}

function scaledYen(digits: string, unit: string): number {
  const n = digits.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[,，]/g, "").replace("．", ".");
  // 小数を掛け算する前の丸めを避け、1.13万円を正確に11,300円にする。
  return Number(n + "e" + (unit === "億" ? 8 : unit === "万" ? 4 : 0));
}

function continuesAmount(text: string, prev: Part, next: Part): boolean {
  if (prev.unit.includes("千") || next.unit.includes("千")) return true;
  if (next.unit) return prev.unit === "億" && next.unit === "万";
  // 空白のある「2億 345円」も一つの金額。
  if (next.suffix) return true;
  // 円を省略した端数は「￥5万5,000」のように単位に直結する場合だけ判定する。
  if (prev.end !== next.start) return false;
  return /^\s*(?:$|[、。！？,!?）」』]|[をとはがのでにへ]|から|まで|ほど|くらい|ぐらい|以上|以下|前後)/.test(text.slice(next.end));
}

function readAmounts(text: string, limit = text.length, span?: (start: number, end: number) => void): Reading {
  const values: number[] = [], fused: number[] = [];
  const parts = amountParts(text);
  let current: Part | undefined = parts.next().value;
  while (current && current.start < limit) {
    const group: Part[] = [current];
    let last = current;
    current = parts.next().value;
    while (last.end <= limit && last.unit && !last.suffix && current && !current.prefix &&
           !/\S/.test(text.slice(last.end, current.start))) {
      if (!continuesAmount(text, last, current)) break;
      last = current;
      group.push(last);
      current = parts.next().value;
    }
    if (last.end > limit || (!group[0].prefix && !last.suffix)) continue;
    if (group.some(p => p.unit.includes("千"))) continue;
    const yen = group.reduce((sum, p) => sum + scaledYen(p.digits, p.unit), 0);
    values.push(yen);
    span?.(group[0].start, last.end);
    // 別の数字を円の端数と誤読した場合の値は、後で概算の対象から除く。
    if (last.unit && !last.suffix && current && !current.prefix && current.end <= limit &&
        !/\S/.test(text.slice(last.end, current.start))) {
      fused.push(yen + scaledYen(current.digits, ""));
    }
  }
  return { values, fused };
}

export function extractAmountsYen(text: string): number[] {
  return readAmounts(text).values;
}

// 許可額の配列と一緒に検査中だけ持つ。提案の完全一致判定やJSONには混ぜない。
const excludedEstimates = Symbol("excludedEstimates");
type AllowedYen = number[] & { [excludedEstimates]?: Set<number> };

export function unknownAmounts(text: string, allowedYen: AllowedYen): number[] {
  const allowed = allowedYen.filter(Number.isFinite);
  return extractAmountsYen(text).filter(a => {
    if (allowedYen[excludedEstimates]?.has(a)) return true;
    // 0円を根拠に少額を通さず、逆に少額を根拠に0円も通さない。
    return !allowed.some(v => a === 0 || v === 0 ? a === v
      : Math.abs(a - v) <= Math.max(10000, Math.abs(v) * 0.01));
  });
}

const CHOICE_FIELDS = [
  "family", "region", "work_style", "housing", "wish_car", "wish_travel",
  "wish_education", "education_abroad", "wish_oldage", "wish_big", "income_after_60",
] as const;
const AMOUNT_FIELDS = [
  "current_income", "current_assets", "monthly_saving", "monthly_living",
  "target_income", "target_assets", "pension_monthly", "spouse_income",
] as const;

export function canDiscuss(key: string): key is Proposal["field_key"] {
  return key === "next_step" || CHOICE_FIELDS.some(k => k === key) || AMOUNT_FIELDS.some(k => k === key);
}

export type Proposal =
  | { field_key: typeof CHOICE_FIELDS[number]; kind: "choice"; choice_codes: string[] }
  | { field_key: typeof AMOUNT_FIELDS[number]; kind: "amount"; yen: number }
  | { field_key: "next_step"; kind: "text"; text: string };

// 境界で切れた発言は、切り取り後の本文だけで単位を再判定しない。
// 原文は保持せず、可視範囲で完結した金額の検査結果だけを非送信の記号キーに置く。
const visibleAmounts = Symbol("visibleAmounts");
type Message = { role: "user" | "assistant"; text: string; [visibleAmounts]?: Reading };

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
      if (role === "user" && visible.length < text.length) {
        message[visibleAmounts] = readAmounts(text, visible.length);
      }
      recent.push(message);
    }
  }
  return recent.reverse();
}

export function coachAmounts(numbers: Record<string, number>, history: Message[]): AllowedYen {
  const spoken = new Set<number>();
  const excluded = new Set<number>();
  for (const message of history) {
    if (message.role !== "user") continue;
    const { values, fused } = message[visibleAmounts] ?? readAmounts(message.text);
    for (const value of values) if (Number.isSafeInteger(value)) spoken.add(value);
    for (const value of fused) excluded.add(value);
  }
  // 誤結合額の引用は、本人が別に同額を明示したときだけ許す。発言の順番は問わない。
  for (const value of spoken) excluded.delete(value);
  const result: AllowedYen = [...new Set([...Object.values(numbers), ...spoken])];
  if (excluded.size) Object.defineProperty(result, excludedEstimates, { value: excluded });
  return result;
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
const questionOrEcho = /(?:でしょう|です)?か(?=[?？。」』、,，]|という|$)|(?:です)?(?:[?？]|」と|と(?:いう|感じて|考えて|思って))/;
const directive = new RegExp(
  `(?:${increase.source}|${route.source}を?)(?:${advice.source}|${recommendation.source})(?!${questionOrEcho.source})`,
);

export function hasCoachDirective(text: string): boolean {
  return directive.test(text.replace(/\s/g, ""));
}

// 空応答は失敗。本文・提案文の検査落ちは再生成。構造だけの不備は提案のみ外す。
export function inspectCoachResult(value: unknown, allowed: AllowedYen, itemKey: string | null) {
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

// 入口回答は JSON を往復できる表示文だけで判定する。切断で新たに金額として
// 読める末尾が生じたら、その部分を送らない。直前の完結額とその手前の文は残す。
export function entranceAnswer(text: string) {
  const visible = Array.from(text.slice(0, 1000)).slice(0, 500).join("");
  if (visible.length === text.length) return { text };
  let completeEnd = 0;
  readAmounts(text, visible.length, (_, end) => { completeEnd = end; });
  // 末尾を除くことで、直前の単位なしの数字が新たな端数になる場合も再検査する。
  let prefix = visible;
  while (prefix.length > completeEnd) {
    let cut = prefix.length;
    readAmounts(prefix, prefix.length, (start, end) => {
      if (end > completeEnd) cut = Math.min(cut, Math.max(start, completeEnd));
    });
    if (cut === prefix.length) break;
    prefix = prefix.slice(0, cut);
  }
  return { text: prefix };
}

// 回答は会話の40件枠とは別。履歴の送信・検査規則は変えない。
export function entranceAmounts(answers: { text: string }[], history: Message[]) {
  return coachAmounts({}, [...answers.map(a => ({ ...a, role: "user" as const })), ...history]);
}

// 保証するのは、「完了した返事に、モデルの文による数え方の説明が表示されない」ことである。
// 検出をすり抜けた主張の文が表示される可能性は、機械検査の限界として残る。
// 回数の確定と残り回数、失敗確定後の定型の caution はサーバーだけが扱う。
function usageClaimPattern() {
  const response = "(?:返事|へんじ|返信|へんしん|回答|かいとう|応答|返答|やりとり|やり取り|相談|質問|回(?!数|答)|メッセージ)";
  const reply = `(?:(?:この|今回の|こちらの|本)${response}(?:の?分)?|今回の?分)`;
  const particle = "(?:に|で|を|が|の|から|へ|として)?[はも]?[、,]?";
  const month = "(?:今月|こんげつ|月間|毎月|月ごと|月あたり|月当たり|月|ひと月|[1一][かカヶ]月)(?:分)?[のに]?";
  const times = "(?:回数|かいすう)";
  const limit = `(?:${times}|枠|わく|上限|じょうげん|制限|せいげん|限度|カウント|かうんと)`;
  const service = "(?:ご?相談|そうだん|チャット|壁打ち|送信|返信|ご?質問|返答)";
  const use = "(?:ご?利用|りよう|使用)";
  const remaining = "(?:残り|のこり|残)の?";
  const ask = "(?:聞ける|きける|話せる|(?:相談|質問)できる)";
  const available = `(?:あと|後|残り)?(?:(?:何回|なんかい)(?:まで)?${ask}か|${ask}${times})`;

  // 明示された返事に直接続く数え方。「この質問では旅行の回数を…」のように別の対象を挟まない。
  const unit = "(?:[1一]回(?:分)?|[1一]つ)";
  const serviceLimit = `(?:${service}(?:の?${use})?|${use})(?:可能)?の?(?:${remaining})?${limit}`;
  const allowance = `(?:${remaining})?(?:${serviceLimit}|${limit})`;
  const frequency = "(?:[0-9一二三四五六七八九十百]+回(?:まで|のうち)?の?)";
  const explicit = `${reply}${particle}(?:${month}|今回の)?${frequency}?(?:${allowance}|${available}|${remaining}|${unit}|今月分)`;

  // 相談・チャットの枠は読点の後でも検査する。単なる「利用回数」「月30回の上限」は
  // 読点前の話題と合わせて判定するため、導入部分も保持する。
  const monthly = `${month}(?:30|三十)回(?:まで)?(?:の|という)?`;
  const period = `(?:${month}は?)?(?:${remaining})?`;
  const named = `(?:^|[、,])(?:${period}(?:${available}|(?=${service})${serviceLimit})|${monthly}(?=${service})${serviceLimit})`;
  const intro = "(?:^|(?<=^(?<lead>[^、,はがもを]+)[、,]))";
  const generic = `(?<generic>${intro}(?:${monthly}(?:${allowance}|${use})|${period}${serviceLimit}))`;

  // 名詞と述語を同じ文で結ぶ。間の副詞や括弧内の補足を列挙せず、別の話題にはつなげない。
  const count = "(?:(?:数え|かぞえ)(?!方|かた)|カウント|かうんと|不?算入|加算|計上|消費(?!税|額|者)|ノーカン)";
  const inclusion = "(?:(?:対象|たいしょう)(?:外|がい|[にとで][なはもす])|該当|(?:含|ふく)[まめみむん]|(?:入|はい)[らりるれっ])";
  const exclusion = "(?:枠外|除外|じょがい|(?:除|のぞ)[かきくい]|(?:外|はず)[れしさす])";
  const effect = "(?:減少|差引|(?:使|つか)[ういわ]|影響|えいきょう|(?:変|か)わ[りらるっ]|変化|そのまま|変更[はが]?あり)";
  const predicate = `(?:${count}|${inclusion}|${exclusion}|${effect})`;
  // 「旅費を含める」のような別の目的語を越えない。枠を先に述べ、返事を後ろに置く語順にも対応。
  const note = /(?:\([^()]*\))?/.source;
  const claim = `${note}(?!について|に関し)${particle}(?:${reply}${particle})?(?:(?!ですが|ませんが)[^を]){0,48}?${predicate}`;
  return new RegExp([
    `(?:${explicit}|${named}|${generic})${claim}`,
    `${reply}${particle}[^をがのは]{0,24}?${count}`,
  ].join("|"));
}

const usageClaim = usageClaimPattern();

// 欄をつないでから照合用に表記を寄せる。括弧が期間等を囲む場合は中身を読む。
// 枠の後ろの補足（上限等）は元の括弧付きでも照合し、直後の助詞を見失わない。
function usageForm(text: string) {
  return text
    .replace(/(?:差し?|さし)(?:引|ひ)/gu, "差引")
    .replace(/(この|今回の|こちらの|本)[おご御]/gu, "$1")
    .replace(/(?:減|げん)(?:少|しょう)|(?:減|へ)[らりるっ]/gu, "減少");
}

function usageMatch(text: string, first: string) {
  const plain = usageForm(text);
  const start = usageForm(first);
  const match = usageClaim.exec(plain);
  if (match && match.index < start.length) return match;
  if (!plain.includes("(")) return null;
  const unwrapped = usageClaim.exec(plain.replace(/[()]/g, ""));
  return unwrapped && unwrapped.index < start.replace(/[()]/g, "").length ? unwrapped : null;
}

// 原文は保持し、照合用の文字列だけを正規化する。小数点は文末にしない。
function usageSentences(text: string, field: number) {
  const parts = [];
  let start = 0;
  const boundary = /(?:[。｡！？!?]+|[.．](?![0-9０-９]))[」』”’）)]*[\r\n]*|[\r\n]+|$/gu;
  for (const match of text.matchAll(boundary)) {
    const end = match.index + match[0].length;
    if (end === start) continue;
    const raw = text.slice(start, end);
    const plain = raw.normalize("NFKC").replace(/[\s\p{Cf}\p{M}「」『』*]/gu, "");
    parts.push({ field, raw, plain, closed: /[^\r\n]/.test(match[0]) });
    start = end;
  }
  return parts;
}

// 欄や改行の次で問いが始まるか、独自の主題・主語・目的語を持つ文なら区切る。
// 名詞化した前の節が助詞を受けているだけなら、その節の続き。名詞化の途中での分割も考慮する。
function startsIndependentSentence(prefix: string, next: string) {
  if (/^.+(?:\?|か[。.]?)[」』”’)]*$/u.test(next)) return true;
  const clause = /^(.+?)[はがを].+/u.exec(next);
  return !!clause && !/(?:こと|もの)$/u.test(prefix + clause[1]);
}

// 欄や改行で分割された一文を照合し、該当箇所がまたぐ断片だけを除く。質問は項目単位。
function dropUsageSentences(parts: ReturnType<typeof usageSentences>, questionCount: number) {
  const drop = new Set<number>();
  const questions = new Set<number>();
  // 文字種と終止形は従来の話題の引き継ぎ判定だけに使い、主張の除去範囲には使わない。
  const noun = /[\p{Script=Han}\p{Script=Katakana}a-zA-Z0-9]/u;
  const terminal = /(?:ます|です|ません|ない|でしょう)$/;
  let topic = false;
  const continuesTopic = parts.map(part => {
    const previous = topic;
    topic = !part.closed && !terminal.test(part.plain)
      && (previous || noun.test(part.plain));
    return previous;
  });
  let sentence = "";
  let last = parts.length - 1;
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i];
    if (part.closed) {
      sentence = "";
      last = i;
    }
    sentence = part.plain + sentence;
    const match = usageMatch(sentence, part.plain);
    if (!match) continue;
    if (match.groups?.generic) {
      // 「なお、」のような導入だけで相談枠の主張を通さない。一般の上限について
      // 前の話題を受けて尋ねる文や、別の対象を含める文は計画側に残す。
      const hasTopic = continuesTopic[i] || noun.test(match.groups.lead ?? "");
      const question = /(?:\?|か。)[」』)]*$/.test(sentence);
      const object = /に[^、,はがもを]+[もがは]/.test(match[0].slice(match.groups.generic.length));
      if (hasTopic && (question || object)) continue;
    }

    // 一致した文は原則として句点まで除去。境界の手前だけで主張が成立し、
    // 続きが独立した文の場合に限り、その手前で止める。
    let prefix = "";
    for (let j = i; j <= last; j++) {
      drop.add(j);
      if (parts[j].field > 0 && parts[j].field <= questionCount) questions.add(parts[j].field);
      prefix += parts[j].plain;
      if (j < last && startsIndependentSentence(prefix, parts[j + 1].plain)
        && usageMatch(prefix, part.plain)) break;
    }
  }
  return parts.filter((part, i) => !drop.has(i) && !questions.has(part.field));
}

// caution は分割された主張の末尾になり得るため検出にだけ使い、表示・履歴には渡さない。
function withoutUsageClaims(mirror: string, questions: string[], next: string, caution: string | null) {
  const fields = [mirror, ...questions, next, caution ?? ""];
  let parts = fields.flatMap(usageSentences);
  // 質問を落として隣接した断片で初めて主張になる場合も、完了確定より前に除く。
  for (;;) {
    const kept = dropUsageSentences(parts, questions.length);
    if (kept.length === parts.length) break;
    parts = kept;
  }
  const visible = fields.map(() => "");
  for (const part of parts) visible[part.field] += part.raw;
  return {
    mirror: visible[0],
    questions: visible.slice(1, questions.length + 1).filter(Boolean),
    next_step_words: visible[questions.length + 1],
    caution: null,
  };
}

// 入口では提案自体が対象外。提案の text も本文検査や次の履歴に混ぜない。
export function inspectEntranceResult(value: unknown, allowed: AllowedYen) {
  const body = value && typeof value === "object" && !Array.isArray(value)
    ? { ...value, proposal: null } : value;
  const checked = inspectCoachResult(body, allowed, null);
  if (checked.status !== "ok") return checked;
  const { mirror, questions, next_step_words, caution } = checked.result;
  const visible = withoutUsageClaims(mirror, questions, next_step_words, caution);
  // 文字・数字が残らず記号や句読点だけなら再生成。表示する原文自体は変えない。
  if (![visible.mirror, ...visible.questions, visible.next_step_words].some(text => /[\p{L}\p{N}]/u.test(text))) {
    return { status: "retry" } as const;
  }
  return { status: "ok", result: { ...checked.result, ...visible } } as const;
}

// Edge の failed 確定後の定型だけを全欄で識別する。caution 単独では信用しない。
const ENTRANCE_FALLBACK = {
  mirror: "聞かれたことに、うまく答えられませんでした。",
  questions: ["別の聞き方で、もう一度聞いてみますか？"],
  next_step_words: "分からないところは、分からないままでかまいません。閉じれば、元の画面に戻れます。",
  caution: "この返事は、今月の回数に数えません。",
  proposal: null,
};

export function entranceReply(raw: unknown, allowed: AllowedYen) {
  if (!raw || typeof raw !== "object") return null;
  const v = raw as Record<string, unknown>;
  const f = ENTRANCE_FALLBACK;
  if (v.mirror === f.mirror && v.next_step_words === f.next_step_words && v.caution === f.caution &&
    v.proposal === null && Array.isArray(v.questions) && v.questions.length === 1 && v.questions[0] === f.questions[0]) {
    return { text: [f.mirror, ...f.questions, f.next_step_words, f.caution].join("\n"), fallback: true };
  }
  const checked = inspectEntranceResult(raw, allowed);
  if (checked.status !== "ok") return null;
  const { mirror, questions, next_step_words } = checked.result;
  return { text: [mirror, ...questions, next_step_words].filter(Boolean).join("\n"), fallback: false };
}

export type ReflectionInput = {
  step: string; completion: string; memos: string[]; goals: string[];
  progress: "できた" | "途中まで" | "手をつけられなかった" | null; note: string;
};
export type ReflectionDraft = { memo: string; good: string; more: string; step: string; reason: string };

// 1件ずつ正規化し、符号から助数詞までを一続きの引用として照合する。
// 大字・Unicode数字も元の表記を照合するため円換算や概算を行わない。
function reflectionPlain(text: string) {
  return text.normalize("NFKC").replace(/[\s\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, "");
}

const numeral = /[\p{N}〇零一二三四五六七八九十百千万億兆京壱壹弐貳貮参參肆伍陸漆柒捌玖拾佰陌仟阡萬]/u;
const quantity = new RegExp(
  String.raw`(?:(?:マイナス|プラス)の?|[−+±△▲\-¥$€£]){0,2}` +
  numeral.source + String.raw`+(?:[.,٫٬:\/]` + numeral.source + String.raw`+)*`, "gu",
);
// 長い単位を先に取り、未列挙の助数詞でも数字だけでは照合しない。
const counter = /^(?:(?:[人社回件年月日]目|[かカケ箇ヶ]月|時間|[分秒週日年月]間|[年月週日時分])半?|[か箇]所|人[分月]|ドル|ユーロ|ポンド|パーセント|ポイント|[円つ人秒件社回名倍割本枚冊歳個台%‰]|[a-zA-Z]+|[\p{Script=Han}\p{Script=Katakana}]+)/u;
const kanaMan = new RegExp(`(?<=${numeral.source})まん`, "gu");
const numberIdiom = new RegExp(`(?<!${numeral.source})(?:一連|十分(?=に|な)|万が一)`, "gu");
function reflectionNumbers(plain: string) {
  // NFKC 後の ½ は 1⁄2。慣用句は区切りに置き換え、前後の数字を連結しない。
  plain = plain.replace(/⁄/g, "/").replace(kanaMan, "万").replace(numberIdiom, "。");
  const tokens: string[] = [];
  let end = -1;
  for (const match of plain.matchAll(quantity)) {
    const tail = plain.slice(match.index + match[0].length);
    // 数量でない熟語。「一」を一律に捨てると一週間・一社まで見逃す。
    if (match[0] === "一" && /^(?:歩|緒|方|旦|部|覧|致|層|応)/.test(tail)) continue;
    if (match[0] === "参" && /^(?:加|考|照|画|入|り|る|った)/.test(tail)) continue;
    if (match[0] === "京" && (plain[match.index-1] === "東" || tail.startsWith("都"))) continue;
    const token = match[0] + (counter.exec(tail)?.[0] ?? "");
    // 2時間30分など、途中に単位があっても複数の材料から組み立てない。
    if (end === match.index) tokens[tokens.length-1] += token;
    else tokens.push(token);
    end = match.index + token.length;
  }
  return tokens;
}

// 本人の非難・人格の評価・叱責に絞る。責任者、反省点、時間不足等は対象外。
const reflectionBlame = [
  /怠け|努力不足|やる気がない|甘え|のせい|サボ|さぼった/g,
  /(?:本人|自分|自身|君)(?:自身)?(?:の責任(?=です|でしょう|でした|だ|である|としか|[。！!、]|$)|が悪い|に責任がある)/g,
  /自業自得/g,
  /(?:意[志思]|根性|忍耐力)(?:が|は|の)?(?:弱(?:い|くて|すぎ|かった|さ)|薄弱|足り(?:ない|ません|なかった|てい(?:ない|ません)))/g,
  /(?:やる気|意欲|熱意|本気度|努力|根性|頑張り)(?:が|は|の)?(?:足り(?:ない|なかった|ません|ず|てい(?:ない|ません))|不足|欠け|なさすぎ)/g,
  /(?:(?:努力|尽力|精進)す(?:る)?|(?:頑張|がんば)る)べき|(?:もっと|さらに)(?:努力|頑張|がんば)(?:して|って)(?:ください|下さい|ほしい|なさい)/g,
  /反省を?(?:して(?:ください|下さい|ほしい|ね|もらいたい)|し(?:なさい|ましょう|ろ|ないと|なければ)|するべき|すべき)/g,
];

// 同じ文でその評価を直接打ち消す否定だけを除く。別の評価は個別に検査する。
const blameNegation = /^(?:という|といった)?(?:わけ|訳|こと|もの)?(?:では|じゃ)(?:ない|なかった|ありません)/;
function hasReflectionBlame(plain: string) {
  for (const pattern of reflectionBlame) {
    for (const match of plain.matchAll(pattern)) {
      if (!blameNegation.test(plain.slice(match.index + match[0].length))) return true;
    }
  }
  return false;
}

export function inspectReflection(value: unknown, input: ReflectionInput): ReflectionDraft | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const fields = ["memo","good","more","step","reason"] as const;
  const raw = value as Record<string, unknown>;
  if (Object.keys(raw).length !== fields.length) return null;
  const sources = [input.step,input.completion,input.note,...input.memos,...input.goals];
  const numbers = new Set(sources.flatMap(source => reflectionNumbers(reflectionPlain(source))));
  const draft = {} as ReflectionDraft;
  for (const field of fields) {
    const text = raw[field];
    if (typeof text !== "string" || [...text].length > (field === "step" ? 500 : 2000)) return null;
    const plain = reflectionPlain(text);
    if (/Will|Must|重要な結果|トラッキング|KR|Good|More|達成率|あなた/i.test(plain)
      || hasReflectionBlame(plain) || hasCoachDirective(plain)
      || reflectionNumbers(plain).some(n => !numbers.has(n))) return null;
    draft[field] = text.trim();
  }
  const meaningful = (text:string) => /[\p{L}\p{N}]/u.test(text);
  if (!meaningful(draft.step) || !meaningful(draft.reason) ||
      ![draft.memo,draft.good,draft.more].some(meaningful) || (draft.memo && !input.memos.length)) return null;
  return draft;
}
