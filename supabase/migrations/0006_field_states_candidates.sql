-- 束2Aの migration 案。本番適用は別途承認後。PostgreSQL 15 以上が必要。
-- 適用前に本番の migration 適用状態、RLS／GRANT、plans 重複、assumptions の形、
-- バックアップを確認する。profiles の既存値、plans.assumptions、経歴・スキル・給与は
-- 書き換え・削除せず、既存利用者の状態行も一括生成しない。
-- 戻すときは新テーブルを読まない前版へ戻す。新テーブルの削除を前提にしない。
begin;

lock table public.plans in share mode;
do $$
begin
  if current_setting('server_version_num')::int < 150000 then
    raise exception 'ON DELETE SET NULL (document_id) requires PostgreSQL 15+';
  end if;
  if to_regclass('public.field_states') is not null
     or to_regclass('public.field_candidates') is not null
     or exists (select from pg_attribute where attrelid = 'public.profiles'::regclass
                and attname = 'version' and not attisdropped) then
    raise exception '0006: field tables or profiles.version already present';
  end if;
  if exists (select from public.plans group by user_id having count(*) > 1) then
    raise exception '0006: duplicate plans';
  end if;
  if exists (select from public.plans where jsonb_typeof(assumptions) <> 'object') then
    raise exception '0006: invalid plans.assumptions';
  end if;
end $$;

alter table public.profiles add column version bigint not null default 1 check (version >= 1);

-- CHECK 内で集合を検査するためだけの関数。クライアントには公開しない。
create function public.field_choice_codes_valid(codes text[]) returns boolean
language sql immutable strict set search_path = pg_catalog as $$
  select cardinality(codes) <= 20 and coalesce(array_ndims(codes), 1) = 1
    and cardinality(codes) = (
      select count(distinct code collate "C") from unnest(codes) as t(code)
      where code collate "C" ~ '^[a-z][a-z0-9_]{0,63}$'
    )
$$;
revoke all on function public.field_choice_codes_valid(text[]) from public, anon, authenticated, service_role;

create table public.field_states (
  user_id uuid not null references auth.users(id) on delete cascade,
  field_key text not null check (field_key in (
    'age', 'family', 'region', 'work_style', 'current_income', 'current_assets',
    'monthly_saving', 'income_growth', 'monthly_living', 'housing', 'wish_car',
    'wish_travel', 'wish_education', 'education_abroad', 'wish_oldage',
    'wish_big', 'pension_monthly', 'spouse_income', 'annual_return_rate',
    'income_after_60', 'target_assets', 'target_income', 'milestone_1_income',
    'milestone_1_assets', 'milestone_3_income', 'milestone_3_assets', 'milestone_5_income',
    'milestone_5_assets', 'route', 'next_step', 'values', 'scene', 'story_origin',
    'story_now', 'story_next', 'story_ten_years', 'chat_sentence', 'document_invite'
  )),
  state text not null check (state in ('unset', 'unknown', 'undecided', 'unconfirmed', 'auto', 'confirmed')),
  origin text check (origin in (
    'range', 'standard', 'direct', 'document_actual', 'document_estimate',
    'draft', 'chat', 'derived'
  )),
  confidence text check (confidence in ('high', 'low')),
  choice_codes text[] not null default '{}' check (public.field_choice_codes_valid(choice_codes)),
  own_words text check (char_length(own_words) <= 500 and own_words ~ '[^[:space:]　 ]'),
  approved_at timestamptz,
  version bigint not null default 1 check (version >= 1),
  updated_at timestamptz not null default now(),
  primary key (user_id, field_key),
  check (state <> 'unset' or (origin is null and confidence is null and approved_at is null
    and cardinality(choice_codes) = 0 and own_words is null)),
  check (state <> 'confirmed' or (origin is not null and approved_at is not null))
);

create unique index documents_id_user_id_unique on public.documents (id, user_id);

create table public.field_candidates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  field_key text not null check (field_key in (
    'age', 'family', 'region', 'work_style', 'current_income', 'current_assets',
    'monthly_saving', 'income_growth', 'monthly_living', 'housing', 'wish_car',
    'wish_travel', 'wish_education', 'education_abroad', 'wish_oldage',
    'wish_big', 'pension_monthly', 'spouse_income', 'annual_return_rate',
    'income_after_60', 'target_assets', 'target_income', 'milestone_1_income',
    'milestone_1_assets', 'milestone_3_income', 'milestone_3_assets', 'milestone_5_income',
    'milestone_5_assets', 'route', 'next_step', 'values', 'scene', 'story_origin',
    'story_now', 'story_next', 'story_ten_years', 'chat_sentence', 'document_invite'
  )),
  candidate jsonb not null check (jsonb_typeof(candidate) = 'object' and pg_column_size(candidate) <= 8192),
  origin text not null check (origin in (
    'range', 'standard', 'direct', 'document_actual', 'document_estimate',
    'draft', 'chat', 'derived'
  )),
  confidence text check (confidence in ('high', 'low')),
  status text not null check (status in ('pending', 'accepted', 'not_chosen', 'superseded')),
  document_id uuid,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  expires_at timestamptz,
  foreign key (document_id, user_id) references public.documents(id, user_id)
    on delete set null (document_id),
  check ((status = 'pending') = (decided_at is null)),
  -- 期限の検査のみ。期限切れの削除処理は候補の書込を実装する束で扱う。
  check (status <> 'pending' or origin not in ('document_actual', 'document_estimate')
    or (expires_at is not null and created_at < expires_at
        and expires_at <= created_at + interval '30 days'))
);

create index field_candidates_lookup on public.field_candidates (user_id, field_key, status);
create index field_candidates_expiry on public.field_candidates (expires_at)
  where status = 'pending' and expires_at is not null;

alter table public.field_states enable row level security;
alter table public.field_candidates enable row level security;
revoke all on public.field_states, public.field_candidates from public, anon, authenticated, service_role;
grant select on public.field_states, public.field_candidates to authenticated;
create policy own_rows_select on public.field_states for select to authenticated
  using (user_id = (select auth.uid()));
create policy own_rows_select on public.field_candidates for select to authenticated
  using (user_id = (select auth.uid()));

commit;
