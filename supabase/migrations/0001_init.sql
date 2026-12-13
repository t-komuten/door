-- 全テーブル RLS 有効。本人の行だけ読み書きできる。
create table public.profiles (
  user_id uuid primary key references auth.users on delete cascade,
  age int, family_type text, region text, current_job_title text,
  current_income_yen bigint, current_assets_yen bigint, monthly_saving_yen bigint,
  created_at timestamptz default now(), updated_at timestamptz default now()
);
create table public.wishes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  category text not null, choice text not null, note text,
  estimated_cost_yen bigint, timing_year int,
  created_at timestamptz default now()
);
create table public.careers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  company_name text, title text, start_ym text, end_ym text,
  summary text, achievements jsonb default '[]', sort_order int default 0,
  created_at timestamptz default now()
);
create table public.skill_categories (code text primary key, label text not null);
insert into public.skill_categories values
  ('sales','営業'),('cs','CS'),('hr_org','人事・組織'),('product','プロダクト'),
  ('engineering','開発'),('design','デザイン'),('marketing','マーケティング'),
  ('bizdev','事業開発・経営企画'),('finance','財務'),('legal','法務'),
  ('operations','オペレーション'),('management','マネジメント'),('other','その他');
create table public.user_skills (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  category_code text references public.skill_categories(code),
  level int, note text, source text default 'manual',
  created_at timestamptz default now()
);
create table public.salary_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  year int not null, gross_yen bigint, social_insurance_yen bigint,
  tax_yen bigint, take_home_yen bigint, source text default 'manual',
  unique (user_id, year)
);
create table public.plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  target_years int default 10, required_income_yen bigint, target_assets_yen bigint,
  assumptions jsonb, computed_at timestamptz default now()
);
create table public.adopted_means (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  kind text not null, title text not null, monthly_effect_yen bigint,
  start_year int, status text default 'active',
  created_at timestamptz default now()
);
create table public.documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  kind text not null, storage_path text, status text default 'uploaded',
  consent_at timestamptz, created_at timestamptz default now()
);
create table public.ai_usage (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  kind text not null, tokens_in int, tokens_out int,
  cost_estimate_yen numeric, created_at timestamptz default now()
);
create table public.allowlist (email text primary key);

do $$
declare t text;
begin
  foreach t in array array['profiles','wishes','careers','user_skills','salary_history','plans','adopted_means','documents','ai_usage']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy own_rows on public.%I for all using (user_id = auth.uid()) with check (user_id = auth.uid())', t);
  end loop;
end $$;
alter table public.skill_categories enable row level security;
create policy read_categories on public.skill_categories for select using (true);
