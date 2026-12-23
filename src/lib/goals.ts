import type { SupabaseClient } from "@supabase/supabase-js";
import { reflectionDraft } from "./api";
import type { ReflectionInput, ReflectionDraft } from "./coachCheck";
import { buildChange, startDraft, type FieldClient } from "./fieldSave";
import { localMonth, moneySummary } from "./moneySummary";
import type { Submit } from "./submission";
import type { Snapshot } from "./userData";

export const tags = { self:"自分のため", work:"仕事で求められている" };
export const results = { done:"できた", partial:"途中まで", not_started:"手をつけられなかった" } as const;
type Goal = {
  id: string; text: string; tag: keyof typeof tags | null; status: "active" | "done";
  period_start: string; period_end: string;
};
type Memo = { text:string; created_at:string };
export type Records = { goals: Goal[]; memos: Memo[]; completed: boolean };
export type Review = Pick<ReflectionDraft,"memo"|"good"|"more"> & {
  note: string; result: keyof typeof results | null; step: string | null;
};
export function months(now: Date) {
  return {month:localMonth(now), previous:localMonth(new Date(now.getFullYear(),now.getMonth()-1,1))};
}

export function goalService(db: SupabaseClient, owner: string, submit: Submit, client: FieldClient) {
  async function write(name:string, args:Record<string,unknown>) {
    const {error} = await submit(() => db.rpc(name,args));
    if (error) throw Error();
  }
  return {
    async load(now:Date):Promise<Records> {
      const {previous} = months(now);
      const start = new Date(now.getFullYear(),now.getMonth()-1,1);
      const [goals,memos,done] = await Promise.all([
        db.from("period_goals").select("user_id,id,text,tag,status,period_start,period_end")
          .eq("user_id",owner).order("sort_order"),
        db.from("weekly_memos").select("user_id,text,created_at").eq("user_id",owner)
          .gte("created_at",start.toISOString()).order("created_at"),
        db.from("monthly_reflections").select("user_id,month").eq("user_id",owner).eq("month",previous),
      ]);
      for (const r of [goals,memos,done]) {
        if (r.error || !Array.isArray(r.data) || r.data.some(row=>row.user_id!==owner)) throw Error();
      }
      return {goals:goals.data!,memos:memos.data!,completed:done.data!.some(r=>r.month===previous)};
    },
    add(text:string, duration:number, tag:Goal["tag"], year:number|null) {
      return write("add_period_goal",{p_text:text,p_start:localMonth(new Date())+"-01",p_months:duration,p_tag:tag,p_year:year});
    },
    change(id:string,action:"done"|"delete") {
      return write("change_period_goal",{p_id:id,p_action:action});
    },
    memo(text:string) {
      const date = new Date();
      return write("add_weekly_memo",{p_text:text,p_day:localMonth(date)+"-"+String(date.getDate()).padStart(2,"0")});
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
