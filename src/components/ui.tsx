import { useEffect, useState, type ReactNode } from "react";

// 役割を示す場合だけバッジを付ける。週次メモは開閉の印だけ。
// 「見るだけ」= 破線バッジ / 「直せる」= ネイビーバッジ＋鉛筆。丸い＋ボタンと一行補足つき。
export function Fold({ title, role, supplement, defaultOpen = false, children, footer }: {
  title: string;
  role?: "view" | "edit";
  supplement?: string;
  defaultOpen?: boolean;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="card fold">
      <button className="fold-head" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span className="fold-title">
          {title}
          {role && <span className={`role-badge ${role}`}>
            {role === "view" ? "見るだけ" : "✎ 直せる"}
          </span>}
        </span>
        <span className="fold-plus" aria-hidden>{open ? "−" : "＋"}</span>
      </button>
      {supplement && <p className="fold-supplement">{supplement}</p>}
      {open && <div className="fold-body">{children}</div>}
      {footer}
    </section>
  );
}

export function Legend() {
  return (
    <p className="legend">
      <span className="role-badge view">見るだけ</span> は確認用、
      <span className="role-badge edit">✎ 直せる</span> は開いて変えられます。
    </p>
  );
}

// プロトタイプ（Space kiyariatoratuku）のグラフ仕様に寄せた部品。
// 共通: 紺 #1e2a5a が主色、現状はグレー、色ランプ #8fa3e8→#5b7bc7→#34519e→#1e2a5a。
// 目盛りはほぼ消し、ラベル・凡例・キャプションで読ませる。
// 2026-12-14決定: グラフ内の差はオレンジ。結論文中の小さな不足額は
// オレンジで強調しない（本文側は通常色のままにする）。
const RAMP = ["#8fa3e8", "#5b7bc7", "#34519e", "#1e2a5a", "#e4572e"];

// 縦棒（これから: 年収 現在/1/3/5/10年後）。Y軸・棒上数値なし、横破線グリッドのみ。
export function ColumnChart({ items, caption }: {
  items: { label: string; value: number; text: string }[];
  caption?: string;
}) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <div className="chart" role="img"
      aria-label={items.map((i) => `${i.label} ${i.text}`).join("、")}>
      <div className="chart-plot">
        {items.map((i, idx) => (
          <div key={i.label} className="chart-col">
            <span className="chart-bar" style={{
              height: `calc((100% - 24px) * ${Math.max(0.02, i.value / max)})`,
              background: `linear-gradient(180deg, ${RAMP[Math.min(idx, 4)]}c7, ${RAMP[Math.min(idx, 4)]})`,
            }} />
            <span className="chart-label">{i.label}</span>
          </div>
        ))}
      </div>
      {caption && <p className="chart-caption">{caption}</p>}
    </div>
  );
}

// ギャップ表示（まとめ: 年収の差／資産の差）。縦棒2本、高176px・棒幅64px・上端角丸12px。
// 左=現状グレー、右=目標（下段紺＋上段は差のオレンジ）。軸・目盛り・グリッドなし。
export function GapChart({ projected, target, projectedText, targetText, gapText,
  projectedLabel = "今のペース", targetLabel = "目標", title, onSetTarget }: {
  projected: number; target: number | null;
  projectedText: string; targetText?: string; gapText?: string;
  projectedLabel?: string; targetLabel?: string; title?: string;
  onSetTarget?: () => void;
}) {
  const max = Math.max(1, projected, target ?? 0);
  const reached = target == null ? 0 : Math.min(projected, target);
  const hasGap = target != null && target > projected;
  return (
    <div className="gap-chart" role={target == null ? "group" : "img"}
      aria-label={`${projectedLabel} ${projectedText}、${targetLabel} ${target == null ? "まだ置かれていません" : targetText}${hasGap ? `、差 ${gapText}` : target == null ? "" : "、届いています"}`}>
      {title && <h3 className="gap-title">{title}</h3>}
      <div className="gap-plot">
        <div className="gap-col">
          <span className="gap-above">
            <span className="gap-amount gap-spacer" aria-hidden>　</span>
            <span className="gap-value">{projectedText}</span>
          </span>
          <span className="gap-track">
            <span className="gap-bar current"
              style={{ height: `${Math.max(2, (projected / max) * 100)}%` }} />
          </span>
          <span className="gap-label dim">{projectedLabel}</span>
        </div>
        <div className="gap-col">
          <span className="gap-above">
            {target == null
              ? <span className="gap-amount">目標はまだ</span>
              : hasGap
                ? <span className="gap-amount">あと{gapText}</span>
                : <span className="gap-reached">届いています</span>}
            <span className="gap-value strong">{target == null ? "未設定" : targetText}</span>
          </span>
          <span className={`gap-track${target == null ? " unset" : ""}`}>
            {target != null && (
              <span className="gap-stack" style={{ height: `${Math.max(2, (target / max) * 100)}%` }}>
                {hasGap && (
                  <span className="gap-seg"
                    style={{ height: `${((target - reached) / Math.max(1, target)) * 100}%` }} />
                )}
                <span className="gap-reached-seg"
                  style={{ height: `${(reached / Math.max(1, target)) * 100}%` }} />
              </span>
            )}
          </span>
          <span className="gap-label strong">{targetLabel}</span>
        </div>
      </div>
      {hasGap && <p className="gap-legend">■ オレンジの部分が、目標までの差です</p>}
      {target == null && onSetTarget && (
        <button className="ghost gap-set-target" onClick={onSetTarget}>
          「計画」で目標を置く
        </button>
      )}
    </div>
  );
}

