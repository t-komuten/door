begin;

-- nextStep stays the single current value. Each confirmed occurrence owns its
-- frozen conditions (one-based positions), independent of later route edits.
create table public.step_instances (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  month text not null check(month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  text text not null check(length(text)>0),
  reason text,
  period_goal_id uuid references public.period_goals(id) on delete set null,
  source_field_version bigint not null,
  completion_items text[] not null check(cardinality(completion_items)>0),
  checked_item_ids integer[] not null default '{}',
  completed_at timestamptz,
  superseded_at timestamptz,
  reflection_id uuid unique references public.monthly_reflections(id) on delete set null,
  version bigint not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id,source_field_version)
);
create unique index step_instances_current on public.step_instances(user_id) where superseded_at is null;
alter table public.step_instances enable row level security;
revoke all on public.step_instances from public,anon,authenticated,service_role;
grant select on public.step_instances to authenticated;
create policy own_instances on public.step_instances for select to authenticated using (user_id=(select auth.uid()));

-- Includes FK SET NULL on a deleted goal. A stale open checklist must reload.
create function public.door20_revision() returns trigger language plpgsql set search_path='' as $$
begin
  new.version := old.version+1;
  new.updated_at := clock_timestamp();
  return new;
end $$;
create trigger step_revision before update on public.step_instances for each row execute function public.door20_revision();

-- Snapshot of StepGuide.completionItems for the old five-argument RPC as well.
create function public.door20_items(label text,routed boolean) returns text[]
language sql immutable set search_path='' as $$
  select coalesce(case when routed then string_to_array(case label
    when 'これまでの年収の伸びを、源泉徴収票で3年分確かめる' then '源泉徴収票（または給与明細）で、過去3年分の年収を並べる'
    when 'これまでの仕事を1つ、数字と一緒に書き出す' then '仕事を1つ選ぶ／数字と一緒に、書き出す'
    when '仕事の進め方で整えたいことを1つ書き出す' then '整えたいことを1つ、書き出す'
    when '役割を広げる条件を、上司に1つ聞く' then '聞きたい条件を1つ決める／上司に聞く'
    when '任されたい仕事を1つ書き出して、相談する機会を作る' then '任されたい仕事を1つ書き出す／相談する機会を1つ作る'
    when '副業で役に立てそうな相手を1つ挙げて、話を聞く' then '相手を1つ挙げる／話を聞く機会を作る'
    when '使える時間を1週間だけ記録する' then '1週間、使えた時間を記録する'
    when '気になる仕事を3つ見て、今の経験との接点と条件を書き出す' then '気になる仕事を3つ選ぶ／それぞれ、今の経験とつながる点を1行ずつ書く／気になる条件（年収・働き方）を書き出す'
    when '経験の話を聞いてもらえる相手に、相談する機会を作る' then '相談したい相手を1人決める／相談する機会を作る'
    when '困りごとを聞ける相手に1人、話を聞く' then '相手を1人決める／話を聞く'
    when '役に立てた事例を1つ書き出す' then '事例を1つ、書き出す'
    when '始める前に必要な貯えを、数字で確かめる' then '必要な貯えの目安を、数字で1つ確かめる'
    when '源泉徴収票か給与明細で、これまでの年収を3年分確かめる' then '3年分の年収を並べる'
    when '今の仕事で頼まれることを3つ書き出す' then '頼まれることを3つ、書き出す'
    end,'／') end,
    array[regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
      regexp_replace(label,'書き出す$','書き出した'),'置く$','置いた'),'おく$','おいた'),
      '作る$','作った'),'見る$','見た'),'確かめる$','確かめた')])
$$;

-- All step writers lock plan -> field -> instance, as in 0012. Lazily
-- capture the pre-0020 value before a replacement, never backfill old months.
create function public.door20_current(uid uuid, routed boolean) returns public.step_instances
language plpgsql set search_path='' as $$
declare
  v jsonb;
  f public.field_states;
  current_step public.step_instances;
