export const yen = (v: number | null | undefined): string =>
  v == null || Number.isNaN(v) ? "—" : `${Math.round(v).toLocaleString("ja-JP")}円`;
export const manYen = (v: number | null | undefined): string => {
  if (v == null || Number.isNaN(v)) return "—";
  const man = v / 10000;
  return `${(Math.round(man * 10) / 10).toLocaleString("ja-JP")}万円`;
};
export const numOrNull = (v: string): number | null => {
  const t = v.replace(/[,，\s円]/g, "");
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};
export const esc = (s: string | null | undefined): string =>
  (s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