// 横ピルバー（これから／お金の内訳の投資前提）。ラベル左・金額右、下に高16pxの完全角丸。
export function CompareBars({ items }: {
  items: { label: string; value: number; text: string; tone: "current" | "mid" | "target" }[];
}) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <div className="compare-bars">
      {items.map((i) => (
        <div key={i.label} className="compare-row">
          <div className="compare-head">
            <span className={i.tone === "target" ? "strong" : ""}>{i.label}</span>
            <span className={i.tone === "target" ? "strong" : ""}>{i.text}</span>
          </div>
          <span className="compare-track">
            <span className={`compare-fill ${i.tone}`}
              style={{ width: `${Math.max(2, (i.value / max) * 100)}%` }} />
          </span>
        </div>
      ))}
    </div>
  );
}

// 資産の面積＋折れ線（これから）。今のペース=面積（紺線＋淡い塗り）、
// 目標ライン=水平点線（オレンジではなくグレー）。Y軸は「○億」、X軸は「○年」だけ残す。
export function AreaChart({ points, target, targetText }: {
  points: { year: number; value: number }[];
  target?: number | null; targetText?: string;
}) {
  const W = 320, H = 180, L = 46, R = 8, T = 10, B = 24;
  const maxY = Math.max(1, ...points.map((p) => p.value), target ?? 0) * 1.08;
  const maxX = Math.max(1, ...points.map((p) => p.year));
  const x = (yr: number) => L + (yr / maxX) * (W - L - R);
  const y = (v: number) => T + (1 - v / maxY) * (H - T - B);
  const line = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(p.year).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ");
  const area = `${line} L${x(maxX).toFixed(1)},${y(0)} L${x(0)},${y(0)} Z`;
  const ticks = [0, 0.5, 1].map((f) => maxY * f);
  return (
    <div className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} className="area-chart" role="img"
        aria-label={`資産の見込み${targetText ? `、目標 ${targetText}` : ""}`}>
        <defs>
          <linearGradient id="door-area" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#34519e" stopOpacity="0.38" />
            <stop offset="100%" stopColor="#34519e" stopOpacity="0.03" />
          </linearGradient>
        </defs>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className="area-grid" />
            <text x={L - 6} y={y(t) + 4} textAnchor="end" className="area-axis">
              {t >= 1e8 ? `${(t / 1e8).toFixed(t >= 1e9 ? 0 : 1)}億` : `${Math.round(t / 1e4)}万`}
            </text>
          </g>
        ))}
        {[0, 5, 10].filter((yr) => yr <= maxX).map((yr) => (
          <text key={yr} x={x(yr)} y={H - 6} textAnchor="middle" className="area-axis">{yr}年</text>
        ))}
        <path d={area} fill="url(#door-area)" />
        <path d={line} fill="none" stroke="#1e2a5a" strokeWidth="3" strokeLinejoin="round" />
        {target != null && target > 0 && (
          <line x1={L} x2={W - R} y1={y(target)} y2={y(target)} className="area-target" />
        )}
      </svg>
      <p className="chart-caption">
        実線＝今のペース{targetText ? `、点線＝目標 ${targetText}` : ""}
      </p>
    </div>
  );
}

