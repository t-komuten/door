-- D.O.O.R. 招待テスト前必須修正 第1束（安全・保存）: C-01/C-02 の DB 側前提、H-01/H-02/H-03
--
-- 適用前に docs/invite-test-safety-preflight.md の事前確認を必ず実行すること。
-- 特に plans の重複がある場合は、この migration は何も削除せずに停止する。
-- どの計画を残すかは利用者・運用者の判断であり、migration が黙って決めない。
--
-- AI回数の数え方（2026-12-14 第1束で明示）:
--   * 対象は「AIへ送る直前の予約」1件。予約した時点で当月分に数える。
--   * 認証・招待・入力形式・同意の検証で止まったものは数えない。
--   * 予約後の Gemini 失敗、応答解釈失敗も数える（失敗の繰り返しで枠を回避させない）。
--   * coach の金額検査による再生成（最大2回呼び出し）と定型文への落としは、
--     利用者の1回の壁打ちとして予約1件に含める。トークンは呼び出し分を合算して記録する。
--   * 月は UTC の暦月。extract 月10件、coach 月30件。
--   * 予約は ai_usage に status='reserved' で残るため、完了記録に失敗しても回数は消えない。
--     Edge Function は完了記録が確認できない結果を成功として返さない。
--
-- 適用順序: バックアップと事前確認 → この migration → Edge Functions 2本 → フロント。
-- migration 後・フロント更新前の旧画面は計画を直接書けず失敗する（上書きより安全側）。
-- その間に利用者が入力しない時間帯を選ぶこと。

begin;

-- ---------------------------------------------------------------------------
-- 停止条件: 既存データを黙って削除・補正しない
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from public.plans group by user_id having count(*) > 1
  ) then
    raise exception 'plans に1利用者複数行があります。事前確認手順で残す行を決めてから再実行してください（この migration は削除しません）';
  end if;

  if exists (
    select 1 from public.plans
    where assumptions is not null and jsonb_typeof(assumptions) <> 'object'
  ) then
    raise exception 'plans.assumptions が JSON オブジェクトでない行があります。事前確認で内容を判断してください';
  end if;

  if exists (select 1 from public.ai_usage where created_at is null) then
    raise exception 'ai_usage.created_at が null の行があります。当月件数を判定できないため停止します';
  end if;

  if exists (select 1 from public.ai_usage where kind not in ('extract', 'coach')) then
    raise exception 'ai_usage に未知の kind があります。数え方を決めてから再実行してください';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- H-03: 計画は1利用者1行、version による楽観ロック
-- ---------------------------------------------------------------------------
alter table public.plans add column if not exists version bigint;
alter table public.plans add column if not exists updated_at timestamptz;

update public.plans
set version = coalesce(version, 1),
    updated_at = coalesce(updated_at, computed_at, now());

do $$
begin
  if exists (select 1 from public.plans where version < 1) then
    raise exception 'plans.version が1未満の行があります。事前確認で判断してください';
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'plans_version_positive' and conrelid = 'public.plans'::regclass
  ) then
    alter table public.plans add constraint plans_version_positive check (version >= 1);
  end if;
end $$;

alter table public.plans alter column version set default 1;
alter table public.plans alter column version set not null;
alter table public.plans alter column updated_at set default now();
alter table public.plans alter column updated_at set not null;

create unique index if not exists plans_user_id_unique on public.plans (user_id);

-- クライアントの直接 insert/update/delete を閉じ、下の save_own_plan だけを通す。
-- これで version を無視した全体JSONの後勝ち更新を、通常のクライアント経路からできない。
revoke all on public.plans from anon;
revoke insert, update, delete on public.plans from authenticated;
grant select on public.plans to authenticated;
drop policy if exists own_rows on public.plans;
drop policy if exists own_rows_select on public.plans;
create policy own_rows_select on public.plans
  for select using (user_id = auth.uid());

