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

-- Serialize the handoff on one row per owner/week, not on timestamps
-- (two inserts in the same transaction have the same created_at). The
-- original add_weekly_memo RPC also ends a previous editing session.
create table public.weekly_memo_heads (
  user_id uuid not null references auth.users(id) on delete cascade,
  week_start date not null,
  memo_id uuid not null references public.weekly_memos(id) on delete cascade,
  primary key (user_id,week_start)
);
alter table public.weekly_memo_heads enable row level security;
revoke all on public.weekly_memo_heads from public,anon,authenticated,service_role;

create function public.door22_start_memo() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  insert into public.weekly_memo_heads(user_id,week_start,memo_id)
    values(new.user_id,new.week_start,new.id)
    on conflict(user_id,week_start) do update set memo_id=excluded.memo_id;
  return null;
end $$;
revoke all on function public.door22_start_memo() from public,anon,authenticated,service_role;
create trigger start_weekly_memo after insert on public.weekly_memos
  for each row execute function public.door22_start_memo();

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
  if p_session is null or p_day is null or not isfinite(p_day)
    or abs(p_day-(clock_timestamp() at time zone 'UTC')::date)>1 then raise invalid_parameter_value; end if;
  if p_expected is null then
    insert into public.weekly_memos(id,user_id,week_start,text) values(p_id,uid,monday,p_text)
      on conflict(id) do nothing returning updated_at into saved;
  else
    perform 1 from public.weekly_memo_heads
      where user_id=uid and week_start=monday and memo_id=p_id for update;
    if not found then raise exception 'メモの更新が競合しました'; end if;
    update public.weekly_memos set text=p_text,updated_at=greatest(clock_timestamp(),updated_at+interval '1 microsecond')
      where user_id=uid and id=p_id and updated_at=p_expected and week_start=monday
      returning updated_at into saved;
  end if;
  -- Check after any lock wait. The one-day tolerance must not reopen a closed week.
  if saved is null or monday<>date_trunc('week',clock_timestamp())::date
    then raise exception 'メモの更新が競合しました'; end if;
  return saved;
end $$;

-- The only whole-object writer is 0004's save_own_plan. Keep its validation,
-- conflict and return contracts, but expose only the guarded entry point.
alter function public.save_own_plan(uuid,bigint,int,bigint,bigint,bigint,jsonb)
  rename to door22_save_plan_body;
revoke all on function public.door22_save_plan_body(uuid,bigint,int,bigint,bigint,bigint,jsonb)
  from public,anon,authenticated,service_role;
create function public.save_own_plan(
  p_user_id uuid, p_expected_version bigint, p_target_years int,
  p_target_assets_yen bigint, p_required_income_yen bigint, p_target_income_yen bigint,
  p_assumptions jsonb
) returns table(plan_id uuid,plan_version bigint,plan_updated_at timestamptz)
language plpgsql security definer set search_path='' as $$
declare approved jsonb;
begin
  if auth.uid() is null or auth.uid() is distinct from p_user_id then raise insufficient_privilege; end if;
  if p_expected_version is not null then
    select assumptions->'approvedMilestones' into approved from public.plans
      where user_id=p_user_id and version=p_expected_version for update;
    if not found then return; end if;
  end if;
  if p_assumptions ? 'approvedMilestones' then
    if p_assumptions->'approvedMilestones' is distinct from approved then raise insufficient_privilege; end if;
  elsif approved is not null and jsonb_typeof(p_assumptions)='object' then
    p_assumptions := jsonb_set(p_assumptions,'{approvedMilestones}',approved);
  end if;
  return query select * from public.door22_save_plan_body(p_user_id,p_expected_version,p_target_years,
    p_target_assets_yen,p_required_income_yen,p_target_income_yen,p_assumptions);
