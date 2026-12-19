import type { SupabaseClient } from "@supabase/supabase-js";
import { exportText, type ExportText } from "./exportDocs";
import type { DocumentReload, FieldClient, Phase } from "./fieldSave";
import type { Submit } from "./submission";
import type { Snapshot } from "./userData";

export type ExportAction = ExportText | DocumentReload;
export type ExportSave = (snapshot:Snapshot, action:ExportAction) => Promise<Phase>;

export function createExportSave(db:SupabaseClient, submit:Submit, client:FieldClient):ExportSave {
  // 通常の保存と直列化し、保存後に再取得した正本だけを画面に公開する。明細は変更なし。
  return (snapshot, action) => client.document(snapshot, typeof action==="string" ? action : async () => {
    const version = snapshot.plan?.version ?? null;
    const {data,error} = await submit(() => db.rpc("save_export_profile", {
      p_expected_version:version, p_text:exportText(action),
    }));
    if (error?.message==="計画の更新が競合しました") return {kind:"conflict"};
    if (error || !Number.isSafeInteger(data) || data!==(version ?? 0)+1) return {kind:"uncertain"};
    return {kind:"success",planVersion:data};
  }, async () => () => {});
}