create or replace function public.save_own_plan(
  p_user_id uuid,
  p_expected_version bigint,
  p_target_years int,
  p_target_assets_yen bigint,
  p_required_income_yen bigint,
  p_assumptions jsonb
)
returns table (plan_id uuid, plan_version bigint, plan_updated_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- 画面が保持していた所有者と、実際に届いた認証利用者が違う場合は書かない。
  -- 利用者切替と保存リクエストが競合しても、旧利用者の内容を新利用者へ入れないため。
  if auth.uid() is null or auth.uid() <> p_user_id then
    raise exception 'plan owner does not match authenticated user'
      using errcode = '42501';
  end if;
  if p_assumptions is null or jsonb_typeof(p_assumptions) <> 'object' then
    raise exception 'assumptions must be a JSON object' using errcode = '22023';
  end if;

  if p_expected_version is null then
    -- 行なしから読んだ画面だけが作れる。既に行があれば0行 = 競合。
    return query
      insert into public.plans (
        user_id, target_years, required_income_yen, target_assets_yen,
        assumptions, computed_at, version, updated_at
      ) values (
        p_user_id, coalesce(p_target_years, 10), p_required_income_yen,
        p_target_assets_yen, p_assumptions, now(), 1, now()
      )
      on conflict (user_id) do nothing
      returning plans.id, plans.version, plans.updated_at;
  else
    -- 読んだ version と現在の version が一致したときだけ、1回の UPDATE で進める。
    -- 0行 = 別画面が先に保存した、または行が消えている。クライアントは未保存として残す。
    return query
      update public.plans
      set target_years = coalesce(p_target_years, 10),
          required_income_yen = p_required_income_yen,
          target_assets_yen = p_target_assets_yen,
          assumptions = p_assumptions,
          computed_at = now(),
          version = plans.version + 1,
          updated_at = now()
      where plans.user_id = p_user_id
        and plans.version = p_expected_version
      returning plans.id, plans.version, plans.updated_at;
  end if;
end;
$$;

revoke all on function public.save_own_plan(uuid, bigint, int, bigint, bigint, jsonb)
  from public, anon;
grant execute on function public.save_own_plan(uuid, bigint, int, bigint, bigint, jsonb)
  to authenticated;

-- ---------------------------------------------------------------------------
-- H-01: allowlist は対象メールだけを照会する
-- ---------------------------------------------------------------------------
alter table public.allowlist enable row level security;
revoke all on public.allowlist from anon, authenticated;

create or replace function public.is_allowlisted(p_email text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    p_email is not null
    and btrim(p_email) <> ''
    and exists (
      select 1 from public.allowlist
      where lower(btrim(allowlist.email)) = lower(btrim(p_email))
    ),
    false
  );
$$;

revoke all on function public.is_allowlisted(text) from public, anon, authenticated;
grant execute on function public.is_allowlisted(text) to service_role;

-- ---------------------------------------------------------------------------
-- H-02: AI利用・同意記録はサーバーだけが書き、上限確認と予約を原子化する
-- ---------------------------------------------------------------------------
alter table public.ai_usage add column if not exists status text;
alter table public.ai_usage add column if not exists completed_at timestamptz;
update public.ai_usage set status = 'completed' where status is null;

do $$
begin
  if exists (
    select 1 from public.ai_usage
    where status not in ('reserved', 'completed', 'failed')
  ) then
    raise exception 'ai_usage.status に未知の値があります。事前確認で判断してください';
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'ai_usage_status_known' and conrelid = 'public.ai_usage'::regclass
  ) then
    alter table public.ai_usage add constraint ai_usage_status_known
      check (status in ('reserved', 'completed', 'failed'));
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'ai_usage_kind_known' and conrelid = 'public.ai_usage'::regclass
  ) then
    alter table public.ai_usage add constraint ai_usage_kind_known
      check (kind in ('extract', 'coach'));
  end if;
end $$;

alter table public.ai_usage alter column status set default 'reserved';
alter table public.ai_usage alter column status set not null;
alter table public.ai_usage alter column created_at set not null;

create index if not exists ai_usage_user_kind_created_idx
  on public.ai_usage (user_id, kind, created_at);

alter table public.documents
  add column if not exists ai_usage_id uuid references public.ai_usage(id) on delete set null;
create unique index if not exists documents_ai_usage_unique
  on public.documents (ai_usage_id) where ai_usage_id is not null;

-- 本人が自分の利用記録・同意記録を消したり作ったりできないようにする。
-- 読み取りは本人の行だけ残す（画面は現時点で使っていない）。
revoke all on public.ai_usage, public.documents from anon;
revoke insert, update, delete on public.ai_usage, public.documents from authenticated;
grant select on public.ai_usage, public.documents to authenticated;
drop policy if exists own_rows on public.ai_usage;
drop policy if exists own_rows_select on public.ai_usage;
create policy own_rows_select on public.ai_usage
  for select using (user_id = auth.uid());
drop policy if exists own_rows on public.documents;
drop policy if exists own_rows_select on public.documents;
create policy own_rows_select on public.documents
  for select using (user_id = auth.uid());

