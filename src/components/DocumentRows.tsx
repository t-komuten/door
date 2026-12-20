import { useState } from "react";
import { names, type Candidate, type newRows, type Selection } from "../lib/documentCandidates";
import { duplicateCareerReason, salarySourceLabel, type ExistingData } from "../lib/draftImport";
import { originCategory, type GrowthEvidence } from "../lib/fieldStates";
import { readPlan } from "../lib/readAdapter";
import { SKILL_LABELS } from "../lib/types";
import type { Snapshot } from "../lib/userData";

const yen = (v:number) => Number.isFinite(v) ? v.toLocaleString("ja-JP")+"円" : "—";
function status(confidence:string|null) { return confidence==="low" ? "自信がない" : "読めた"; }
function Actions({use,edit,choose,add=false}:{use?:boolean;edit?:()=>void;choose:(use:boolean)=>void;add?:boolean}) {
  return <div className="fe-chips">
    <button className="fe-chip" aria-pressed={use===true} onClick={()=>choose(true)}>{add?"追加する":"使う"}</button>
    <button className="fe-chip" aria-pressed={use===false} onClick={()=>choose(false)}>{add?"追加しない":"使わない"}</button>
    {edit && <button className="fe-link" onClick={edit}>直して使う</button>}
  </div>;
}

function Growth({v}:{v:GrowthEvidence}) {
  return <>
    <h3>{v.from_year}年分と{v.to_year}年分{v.from_yen===v.to_yen ? "は同じ金額でした" : "の年収が書類から読み取れました"}</h3>
    <p>{v.from_year} {yen(v.from_yen)} → {v.to_year} {yen(v.to_yen)}。この間の伸びを、これまでの伸びとして使いますか。使うと、これからの年収の見込みと、道の判定に使われます。</p>
    {v.estimated_years?.map(y=><p key={y}>{y}年分は給与明細からの推定です。伸び全体も推定として扱います。</p>)}
    <small>使わない場合、伸びは『未判定』のままです。計画のほかの部分は変わりません。</small>
  </>;
}
function amount(label:string,value:number|null,update:(n:number|null)=>void) {
  return <label key={label}>{label}<input type="number" inputMode="numeric" min="0" step="1" autoComplete="off"
    value={value===null || !Number.isFinite(value) ? "" : value} onChange={e=>update(e.target.value==="" ? null : e.target.valueAsNumber)} /></label>;
}
const expiryDate = new Intl.DateTimeFormat("ja-JP",{dateStyle:"long",timeZone:"Asia/Tokyo"});
export function CandidateRow({field:c,choice,choose,snapshot,year,restore}:{
  field:Candidate; choice?:Selection; choose:(v:Selection)=>void; snapshot:Snapshot; year?:number|null; restore?:boolean;
}) {
  const key = c.field_key;
  const old = readPlan(snapshot).fields[key];
  const before = "text" in old ? old.text : old.value!==null ? yen(old.value) :
    "codes" in old && old.codes.includes("declining") ? "下がってきている" : old.state==="unknown" ? "分からない" : null;
  const source = old.state==="legacy" ? "以前の入力" : old.origin ? originCategory({state:"confirmed",origin:old.origin}) : "未確認";
  const from = c.origin==="legacy" ? "以前の入力" : c.candidate.state==="unknown" ? "未確認" :
    originCategory({state:"confirmed",origin:c.origin});
  const value = choice?.edit ?? c.candidate.value;
  const text = value && "yen" in value ? yen(value.yen) : value && "title" in value ? value.title :
    value && "yen_per_year" in value ? yen(value.yen_per_year) : value && "from_year" in value ?
    yen(value.from_yen)+" → "+yen(value.to_yen) : c.candidate.choice_codes?.includes("declining") ?
    "下がってきている" : c.candidate.state==="undecided" ? "決めていない" : "分からない";
  const conflict = before!==null && before!==text;
  const correct = (edit:Selection["edit"])=>choose({use:true,edit});
  return <article data-field={key}>
    <h3>{names[key]}{year && "　"+year+"年分"}</h3>
    {restore && <small>{c.saved_snapshot ? "期限なし" :
      c.expires_at && <time dateTime={c.expires_at}>期限：{expiryDate.format(new Date(c.expires_at))}</time>}</small>}
    {!c.saved_snapshot && <small>{status(c.confidence)}　{from}</small>}
    {conflict && <>
      <strong>答えた内容と、書類の内容が違います</strong>
      <p>どちらを使いますか。選ばなかった方は残しておくので、あとから戻せます。</p>
      <p>いまの答え：{before}（{source}）</p>
    </>}
    <p>{c.saved_snapshot ? "以前の入力：" : "書類から読み取った値："}{text}（{from}）</p>
    {value && "from_year" in value && <Growth v={value} />}
    {choice?.edit && value && ("title" in value ?
      <label>{names[key]}<input autoComplete="off" value={value.title} onChange={e=>correct({title:e.target.value})} /></label> :
      "yen" in value ? amount("年収（円）",Number.isNaN(value.yen)?null:value.yen,n=>correct({yen:n??NaN})) :
      "from_year" in value && <>
        {amount(value.from_year+"年分（円）",value.from_yen,n=>correct({...value,from_yen:n??NaN}))}
        {amount(value.to_year+"年分（円）",value.to_yen,n=>correct({...value,to_yen:n??NaN}))}
      </>)}
    <Actions use={choice?.use} choose={use=>choose({use,edit:use?choice?.edit:undefined})}
      edit={!c.saved_snapshot && value && !("yen_per_year" in value) ? ()=>correct(value) : undefined} />
  </article>;
}

