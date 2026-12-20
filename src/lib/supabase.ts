import { createClient } from "@supabase/supabase-js";
const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anon = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
// A8確認・束8の接続判断までは、合成クライアントの画面試験だけで会話を送る。
export const coachEnabled = false;
export const supabase = url && anon ? createClient(url, anon) : null;
