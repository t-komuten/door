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
  type Row={company:string; form:Career["employment_type"]; title:string|null} & (
    | { validPeriod:true; start:number; end:number; current:boolean }
    | { validPeriod:false; start:number|null; end:number|null; current:false }
  );
  const rows:Row[]=[];
  let first=2009*12;
  // sort_order順の隣接判定を先に行う。日付順に並べ替えてからでは再入社を誤って結合する。
  for (const c of [...careers].sort((a,b)=>a.sort_order-b.sort_order)) {
    const company=c.company_name?.trim()??"";
    const info={company,form:c.employment_type,title:c.title};
    const start=month(c.start_ym), end=c.end_ym ? month(c.end_ym) : today;
    // 期間を使えない行も登録順の区切りとして残し、現職や集約の根拠にはしない。
    if (start===null || end===null || start>end || end>today) {
      rows.push({...info,validPeriod:false,start,end,current:false});
      continue;
    }
    const current=!c.end_ym;
    first=Math.min(first,start);
    const prior=rows.at(-1);
    if (company && prior?.validPeriod && prior.company===company) {
      if (end>prior.end || (current && !prior.current)) {
        prior.title=c.title;
        prior.form=c.employment_type;
      }
      prior.start=Math.min(prior.start,start);
      prior.current ||= current;
      prior.end=prior.current ? today : Math.max(prior.end,end);
    } else rows.push({...info,validPeriod:true,start,end,current});
  }
  rows.sort((a,b)=>{
    if (!a.validPeriod || !b.validPeriod) return Number(b.validPeriod)-Number(a.validPeriod);
    return Number(b.current)-Number(a.current) || b.end-a.end || b.start-a.start;
  });
  const percent=(value:number)=>100*value/(today-first);
  const ticks=[2015,2020].map(year=>({year,x:percent(year*12-first)}));
  return { firstYear:Math.floor(first/12), ticks, rows: rows.map(row=>{
    if (!row.validPeriod) return {...row,bar:null};
    const {start,end}=row;
    const length=end-start;
    return {...row,bar:{left:percent(start-first),width:percent(length),duration:duration(length)}};
  })};
}
