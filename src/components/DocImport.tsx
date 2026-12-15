import type { Submit } from "../lib/submission";
import { useState } from "react";
import { extractDocument } from "../lib/api";
import {
  PAYSLIP_MONTHLY_MAX, buildImport, draftToEdit, duplicateCareerReason,
  existingSalary, salarySourceLabel, type DraftEdit, type ExistingData,
  type ImportPayload, type ImportResult,
} from "../lib/draftImport";
import { NUMBER_SPECS, manYen, type NumberInputSpec } from "../lib/format";
import { SKILL_LABELS, type DocKind } from "../lib/types";
import NumberField from "./NumberField";

const KIND_LABEL: Record<DocKind, string> = {
  resume: "履歴書・職務経歴書",
  payslip: "給与明細",
  withholding: "源泉徴収票",
};
const confLabel = (c?: string) =>
  c === "high" ? "" : c === "medium" ? "（確認してね）" : "（自信なし・確認してね）";
const PAYSLIP_SPEC: NumberInputSpec = {
  kind: "yen", min: 0, max: PAYSLIP_MONTHLY_MAX,
  rangeLabel: "0円から8億3,333万3,333円まで（年換算で100億円まで）", allowEmpty: true,
};

// 書類から入れる: 同意 → アップロード → AI下書き → 全項目を確認・直して承認 → 保存。
// 保存されるのはこの画面に出ている、チェックした項目だけ（H-08）。原本はサーバーに
// 保存されない。取り込みはDB関数1回で、失敗したら下書きは画面に残る（H-07）。
export default function DocImport({ submit, existing, onApprove, busy }: {
  submit: Submit;
  existing: ExistingData;
  onApprove: (payload: ImportPayload) => Promise<ImportResult>;
  busy: boolean;
}) {
  const [kind, setKind] = useState<DocKind>("resume");
  const [consent, setConsent] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [edit, setEdit] = useState<DraftEdit | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [approveError, setApproveError] = useState<string | null>(null);

  async function read() {
    if (!file || !consent) return;
    setReading(true); setError(null); setApproveError(null); setEdit(null);
    try {
      setEdit(draftToEdit(await extractDocument(submit, kind, file), existing));
    } catch (e) {
      setError(e instanceof Error ? e.message : "読み取りで止まりました。");
    } finally { setReading(false); }
  }

  const checked = edit ? buildImport(edit, existing) : null;
  const before = edit ? existingSalary(edit, existing) : null;
  const patchCareer = (i: number, p: Partial<DraftEdit["careers"][number]>) =>
    setEdit((e) => e && ({ ...e, careers: e.careers.map((c, j) => (j === i ? { ...c, ...p } : c)) }));
  const patchSkill = (i: number, p: Partial<DraftEdit["skills"][number]>) =>
    setEdit((e) => e && ({ ...e, skills: e.skills.map((s, j) => (j === i ? { ...s, ...p } : s)) }));
  const patchSalary = (p: Partial<NonNullable<DraftEdit["salary"]>>) =>
    setEdit((e) => e && e.salary && ({ ...e, salary: { ...e.salary, ...p } }));

  const text = (id: string, label: string, value: string, onChange: (v: string) => void) => (
    <>
      <label htmlFor={id}>{label}</label>
      <input id={id} value={value} onChange={(e) => onChange(e.target.value)} />
    </>
  );

  return (
    <section className="card">
      <p className="lead">
        前の履歴書・職務経歴書や給与明細を送ると、AIが下書きを作ります。
        保存される項目はすべて画面に出ます。直して、外して、承認した分だけが入ります。
      </p>
      <div className="chips">
        {(Object.keys(KIND_LABEL) as DocKind[]).map((k) => (
          <button key={k} className="chip" aria-pressed={kind === k}
            onClick={() => { setKind(k); setEdit(null); }}>{KIND_LABEL[k]}</button>
        ))}
      </div>
      <label htmlFor="docfile">ファイル（PDFか写真、10MBまで）</label>
      <input id="docfile" type="file" accept="application/pdf,image/png,image/jpeg,image/webp"
        onChange={(e) => { setFile(e.target.files?.[0] ?? null); setEdit(null); }} />
      <label className="check">
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
        書類全体をGoogle Gemini APIに送って読み取ることに同意します。書類に氏名や連絡先が
        書かれていれば、それも送信に含まれます。原本はD.O.O.R.のサーバーに保存されません。
        下書きでは氏名などを出さないよう指示し、メール・電話番号などの連絡先は機械的に
        削除しますが、完全ではありません。保存前に全項目を確認してください。
      </label>
      <button className="primary" disabled={!file || !consent || reading} onClick={read}>
        {reading ? "読んでいます…" : "AIに読んでもらう"}
      </button>
      {error && <div className="msg error">{error}</div>}

      {edit && checked && (
        <div className="draft">
          <h3>下書きができました</h3>
          <p className="lead">
            ここに出ている項目のうち、チェックした分だけが保存されます。
            「確認してね」の表示と、読めなかったことは保存されません。
          </p>

          {edit.kind === "resume" && (
            <>
              {edit.careers.length === 0 && <p className="lead">経歴は読み取れませんでした。</p>}
              {edit.careers.map((c, i) => {
                const dup = duplicateCareerReason(edit, i, existing);
                return (
                  <div key={i} className="row">
                    <label className="check">
                      <input type="checkbox" checked={c.include}
                        onChange={(e) => patchCareer(i, { include: e.target.checked })} />
                      <strong>経歴{i + 1}を入れる</strong>{confLabel(c.confidence)}
                    </label>
                    {dup && <p className="note">{dup}</p>}
                    {dup && c.include && (
                      <label className="check">
                        <input type="checkbox" checked={c.duplicateConfirmed}
                          onChange={(e) => patchCareer(i, { duplicateConfirmed: e.target.checked })} />
                        重複の可能性を承知で入れる
                      </label>
                    )}
                    {text(`draft-c${i}-company`, "会社名", c.company_name,
                      (v) => patchCareer(i, { company_name: v }))}
                    {text(`draft-c${i}-title`, "役職", c.title, (v) => patchCareer(i, { title: v }))}
                    {text(`draft-c${i}-start`, "開始年月（2020-04。分からなければ空）", c.start_ym,
                      (v) => patchCareer(i, { start_ym: v }))}
                    {text(`draft-c${i}-end`, "終了年月（在職中・不明なら空）", c.end_ym,
                      (v) => patchCareer(i, { end_ym: v }))}
                    <label htmlFor={`draft-c${i}-summary`}>内容</label>
                    <textarea id={`draft-c${i}-summary`} rows={3} value={c.summary}
                      onChange={(e) => patchCareer(i, { summary: e.target.value })} />
                    <label htmlFor={`draft-c${i}-ach`}>実績（1行に1項目）</label>
                    <textarea id={`draft-c${i}-ach`} rows={3} value={c.achievements}
                      onChange={(e) => patchCareer(i, { achievements: e.target.value })} />
                  </div>
                );
              })}

              {edit.skills.map((s, i) => {
                const registered = existing.skills.find((k) => k.category_code === s.category_code);
                return (
                  <div key={i} className="row">
                    <label className="check">
                      <input type="checkbox" checked={s.include}
                        onChange={(e) => patchSkill(i, { include: e.target.checked })} />
                      <strong>スキル{i + 1}を入れる</strong>{confLabel(s.confidence)}
                    </label>
                    {registered && (
                      <p className="note">
                        「{SKILL_LABELS[s.category_code]}」は登録済みです
                        {registered.note ? `（今のメモ: ${registered.note}）` : ""}。
                        チェックすると、メモを下の内容に置き換えます。
                      </p>
                    )}
                    <label htmlFor={`draft-s${i}-code`}>カテゴリ</label>
                    <select id={`draft-s${i}-code`} value={s.category_code}
                      onChange={(e) => patchSkill(i, { category_code: e.target.value })}>
                      {Object.entries(SKILL_LABELS).map(([code, label]) => (
                        <option key={code} value={code}>{label}</option>
                      ))}
                    </select>
                    <label htmlFor={`draft-s${i}-note`}>メモ</label>
                    <textarea id={`draft-s${i}-note`} rows={2} value={s.note}
                      onChange={(e) => patchSkill(i, { note: e.target.value })} />
                  </div>
                );
              })}

              <div className="row">
                <label className="check">
                  <input type="checkbox" checked={edit.jobTitle.include}
                    onChange={(e) => setEdit({ ...edit, jobTitle: { ...edit.jobTitle, include: e.target.checked } })} />
                  <strong>今の仕事・役割を入れる</strong>
                  {existing.currentJobTitle ? `（登録済み: ${existing.currentJobTitle}）` : ""}
                </label>
                {text("draft-job-title", "今の仕事・役割", edit.jobTitle.value,
                  (v) => setEdit({ ...edit, jobTitle: { ...edit.jobTitle, value: v } }))}
              </div>
            </>
          )}

          {edit.salary && (
            <div className="row">
              <p><strong>{edit.kind === "payslip" ? "給与明細（月額）" : "源泉徴収票（年額）"}</strong>
                {confLabel(edit.salary.confidence)}</p>
              {edit.kind === "payslip"
                ? text("draft-period", "対象年月（2026-04）", edit.salary.period_ym,
                  (v) => patchSalary({ period_ym: v, overwriteConfirmed: false }))
                : text("draft-year", "対象年（西暦4桁）", edit.salary.year,
                  (v) => patchSalary({ year: v, overwriteConfirmed: false }))}
              {([
                ["gross_yen", "額面（円）"], ["social_insurance_yen", "社会保険料（円）"],
                ["tax_yen", "税金（円）"], ["take_home_yen", "手取り（円）"],
              ] as const).map(([key, label]) => (
                <NumberField key={`${key}-${edit.salary?.[key] ?? ""}`} label={label}
                  value={edit.salary?.[key]}
                  spec={edit.kind === "payslip" ? PAYSLIP_SPEC : NUMBER_SPECS.annualIncomeYen}
                  onChange={(v) => patchSalary({ [key]: v })} />
              ))}
              <p className="lead">
                {edit.kind === "payslip"
                  ? <>収入の記録には月額×12の推定で入ります。額面 {manYen(
                      edit.salary.gross_yen != null ? edit.salary.gross_yen * 12 : null)}／
                    社保 {manYen(edit.salary.social_insurance_yen != null ? edit.salary.social_insurance_yen * 12 : null)}／
                    税 {manYen(edit.salary.tax_yen != null ? edit.salary.tax_yen * 12 : null)}／
                    手取り {manYen(edit.salary.take_home_yen != null ? edit.salary.take_home_yen * 12 : null)}</>
                  : "収入の記録には、上の年額がそのまま実績として入ります。"}
              </p>
              {edit.kind === "payslip" && (
                <label className="check">
                  <input type="checkbox" checked={edit.salary.updateProfileIncome}
                    onChange={(e) => patchSalary({ updateProfileIncome: e.target.checked })} />
                  プロフィールの年収も、この推定
                  （{manYen(edit.salary.gross_yen != null ? edit.salary.gross_yen * 12 : null)}）にする
                  {existing.currentIncomeYen != null
                    ? `（登録済み: ${manYen(existing.currentIncomeYen)}）` : ""}
                </label>
              )}
              {before && (
                <>
                  <p className="note">
                    {before.year}年は{salarySourceLabel(before.source)}
                    （額面 {manYen(before.gross_yen)}）が登録済みです。
                    {before.source === "ai_withholding" && edit.kind === "payslip"
                      ? "このまま入れると、源泉徴収票の実績を給与明細×12の推定で置き換えることになります。"
                      : "このまま入れると置き換わります。"}
                  </p>
                  <label className="check">
                    <input type="checkbox" checked={edit.salary.overwriteConfirmed}
                      onChange={(e) => patchSalary({ overwriteConfirmed: e.target.checked })} />
                    {before.year}年の登録済みの記録を、この下書きで置き換える
                  </label>
                </>
              )}
            </div>
          )}

          {edit.unreadableNotes.length > 0 && (
            <div className="row">
              <p><strong>読めなかったこと（保存されません）</strong></p>
              {edit.unreadableNotes.map((n, i) => <p key={i} className="note">{n}</p>)}
            </div>
          )}

          {checked.errors.map((m, i) => <p key={i} className="note" role="alert">{m}</p>)}
          {approveError && <div className="msg error" role="alert">{approveError}</div>}
          <button className="primary" disabled={busy || !checked.payload}
            onClick={async () => {
              if (!checked.payload) return;
              setApproveError(null);
              const result = await onApprove(checked.payload);
              // 失敗したら下書きを残す。再読み取りでAI回数を消費させない。
              if (result.ok) { setEdit(null); setFile(null); }
              else setApproveError(result.message);
            }}>
            チェックした項目を取り込む
          </button>
          <button className="ghost" onClick={() => setEdit(null)}>取り込まない</button>
        </div>
      )}
    </section>
  );
}
