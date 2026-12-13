import { useState } from "react";
import { extractDocument } from "../lib/api";
import { manYen } from "../lib/format";
import { SKILL_LABELS, type DocKind, type ExtractDraft } from "../lib/types";

const KIND_LABEL: Record<DocKind, string> = {
  resume: "履歴書・職務経歴書",
  payslip: "給与明細",
  withholding: "源泉徴収票",
};
const confLabel = (c?: string) =>
  c === "high" ? "" : c === "medium" ? "（確認してね）" : "（自信なし・確認してね）";

// 書類から入れる: 同意 → アップロード → AI下書き → 本人が承認して初めて保存。
// 原本はサーバーに保存されない。氏名・住所などの識別情報は取り出さない。
export default function DocImport({ onApprove, busy }: {
  onApprove: (draft: ExtractDraft) => Promise<void>;
  busy: boolean;
}) {
  const [kind, setKind] = useState<DocKind>("resume");
  const [consent, setConsent] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [draft, setDraft] = useState<ExtractDraft | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function read() {
    if (!file || !consent) return;
    setReading(true); setError(null); setDraft(null);
    try {
      setDraft(await extractDocument(kind, file));
    } catch (e) {
      setError(e instanceof Error ? e.message : "読み取りで止まりました。");
    } finally { setReading(false); }
  }

  return (
    <section className="card">
      <h2>書類から入れる</h2>
      <p className="lead">
        前の履歴書・職務経歴書や給与明細を送ると、AIが下書きを作ります。
        あなたは確認して承認するだけです。
      </p>
      <div className="chips">
        {(Object.keys(KIND_LABEL) as DocKind[]).map((k) => (
          <button key={k} className="chip" aria-pressed={kind === k}
            onClick={() => { setKind(k); setDraft(null); }}>{KIND_LABEL[k]}</button>
        ))}
      </div>
      <label htmlFor="docfile">ファイル（PDFか写真、10MBまで）</label>
      <input id="docfile" type="file" accept="application/pdf,image/png,image/jpeg,image/webp"
        onChange={(e) => { setFile(e.target.files?.[0] ?? null); setDraft(null); }} />
      <label className="check">
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
        書類の内容をGoogle Gemini APIに送って読み取ることに同意します。
        原本は保存されません。氏名・住所などの識別情報は取り出しません。
      </label>
      <button className="primary" disabled={!file || !consent || reading} onClick={read}>
        {reading ? "読んでいます…" : "AIに読んでもらう"}
      </button>
      {error && <div className="msg error">{error}</div>}

      {draft && (
        <div className="draft">
          <h3>下書きができました</h3>
          {draft.kind === "resume" && (
            <>
              {(draft.careers ?? []).map((c, i) => (
                <div key={i} className="row">
                  <strong>{c.company_name ?? "（会社名なし）"}</strong>
                  {c.title ? `　${c.title}` : ""}　{c.start_ym ?? ""}〜{c.end_ym ?? "現在"}
                  {confLabel(c.confidence)}
                  {c.summary && <div>{c.summary}</div>}
                </div>
              ))}
              {(draft.skills ?? []).length > 0 && (
                <p>スキル: {(draft.skills ?? []).map((s) =>
                  `${SKILL_LABELS[s.category_code] ?? s.category_code}${confLabel(s.confidence)}`).join("、")}</p>
              )}
              {draft.current_job_title && <p>今の仕事・役割: {draft.current_job_title}</p>}
            </>
          )}
          {draft.kind !== "resume" && (
            <div className="row">
              {draft.period_ym && <div>対象: {draft.period_ym}</div>}
              {draft.year && <div>対象: {draft.year}年</div>}
              <div>額面 {manYen(draft.gross_yen)}／社保 {manYen(draft.social_insurance_yen)}／
                税 {manYen(draft.tax_yen)}／手取り {manYen(draft.take_home_yen)}
                {confLabel(draft.confidence)}</div>
              {draft.annual_estimate && (
                <div>年収の目安: {manYen(draft.annual_estimate.gross_yen)}（月額×12の推定）</div>
              )}
            </div>
          )}
          {(draft.unreadable_notes ?? []).map((n, i) => <p key={i} className="note">{n}</p>)}
          <button className="primary" disabled={busy}
            onClick={async () => { await onApprove(draft); setDraft(null); setFile(null); }}>
            この下書きを取り込む
          </button>
          <button className="ghost" onClick={() => setDraft(null)}>取り込まない</button>
        </div>
      )}
    </section>
  );
}
