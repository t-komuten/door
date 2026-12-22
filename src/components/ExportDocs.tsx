import { useBack } from "./PlanHistory";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { buildCareerHtml, buildRecordHtml, downloadHtml, textKeys, type OutputFacts } from "../lib/exportDocs";
import type { ExportAction } from "../lib/exportSave";
import { controls, type Phase } from "../lib/fieldSave";
import { exportStatus } from "../lib/submission";

const titles = { record:"実績の1枚", career:"職務経歴書" };
const labels = {
  summary:"職務要約（職務経歴書の冒頭に出ます）", education:"学歴（1行に1つ）",
  qualifications:"資格・免許（1行に1つ）", selfPr:"自己PR（1行に1項目）",
};

export default function ExportDocs({ facts, close, read, save }: {
  facts: OutputFacts;
  close: () => void;
  read: () => void;
  save: (action:ExportAction) => Promise<Phase>;
}) {
  const [kind, select] = useState<keyof OutputFacts>("record");
  const [name, setName] = useState("");
  const nameInput = useRef<HTMLInputElement>(null);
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
    // 凍結前に表示中の氏名を消す。離脱中に srcDoc を再読み込みすると
    // 履歴キャッシュに入れないので、復帰時に再出力用の状態も同期する。
    const clear = () => {
      if (nameInput.current) nameInput.current.value = "";
      const printedName = frame.current?.contentDocument?.querySelector(".name");
      if (printedName) printedName.textContent = "";
      setName("");
    };
    const restore = (event:PageTransitionEvent) => {
      if (event.persisted) flushSync(() => setName(""));
    };
    window.addEventListener("pagehide", clear);
    window.addEventListener("pageshow", restore);
    return () => {
      window.removeEventListener("pagehide", clear);
      window.removeEventListener("pageshow", restore);
    };
  }, []);

  // 下書きは編集・保存にだけ使う。プレビュー、印刷、HTMLは同じ正本を使う。
  const html = kind==="record" ? buildRecordHtml(facts.record,name) : buildCareerHtml(facts.career,name);
  async function submit(action:ExportAction) {
    setPhase(typeof action==="string" ? {kind:"loading",reason:action} : {kind:"saving"});
    const result = await save(action);
    setPhase(result);
  }
  useBack("page", true, () => { if (!busy) leave(close); });
  function leave(next:()=>void) {
    if (!dirty || window.confirm("保存していない変更を消しますか？保存済みの文章はそのまま残ります。")) next();
  }
  return <section className="output">
    <div className="output-head">
      <h1 ref={heading} tabIndex={-1}>実績の1枚・職務経歴書</h1>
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
      <label htmlFor="exp-name">氏名</label>
      <input ref={nameInput} id="exp-name" autoComplete="off" spellCheck={false} value={name} onChange={e => setName(e.target.value)} />
      <p>氏名は保存されません。この画面を開くたびに入れてください。</p>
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
      {dirty && !busy && <p role="status">保存していない変更があります。職務経歴書のプレビュー・印刷・ダウンロードには、保存した文章だけが出ます。</p>}
      {status.message && <p role="status">{status.message}</p>}
      {compare && <button onClick={() => {edit(saved); setPhase({kind:"clean"});}}>保存済みの文章に戻す</button>}
      {compare && <p>いま編集中の文章は消えます。</p>}
      {status.reload && (reload==="conflict" || reload==="uncertain") ?
        <button onClick={() => submit(reload)}>{status.reload}</button> :
        kind==="career" && dirty && <button className="save-text" disabled={disabled}
          onClick={() => submit(local)}>文章を保存する</button>}
    </div>
    <div className="output-pair">
      <button onClick={() => frame.current?.contentWindow?.print()}>印刷／PDF</button>
      <button onClick={() => downloadHtml(kind, html)}>HTMLダウンロード</button>
    </div>
    <iframe ref={frame} title={titles[kind]+"のプレビュー"} sandbox="allow-same-origin allow-modals" srcDoc={html} />
  </section>;
}
