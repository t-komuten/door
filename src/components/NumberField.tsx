import { useId, useState } from "react";
import { parseNumberInput, type NumberInputSpec } from "../lib/format";

// 数値欄の共通部品（H-10）。離れたときに項目ごとの単位・範囲で検証し、
// 不正なら保存も反映もせず、欄のすぐ下に理由を出す。元の値は親に残ったまま。
// 呼び出し側は value を key に含めること。外から値が変わったら作り直して追従し、
// 不正入力の間は値が変わらないので、打った文字と理由が画面に残る。
export default function NumberField({ label, value, spec, onChange }: {
  label: string;
  value: number | null | undefined;
  spec: NumberInputSpec;
  onChange: (v: number | null) => void;
}) {
  const id = useId();
  const [text, setText] = useState(value == null ? "" : String(value));
  const [error, setError] = useState<string | null>(null);

  return (
    <>
      <label htmlFor={id}>{label}</label>
      <input id={id}
        inputMode={spec.kind === "percent" ? "decimal" : "text"}
        value={text}
        placeholder={spec.kind === "percent" ? "例：5 または 4.5%" : "例：5000000 または 500万円"}
        aria-invalid={error != null}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          const result = parseNumberInput(text, spec);
          if (!result.ok) { setError(result.message); return; }
          setError(null);
          if (result.value !== (value ?? null)) onChange(result.value);
          else setText(value == null ? "" : String(value));
        }} />
      {error && <p className="note" id={`${id}-error`} role="alert">{error}</p>}
    </>
  );
}
