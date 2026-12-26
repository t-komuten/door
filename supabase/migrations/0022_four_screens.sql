begin;

create table public.monthly_insights (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  text text not null check (text ~ '[^[:space:]]'),
  created_at timestamptz not null default now()
);
create index on public.monthly_insights(user_id,created_at desc);

-- No prompt, free comment, model output or financial value is recorded here.
-- A question is identified by its field + revision, or a specific goal/step.
create table public.home_answers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subject text not null check (subject ~ '^(age|family|region|work_style|current_income|current_assets|monthly_(saving|living)|income_growth|housing|wish_(car|travel|education|oldage|big)|education_abroad|pension_monthly|spouse_income|annual_return_rate|income_after_60|target_(assets|income)|milestone_[135]_(assets|income)|route|next_step|values|scene|story_(origin|now|next|ten_years)|current_job_title|documents|funding|goal|step|milestone_(baseline|internal|combo|transfer|independent)_(1|3|5|10))$'),
  revision text not null check (revision ~ '^([0-9]{1,19}|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})(:[0-9]{1,19})?$'),
  answer text not null check (answer in ('confirm','edit','later','seen','check')),
  created_at timestamptz not null default now()
);
create index on public.home_answers(user_id,created_at desc);
create table public.shelf_cleared (
  user_id uuid not null references auth.users(id) on delete cascade,
  subject text not null check (subject ~ '^(age|target_assets|milestone_[135]_(assets|income)|route|documents|funding|goal)$'),
  revision text not null check (revision ~ '^([0-9]{1,19}|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})(:[0-9]{1,19})?$'),
  primary key (user_id,subject,revision)
);
create table public.reflection_next_steps (
  user_id uuid not null references auth.users(id) on delete cascade,
  reflection_id uuid primary key references public.monthly_reflections(id) on delete cascade,
  step_id uuid not null references public.step_instances(id) on delete cascade
);

