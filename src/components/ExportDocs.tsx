import { useState } from "react";
import { buildCareerHtml, buildResumeHtml, downloadHtml, printHtml } from "../lib/exportDocs";
import type { Assumptions, Career, SalaryYear, UserSkill } from "../lib/types";

// 入れた経歴が、そのまま提出できる書類になる。氏名は出力時だけ入力し、保存しない。
export default function ExportDocs({ careers, skills, salary, exportProfile, onSaveProfile }: {
  careers: Career[];
  skills: UserSkill[];
  salary: SalaryYear[];
  exportProfile: NonNullable<Assumptions["exportProfile"]>;
  onSaveProfile: (p: NonNullable<Assumptions["exportProfile"]>) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [anonymous, setAnonymous] = useState(false);
  const [includeIncome, setIncludeIncome] = useState(false);
  const [local, setLocal] = useState(exportProfile);
  const input = {
    name, anonymous, includeIncome, careers, skills, salary,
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
      <h2>履歴書・職務経歴書を出す</h2>
      <p className="lead">入れた経歴から、そのまま出せます。氏名はここで入れるだけで、保存されません。</p>
      <label htmlFor="exp-name">氏名（出力用）</label>
      <input id="exp-name" value={name} onChange={(e) => setName(e.target.value)} />
      <label className="check">
        <input type="checkbox" checked={anonymous} onChange={(e) => setAnonymous(e.target.checked)} />
        匿名版にする（氏名・会社名を伏せる）
      </label>
      <label className="check">
        <input type="checkbox" checked={includeIncome} onChange={(e) => setIncludeIncome(e.target.checked)} />
        収入の推移も入れる
      </label>
      {field("summary", "職務要約（職務経歴書の冒頭に出ます）")}
      {field("education", "学歴（1行に1つ）")}
      {field("qualifications", "資格・免許（1行に1つ）")}
      {field("selfPr", "自己PR（1行が1項目になります）", 4)}
      <button className="ghost" onClick={() => onSaveProfile(local)}>この文章を保存する</button>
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