create or replace function public.reserve_ai_usage(
  p_user_id uuid,
  p_kind text,
  p_document_kind text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit int;
  v_count bigint;
  v_usage_id uuid;
  v_month_start timestamptz;
begin
  if p_kind = 'extract' then
    v_limit := 10;
    if p_document_kind is null
       or p_document_kind not in ('resume', 'payslip', 'withholding') then
      raise exception 'document kind is required for extract' using errcode = '22023';
    end if;
  elsif p_kind = 'coach' then
    v_limit := 30;
    if p_document_kind is not null then
      raise exception 'document kind is not allowed for coach' using errcode = '22023';
    end if;
  else
    raise exception 'unknown AI usage kind' using errcode = '22023';
  end if;

  -- 同じ利用者・同じ種類の並行予約をトランザクション内で直列化する。
  perform pg_advisory_xact_lock(
    hashtextextended(p_user_id::text || ':' || p_kind, 0)
  );

  v_month_start :=
    date_trunc('month', now() at time zone 'UTC') at time zone 'UTC';
  select count(*) into v_count
  from public.ai_usage
  where user_id = p_user_id
    and kind = p_kind
    and created_at >= v_month_start;
  -- reserved / completed / failed のすべてを数える。
  if v_count >= v_limit then
    return null;
  end if;

  insert into public.ai_usage (user_id, kind, status)
  values (p_user_id, p_kind, 'reserved')
  returning id into v_usage_id;

  if p_kind = 'extract' then
    -- 同意記録も同じトランザクション。原本は保存しない。
    insert into public.documents (
      user_id, kind, storage_path, status, consent_at, ai_usage_id
    ) values (
      p_user_id, p_document_kind, null, 'consent_recorded', now(), v_usage_id
    );
  end if;

  return v_usage_id;
end;
$$;

create or replace function public.finalize_ai_usage(
  p_usage_id uuid,
  p_status text,
  p_tokens_in int default 0,
  p_tokens_out int default 0
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_status not in ('completed', 'failed') then
    raise exception 'unknown AI usage status' using errcode = '22023';
  end if;
  if coalesce(p_tokens_in, 0) < 0 or coalesce(p_tokens_out, 0) < 0 then
    raise exception 'token counts must not be negative' using errcode = '22023';
  end if;

  update public.ai_usage
  set status = p_status,
      tokens_in = coalesce(p_tokens_in, 0),
      tokens_out = coalesce(p_tokens_out, 0),
      completed_at = now()
  where id = p_usage_id and status = 'reserved';
  if not found then
    return false;
  end if;

  update public.documents
  set status = case when p_status = 'completed' then 'extracted' else 'failed' end
  where ai_usage_id = p_usage_id;
  return true;
end;
$$;

revoke all on function public.reserve_ai_usage(uuid, text, text)
  from public, anon, authenticated;
revoke all on function public.finalize_ai_usage(uuid, text, int, int)
  from public, anon, authenticated;
grant execute on function public.reserve_ai_usage(uuid, text, text) to service_role;
grant execute on function public.finalize_ai_usage(uuid, text, int, int) to service_role;

-- ---------------------------------------------------------------------------
-- 全 public テーブルのクライアント権限を実CRUDにそろえる
-- （2026-12-14 本番読み取りで、0002 にない REFERENCES / TRIGGER / TRUNCATE が
--   anon・authenticated に残っていることを確認。TRUNCATE は RLS の対象外なので、
--   個別の insert/update/delete 取消では足りず、いったん全取消してから付け直す。）
--
-- 画面の実操作（src/App.tsx）:
--   profiles       SELECT / INSERT / UPDATE（upsert。削除なし）
--   careers        SELECT / DELETE（追加は 0005 の import_ai_draft）
--   user_skills    SELECT / INSERT / DELETE（チップの付け外し。更新は取り込みRPC）
--   salary_history SELECT / DELETE（追加・置換は取り込みRPC）
--   plans          SELECT のみ（保存は save_own_plan）
--   ai_usage / documents SELECT のみ（書込はサーバー側RPC）
--   skill_categories SELECT のみ（参照表。anon に残すのはこれだけ）
--   wishes / adopted_means 画面から未使用（願いは plans.assumptions 内）なので権限なし
--   allowlist      権限なし（is_allowlisted は service_role 専用）
-- RPC はすべて security definer なので、呼び出し側にテーブル書込権限は要らない。
-- service_role のテーブル権限はここでは触らない（information_schema の表示だけでは
-- Supabase の実効権限を断定できず、Edge Functions は RPC 経由でしか書かないため）。
-- ポリシーは本番確認で想定どおり（本人の行だけ／カテゴリは SELECT／allowlist なし）
-- だったので、plans・ai_usage・documents の SELECT 専用化以外は作り直さず、
-- RLS 有効だけを全テーブルで明示する。権限が無いテーブルではポリシーは働かない。
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.wishes enable row level security;
alter table public.careers enable row level security;
alter table public.skill_categories enable row level security;
alter table public.user_skills enable row level security;
alter table public.salary_history enable row level security;
alter table public.plans enable row level security;
alter table public.adopted_means enable row level security;
alter table public.documents enable row level security;
alter table public.ai_usage enable row level security;
alter table public.allowlist enable row level security;

revoke all on
  public.profiles, public.wishes, public.careers, public.skill_categories,
  public.user_skills, public.salary_history, public.plans, public.adopted_means,
  public.documents, public.ai_usage, public.allowlist
from public, anon, authenticated;

grant select on public.skill_categories to anon, authenticated;
grant select, insert, update on public.profiles to authenticated;
grant select, delete on public.careers, public.salary_history to authenticated;
grant select, insert, delete on public.user_skills to authenticated;
grant select on public.plans, public.ai_usage, public.documents to authenticated;

commit;