do $$
declare t text;
begin
  foreach t in array array['monthly_insights','home_answers','shelf_cleared','reflection_next_steps'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public,anon,authenticated,service_role',t);
    execute format('grant select on public.%I to authenticated',t);
    execute format('create policy own_rows on public.%I for select to authenticated using (user_id=(select auth.uid()))',t);
  end loop;
end $$;

create function public.record_insight(p_text text) returns void
language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null then raise insufficient_privilege; end if;
  insert into public.monthly_insights(user_id,text) values(auth.uid(),p_text);
end $$;

create function public.record_home_action(p_subject text,p_revision text,p_answer text) returns void
language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null then raise insufficient_privilege; end if;
  if p_answer='clear' then
    insert into public.shelf_cleared(user_id,subject,revision) values(auth.uid(),p_subject,p_revision)
      on conflict do nothing;
  else
    insert into public.home_answers(user_id,subject,revision,answer) values(auth.uid(),p_subject,p_revision,p_answer);
  end if;
end $$;

-- A fresh client UUID belongs to one editing session. A retry can never
-- create another row or replace an existing memo without its timestamp.
create function public.save_weekly_draft(p_session uuid,p_day date,p_text text,p_expected timestamptz)
returns timestamptz language plpgsql security definer set search_path='' as $$
declare
  uid uuid := auth.uid();
  p_id uuid := md5(uid::text || p_session::text)::uuid;
  monday date := date_trunc('week',p_day::timestamp)::date;
  saved timestamptz;
begin
  if uid is null then raise insufficient_privilege; end if;
  if not isfinite(p_day) or abs(p_day-(now() at time zone 'UTC')::date)>1 then raise invalid_parameter_value; end if;
  if p_expected is null then
    insert into public.weekly_memos(id,user_id,week_start,text) values(p_id,uid,monday,p_text)
      on conflict(id) do nothing returning updated_at into saved;
  else
    update public.weekly_memos set text=p_text,updated_at=greatest(clock_timestamp(),updated_at+interval '1 microsecond')
      where user_id=uid and id=p_id and updated_at=p_expected and week_start=monday
        and created_at >= (monday::timestamp at time zone 'UTC') - interval '14 hours'
      returning updated_at into saved;
  end if;
  if saved is null then raise exception 'メモの更新が競合しました'; end if;
  return saved;
end $$;

create function public.approve_milestone(p_route text,p_year int,p_text text,p_expected bigint)
returns bigint language plpgsql security definer set search_path='' as $$
declare uid uuid := auth.uid(); saved bigint;
begin
  if uid is null then raise insufficient_privilege; end if;
  if p_year is null or p_year not in (1,3,5,10) or p_route is null
    or p_route not in ('baseline','internal','combo','transfer','independent')
    or p_text is null or p_text !~ '^.+ている。?$' or p_text ~ '[円¥￥万億。！？!?].+'
    or p_text ~ '[円¥￥]|あなた' or length(p_text)>500 then raise invalid_parameter_value; end if;
  perform 1 from public.plans where user_id=uid and version=p_expected for update;
  if not found or not exists(select from public.field_states where user_id=uid and field_key='route'
      and state='confirmed' and choice_codes=array[p_route]) then raise exception '計画の更新が競合しました'; end if;
  update public.plans set assumptions=public.door7_put(assumptions,
    array['approvedMilestones',p_route,p_year::text],to_jsonb(p_text)),version=version+1,updated_at=now()
    where user_id=uid and version=p_expected returning version into saved;
  if saved is null then raise exception '計画の更新が競合しました'; end if;
  return saved;
end $$;

revoke all on function public.record_insight(text),public.record_home_action(text,text,text),
  public.save_weekly_draft(uuid,date,text,timestamptz),public.approve_milestone(text,int,text,bigint)
  from public,anon,authenticated,service_role;
grant execute on function public.record_insight(text),public.record_home_action(text,text,text),
  public.save_weekly_draft(uuid,date,text,timestamptz),public.approve_milestone(text,int,text,bigint) to authenticated;

-- Preserve 0020's locking and reviewed-step checks. The newly approved step
-- has a different role from target, which remains the step being reviewed.
create or replace function public.finish_reflection(p_month text,p_result text,p_note text,p_memo text,p_good text,p_more text,
  p_step text,p_expected_field_version bigint,p_expected_plan_version bigint,p_goal_id uuid,p_routed boolean,
  p_reviewed_id uuid,p_reviewed_version bigint)
returns bigint language plpgsql security definer set search_path='' as $$
declare
  uid uuid := auth.uid();
  saved jsonb;
  target public.step_instances;
  rid uuid;
begin
  if uid is null then raise insufficient_privilege; end if;
  perform public.door20_current(uid,null);
  select * into target from public.step_instances where user_id=uid and month=p_month
    order by source_field_version desc limit 1 for update;
  if p_reviewed_id is not null then
    if target.id is distinct from p_reviewed_id or target.version is distinct from p_reviewed_version
      then raise exception '項目の更新が競合しました'; end if;
  elsif p_reviewed_version is not null then
    raise exception '項目の更新が競合しました';
  elsif target.id is not null and (target.source_field_version is distinct from p_expected_field_version
      or target.superseded_at is not null) then
    -- Before 0020 the only identity available at review start was the
    -- next_step field version. Check it even when no next step is approved.
    if p_result is not null or p_expected_field_version is not null then
      raise exception '項目の更新が競合しました';
    end if;
    -- A review with neither a step nor progress must not acquire a new step.
    target.id := null;
  end if;
  insert into public.monthly_reflections(user_id,month,step_result,step_note,memo,good,more,next_step_approved)
    values(uid,p_month,p_result,p_note,p_memo,p_good,p_more,p_step is not null) returning id into rid;
  update public.step_instances set reflection_id=rid where id=target.id;
  if p_step is null then return null; end if;
  saved := public.apply_field_change('next_step',p_expected_field_version,null,p_expected_plan_version,
    jsonb_build_object('state','confirmed','origin','direct','value',
      jsonb_build_object('month',to_char((p_month||'-01')::date+interval '1 month','YYYY-MM'),'text',p_step)),
    p_goal_id,p_routed,false);
  insert into public.reflection_next_steps(user_id,reflection_id,step_id)
    select uid,rid,id from public.step_instances where user_id=uid and superseded_at is null
      and source_field_version=(saved->>'field_version')::bigint and text=p_step
      and month=to_char((p_month||'-01')::date+interval '1 month','YYYY-MM');
  if not found then raise exception '一歩の更新が競合しました'; end if;
  return (saved->>'plan_version')::bigint;
end $$;
commit;
