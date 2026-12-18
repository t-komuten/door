import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { controls, type FieldClient, type Phase } from "../lib/fieldSave";
import { confirmation, names, newRows, type Candidate, type Selection } from "../lib/documentCandidates";
import type { Documents } from "../lib/documentService";
import { publicMessage } from "../lib/submission";
import type { DocKind, ExtractDraft } from "../lib/types";
import type { Snapshot } from "../lib/userData";
import { CandidateRow, HistoryRows } from "./DocumentRows";

// 【Claude文言レビュー対象】5箇所の仮文言
const provisional = {
  privacy:"保護上の理由で、読み取りの対象から外した内容があります。",
  multiple:"同じ年の源泉徴収票が複数あります。重複の可能性があるため、合算せずに表示しています。その年に使うものを1つ選んでください。",
  entry:"書類から確かめる", read:"書類を選ぶ", restore:"残っている候補を見る",
  remaining:"残っている候補", help:"使いたいものを選んでください。最後に確定すると、選んだ分だけ計画に入ります。",
  compare:"選んだ書類を表示する", guidance:"開いて、書類の数字や言葉と見比べられます。",
};

function usePrompt(documents:Documents, prompt:"gate"|"invite") {
  const request = useRef<Promise<boolean>|null>(null);
  const [show,setShow] = useState<boolean>();
  useEffect(()=>{
    let active = true;
    request.current ??= documents.claim(prompt);
    request.current.then(value=>{ if (active) setShow(value); });
    return ()=>{active=false;};
  },[documents,prompt]);
  return show;
}

export function DocumentGate({documents,read,skip}:{documents:Documents;read:()=>void;skip:()=>void}) {
  const show = usePrompt(documents,"gate");
  useEffect(()=>{ if (show===false) skip(); },[show,skip]);
  return <section className="card doc-flow">{show ? <>
    <h2>ここからは、今の仕事と収入です。</h2>
    <p>質問に答えても、書類で答えても大丈夫です。書類は質問の代わりで、読めた分だけ質問が減ります。書類がなくても、最後まで作れます。</p>
    <button className="doc-path" onClick={skip}>質問に答える<small>選ぶだけで進みます。分からないところは飛ばせます。</small></button>
    <button className="doc-path" onClick={read}>書類で答える<small>源泉徴収票・給与明細・職務経歴書。読み取った候補を確かめて、承認した分だけ入ります。</small></button>
  </> : <button className="fe-link" onClick={skip}>質問に答える</button>}</section>;
}

export function DocumentInvite({documents,read}:{documents:Documents;read:()=>void}) {
  const show = usePrompt(documents,"invite");
  const [closed,close] = useState(false);
  if (!show || closed) return null;
  return <aside className="doc-invite">
    <p>この金額は推定です。書類があれば、書類の数字で確かめることもできます。</p>
    <button className="fe-chip" onClick={read}>書類で確かめる</button>
    <button className="fe-link" onClick={()=>close(true)}>今はしない</button>
    <small>あとからでも、『いまの私』から書類で確かめられます。</small>
  </aside>;
}
export function DocumentEntry({open}:{open:(restore:boolean)=>void}) {
  return <section className="mp-card"><h2>{provisional.entry}</h2>
    <button className="fe-chip" onClick={()=>open(false)}>{provisional.read}</button>
    <button className="fe-link" onClick={()=>open(true)}>{provisional.restore}</button>
  </section>;
}

