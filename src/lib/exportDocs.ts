// 履歴書・職務経歴書の出力。生成はブラウザ内で完結し、サーバーに保存しない。
// 注意（H-11）: anonymous は氏名欄と会社名ラベルだけを伏せる旧実装で、自由文・学歴・
// 収入はそのまま出る。画面からは使わないこと。再開するなら自由文の置換・学歴と収入の
// 扱い・プレビュー確認まで作ってから。
// 職務経歴書は neoAI 提出フォーマット（グレーの帯・スキル表・番号付き自己PR・会社別ブロック）に寄せる。
import { esc, manYen } from "./format";
import { SKILL_LABELS, type Assumptions, type Career, type SalaryYear, type UserSkill } from "./types";

export interface ExportInput {
  name: string; // 出力時だけ入力。DBには保存しない
  anonymous: boolean;
  includeIncome: boolean;
  careers: Career[];
  skills: UserSkill[];
  salary: SalaryYear[];
  exportProfile: NonNullable<Assumptions["exportProfile"]>;
  dateLabel: string;
}
const companyLabel = (c: Career, i: number, anon: boolean) =>
  anon ? `${String.fromCharCode(65 + i)}社` : (c.company_name || "（会社名未入力）");
const period = (c: Career) => `${c.start_ym ?? ""} 〜 ${c.end_ym ?? "現在"}`;
const lines = (s?: string) => (s ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
const levelDots = (level: number | null) =>
  level ? "●".repeat(Math.min(5, level)) + "○".repeat(Math.max(0, 5 - level)) : "—";

const BASE_CSS = `
  body{font-family:"Hiragino Sans","Noto Sans JP",sans-serif;color:#16233c;margin:40px;line-height:1.7;font-size:14px}
  h1{font-size:22px;letter-spacing:.2em;text-align:center}
  h2{font-size:16px;border-bottom:2px solid #13294b;padding-bottom:4px;margin-top:28px}
  table{width:100%;border-collapse:collapse;margin:12px 0}
  th,td{border:1px solid #b9c6da;padding:8px 10px;text-align:left;vertical-align:top}
  th{background:#eef2f8;width:22%}
  .band{background:#e8ecf2;padding:18px 20px;border-top:4px solid #13294b}
  .band .date{text-align:right;color:#45536b}
  .band .name{font-size:24px;font-weight:700}
  .company{font-size:16px;font-weight:700;margin-top:24px}
  .period{color:#45536b;font-weight:400;font-size:13px}
  ul{margin:6px 0 6px 18px;padding:0}
  @media print{body{margin:16mm}}
`;
const wrap = (title: string, body: string) =>
  `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${BASE_CSS}</style></head><body>${body}</body></html>`;

function incomeTable(salary: SalaryYear[]): string {
  if (!salary.length) return "";
  const rows = [...salary].sort((a, b) => a.year - b.year)
    .map((s) => `<tr><td>${s.year}年</td><td>${manYen(s.gross_yen)}</td><td>${manYen(s.take_home_yen)}</td></tr>`).join("");
  return `<h2>収入の推移</h2><table><tr><th>年</th><th>額面</th><th>手取り</th></tr>${rows}</table>`;
}

export function buildResumeHtml(i: ExportInput): string {
  const edu = lines(i.exportProfile.education).map((l) => `<tr><td colspan="2">${esc(l)}</td></tr>`).join("");
  const jobs = i.careers.map((c, idx) =>
    `<tr><td>${esc(period(c))}</td><td>${esc(companyLabel(c, idx, i.anonymous))}${c.title ? `（${esc(c.title)}）` : ""}</td></tr>`).join("");
  const quals = lines(i.exportProfile.qualifications).map((l) => `<li>${esc(l)}</li>`).join("");
  return wrap("履歴書", `
    <h1>履 歴 書</h1>
    <p style="text-align:right">${esc(i.dateLabel)}現在</p>
    <table><tr><th>氏名</th><td>${esc(i.anonymous ? "（匿名）" : i.name || "（未入力）")}</td></tr></table>
    <h2>学歴・職歴</h2>
    <table>${edu}${jobs || '<tr><td colspan="2">（未入力）</td></tr>'}</table>
    ${quals ? `<h2>資格・免許</h2><ul>${quals}</ul>` : ""}
    ${i.exportProfile.selfPr ? `<h2>自己PR</h2><p>${esc(i.exportProfile.selfPr).replace(/\n/g, "<br>")}</p>` : ""}
    ${i.includeIncome ? incomeTable(i.salary) : ""}`);
}

export function buildCareerHtml(i: ExportInput): string {
  const skillRows = i.skills.map((s) =>
    `<tr><td>${esc(SKILL_LABELS[s.category_code] ?? s.category_code)}</td><td>${levelDots(s.level)}</td><td>${esc(s.note)}</td></tr>`).join("");
  const pr = lines(i.exportProfile.selfPr).map((l, idx) => `<p>${idx + 1}. ${esc(l)}</p>`).join("");
  const jobs = i.careers.map((c, idx) => {
    const ach = (c.achievements ?? []).map((a) => {
      const t = a.trim();
      if (t.startsWith("■")) return `<p><strong>${esc(t)}</strong></p>`;
      return `<li>${esc(t.replace(/^・/, ""))}</li>`;
    }).join("");
    const hasLi = ach.includes("<li>");
    return `<div class="company">${esc(companyLabel(c, idx, i.anonymous))}${c.title ? `　${esc(c.title)}` : ""}
      <span class="period">${esc(period(c))}</span></div>
      ${c.summary ? `<p>${esc(c.summary).replace(/\n/g, "<br>")}</p>` : ""}
      ${ach ? (hasLi ? `<ul>${ach}</ul>` : ach) : ""}`;
  }).join("");
  return wrap("職務経歴書", `
    <div class="band"><div class="date">${esc(i.dateLabel)}</div>
      <div class="name">${esc(i.anonymous ? "氏名（匿名）" : i.name || "（氏名未入力）")}</div>
      ${i.exportProfile.summary ? `<p>${esc(i.exportProfile.summary).replace(/\n/g, "<br>")}</p>` : ""}</div>
    ${skillRows ? `<h2>スキル・経験</h2><table><tr><th>カテゴリ</th><th>レベル</th><th>内容</th></tr>${skillRows}</table>` : ""}
    ${pr ? `<h2>自己PR</h2>${pr}` : ""}
    <h2>職務経歴</h2>${jobs || "<p>（未入力）</p>"}
    ${i.includeIncome ? incomeTable(i.salary) : ""}`);
}

export function downloadHtml(filename: string, html: string) {
  const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}
export function printHtml(html: string) {
  const w = window.open("", "_blank");
  if (!w) return;
  w.document.write(html);
  w.document.close();
  w.focus();
  w.print();
}
