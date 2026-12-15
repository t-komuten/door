import { exportStatus } from "../lib/submission";
import { useState } from "react";
import { buildCareerHtml, buildResumeHtml, downloadHtml, printHtml } from "../lib/exportDocs";
import type { Assumptions, Career, SalaryYear, UserSkill } from "../lib/types";

// 入れた経歴が、そのまま提出できる書類になる。氏名は出力時だけ入力し、保存しない。
export default function ExportDocs({ careers, skills, salary, exportProfile, confirmed, saving, onSaveProfile }: {
  careers: Career[];
  skills: UserSkill[];
  salary: SalaryYear[];
  exportProfile: NonNullable<Assumptions["exportProfile"]>;
  confirmed: NonNullable<Assumptions["exportProfile"]>;
  saving: boolean;
  onSaveProfile: (p: NonNullable<Assumptions["exportProfile"]>) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [includeIncome, setIncludeIncome] = useState(false);
  const [local, setLocal] = useState(exportProfile);
  // 文章はボタン確定。印刷・ダウンロードは未保存の文章でもできるので、
  // 未保存であることをボタンの近くに出す（氏名は常時無保存）。
  const { dirty, disabled } = exportStatus(local, confirmed, saving);
  const input = {
    // 匿名版は招待テストの範囲外（H-11）。氏名・会社名の欄を伏せても、自由文・
    // 学歴・製品名・収入から特定情報が残り得て、安全に確認できる形がまだない。
    name, anonymous: false, includeIncome, careers, skills, salary,
    exportProfile: local,
    dateLabel: new Date().toLocaleDateString("ja-JP", { year: "numeric", month: "long", day: "numeric" }),
  };
  const field = (key: keyof typeof local, label: string, rows = 3) => (
    <>
      <label htmlFor={`exp-${key}`}>{label}</label>
      <textarea id={`exp-${key}`} rows={rows} value={local[key] ?? ""}
        onChange={(e) => setLocal({ ...local, [key]: e.target.value })} />
    </>
  );
  return (
    <section className="card">
      <p className="lead">入れた経歴から、そのまま出せます。氏名はここで入れるだけで、保存されません。</p>
      <label htmlFor="exp-name">氏名（出力用）</label>
      <input id="exp-name" value={name} onChange={(e) => setName(e.target.value)} />
      <label className="check">
        <input type="checkbox" checked={includeIncome} onChange={(e) => setIncludeIncome(e.target.checked)} />
        収入の推移も入れる
      </label>
      {includeIncome && (
        <p className="note">収入の推移が書類に入ります。渡す相手を確認してください。</p>
      )}
      <p className="lead">
        匿名版は招待テストでは出しません。氏名や会社名の欄を伏せても、自由文や学歴に
        特定できる情報が残ることがあるためです。
      </p>
      {field("summary", "職務要約（職務経歴書の冒頭に出ます）")}
      {field("education", "学歴（1行に1つ）")}
      {field("qualifications", "資格・免許（1行に1つ）")}
      {field("selfPr", "自己PR（1行が1項目になります）", 4)}
      <p className="save-hint" aria-live="polite">
        {dirty
          ? "文章に未保存の変更があります。印刷やダウンロードには未保存の文章が入りますが、再読み込みでは残りません。"
          : "文章は保存済みです。氏名は保存されません。"}
      </p>
      <button className="ghost" disabled={disabled} onClick={() => onSaveProfile(local)}>
        {dirty ? "この文章を保存する" : "この文章は保存済み"}
      </button>
      <div className="btnrow">
        <button className="primary" onClick={() => printHtml(buildResumeHtml(input))}>履歴書を印刷／PDF</button>
        <button className="primary" onClick={() => printHtml(buildCareerHtml(input))}>職務経歴書を印刷／PDF</button>
      </div>
      <div className="btnrow">
        <button className="ghost" onClick={() => downloadHtml("履歴書.html", buildResumeHtml(input))}>履歴書をダウンロード</button>
        <button className="ghost" onClick={() => downloadHtml("職務経歴書.html", buildCareerHtml(input))}>職務経歴書をダウンロード</button>
      </div>
    </section>
  );
}
