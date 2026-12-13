// AI出力の金額チェック。入力（ルール計算値）に無い金額が混ざっていたら弾く。
// Edge Function coach 側にも同じロジックを持つ（サーバーで強制、ここは表示前の二重確認）。
export function extractAmountsYen(text: string): number[] {
  const out: number[] = [];
  const re = /([0-9][0-9,]*(?:\.[0-9]+)?)\s*(億円|万円|円)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const n = Number(m[1].replace(/,/g, ""));
    out.push(m[2] === "億円" ? n * 1e8 : m[2] === "万円" ? n * 1e4 : n);
  }
  return out;
}
export function unknownAmounts(text: string, allowedYen: number[]): number[] {
  const allowed = allowedYen.filter((v) => Number.isFinite(v) && v !== 0);
  return extractAmountsYen(text).filter(
    (a) => !allowed.some((v) => Math.abs(a - v) <= Math.max(10000, Math.abs(v) * 0.01)),
  );
}
