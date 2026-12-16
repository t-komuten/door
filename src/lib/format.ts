import type { WishKey } from "./types";

export const yen = (v: number | null | undefined): string =>
  v == null || Number.isNaN(v) ? "—" : `${Math.round(v).toLocaleString("ja-JP")}円`;
export const manYen = (v: number | null | undefined): string => {
  if (v == null || Number.isNaN(v)) return "—";
  const man = v / 10000;
  return `${(Math.round(man * 10) / 10).toLocaleString("ja-JP")}万円`;
};
/** 年利（0.05）を画面の％表示へ。小数第2位まで、末尾の0は出さない。 */
export const percentLabel = (rate: number): string =>
  `${Number((rate * 100).toFixed(2))}%`;
export const esc = (s: string | null | undefined): string =>
  (s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));

// ---------------------------------------------------------------------------
// 数値入力の検証（H-10）。項目ごとに単位・範囲を持ち、不正なら保存せず理由を返す。
// 読めない文字列を null にして無言で消す旧 numOrNull は使わない。
//
// 金額の書き方（明示的に変換するもの）:
//   - 円の数字: 5000000 / 5,000,000 / 5000000円（全角数字・カンマ可）
//   - 万円・億円: 500万円 / 500万 / 1.2億円 / 1億2000万円
//   - 円は整数だけ。負数・指数表記（1e7）・単位だけの入力は受け付けない。
// 利回りは％の数字（5 / 4.5%）。小数第2位まで。
// 空欄は「未入力に戻す」として受け付ける（利回りだけは空不可。0%なら0と書く）。
//
// 範囲は誤入力（桁違い・異常値）を止めるための広い上限で、正当な高額を
// 狭く拒否しない。DB側（0004）も同じ上限で二重に守る。
// ---------------------------------------------------------------------------
export interface NumberInputSpec {
  kind: "yen" | "percent";
  min: number;
  max: number;
  /** エラー文に出す範囲（例: 0円から1億円まで） */
  rangeLabel: string;
  allowEmpty: boolean;
}
const yenSpec = (max: number, rangeLabel: string): NumberInputSpec =>
  ({ kind: "yen", min: 0, max, rangeLabel, allowEmpty: true });

export const NUMBER_SPECS = {
  /** 月額: 生活費・積立・年金見込み */
  monthlyYen: yenSpec(100_000_000, "0円から1億円まで"),
  /** 年収・配偶者収入（年額） */
  annualIncomeYen: yenSpec(10_000_000_000, "0円から100億円まで"),
  /** 資産の総額 */
  assetsYen: yenSpec(100_000_000_000, "0円から1,000億円まで"),
  /** 想定利回り（％）。マイナスの見込みも置ける */
  annualReturnPercent: {
    kind: "percent", min: -10, max: 30,
    rangeLabel: "-10%から30%まで", allowEmpty: false,
  } as NumberInputSpec,
} as const;

/** 願いごとの予算。意味は項目ごと（車=1台分、旅行=年額、他=総額）。 */
export const WISH_BUDGET_SPECS: Record<WishKey, NumberInputSpec> = {
  house: yenSpec(10_000_000_000, "0円から100億円まで"),
  car: yenSpec(500_000_000, "0円から5億円まで（1台分）"),
  travel: yenSpec(1_000_000_000, "0円から10億円まで（1年分）"),
  education: yenSpec(5_000_000_000, "0円から50億円まで"),
  oldage: yenSpec(10_000_000_000, "0円から100億円まで"),
  big: yenSpec(10_000_000_000, "0円から100億円まで"),
};

export type NumberInputResult =
  | { ok: true; value: number | null }
  | { ok: false; message: string };

const KEPT = "元の値はそのままです。";

function normalize(raw: string): string {
  return raw
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[，、]/g, ",")
    .replace(/．/g, ".")
    .replace(/[－ー−]/g, "-")
    .replace(/％/g, "%")
    .replace(/[\s　,]/g, "");
}

export function parseNumberInput(raw: string, spec: NumberInputSpec,
  message?: (reason: "empty" | "percent" | "yen" | "integer" | "range") => string,
): NumberInputResult {
  const t = normalize(raw);
  if (t === "") {
    return spec.allowEmpty
      ? { ok: true, value: null }
      : { ok: false, message: message?.("empty") ?? `空にはできません。${spec.rangeLabel}で入れてください。${KEPT}` };
  }
  const sign = t.startsWith("-") ? -1 : 1;
  const body = sign < 0 || t.startsWith("+") ? t.slice(1) : t;

  let value: number;
  if (spec.kind === "percent") {
    if (!/^\d+(?:\.\d{1,2})?%?$/.test(body)) {
      return { ok: false,
        message: message?.("percent") ?? `利回りとして読めませんでした。5 や 4.5% のように、小数第2位までの％で入れてください。${KEPT}` };
    }
    value = sign * Number(body.replace(/%$/, ""));
  } else {
    const m = /^(?:(\d+(?:\.\d+)?)億)?(?:(\d+(?:\.\d+)?)万)?(\d+(?:\.\d+)?)?円?$/.exec(body);
    if (!m || (m[1] == null && m[2] == null && m[3] == null)) {
      return { ok: false,
        message: message?.("yen") ?? `金額として読めませんでした。円の数字か、500万円・1.2億円の形で入れてください。${KEPT}` };
    }
    const total = (m[1] ? Number(m[1]) * 100_000_000 : 0)
      + (m[2] ? Number(m[2]) * 10_000 : 0)
      + (m[3] ? Number(m[3]) : 0);
    if (Math.abs(total - Math.round(total)) > 1e-6) {
      return { ok: false, message: message?.("integer") ?? `円は整数で入れてください。${KEPT}` };
    }
    value = sign * Math.round(total);
  }

  if (!Number.isFinite(value) || value < spec.min || value > spec.max) {
    return { ok: false, message: message?.("range") ?? `${spec.rangeLabel}で入れてください。${KEPT}` };
  }
  return { ok: true, value };
}
