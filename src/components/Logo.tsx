// 2026-12-14採用: 点の集合体での道。アプリロゴと同じ絵をそのまま使う。
export default function Logo({ size = 28, title = "D.O.O.R." }: { size?: number; title?: string }) {
  return (
    <img
      src="./logo-points-road.png"
      width={size}
      height={size}
      alt={title}
      style={{ display: "block", flex: "none" }}
    />
  );
}
