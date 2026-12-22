import { useBack } from "./PlanHistory";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { controls, type DocumentReload, type FieldClient, type Phase } from "../lib/fieldSave";
import { confirmation, names, newRows, type Candidate, type Selection } from "../lib/documentCandidates";
import type { Documents } from "../lib/documentService";
import { publicMessage } from "../lib/submission";
import type { DocKind, ExtractDraft } from "../lib/types";
import type { Snapshot } from "../lib/userData";
import { CandidateRow, HistoryRows } from "./DocumentRows";

const wording = {
  privacy:"書類の一部は、個人情報を守るため、読み取る項目から外しています。下の候補は、それ以外の部分から読み取ったものです。",
  multiple:"同じ年の源泉徴収票が複数あります。同じ書類が重なっているかもしれないため、足し合わせずに並べています。その年に使うものを1つ選んでください。勤め先が変わった年で合計を使いたいときは、『直して使う』で合計の金額を入れてください。",
  entry:"書類で確かめる", read:"書類を選ぶ", restore:"残っている候補・元の値を見る",
  remaining:"残っている候補と元の値",
  help:"使いたいものを選んで『確定する』を押すと、選んだ分だけ計画に入り、いまの値と入れ替わります。押すまで、計画は変わりません。",
  compare:"書類そのものを表示する",
  guidance:"表示しているのは、この端末で選んだファイルです。確認シートを閉じると、この表示は消えます。",
};

function usePrompt(documents:Documents, prompt:"gate"|"invite") {
  const [show,setShow] = useState<boolean>();
  useEffect(()=>{
    let generation = 0;
    let settled = false;
    async function check() {
      const id = ++generation;
      const active = ()=>id===generation && document.visibilityState==="visible";
      if (settled || !active()) return;
      const possible = await documents.available(prompt);
      if (!active()) return;
      if (!possible) { settled=true; setShow(false); return; }

      // 最初の照会中に他のタブが表示済みになり得る。表示直前に再照会し、
      // Web Locks 対応環境では、再照会から描画後の記録までをタブ間で直列化する。
      async function present(locked:boolean) {
        if (!active()) return;
        const available = locked ? await documents.available(prompt) : await documents.availableWithoutLock(prompt);
        if (!active()) return;
        settled = true;
        if (!available) { setShow(false); return; }
        flushSync(()=>setShow(true));
        if (active()) await documents.markShown(prompt);
      }
      try {
        if (navigator.locks) return await navigator.locks.request("door:document:"+prompt,()=>present(true));
      } catch (e) {
        if (!(e instanceof DOMException && e.name==="SecurityError")) throw e;
      }
      // ロックが使えない環境でも古い応答だけで表示しない。
      await present(false);
    }
    void check();
    document.addEventListener("visibilitychange",check);
    return ()=>{ generation++; document.removeEventListener("visibilitychange",check); };
  },[documents,prompt]);
  return show;
}

export function DocumentGate({documents,read,skip}:{documents:Documents;read:()=>void;skip:()=>void}) {
  const show = usePrompt(documents,"gate");
  useBack("documents", !!show, skip);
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
  return <section className="mp-card doc-entry"><h2>{wording.entry}</h2>
    <button className="fe-chip" onClick={()=>open(false)}>{wording.read}</button>
    <button className="fe-link" onClick={()=>open(true)}>{wording.restore}</button>
  </section>;
}