type Rows = ReturnType<typeof newRows>;
const amounts = {gross_yen:"支払金額",social_insurance_yen:"社会保険料",tax_yen:"税金",take_home_yen:"手取り"};
const keys = Object.keys(amounts) as (keyof typeof amounts)[];
const inputs = { company_name:"会社名",title:"役職",start_ym:"開始年月",end_ym:"終了年月",summary:"内容",achievements:"実績（1行に1項目）" };
export function HistoryRows({rows,change,existing}:{rows:Rows;change:(next:Rows)=>void;existing:ExistingData}) {
  const [editing,set] = useState<string[]>([]);
  const {resume,salaries} = rows;
  function update(write:(next:Rows)=>void) {
    const next = structuredClone(rows);
    write(next);
    change(next);
  }
  const edit = (key:string,choose:(use:boolean)=>void)=>()=>{ set([...editing,key]);choose(true); };
  if (resume && (resume.careers.length || resume.skills.length)) return <>
    <h2>経歴・スキル</h2>
    {resume.careers.map((r,i)=>{
      const key = "career"+i;
      const duplicate = duplicateCareerReason(resume,i,existing);
      const choose = (use:boolean)=>update(next=>{next.resume!.careers[i].include=use;});
      return <article key={key}>
        <h3>経歴　{status(r.confidence)}</h3>
        {existing.careers.length>0 && <p>すでに計画に入っている経歴と、書類の内容が違います。書類の分を、別の行として追加しますか。いまの経歴はそのまま残ります。</p>}
        {(Object.keys(inputs) as (keyof typeof inputs)[]).map(k=>editing.includes(key) ?
          <label key={k}>{inputs[k]}<textarea value={r[k]} autoComplete="off"
            onChange={e=>update(n=>{n.resume!.careers[i][k]=e.target.value;})} /></label> :
          r[k] && <p key={k}>{inputs[k]}　{r[k]}</p>)}
        {duplicate && <label>{duplicate}<input type="checkbox" checked={r.duplicateConfirmed}
          onChange={e=>update(n=>{n.resume!.careers[i].duplicateConfirmed=e.target.checked;})} />重複の可能性を承知で入れる</label>}
        <Actions use={r.include} choose={choose} edit={edit(key,choose)} add={existing.careers.length>0} />
      </article>;
    })}
    {resume.skills.map((r,i)=>{
      const key = "skill"+i;
      const choose = (use:boolean)=>update(next=>{next.resume!.skills[i].include=use;});
      return <article key={key}>
        <h3>{SKILL_LABELS[r.category_code]}　{status(r.confidence)}</h3>
        {editing.includes(key) && <label>カテゴリ<select value={r.category_code} onChange={e=>update(n=>{
          n.resume!.skills[i].category_code=e.target.value;
          n.resume!.skills[i].include=!existing.skills.some(s=>s.category_code===e.target.value);
        })}>{Object.entries(SKILL_LABELS).map(([code,name])=><option key={code} value={code}>{name}</option>)}</select></label>}
        {editing.includes(key) ? <label>メモ<textarea value={r.note} autoComplete="off"
          onChange={e=>update(n=>{n.resume!.skills[i].note=e.target.value;})} /></label> : <p>{r.note}</p>}
        {existing.skills.some(s=>s.category_code===r.category_code) ? <p>登録済みのスキルがあります。</p> :
          <Actions use={r.include} choose={choose} edit={edit(key,choose)} />}
      </article>;
    })}
    <small>経歴の候補は、この画面を閉じると残りません。ほかの項目の候補は残るので、あとからでも選べます。</small>
  </>;
  if (!salaries.length) return null;
  return <>
    <h2>給与履歴</h2>
    {salaries.map(({use,row},i)=>{
      const key = "salary"+i;
      const before = existing.salary.find(s=>s.year===Number(row.year));
      const choose = (use:boolean)=>update(n=>{
        n.salaries.forEach((item,j)=>{
          if (j===i || use && item.row.year===row.year) {
            item.use=j===i && use;
            item.row.overwriteConfirmed=item.use && !!before;
          }
        });
      });
      return <article key={key} data-year={row.year}>
        <h3>{row.year ? row.year+"年分" : "対象年を読み取れませんでした。"}　実績　{status(row.confidence)}</h3>
        {before && <>
          <strong>答えた内容と、書類の内容が違います</strong>
          <p>いまの答え：{keys.map(k=>before[k]!==null && <span key={k}>{amounts[k]} {yen(before[k])}　</span>)}（{salarySourceLabel(before.source)}）</p>
        </>}
        {editing.includes(key) && <label>対象年<input inputMode="numeric" value={row.year}
          onChange={e=>update(n=>{
            n.salaries[i].row.year=e.target.value;
            n.salaries[i].row.overwriteConfirmed=false;
            if (existing.salary.some(s=>s.year===Number(e.target.value))) n.salaries[i].use=false;
          })} /></label>}
        {keys.map(k=>editing.includes(key) ? amount(amounts[k]+"（円）",row[k],v=>update(n=>{n.salaries[i].row[k]=v;})) :
          row[k]!==null && <p key={k}>{amounts[k]}　{yen(row[k])}</p>)}
        <Actions use={use} choose={choose} edit={edit(key,choose)} />
      </article>;
    })}
  </>;
}
