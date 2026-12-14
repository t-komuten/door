// AI出力の金額チェック。入力（ルール計算値）に無い金額が混ざっていたら弾く。
// Edge Function coach 側にも同じロジックを持つ（サーバーで強制、ここは表示前の二重確認）。
export function extractAmountsYen(text: string): number[] {
  // 全角数字と ¥ 表記も同じ金額として見る（coach 関数側と同じ）。
  const normalized = text
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[，]/g, ",").replace(/．/g, ".").replace(/￥/g, "¥");
  const out: number[] = [];
  const re = /([0-9][0-9,]*(?:\.[0-9]+)?)\s*(億円|万円|円)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(normalized)) !== null) {
    const n = Number(m[1].replace(/,/g, ""));
    out.push(m[2] === "億円" ? n * 1e8 : m[2] === "万円" ? n * 1e4 : n);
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
