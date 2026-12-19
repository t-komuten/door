import { esc } from "./format";
import { SKILL_LABELS, type Career, type UserSkill } from "./types";

export const textKeys = ["summary","education","qualifications","selfPr"] as const;
export type ExportText = Record<typeof textKeys[number], string>;

// 古い保存形に余分な項目や文字列以外の値があっても、出力・保存はこの4項目だけ。
export function exportText(raw: unknown): ExportText {
  const fields = raw && typeof raw==="object" ? raw as Record<string,unknown> : {};
  const value = (key:keyof ExportText) => typeof fields[key]==="string" ? fields[key] : "";
  return {summary:value("summary"),education:value("education"),
    qualifications:value("qualifications"),selfPr:value("selfPr")};
}

// private メンバーは展開コピーの型に残らない。実行時はこのモジュールで
// 登録したオブジェクトそのものと文書の種類を照合する。
declare class Approved { private readonly approved: void }
type DocumentKind = "record" | "career";
const approved = new WeakMap<object, DocumentKind>();

function seal<T extends object>(kind:DocumentKind, value:T):Readonly<T> & Approved {
  approved.set(value,kind);
  return Object.freeze(value) as Readonly<T> & Approved;
}
function requireApproved(kind:DocumentKind, facts:object) {
  if (approved.get(facts)!==kind) throw new TypeError("出力する正本を確認できません。");
}

type Job = Pick<Career,"company_name"|"start_ym"|"end_ym"|"title"|"summary"> &
  { readonly achievements:readonly string[] };
type Skill = Pick<UserSkill,"category_code"|"level"|"note">;

// 読み込んだ正本の行から出力欄だけを複製。候補、計画全体、フォームの下書きは受け取らない。
export function outputFacts(careers:readonly Career[], skills:readonly UserSkill[],
  currentJobTitle:string|null, saved:ExportText) {
  // 同じ正本を参照したまま行や入れ子の配列を書き換えることも防ぐ。
  const work = {
    careers:Object.freeze(careers.map(({company_name,start_ym,end_ym,title,summary,achievements})=>
      Object.freeze({company_name,start_ym,end_ym,title,summary,achievements:Object.freeze([...achievements])}))),
    skills:Object.freeze(skills.map(({category_code,level,note})=>Object.freeze({category_code,level,note}))),
  };
  return {
    record:seal("record",{...work,currentJobTitle}),
    career:seal("career",{...work,profile:Object.freeze(exportText(saved))}),
  };
}
export type OutputFacts = ReturnType<typeof outputFacts>;

const css = `
  @page {size:A4; margin:17mm 18mm}
  * {box-sizing:border-box}
  body {margin:0 auto; color:#1e2a5a; background:white; font:10.5pt/1.75 "Zen Kaku Gothic New","Hiragino Sans","Noto Sans JP",sans-serif;
    overflow-wrap:anywhere; line-break:strict}
  header {border-top:4px solid; border-bottom:1px solid; padding:12px 0; break-after:avoid}
  h1,h2,h3,p,ol,ul {margin:0}
  h1 {font-size:18pt; letter-spacing:.09em}
  h2 {font-size:13pt; border-bottom:1px solid; margin:20px 0 6px; padding-bottom:3px}
  h3 {font-size:11.5pt; margin-top:11px}
  h2,h3,.dates {break-after:avoid}
  .date {float:right; font-size:9pt; margin-top:10px}
  .name {font-size:13pt; font-weight:bold; clear:both}
  p,li,td,h3 {white-space:pre-wrap; orphans:2; widows:2}
  p,ul,ol {margin-top:4px}
  ul,ol {padding-left:1.6em}
  table {width:100%; table-layout:fixed; border-collapse:collapse; margin-top:10px}
  th,td {padding:6px 9px; text-align:left; vertical-align:top; border:1px solid #1e2a5a66}
  th {background:#1e2a5a09}
  th:first-child {width:27%}
  th:nth-child(2) {width:16%}
  tr {break-inside:avoid}
  .record {font-size:10pt; line-height:1.6}
  .record h2 {margin-top:13px}
  @media screen {
    body {max-width:174mm; padding:22px}
    @media(max-width:450px) {
      body {font-size:13px; padding:15px}
      .date {float:none; margin-top:0; text-align:right}
      th,td {font-size:12px; padding:5px}
      th:nth-child(2) {width:21%}
    }
  }`;

function paper(title:string, name:string, content:string, kind:keyof OutputFacts) {
  const date = new Date().toLocaleDateString("ja-JP",{year:"numeric",month:"long",day:"numeric"});
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${title}</title><style>${css}</style></head><body class="${kind}">
<header><div class="date">${esc(date)}</div><h1>${title}</h1><p class="name">${esc(name)}</p></header>
${content}</body></html>`;
}

function section(title:string, content:string) {
  return content ? `<h2>${title}</h2>${content}` : "";
}
function paragraph(text:string|null) {
  return text ? `<p>${esc(text)}</p>` : "";
}
function list(items:readonly string[], tag:"ol"|"ul"="ul") {
  const rows=items.filter(s=>s.trim()).map(s=>`<li>${esc(s)}</li>`).join("");
  return rows ? `<${tag}>${rows}</${tag}>` : "";
}
function jobs(rows:readonly Job[]) {
  return rows.map(c=>{
    const heading=[c.company_name,c.title].filter(Boolean).map(esc).join("　");
    const start=esc(c.start_ym), end=esc(c.end_ym);
    const period=start && end ? `${start} 〜 ${end}` : start || end ? `${start}〜${end}` : "";
    return `${heading ? `<h3>${heading}</h3>` : ""}
      ${period ? `<div class="dates">${period}</div>` : ""}
      ${paragraph(c.summary)}${list(c.achievements)}`;
  }).join("");
}
function skills(rows:readonly Skill[]) {
  if (!rows.length) return "";
  return `<table><thead><tr><th>カテゴリ</th><th>レベル</th><th>内容</th></tr></thead><tbody>${
    rows.map(s=>{
      const label=Object.hasOwn(SKILL_LABELS,s.category_code) ? SKILL_LABELS[s.category_code] : s.category_code;
      return `<tr><td>${esc(label)}</td><td>${esc(String(s.level ?? "—"))}</td><td>${esc(s.note)}</td></tr>`;
    }).join("")}</tbody></table>`;
}

export function buildRecordHtml(facts:OutputFacts["record"], name:string) {
  requireApproved("record",facts);
  return paper("実績の1枚",name,
    section("現在の仕事・役割",paragraph(facts.currentJobTitle)) +
    section("経歴",jobs(facts.careers)) + section("スキル",skills(facts.skills)), "record");
}
export function buildCareerHtml(facts:OutputFacts["career"], name:string) {
  requireApproved("career",facts);
  const {summary,education,qualifications,selfPr}=facts.profile;
  return paper("職務経歴書",name,
    section("職務要約",paragraph(summary)) + section("職務経歴",jobs(facts.careers)) +
    section("活かせる経験・スキル",skills(facts.skills)) +
    section("学歴",list(education.split("\n"))) + section("資格・免許",list(qualifications.split("\n"))) +
    section("自己PR",list(selfPr.split("\n"),"ol")), "career");
}

export function downloadHtml(kind:keyof OutputFacts, html:string) {
  const url=URL.createObjectURL(new Blob([html],{type:"text/html;charset=utf-8"}));
  const a=document.createElement("a");
  a.href=url;
  a.download=kind==="record" ? "実績の1枚.html" : "職務経歴書.html";
  a.click();
  setTimeout(()=>URL.revokeObjectURL(url),0);
}
