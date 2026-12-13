import { useState, type ReactNode } from "react";

// プロトタイプ踏襲: 折りたたみには役割バッジを付ける。
// 「見るだけ」= 破線バッジ / 「直せる」= ネイビーバッジ＋鉛筆。丸い＋ボタンと一行補足つき。
export function Fold({ title, role, supplement, defaultOpen = false, children }: {
  title: string;
  role: "view" | "edit";
  supplement?: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="card fold">
      <button className="fold-head" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span className="fold-title">
          {title}
          <span className={`role-badge ${role}`}>
            {role === "view" ? "見るだけ" : "✎ 直せる"}
          </span>
        </span>
        <span className="fold-plus" aria-hidden>{open ? "−" : "＋"}</span>
      </button>
      {supplement && <p className="fold-supplement">{supplement}</p>}
      {open && <div className="fold-body">{children}</div>}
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

// 時間軸の棒グラフ（数字の羅列にしない）
export function Bars({ items }: { items: { label: string; value: number; text: string }[] }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <div className="bars">
      {items.map((i) => (
        <div key={i.label} className="bar-row">
          <span className="bar-label">{i.label}</span>
          <span className="bar-track">
            <span className="bar-fill" style={{ width: `${Math.max(2, (i.value / max) * 100)}%` }} />
          </span>
          <span className="bar-text">{i.text}</span>
        </div>
      ))}
    </div>
  );
}
