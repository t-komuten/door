import type { SupabaseClient } from "@supabase/supabase-js";
import { reflectionDraft, homeResponse, type HomeTopic } from "./api";
import type { ReflectionInput, ReflectionDraft } from "./coachCheck";
import { buildChange, startDraft, type FieldClient } from "./fieldSave";
import { localMonth, moneySummary } from "./moneySummary";
import type { Submit } from "./submission";
import type { Snapshot } from "./userData";

export const tags = { self:"自分のため", work:"仕事で求められている" };
export const results = { done:"できた", partial:"途中まで", not_started:"手をつけられなかった" } as const;
export type Goal = {
  id: string; text: string; tag: keyof typeof tags | null; status: "active" | "done";
  period_start: string; period_end: string;
};
export type Answer={subject:string;revision:string;answer:"confirm"|"edit"|"later"|"seen"|"check";created_at:string};
type Memo = { updated_at?:string; week_start?:string; text:string; created_at:string };
export type Instance = {
  id:string; month:string; text:string; period_goal_id:string|null; reflection_id:string|null;
  completion_items:string[]; checked_item_ids:number[]; completed_at:string|null; superseded_at:string|null;
  source_field_version:number; version:number;
};
type ReflectionRecord = { id:string; month:string; step_note:string; step_result:keyof typeof results|null;
  memo:string; good:string; more:string };
export type Records = {
  answers:Answer[]; cleared:Pick<Answer,"subject"|"revision">[];
  insights:Memo[]; links:{reflection_id:string;step_id:string}[]; goals: Goal[]; memos: Memo[]; completed: boolean; steps:Instance[]; reviews:ReflectionRecord[] };
export function activeGoals(goals:Goal[],month:string) {
  return goals.filter(g=>g.status==="active" && g.period_start.slice(0,7)<=month && g.period_end.slice(0,7)>=month);
}
export function period(g:Goal,years=false) {
  const label=(date:string)=>(years ? date.slice(0,4)+"年" : "")+Number(date.slice(5,7))+"月";
  return label(g.period_start)+"〜"+label(g.period_end);
}
export type Review = Pick<ReflectionDraft,"memo"|"good"|"more"> & {
  parent:string|null; routed:boolean; reviewed?:Instance; note: string; result: keyof typeof results | null; step: string | null;
};
export function months(now: Date) {
  return {month:localMonth(now), previous:localMonth(new Date(now.getFullYear(),now.getMonth()-1,1))};
}