// 内訳: 横1本の積み上げ（高36px・角丸14px）。16%以上なら内部に白で%。
export function StackedBar({ segments, colors: colorProp }: {
  segments: { label: string; value: number; text: string }[];
  colors?: string[];
}) {
  const total = Math.max(1, segments.reduce((a, s) => a + Math.max(0, s.value), 0));
  const colors = colorProp ?? ["#1e2a5a", "#5b7bc7", "#8fa3e8"];
  return (
    <div className="stacked">
      <div className="stacked-bar" role="img"
        aria-label={segments.map((s) => `${s.label} ${s.text}`).join("、")}>
        {segments.filter((s) => s.value > 0).map((s, idx) => {
          const pct = (Math.max(0, s.value) / total) * 100;
          return (
            <span key={s.label} className="stacked-seg"
              style={{ width: `${pct}%`, background: colors[Math.min(idx, colors.length - 1)] }}>
              {pct >= 16 && <span className="stacked-pct">{Math.round(pct)}%</span>}
            </span>
          );
        })}
      </div>
      <div className="stacked-legend">
        {segments.map((s, idx) => (
          <div key={s.label} className="stacked-row">
            <span className="stacked-dot" style={{ background: colors[Math.min(idx, colors.length - 1)] }} />
            <span className="stacked-label">{s.label}</span>
            <span className="stacked-text">{s.text}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ヒーローパネルのカウントアップ（必要な年収56px）。
export function CountUp({ value, format }: { value: number; format: (v: number) => string }) {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { setShown(value); return; }
    const start = performance.now();
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / 900);
      setShown(Math.round(value * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <>{format(shown)}</>;
}

// 資産グラフ: 今のペース（ネイビー面＋実線）と、本人が置いた目標ラインだけ。
// プロトタイプの段階案線（積立1→2→3.5倍）と目標ペース線は、金額アップの
// 提案に見えるため意図的に出さない（2026-12-14原則。実物にあるからと残さない）。
// 数字を触って確かめる場所は「やること」の「試す」で、本人が動かす形にする。
export function AssetChart({ plan, target, targetText }: {
  plan: { year: number; value: number }[];
  target?: number | null; targetText?: string;
}) {
  const W = 320, H = 190, L = 46, R = 8, T = 10, B = 24;
  const maxY = Math.max(1, ...plan.map((p) => p.value), target ?? 0) * 1.08;
  const maxX = Math.max(1, ...plan.map((p) => p.year));
  const x = (yr: number) => L + (yr / maxX) * (W - L - R);
  const y = (v: number) => T + (1 - v / maxY) * (H - T - B);
  const path = (pts: { year: number; value: number }[]) =>
    pts.map((p, i) => `${i === 0 ? "M" : "L"}${x(p.year).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ");
  const area = `${path(plan)} L${x(maxX).toFixed(1)},${y(0)} L${x(0)},${y(0)} Z`;
  const ticks = [0, 0.5, 1].map((f) => maxY * f);
  return (
    <div className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} className="area-chart" role="img"
        aria-label={`資産の見込み（今のペース）${targetText ? `、目標 ${targetText}` : ""}`}>
        <defs>
          <linearGradient id="door-area4" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#1e2a5a" stopOpacity="0.34" />
            <stop offset="100%" stopColor="#1e2a5a" stopOpacity="0.03" />
          </linearGradient>
        </defs>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className="area-grid" />
            <text x={L - 6} y={y(t) + 4} textAnchor="end" className="area-axis">
              {t >= 1e8 ? `${(t / 1e8).toFixed(t >= 1e9 ? 0 : 1)}億` : `${Math.round(t / 1e4)}万`}
            </text>
          </g>
        ))}
        {[0, 5, 10].filter((yr) => yr <= maxX).map((yr) => (
          <text key={yr} x={x(yr)} y={H - 6} textAnchor="middle" className="area-axis">{yr}年</text>
        ))}
        <path d={area} fill="url(#door-area4)" />
        <path d={path(plan)} fill="none" stroke="#1e2a5a" strokeWidth="3" strokeLinejoin="round" />
        {target != null && target > 0 && (
          <line x1={L} x2={W - R} y1={y(target)} y2={y(target)}
            stroke="#e4572e" strokeWidth="2" strokeDasharray="2 3" />
        )}
      </svg>
      <p className="chart-caption">
        実線＝今のペース{targetText ? `、点線＝目標 ${targetText}` : ""}
      </p>
    </div>
  );
}
