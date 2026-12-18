import type { SupabaseClient } from "@supabase/supabase-js";
import { extractDocument } from "./api";
import { fieldItems, remaining, type Candidate, type Confirmation } from "./documentCandidates";
import { classify, type DocumentReload, type FieldClient, type Phase } from "./fieldSave";
import { SESSION_EXPIRED, type Submit } from "./submission";
import type { AiUsageSummary, DocKind } from "./types";
import { normalizeLists, type LoadedUserData, type Snapshot } from "./userData";

type Lists = Pick<LoadedUserData,"careers"|"skills"|"salary">;
export type Documents = ReturnType<typeof documentService>;
export function documentService(supabase: SupabaseClient, uid: string, current: () => boolean, submit: Submit,
  client: FieldClient, initial: Lists, publish: (lists: Lists) => void) {
  let lists: Lists = {careers:initial.careers,skills:initial.skills,salary:initial.salary};
  let candidates: Candidate[] = [];
  function check() { if (!current()) throw Error(SESSION_EXPIRED); }
  type Prompt = "gate" | "invite";
  const shown = new Set<Prompt>();
  async function available(prompt: Prompt) {
    if (shown.has(prompt)) return false;
    try {
      const {data,error} = await submit(()=>supabase.rpc("document_prompt_available",{p_prompt:prompt}));
      return current() && !shown.has(prompt) && !error && data === true;
    } catch { return false; }
  }
  // 表示前のタブだけが購読する。利用者と入口を分け、書類や計画の内容は送らない。
  function promptChannel(prompt: Prompt) {
    try { return new BroadcastChannel("door:document:"+uid+":"+prompt); }
    catch { return null; }
  }
  async function availableWithoutLock(prompt: Prompt) {
    const channel = promptChannel(prompt);
    if (channel) channel.onmessage = ()=>shown.add(prompt);
    try {
      // 照会中に他タブが表示したら、遅れて返る true を available 内で無効にする。
      // 通知できない場合や通知が遅れる場合にも、表示時点の記録を確認する。
      if (!await available(prompt)) return false;
      return await available(prompt);
    } finally { channel?.close(); }
  }
  async function markShown(prompt: Prompt) {
    // 応答を待つ間に同じセッションで再入場しても再提示しない。
    if (shown.has(prompt)) return;
    shown.add(prompt);
    const channel = promptChannel(prompt);
    channel?.postMessage(true);
    channel?.close();
    try { await submit(()=>supabase.rpc("claim_document_prompt",{p_prompt:prompt})); }
    catch { /* 通信に失敗しても、このセッションでは表示済み。 */ }
  }
  async function remainingReads(): Promise<number|null> {
    try {
      const {data,error} = await submit(()=>supabase.rpc("my_ai_usage"));
      if (!current() || error || !Array.isArray(data)) return null;
      const n = data.find((r:AiUsageSummary)=>r?.kind==="extract")?.remaining;
      return Number.isSafeInteger(n) ? Math.max(0,Math.min(10,n)) : null;
    } catch { return null; }
  }

  async function reloadLists() {
    const [careers,skills,salary] = await submit(()=>Promise.all([
      supabase.from("careers").select("*").eq("user_id",uid).order("sort_order"),
      supabase.from("user_skills").select("*").eq("user_id",uid),
      supabase.from("salary_history").select("*").eq("user_id",uid).order("year"),
    ]));
    check();
    const result = normalizeLists(uid,{careers,skills,salary});
    if (!result.ok) throw Error();
    return result.data;
  }

  function checked(data: unknown): Candidate[] {
    if (!Array.isArray(data) || !data.every(c=>c?.user_id===uid && typeof c.id==="string" && c.candidate)) throw Error();
    return remaining(data);
  }
  async function loadCandidates() {
    const {data,error} = await submit(()=>supabase.from("field_candidates").select("*").eq("user_id",uid)
      .in("status",["pending","not_chosen"]).in("field_key",["current_income","income_growth","current_job_title"])
      .order("created_at",{ascending:false}));
    check();
    if (error) throw Error();
    return checked(data);
  }
  async function refresh() {
    const [updated,fields] = await Promise.all([reloadLists(),loadCandidates()]);
    return () => {
      check();
      candidates = fields;
      lists = updated;
      publish(updated);
    };
  }
  async function read(kind: DocKind,file: File) {
    const key = crypto.randomUUID();
    const draft = await extractDocument(submit,kind,file,key);
    check();
    if (draft?.kind !== kind) throw Error("読み取り結果を確認できませんでした。");
    const items = fieldItems(draft);
    if (!items.length) return {draft, fields:[]};
    const {data,error} = await submit(()=>supabase.rpc("register_document_candidates",{p_key:key,p_items:items}));
    check();
    if (error || !Array.isArray(data) || data.length!==items.length) throw Error("候補を登録できませんでした。");
    return {draft,fields:checked(data)};
  }

  // 6Cの両経路を1つの本人トランザクションで確定。通信例外と不明な応答では再送しない。
  async function approveDraft(payload: Confirmation): Promise<Phase & {profileVersion?:number|null;planVersion?:number|null}> {
    check();
    const {data,error} = await submit(()=>supabase.rpc("import_ai_draft",{p_user_id:uid,p_payload:payload}));
    check();
    if (error) {
      const result = classify({data:null,error});
      if (result.kind === "conflict" || result.kind === "expired" || result.kind === "rejected") return result;
      return error.code === "22023" || error.code === "P0001" ?
        {kind:"rejected",reason:"取り込めませんでした（何も保存されていません）。"} : {kind:"uncertain"};
    }
    if (!data || data.kind !== payload.kind ||
        ![data.profile_version,data.plan_version].every(v=>v===null || Number.isSafeInteger(v) && v>=1))
      return {kind:"uncertain"};
    return {kind:"success",profileVersion:data.profile_version,planVersion:data.plan_version};
  }

  return {read, available, availableWithoutLock, markShown, remainingReads, loadCandidates, get lists(){return lists;}, get candidates(){return candidates;},
    save:(snapshot:Snapshot,action:Confirmation|DocumentReload) =>
      client.document(snapshot,typeof action==="string" ? action : ()=>approveDraft(action),refresh) };
}