const kinds = { withholding:"源泉徴収票", payslip:"給与明細", resume:"職務経歴書" };
type Props = {
  documents:Documents; client:FieldClient; snapshot:Snapshot; restore?:boolean; close:(items:string[])=>void;
};
type Material = { draft?:ExtractDraft; fields:Candidate[]; file?:File };
export function DocumentFlow(props:Props) {
  const {documents,close,restore} = props;
  const [kind,pick] = useState<DocKind>("withholding");
  const [file,select] = useState<File>();
  const [busy,setBusy] = useState(!!restore);
  const [error,fail] = useState("");
  const [material,set] = useState<Material>();
  const locked = useRef(false);
  const top = useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    top.current?.scrollIntoView({block:"start"});
    top.current?.focus({preventScroll:true});
  },[file,material]);
  useEffect(()=>{
    if (!restore) return;
    let active = true;
    documents.loadCandidates().then(fields=>{ if (active) set({fields}); })
      .catch(()=>{ if (active) fail("最新の内容を読み込めませんでした。"); })
      .finally(()=>{ if (active) setBusy(false); });
    return ()=>{active=false;};
  },[documents,restore]);
  async function read() {
    if (!file || locked.current) return;
    locked.current = true;
    setBusy(true);
    fail("");
    try { set({...await documents.read(kind,file),file}); }
    catch (e) { fail(publicMessage(e instanceof Error && e.message)); }
    finally { select(undefined); locked.current=false; setBusy(false); }
  }
  if (material) return <div ref={top} tabIndex={-1}><Sheet {...props} material={material} /></div>;
  return <div className="mp-card doc-flow" ref={top} tabIndex={-1}>
    {file ? <>
      <h2>書類を読み取る前に</h2>
      <p>選んだ書類は、読み取りのためにGoogleのAIへ送られます。書類全体が送られますが、氏名・住所・生年月日・連絡先は、読み取る項目に入れません。</p>
      <p><strong>Googleの側では、不正を防ぐなどのために、送った内容が55日間残ります。この分は、D.O.O.R.では消せません。</strong></p>
      <p>D.O.O.R.のデータベースには、書類の原本は残しません。残るのは、読み取った候補と、同意した記録です。</p>
      <p>読み取った候補は、あなたが「使う」を選んだ分だけ計画に入ります。選ぶまでは計画は変わりません。</p>
      <small>書類の読み取りは月10回までです。再読み取りも新しい読み取りです。</small>
      <button className="primary" disabled={busy} onClick={read}>{busy ? "読み取っています…" : "同意して読み取る"}</button>
      <button className="fe-link" disabled={busy} onClick={()=>select(undefined)}>やめておく</button>
    </> : <>
      <h2>{restore ? provisional.remaining : "書類で答える"}</h2>
      {!restore && <>
        <div className="fe-chips">{(Object.keys(kinds) as DocKind[]).map(k=>
          <button className="fe-chip" key={k} aria-pressed={k===kind} onClick={()=>pick(k)}>{kinds[k]}</button>)}</div>
        <label>{kinds[kind]}<input type="file" accept="application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif"
          onChange={e=>{fail("");select(e.target.files?.[0]);}} /></label>
      </>}
      {error && <p role="alert">{error}</p>}
      <button className="fe-link" onClick={()=>close([])}>{restore ? "閉じる" : "やめておく"}</button>
    </>}
  </div>;
}

function Comparison({file}:{file:File}) {
  const [url,set] = useState("");
  useEffect(()=>{
    const src = URL.createObjectURL(file);
    set(src);
    return ()=>URL.revokeObjectURL(src);
  },[file]);
  return <details className="doc-preview">
    <summary>{provisional.compare}</summary><p>{provisional.guidance}</p>
    {url && (file.type==="application/pdf" ? <iframe title="選んだ書類" src={url} /> :
      <img src={url} alt="選んだ書類" />)}
  </details>;
}