begin
  select assumptions->'nextStep' into v from public.plans where user_id=uid for update;
  select * into f from public.field_states where user_id=uid and field_key='next_step' for update;
  select * into current_step from public.step_instances where user_id=uid and superseded_at is null for update;
  if current_step.id is not null then
    if f.version is distinct from current_step.source_field_version or f.state is distinct from 'confirmed'
        or v->>'text' is distinct from current_step.text or v->>'month' is distinct from current_step.month
    then raise exception '項目の更新が競合しました'; end if;
  elsif f.state='confirmed' and v->>'month' is not null and v->>'text' is not null then
    insert into public.step_instances(user_id,month,text,reason,source_field_version,completion_items)
      values(uid,v->>'month',v->>'text',v->>'reason',f.version,
        public.door20_items(v->>'text',coalesce(routed,exists(select from public.field_states where user_id=uid
          and field_key='route' and state='confirmed' and choice_codes[1]<>'check'))))
      returning * into current_step;
  end if;
  return current_step;
end $$;

create function public.door20_parent(uid uuid,goal uuid,m text) returns void
language plpgsql set search_path='' as $$
begin
  if goal is null then return; end if;
  perform 1 from public.period_goals where user_id=uid and id=goal and status='active'
    and (m||'-01')::date between period_start and period_end for update;
  if not found then raise exception '目標の更新が競合しました'; end if;
end $$;