function ReadLimit({documents}:{documents:Documents}) {
  const [n,setRemaining] = useState<number|null>(null);
  useEffect(()=>{
    let active = true;
    documents.remainingReads().then(value=>{ if (active) setRemaining(value); });
    return ()=>{active=false;};
  },[documents]);
  return <small>{n===null ? "読み取りは月10回までです。同じ書類を読み直すときも、1回に数えます。" :
    `読み取りは月10回までです（今月はあと${n}回）。同じ書類を読み直すときも、1回に数えます。`}</small>;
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
  useBack("documents", material ? 0 : file ? 2 : 1, () => {
    if (busy || locked.current) return;
    if (file) select(undefined);
    else close([]);
  });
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
      <p>読み取った候補は、「使う」を選んだ分だけ計画に入ります。選ぶまでは計画は変わりません。</p>
      <button className="primary" disabled={busy} onClick={read}>{busy ? "読み取っています…" : "同意して読み取る"}</button>
      <button className="fe-link" disabled={busy} onClick={()=>select(undefined)}>やめておく</button>
    </> : <>
      <h2 className={restore ? "doc-restore" : undefined}>{restore ? wording.remaining : "書類で答える"}</h2>
      {!restore && <>
        <div className="fe-chips">{(Object.keys(kinds) as DocKind[]).map(k=>
          <button className="fe-chip" key={k} aria-pressed={k===kind} onClick={()=>pick(k)}>{kinds[k]}</button>)}</div>
        <ReadLimit documents={documents} />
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
    <summary>{wording.compare}</summary><p>{wording.guidance}</p>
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
  const reason:DocumentReload = phase.kind==="conflict" ||
    ((phase.kind==="loading" || phase.kind==="loadFailed") && phase.reason==="conflict") ? "conflict" : "uncertain";
  const ui = controls(phase,"書類",true);
  useBack("documents", true, () => { if (ui.cancel && !ui.reload && !busy.current) close([]); });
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
      show(reload ? {kind:"loading",reason} : {kind:"saving"});
      const result = await documents.save(basis,payload ?? reason);
      if (result.kind==="stale") return;
      if (result.kind==="uncertain" && payload) {
        // 再取得した一覧がまだ pending でも、送信済みの編集・不採用は
        // 遅延確定や後続の競合をまたいで本人が選び直すまで保留する。
        const next = {...choices};
        for (const d of payload.decisions) {
          if (d.edit || d.decision==="not_chosen") next[d.id]={use:undefined,edit:d.edit};
        }
        choose(next);
      }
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
        const uncertain = reason==="uncertain";
        // 決定済みの編集元には入力を引き継がない。既知の競合だけなら未保存の選択を維持。
        const next:Record<string,Selection> = {};
        for (const c of refreshed) {
          const choice = choices[c.id];
          if (choice && !(choice.use===undefined && c.status==="not_chosen")) next[c.id]=choice;
        }
        choose(next);
        // 結果不明の追加を再送しない。再取得後に明細を見て選び直す。
        const latest = structuredClone(rows);
        for (const s of latest.salaries) {
          if (uncertain || s.row.overwriteConfirmed) s.use=false;
          s.row.overwriteConfirmed=false;
        }
        if (latest.resume) {
          for (const c of latest.resume.careers) {
            if (uncertain) c.include=false;
            c.duplicateConfirmed=false;
          }
          for (const s of latest.resume.skills)
            if (uncertain || documents.lists.skills.some(old=>old.category_code===s.category_code)) s.include=false;
        }
        change(latest);
      }
      show(result);
    } catch (e) { fail(publicMessage(e instanceof Error && e.message)); }
    finally { busy.current=false; }
  }
  function candidateRow(c:Candidate,i:number) {
    const year = c.document_year ?? (c.field_key==="current_income" ? years.filter(r=>r.gross_yen!==null)[i]?.year : undefined);
    return <CandidateRow key={c.id} field={c} snapshot={basis} choice={choices[c.id]} choose={v=>pick(c,v)}
      year={year} restore={restore} />;
  }
  const unread = draft?.kind==="resume" ? "current_job_title" : "current_income";
  return <section className="mp-card doc-flow">
    <h2 className={restore ? "doc-restore" : undefined}>{restore ? wording.remaining : "読み取った内容を確かめてください"}</h2>
    <p>{restore ? wording.help : "『使う』を選んだものだけが計画に入ります。選ぶまでは計画は変わりません。"}</p>
    {restore && <p>経歴の候補は、確認シートを閉じると残らないため、ここには出てきません。</p>}
    {restore && !fields.length && <p>いま選び直せるものはありません。</p>}
    {draft?.exclusion_reason==="privacy" && <p role="status">{wording.privacy}</p>}
    {draft?.unreadable_notes.includes("メール・電話番号などの連絡先らしき文字列を削除しました。") &&
      <p>メール・電話番号などの連絡先らしき文字列を削除しました。</p>}
    {repeated && <p>{wording.multiple}</p>}
    {low && file && <>
      <p>読み取りに自信がない項目です。書類と見比べて、使うかどうか選んでください。</p>
      <Comparison file={file} />
    </>}
    {draft && (!fields.some(c=>c.field_key===unread) || years.some(y=>y.gross_yen===null)) &&
      <p>{names[unread]}は読み取れませんでした。質問として残っています。</p>}
    <fieldset disabled={!ui.editable && !ui.compare}>
      {restore ? [false,true].map(saved=>{
        const group = fields.filter(c=>c.saved_snapshot===saved);
        return group.length>0 && <section key={String(saved)}>
          <h3 className="doc-restore">{saved ? "書類の値を使う前の、元の値" : "使わなかった候補"}</h3>
          {group.map(candidateRow)}
        </section>;
      }) : fields.map(candidateRow)}
      <HistoryRows rows={rows} change={change} existing={existing} />
    </fieldset>
    {error && <p role="alert">{error}</p>}
    <div role="status">
      {(phase.kind==="loading" || phase.kind==="loadFailed") && reason==="conflict" &&
        <p>{controls({kind:"conflict"},"書類",true).message}</p>}
      {ui.message}
    </div>
    {ui.reload ? <button className="primary" onClick={()=>commit(true)}>{ui.reload}</button> :
      <button className="primary" disabled={(!ui.editable && !ui.compare) || (!Object.values(choices).some(c=>c.use!==undefined) && !hasRows)}
        onClick={()=>commit()}>{ui.compare ? "直した内容で保存" : "確定する"}</button>}
    {ui.cancel && !ui.reload && <button className="fe-link" onClick={()=>close([])}>閉じる</button>}
  </section>;
}