end $$;
revoke all on function public.save_own_plan(uuid,bigint,int,bigint,bigint,bigint,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.save_own_plan(uuid,bigint,int,bigint,bigint,bigint,jsonb) to authenticated;

create function public.approve_milestone(p_route text,p_year int,p_text text,p_expected bigint)
returns bigint language plpgsql security definer set search_path='' as $$
declare
  uid uuid := auth.uid();
  saved bigint;
  stored text;
  plain text;
  kana text;
  spoken constant text := 'ぜろ|れい|いち|に|さん|よん|し|ご|ろく|なな|しち|はち|きゅう|く|じゅう|ひゃく|びゃく|ぴゃく|せん|ぜん';
  currency_unit constant text :=
    '(?:えん|円(?!滑|満|形|周|卓|盤|筒|弧|ぐらふ)|どる|ゆーろ|ぽんど|元|げん|うぉん|るぴー|ばーつ|ふらん'
    ||'|yen|yuan|won|baht|(?:dollar|euro|pound|rupee|franc)s?)';
begin
  if uid is null then raise insufficient_privilege; end if;
  if p_year is null or p_year not in (1,3,5,10) or p_route is null
    or p_route not in ('baseline','internal','combo','transfer','independent')
    or p_text is null or length(p_text)>500 or p_text !~ '^[^。.!?！？]+ている。?$'
    then raise invalid_parameter_value; end if;

  -- Same numeric, monetary and increase checks as coach.shortResult, also
  -- for direct RPC calls. Only normalize the inspection copy.
  plain := regexp_replace(normalize(p_text,NFKC),U&'[[:space:]\00AD\200B-\200F\202A-\202E\2060-\206F\FE00-\FE0F\FEFF]','','g');
  kana := translate(plain,
    'ァアィイゥウェエォオカガキギクグケゲコゴサザシジスズセゼソゾタダチヂッツヅテデトドナニヌネノハバパヒビピフブプヘベペホボポマミムメモャヤュユョヨラリルレロヮワヰヱヲンヴヵヶ',
    'ぁあぃいぅうぇえぉおかがきぎくぐけげこごさざしじすずせぜそぞただちぢっつづてでとどなにぬねのはばぱひびぴふぶぷへべぺほぼぽまみむめもゃやゅゆょよらりるれろゎわゐゑをんゔゕゖ');
  plain := regexp_replace(plain,'一連|十分(?=に|な)','。','g');
  if plain ~* 'あなた|Will|Must|重要な結果|トラッキング|KR|Good|More|達成率|上乗せ|届き方|置き方|計算上の目安'
    or plain ~ '[0-9٠-٩۰-۹०-९〇零二三四五六七八九十百千万億兆壱壹弐貳貮參肆伍陸漆柒捌玖拾佰陌仟阡萬¥$€£₩₹₽¢]'
    or plain ~ '一(?!歩|緒|方|旦|部|覧|致|層|応)|参(?!加|考|照|画|入|り|る|った)|(?<!東)京(?!都)'
    or kana ~* 'USD|JPY|EUR|GBP|CNY|KRW|(?:米|豪|香港)どる'
    or kana ~* ('(?:'||spoken||')(?:まん|おく|ちょう|かい|けん|にん|ねん|かげつ|にち|じかん|わり|ばい|ぱーせんと|[回件人年月日倍割%])')
    -- Digits and kanji numbers are already rejected above. For kana, allow
    -- optional qualifiers including brackets between the number and unit.
    or kana ~* ('(?:'||spoken||'|まん|おく|ちょう)[^、。！？!?;；:：,，]*(?!(?<=を)元に)'||currency_unit)
    or kana ~ '増額|ぞうがく|値上げ|ねあげ|(?:もっと|さらに)(?:稼|かせ)|(?:収入|しゅうにゅう|給与|きゅうよ|年収|ねんしゅう|月収|げっしゅう|金額|きんがく|予算|よさん|生活費|せいかつひ|積み?立て?|つみたて|資産|しさん|貯金|ちょきん|貯蓄|ちょちく|給料|きゅうりょう|賃金|ちんぎん|手取り|てどり|報酬|ほうしゅう|お金|おかね|稼ぎ|かせぎ|賃上げ|計画|目標|一歩).{0,40}(?:変更|変え|増や|ふや|引き?上|ひきあげ|上げ|あげ|高め|たかめ|更新|伸ば|のば|あっぷ|修正|見直|設定|増加|ぞうか|倍増|ばいぞう)'
    then raise invalid_parameter_value; end if;
  perform 1 from public.plans where user_id=uid and version=p_expected for update;
  if not found or not exists(select from public.field_states where user_id=uid and field_key='route'
      and state='confirmed' and choice_codes=array[p_route]) then raise exception '計画の更新が競合しました'; end if;
  update public.plans set assumptions=public.door7_put(coalesce(assumptions,'{}'),
    array['approvedMilestones',p_route,p_year::text],to_jsonb(p_text)),version=version+1,updated_at=now()
    where user_id=uid and version=p_expected
      returning version,assumptions#>>array['approvedMilestones',p_route,p_year::text] into saved,stored;
  if saved is null or stored is distinct from p_text then raise exception '計画の更新が競合しました'; end if;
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