-- Preserve the original JSON contract and the original RPC signature.
-- Optional context travels outside p_change, never in plans.assumptions.
create function public.apply_field_change(
  p_field_key text,p_expected_field_version bigint,p_expected_profile_version bigint,
  p_expected_plan_version bigint,p_change jsonb,p_goal_id uuid,p_routed boolean,p_restart boolean
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  uid uuid := auth.uid();
  prior public.step_instances;
  current_step public.step_instances;
  saved jsonb;
  legacy jsonb;
  v jsonb := p_change->'value';
begin
  if uid is null then raise insufficient_privilege; end if;
  if p_field_key='next_step' then
    prior := public.door20_current(uid,null);
    -- A plan predating field_states can still carry a dated sentence.
    -- Keep that evidence on replacement only, never as a checked/confirmed step.
    if prior.id is null and not exists(select from public.field_states where user_id=uid and field_key='next_step') then
      select assumptions->'nextStep' into legacy from public.plans where user_id=uid;
      if legacy->>'month' ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' and jsonb_typeof(legacy->'text')='string'
        and legacy->>'text' ~ '[^[:space:]]' and not (p_change->>'state'='confirmed' and
          legacy->>'month' is not distinct from v->>'month' and legacy->>'text' is not distinct from v->>'text') then
        insert into public.step_instances(user_id,month,text,source_field_version,completion_items,superseded_at)
          values(uid,legacy->>'month',legacy->>'text',0,public.door20_items(legacy->>'text',false),clock_timestamp());
      end if;
    end if;
    if p_restart and prior.completed_at is null then raise exception '項目の更新が競合しました'; end if;
  end if;
  saved := public.door8_change(p_field_key,p_expected_field_version,p_expected_profile_version,
    p_expected_plan_version,p_change,false,false,false,null);
  if p_field_key='next_step' then
    if p_change->>'state'='confirmed' and prior.month=v->>'month' and prior.text=v->>'text' and not coalesce(p_restart,false) then
      -- A parent edit does not bump field_states.version. Only update_step_instance
      -- can reparent an existing occurrence, with its own id and version check.
      if p_goal_id is not null and p_goal_id is distinct from prior.period_goal_id then
        raise exception '目標の更新が競合しました';
      end if;
      perform public.door20_parent(uid,p_goal_id,prior.month);
      update public.step_instances set source_field_version=(saved->>'field_version')::bigint,
        reason=v->>'reason' where id=prior.id;
    else
      update public.step_instances set superseded_at=clock_timestamp() where id=prior.id;
      if p_change->>'state'='confirmed' then
        perform public.door20_parent(uid,p_goal_id,v->>'month');
        current_step := public.door20_current(uid,p_routed);
        if current_step.id is null then raise exception '一歩の年月または本文が不正です'; end if;
        if p_goal_id is not null then
          update public.step_instances set period_goal_id=p_goal_id where id=current_step.id;
        end if;
      end if;
    end if;
  end if;
  return saved;
end $$;

create or replace function public.apply_field_change(
  p_field_key text,p_expected_field_version bigint,p_expected_profile_version bigint,
  p_expected_plan_version bigint,p_change jsonb
) returns jsonb language sql security definer set search_path='' as $$
  select public.apply_field_change($1,$2,$3,$4,$5,null,null,false)
$$;

-- One explicit change per call. Null expected instance/version is accepted
-- only for a previously untracked legacy step; two first clicks cannot race.
create function public.update_step_instance(p_month text,p_field_version bigint,p_id uuid,
  p_version bigint,p_item integer,p_checked boolean,p_goal_id uuid,p_routed boolean)
returns public.step_instances language plpgsql security definer set search_path='' as $$
declare
  uid uuid := auth.uid();
  s public.step_instances;
  checked integer[];
  tracked boolean;
begin
  if uid is null then raise insufficient_privilege; end if;
  perform 1 from public.plans where user_id=uid for update;
  tracked := exists(select from public.step_instances where user_id=uid and superseded_at is null);
  s := public.door20_current(uid,p_routed);
  if s.id is null or s.month is distinct from p_month or s.source_field_version is distinct from p_field_version
    or s.completed_at is not null or (tracked and (s.id is distinct from p_id or s.version is distinct from p_version))
    or (not tracked and (p_id is not null or p_version is not null))
  then raise exception '項目の更新が競合しました'; end if;
  if p_item is null then
    if p_checked is not null then raise invalid_parameter_value; end if;
    perform public.door20_parent(uid,p_goal_id,s.month);
    update public.step_instances set period_goal_id=p_goal_id where id=s.id returning * into s;
  else
    if p_goal_id is not null or p_checked is null or p_item not between 1 and cardinality(s.completion_items)
      then raise invalid_parameter_value; end if;
    checked := array_remove(s.checked_item_ids,p_item);
    if p_checked then checked := array_append(checked,p_item); end if;
    update public.step_instances set checked_item_ids=checked,
      completed_at=case when cardinality(checked)=cardinality(s.completion_items) then clock_timestamp() end
      where id=s.id returning * into s;
  end if;
  return s;
end $$;

-- Bind the reflection to the last step of the reviewed month BEFORE saving
-- the following month's step. Keep the original nine-argument entry point.
create function public.finish_reflection(p_month text,p_result text,p_note text,p_memo text,p_good text,p_more text,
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
  return (saved->>'plan_version')::bigint;
end $$;

create or replace function public.finish_reflection(p_month text,p_result text,p_note text,p_memo text,p_good text,p_more text,
  p_step text,p_expected_field_version bigint,p_expected_plan_version bigint)
returns bigint language sql security definer set search_path='' as $$
  select public.finish_reflection($1,$2,$3,$4,$5,$6,$7,$8,$9,null,null,null,null)
$$;

revoke all on function public.door20_revision(), public.door20_items(text,boolean),
  public.door20_current(uuid,boolean), public.door20_parent(uuid,uuid,text),
  public.apply_field_change(text,bigint,bigint,bigint,jsonb,uuid,boolean,boolean),
  public.update_step_instance(text,bigint,uuid,bigint,integer,boolean,uuid,boolean),
  public.finish_reflection(text,text,text,text,text,text,text,bigint,bigint,uuid,boolean,uuid,bigint)
from public,anon,authenticated,service_role;
grant execute on function public.apply_field_change(text,bigint,bigint,bigint,jsonb,uuid,boolean,boolean),
  public.update_step_instance(text,bigint,uuid,bigint,integer,boolean,uuid,boolean),
  public.finish_reflection(text,text,text,text,text,text,text,bigint,bigint,uuid,boolean,uuid,bigint)
to authenticated;
commit;
