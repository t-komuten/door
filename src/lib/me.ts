import type { SupabaseClient } from "@supabase/supabase-js";
import type { Submit } from "./submission";
import type { Career } from "./types";

const bands = [20,25,30,35] as const;
export const bandLabels = ["20代前半","20代後半","30代前半","30代後半"];
export const employment = { employee:"正社員", contractor:"業務委託", executive:"経営者・役員" };
export type MeData = { income?: number[]; quotes: {first?:string;second?:string} };

// このタブだけで参照する概数と引用。計算用のSnapshotや書類出力には渡さない。
export async function loadMe(db:SupabaseClient, owner:string, submit:Submit):Promise<MeData> {
  const [income, words] = await Promise.all([
    submit(()=>db.from("income_age_bands").select("user_id,age_from,amount_yen,source").eq("user_id",owner)),
    submit(()=>db.rpc("my_work_quotes")),
  ]);
  if (income.error || words.error || !Array.isArray(income.data) || !Array.isArray(words.data)) throw Error();
  const amounts = new Map<number,number>();
  for (const row of income.data) {
    if (row.user_id!==owner || row.source!=="self_estimate" || !bands.includes(row.age_from) ||
        !Number.isSafeInteger(row.amount_yen) || row.amount_yen<0 || amounts.has(row.age_from)) throw Error();
    amounts.set(row.age_from,row.amount_yen);
  }
  const quotes:MeData["quotes"]={};
  for (const {slot,quote} of words.data) {
    if ((slot!=="first" && slot!=="second") || typeof quote!=="string") throw Error();
    if (quote.trim()) quotes[slot as keyof typeof quotes]=quote;
  }
  return {income:amounts.size===bands.length ? bands.map(age=>amounts.get(age)!) : undefined, quotes};
}

function month(ym:string|null) {
  if (!ym || !/^\d{4}-(0[1-9]|1[0-2])$/.test(ym)) return null;
  return Number(ym.slice(0,4))*12 + Number(ym.slice(5))-1;
}
function duration(n:number) {
  const y=Math.floor(n/12), m=n%12;
  return (y ? y+"年" : "") + (m || !y ? m+"ヶ月" : "");
}

export function careerTimeline(careers:Career[], now:Date) {
  const today=now.getFullYear()*12+now.getMonth();
  type Row={company:string; form:Career["employment_type"]; start:number|null; end:number|null; current:boolean; title:string|null};
  const rows:Row[]=[];
  let first=2009*12;
  // sort_order順の隣接判定を先に行う。日付順に並べ替えてからでは再入社を誤って結合する。
  for (const c of [...careers].sort((a,b)=>a.sort_order-b.sort_order)) {
    const company=c.company_name?.trim()??"";
    const start=month(c.start_ym), current=!c.end_ym, end=current ? today : month(c.end_ym);
    if (start!==null) first=Math.min(first,start);
    const prior=rows.at(-1);
    if (company && prior?.company===company && prior.start!==null && start!==null &&
        prior.end!==null && end!==null && end>=start && prior.end>=prior.start) {
      if (end>prior.end || (current && !prior.current)) {
        prior.title=c.title;
        prior.form=c.employment_type;
      }
      prior.start=Math.min(prior.start,start);
      prior.current ||= current;
      prior.end=prior.current ? today : Math.max(prior.end,end);
    } else rows.push({company,form:c.employment_type,start,end,current,title:c.title});
  }
  rows.sort((a,b)=>Number(b.current)-Number(a.current) || (b.end??-1)-(a.end??-1) || (b.start??-1)-(a.start??-1));
  const percent=(value:number)=>100*value/(today-first);
  const ticks=[2015,2020].map(year=>({year,x:percent(year*12-first)}));
  return { firstYear:Math.floor(first/12), ticks, rows: rows.map(row=>{
    const {start,end}=row;
    if (start===null || end===null || start>end || end>today) return {...row,bar:null};
    const length=end-start;
    return {...row,bar:{left:percent(start-first),width:percent(length),duration:duration(length)}};
  })};
}
