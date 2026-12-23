begin;

create table public.period_goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  period_start date not null check (extract(day from period_start)=1),
  period_end date not null,
  text text not null check (text ~ '[^[:space:]]'),
  tag text check (tag in ('self','work')),
  milestone_year integer check (milestone_year in (1,3,5,10)),
  status text not null default 'active' check (status in ('active','done')),
  sort_order bigint generated always as identity,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (period_end+1 in (period_start+interval '3 months',period_start+interval '6 months',period_start+interval '1 year'))
);
create index on public.period_goals(user_id,sort_order);

create table public.weekly_memos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  week_start date not null check (extract(isodow from week_start)=1),
  text text not null check (text ~ '[^[:space:]]'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.weekly_memos(user_id,created_at);

create table public.monthly_reflections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  month text not null check (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  step_result text check (step_result in ('done','partial','not_started')),
  step_note text not null,
  memo text not null,
  good text not null,
  more text not null,
  next_step_approved boolean not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,month)
);

-- 一覧は本人のみ。直接の書き込みを与えず、各RPC内で所有者を固定する。
do $$
declare t text;
begin
  foreach t in array array['period_goals','weekly_memos','monthly_reflections'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public,anon,authenticated,service_role',t);
    execute format('grant select on public.%I to authenticated',t);
    execute format('create policy own_rows on public.%I for select to authenticated using (user_id=(select auth.uid()))',t);
  end loop;
end $$;

create function public.add_period_goal(p_start date,p_months integer,p_text text,p_tag text,p_year integer)
returns uuid language plpgsql security definer set search_path='' as $$
declare saved uuid;
begin
  if auth.uid() is null then raise insufficient_privilege; end if;
  if p_months not in (3,6,12) or not isfinite(p_start) then raise invalid_parameter_value; end if;
  insert into public.period_goals(user_id,period_start,period_end,text,tag,milestone_year)
    values(auth.uid(),p_start,(p_start+make_interval(months=>p_months))::date-1,p_text,p_tag,p_year)
    returning id into saved;
  return saved;
end $$;

create function public.change_period_goal(p_id uuid,p_action text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null then raise insufficient_privilege; end if;
  if p_action='done' then
    update public.period_goals set status='done',updated_at=now() where user_id=auth.uid() and id=p_id;
  elsif p_action='delete' then
    delete from public.period_goals where user_id=auth.uid() and id=p_id;
  else raise invalid_parameter_value;
  end if;
  if not found then raise no_data_found; end if;
end $$;

create function public.add_weekly_memo(p_day date,p_text text)
returns uuid language plpgsql security definer set search_path='' as $$
declare saved uuid;
begin
  if auth.uid() is null then raise insufficient_privilege; end if;
  if not isfinite(p_day) then raise invalid_parameter_value; end if;
  insert into public.weekly_memos(user_id,week_start,text)
    values(auth.uid(),date_trunc('week',p_day::timestamp)::date,p_text) returning id into saved;
  return saved;
end $$;

-- 月はまとめと同じ端末暦。振り返りの翌月だけを承認できる。月の重複や版の競合時は全体を取り消す。
create function public.finish_reflection(p_month text,p_result text,p_note text,p_memo text,p_good text,p_more text,
  p_step text,p_expected_field_version bigint,p_expected_plan_version bigint)
returns bigint language plpgsql security definer set search_path='' as $$
declare
  uid uuid := auth.uid();
  saved jsonb;
begin
  if uid is null then raise insufficient_privilege; end if;
  insert into public.monthly_reflections(user_id,month,step_result,step_note,memo,good,more,next_step_approved)
    values(uid,p_month,p_result,p_note,p_memo,p_good,p_more,p_step is not null);
  if p_step is null then return null; end if;
  saved := public.apply_field_change('next_step',p_expected_field_version,null,p_expected_plan_version,
    jsonb_build_object('state','confirmed','origin','direct','value',
      jsonb_build_object('month',to_char((p_month||'-01')::date+interval '1 month','YYYY-MM'),'text',p_step)));
  return (saved->>'plan_version')::bigint;
end $$;

revoke all on function public.add_period_goal(date,integer,text,text,integer),
  public.change_period_goal(uuid,text),public.add_weekly_memo(date,text),
  public.finish_reflection(text,text,text,text,text,text,text,bigint,bigint) from public,anon,authenticated,service_role;
grant execute on function public.add_period_goal(date,integer,text,text,integer),
  public.change_period_goal(uuid,text),public.add_weekly_memo(date,text),
  public.finish_reflection(text,text,text,text,text,text,text,bigint,bigint) to authenticated;
commit;
