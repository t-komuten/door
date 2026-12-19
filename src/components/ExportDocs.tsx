import { useEffect, useRef, useState } from "react";
import { buildCareerHtml, buildRecordHtml, downloadHtml, textKeys, type OutputFacts } from "../lib/exportDocs";
import type { ExportAction } from "../lib/exportSave";
import { controls, type Phase } from "../lib/fieldSave";
import { exportStatus } from "../lib/submission";

const titles = { record:"実績の1枚", career:"職務経歴書" };
const labels = {
  summary:"職務要約（職務経歴書の冒頭に出ます）", education:"学歴（1行に1つ）",
  qualifications:"資格・免許（1行に1つ）", selfPr:"自己PR（1行が1項目になります）",
};

export default function ExportDocs({ facts, close, read, save }: {
  facts: OutputFacts;
  close: () => void;
  read: () => void;
  save: (action:ExportAction) => Promise<Phase>;
}) {
  const [kind, select] = useState<keyof OutputFacts>("record");
  const [name, setName] = useState("");
  const saved = facts.career.profile;
  const [local, edit] = useState(saved);
  const [phase, setPhase] = useState<Phase>({kind:"clean"});
  const busy = phase.kind==="saving" || phase.kind==="loading";
  const { dirty, disabled } = exportStatus(local, saved, busy);
  const reload = phase.kind==="loadFailed" ? phase.reason : phase.kind;
  const compare = dirty && (phase.kind==="compare" || phase.kind==="success");
  const status = controls(compare ? {kind:"compare"} : phase.kind==="compare" ? {kind:"same"} : phase, "文章", dirty);
  const frame = useRef<HTMLIFrameElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
    window.scrollTo(0,0);
    const clear = () => setName("");
    window.addEventListener("pagehide", clear);
    return () => window.removeEventListener("pagehide", clear);
  }, []);

  // 下書きは編集・保存にだけ使う。プレビュー、印刷、HTMLは同じ正本を使う。
  const html = kind==="record" ? buildRecordHtml(facts.record,name) : buildCareerHtml(facts.career,name);
  async function submit(action:ExportAction) {
    setPhase(typeof action==="string" ? {kind:"loading",reason:action} : {kind:"saving"});
    const result = await save(action);
    setPhase(result);
  }
  function leave(next:()=>void) {
    if (!dirty || window.confirm("保存していない文章を破棄しますか？")) next();
  }
  return <section className="output">
    <div className="output-head">
      <h1 ref={heading} tabIndex={-1}>今の材料</h1>
      <button disabled={busy} onClick={() => leave(close)}>いまの私に戻る</button>
    </div>
    <div className="output-pair">
      {(["record","career"] as const).map(key =>
        <button key={key} aria-pressed={kind===key} onClick={() => select(key)}>{titles[key]}</button>)}
    </div>
    <div className="mp-card">
      {!facts.record.careers.length && <div className="output-head">
        <p>経歴はまだありません。</p>
        <button disabled={busy} onClick={() => leave(read)}>書類を選ぶ</button>
      </div>}
      <label htmlFor="exp-name">氏名（出力用）</label>
      <input id="exp-name" autoComplete="off" spellCheck={false} value={name} onChange={e => setName(e.target.value)} />
      <p>氏名はここで入れるだけで、保存されません。</p>
      {kind==="career" && <details>
        <summary>職務経歴書の文章を編集</summary>
        {textKeys.map(key => <div key={key}>
          <label htmlFor={"exp-"+key}>{labels[key]}</label>
          {compare && saved[key]!==local[key] && <p className="mp-words">保存済み「{saved[key]}」</p>}
          <textarea id={"exp-"+key} rows={key==="selfPr" ? 4 : 3} value={local[key]} disabled={busy}
            onChange={e => {
              edit({...local,[key]:e.target.value});
              if (phase.kind==="success" && !compare) setPhase({kind:"dirty"});
            }} />
        </div>)}
      </details>}
      {dirty && !busy && <p role="status">文章に未保存の変更があります。職務経歴書のプレビュー・印刷・ダウンロードに反映するには、文章を保存してください。</p>}
      {status.message && <p role="status">{status.message}</p>}
      {compare && <button onClick={() => {edit(saved); setPhase({kind:"clean"});}}>保存済みの文章に戻す</button>}
      {status.reload && (reload==="conflict" || reload==="uncertain") ?
        <button onClick={() => submit(reload)}>{status.reload}</button> :
        kind==="career" && dirty && <button className="save-text" disabled={disabled}
          onClick={() => submit(local)}>この文章を保存する</button>}
    </div>
    <div className="output-pair">
      <button onClick={() => frame.current?.contentWindow?.print()}>印刷／PDF</button>
      <button onClick={() => downloadHtml(kind, html)}>HTMLダウンロード</button>
    </div>
    <iframe ref={frame} title={titles[kind]+"のプレビュー"} sandbox="allow-same-origin allow-modals" srcDoc={html} />
  </section>;
}