function Sheet({documents,client,snapshot,restore,close,material}:{material:Material} & Props) {
  const {draft,file} = material;
  const [fields,setFields] = useState(material.fields);
  const [basis,setBasis] = useState(snapshot);
  const existing = {...documents.lists,currentJobTitle:basis.profile?.current_job_title ?? null,
    currentIncomeYen:basis.profile?.current_income_yen ?? null};
  const [rows,change] = useState(()=>newRows(draft,existing));
  const [choices,choose] = useState<Record<string,Selection>>({});
  const [phase,show] = useState<Phase>({kind:"clean"});
  const [error,fail] = useState("");
  const busy = useRef(false);
  const uncertain = useRef(false);
  const ui = controls(phase,"書類",true);
  const years = draft?.kind==="withholding" ? draft.years : [];
  const knownYears = fields.flatMap(c=>c.document_year ? [c.document_year] : []);
  const repeated = new Set(knownYears).size!==knownYears.length ||
    years.some((r,i)=>r.year!==null && years.some((o,j)=>j<i && o.year===r.year));
  const low = fields.some(c=>c.confidence==="low") || rows.salaries.some(s=>s.row.confidence==="low") ||
    [...rows.resume?.careers ?? [],...rows.resume?.skills ?? []].some(r=>r.confidence==="low");
  const selected = fields.filter(c=>choices[c.id]?.use);
  const hasRows = rows.salaries.some(r=>r.use) || rows.resume?.careers.some(r=>r.include) || rows.resume?.skills.some(r=>r.include);
  function pick(c:Candidate,value:Selection) {
    const next = {...choices,[c.id]:value};
    if (value.use) for (const other of selected) if (c.field_key===other.field_key && other.id!==c.id)
      next[other.id]={use:false};
    choose(next);
  }
  async function commit(reload=false) {
    if (busy.current) return;
    fail("");
    busy.current = true;
    try {
      const payload = reload ? null : confirmation(basis,draft?.kind ?? "restore",fields,choices,rows,existing);
      if (payload && !payload.decisions.length && !hasRows) { close([]); return; }
      show(reload ? {kind:"loading",reason:"uncertain"} : {kind:"saving"});
      const result = await documents.save(basis,payload);
      if (result.kind==="stale") return;
      if (!reload) uncertain.current = result.kind==="uncertain";
      if (client.latest && result.kind==="success") {
        const items:string[] = selected.map(c=>names[c.field_key]);
        if (hasRows) items.push(draft?.kind==="resume" ? "経歴・スキル" : "給与履歴");
        close(items);
        return;
      }
      if (client.latest && result.kind==="compare") {
        setBasis(client.latest);
        const refreshed = documents.candidates.filter(f=>fields.some(c=>c.id===f.id));
        setFields(refreshed);
        choose(Object.fromEntries(refreshed.flatMap(c=>choices[c.id] ? [[c.id,choices[c.id]]] : [])));
        // 結果不明の追加を再送しない。再取得後に明細を見て選び直す。
        const latest = structuredClone(rows);
        for (const s of latest.salaries) {
          if (uncertain.current || s.row.overwriteConfirmed) s.use=false;
          s.row.overwriteConfirmed=false;
        }
        if (latest.resume) {
          for (const c of latest.resume.careers) {
            if (uncertain.current) c.include=false;
            c.duplicateConfirmed=false;
          }
          for (const s of latest.resume.skills)
            if (uncertain.current || documents.lists.skills.some(old=>old.category_code===s.category_code)) s.include=false;
        }
        change(latest);
      }
      show(result);
    } catch (e) { fail(publicMessage(e instanceof Error && e.message)); }
    finally { busy.current=false; }
  }
  const unread = draft?.kind==="resume" ? "current_job_title" : "current_income";
  return <section className="mp-card doc-flow">
    <h2>{restore ? provisional.remaining : "読み取った内容を確かめてください"}</h2>
    <p>{restore ? provisional.help : "『使う』を選んだものだけが計画に入ります。選ぶまでは計画は変わりません。"}</p>
    {restore && !fields.length && <p>残っている候補はありません。</p>}
    {draft?.exclusion_reason==="privacy" && <p role="status">{provisional.privacy}</p>}
    {draft?.unreadable_notes.includes("メール・電話番号などの連絡先らしき文字列を削除しました。") &&
      <p>メール・電話番号などの連絡先らしき文字列を削除しました。</p>}
    {repeated && <p>{provisional.multiple}</p>}
    {low && file && <>
      <p>読み取りに自信がない項目です。書類と見比べて、使うかどうか選んでください。</p>
      <Comparison file={file} />
    </>}
    {draft && (!fields.some(c=>c.field_key===unread) || years.some(y=>y.gross_yen===null)) &&
      <p>{names[unread]}は読み取れませんでした。質問として残っています。</p>}
    <fieldset disabled={!ui.editable && !ui.compare}>
      {fields.map((c,i)=><CandidateRow key={c.id} field={c} snapshot={basis} choice={choices[c.id]} choose={v=>pick(c,v)}
        year={c.document_year ?? (c.field_key==="current_income" ? years.filter(r=>r.gross_yen!==null)[i]?.year : undefined)} />)}
      <HistoryRows rows={rows} change={change} existing={existing} />
    </fieldset>
    {error && <p role="alert">{error}</p>}
    <div role="status">{ui.message}</div>
    {ui.reload ? <button className="primary" onClick={()=>commit(true)}>{ui.reload}</button> :
      <button className="primary" disabled={(!ui.editable && !ui.compare) || (!Object.keys(choices).length && !hasRows)}
        onClick={()=>commit()}>{ui.compare ? "直した内容で保存" : "確定する"}</button>}
    {ui.cancel && !ui.reload && <button className="fe-link" onClick={()=>close([])}>閉じる</button>}
  </section>;
}