export function goalService(db: SupabaseClient, owner: string, submit: Submit, client: FieldClient) {
  async function write(name:string, args:Record<string,unknown>) {
    const {error} = await submit(() => db.rpc(name,args));
    if (error) throw Error();
  }
  // Use a stable order and bounded pages even for years of daily records.
  async function rows<T>(table:string,columns:string,order:string,from?:[string,string]):Promise<T[]> {
    const items:T[]=[];
    for (;;) {
      let query=db.from(table).select("user_id,"+columns).eq("user_id",owner);
      if (from) query=query.gte(...from);
      const {data,error}=await submit(()=>query.order(order,{ascending:false}).order(table==="shelf_cleared"?"revision":table==="reflection_next_steps"?"step_id":"id")
        .range(items.length,items.length+199));
      if (error || !Array.isArray(data) || data.some(row=>!("user_id" in row) || row.user_id!==owner)) throw Error();
      items.push(...data as unknown as T[]);
      if (data.length<200) return items;
    }
  }
  const readGoals=async()=> (await rows<Goal>("period_goals","id,text,tag,status,period_start,period_end","sort_order")).reverse();
  return {
    readGoals,
    async load(now:Date,history=false):Promise<Records> {
      const {previous}=months(now);
      const start=new Date(now.getFullYear(),now.getMonth()-1,1).toISOString();
      const [goals,memos,reviews,steps,answers,cleared,insights,links]=await Promise.all([
        readGoals(),
        rows<Memo>("weekly_memos","week_start,text,created_at,updated_at","created_at",history?undefined:["created_at",start]),
        rows<ReflectionRecord>("monthly_reflections",history?"id,month,step_note,step_result,memo,good,more":"id,month",
          "month",history?undefined:["month",previous]),
        rows<Instance>("step_instances","id,month,text,period_goal_id,reflection_id,completion_items,checked_item_ids,completed_at,superseded_at,source_field_version,version",
          "source_field_version",history?undefined:["month",previous]),
        history ? [] : rows<Answer>("home_answers","subject,revision,answer,created_at","created_at"),
        history ? [] : rows<Records["cleared"][number]>("shelf_cleared","subject,revision","subject"),
        history ? rows<Memo>("monthly_insights","text,created_at","created_at",["created_at",new Date(now.getFullYear(),now.getMonth(),1).toISOString()]) : [],
        history ? rows<Records["links"][number]>("reflection_next_steps","reflection_id,step_id","reflection_id") : [],
      ]);
      return {goals,memos,reviews,steps,answers,cleared,insights,links,completed:reviews.some(r=>r.month===previous)};
    },
    async update(month:string,fieldVersion:number|null,step:Instance|undefined,routed:boolean,
      action:{item:number;checked:boolean}|{parent:string|null}) {
      if (month!==localMonth(new Date())) throw Error();
      await write("update_step_instance",{p_month:month,p_field_version:fieldVersion,p_id:step?.id??null,
        p_version:step?.version??null,p_item:"item" in action?action.item:null,
        p_checked:"checked" in action?action.checked:null,p_goal_id:"parent" in action?action.parent:null,p_routed:routed});
    },
    add(text:string, duration:number, tag:Goal["tag"], year:number|null) {
      return write("add_period_goal",{p_text:text,p_start:localMonth(new Date())+"-01",p_months:duration,p_tag:tag,p_year:year});
    },
    edit(id:string, text:string, duration:number, tag:Goal["tag"]) {
      return write("edit_period_goal",{p_id:id,p_text:text,p_months:duration,p_tag:tag});
    },
    change(id:string,action:"done"|"delete") {
      return write("change_period_goal",{p_id:id,p_action:action});
    },
    insight:(text:string)=>write("record_insight",{p_text:text}),
    answer:(subject:string,revision:string,answer:Answer["answer"]|"clear")=>
      write("record_home_action",{p_subject:subject,p_revision:revision,p_answer:answer}),
    async memo(session:string,text:string,day:string,expected:string|null) {
      const {data,error}=await submit(()=>db.rpc("save_weekly_draft",{
        p_session:session,p_text:text,p_day:day,p_expected:expected
      }));
      if(error || typeof data!=="string" || !Number.isFinite(Date.parse(data))) throw Error();
      return data;
    },
    home:(topic:HomeTopic,material:Record<string,unknown>)=>homeResponse(submit,topic,material),
    async approve(snapshot:Snapshot,route:string,year:number,text:string) {
      const version=snapshot.plan?.version;
      if (!version) throw Error();
      const phase=await client.document(snapshot,async()=>{
        const {data,error}=await submit(()=>db.rpc("approve_milestone",{
          p_route:route,p_year:year,p_text:text,p_expected:version
        }));
        if (error || data!==version+1) return {kind:"conflict"};
        return {kind:"success",planVersion:data};
      },async()=>()=>{});
      if(phase.kind!=="success" || !client.latest) throw Error();
      return client.latest;
    },
    draft: (input:ReflectionInput, key:string) => reflectionDraft(submit,input,key),
    async finish(snapshot:Snapshot, now:Date, review:Review) {
      const {month,previous} = months(now);
      const m = moneySummary(snapshot,month);
      const field = m.f.next_step;
      if (review.step !== null) {
        const def = m.defs.next_step;
        const built = buildChange(field,def,{...startDraft(field,def),state:"confirmed",text:review.step,month});
        if (!built.change) return built.error;
      }
      // 出力用文章の保存と同様に既存の直列化・再取得を通す。下書き中には呼ばない。
      const phase = await client.document(snapshot,async () => {
        if (month !== localMonth(new Date())) return {kind:"conflict"};
        const {data,error} = await submit(() => db.rpc("finish_reflection",{
          p_goal_id:review.step ? review.parent : null,p_routed:review.routed,
          p_reviewed_id:review.reviewed?.id??null,p_reviewed_version:review.reviewed?.version??null,
          p_month:previous,p_result:review.result,p_note:review.note,
          p_memo:review.memo,p_good:review.good,p_more:review.more,p_step:review.step,
          p_expected_field_version:field.version,p_expected_plan_version:snapshot.plan?.version ?? null,
        }));
        if (error?.code==="23505" || error?.message.includes("競合")) return {kind:"conflict"};
        if (error || data !== (review.step===null ? null : (snapshot.plan?.version ?? 0)+1)) return {kind:"uncertain"};
        return {kind:"success",planVersion:data};
      },async () => () => {});
      if (phase.kind==="success") return null;
      return phase.kind==="conflict" ? "先に保存された内容があります。再読み込みして確認してください。" :
        "保存結果を確認できませんでした。再読み込みして確認してください。";
    },
  };
}
export type GoalService = ReturnType<typeof goalService>;
