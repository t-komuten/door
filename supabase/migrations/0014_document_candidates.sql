begin;
-- 従来のキーは保存し、職種と働き方を別々の項目として扱う。
alter table public.field_states drop constraint field_states_field_key_check,
  add check (field_key in (
    'age', 'family', 'region', 'work_style', 'current_income', 'current_assets',
    'monthly_saving', 'income_growth', 'monthly_living', 'housing', 'wish_car',
    'wish_travel', 'wish_education', 'education_abroad', 'wish_oldage',
    'wish_big', 'pension_monthly', 'spouse_income', 'annual_return_rate',
    'income_after_60', 'target_assets', 'target_income', 'milestone_1_income',
    'milestone_1_assets', 'milestone_3_income', 'milestone_3_assets', 'milestone_5_income',
    'milestone_5_assets', 'route', 'next_step', 'values', 'scene', 'story_origin',
    'story_now', 'story_next', 'story_ten_years', 'chat_sentence', 'document_invite', 'current_job_title'
  ));
alter table public.field_candidates drop constraint field_candidates_field_key_check,
  add check (field_key in (
    'age', 'family', 'region', 'work_style', 'current_income', 'current_assets',
    'monthly_saving', 'income_growth', 'monthly_living', 'housing', 'wish_car',
    'wish_travel', 'wish_education', 'education_abroad', 'wish_oldage',
    'wish_big', 'pension_monthly', 'spouse_income', 'annual_return_rate',
    'income_after_60', 'target_assets', 'target_income', 'milestone_1_income',
    'milestone_1_assets', 'milestone_3_income', 'milestone_3_assets', 'milestone_5_income',
    'milestone_5_assets', 'route', 'next_step', 'values', 'scene', 'story_origin',
    'story_now', 'story_next', 'story_ten_years', 'chat_sentence', 'document_invite', 'current_job_title'
  ));

-- 旧形式では働き方のラベルも職種欄にあった。本人が職種を確定する時だけ元の表示を保持。
alter table public.profiles add column legacy_work_style text;

-- 既存の未採用書類のみ元の登録日時からの期限を復元。退避した正本には期限を付けない。
update public.field_candidates set expires_at=created_at+interval '30 days'
  where status='not_chosen' and not saved_snapshot and origin in ('document_actual','document_estimate')
    and expires_at is null;

alter function public.door8_value(text,public.profiles,jsonb) rename to door12_value;
create function public.door8_value(k text,p public.profiles,a jsonb) returns jsonb
language sql immutable set search_path='' as $$
  select case when k='current_job_title' then
    case when nullif(btrim(p.current_job_title),'') is not null then jsonb_build_object('title',p.current_job_title) end
    else public.door12_value(k,p,a) end
$$;

-- 根拠の検査と承認時の換算を分離。未承認中に年額を計算・保存しない。
create function public.door14_check(k text,c jsonb, o text) returns void
language plpgsql set search_path='' as $$
declare v jsonb := c->'value'; title text; y int; z int; x bigint; w bigint;
begin
  if jsonb_typeof(c) is distinct from 'object' or c - array['state','value'] <> '{}'
    or c->>'state' is distinct from 'confirmed' or jsonb_typeof(v) is distinct from 'object'
  then raise exception '書類候補の形式が不正です'; end if;
  if k='current_job_title' then
    title := public.door_import_text(v->'title',200,'今の仕事・役割');
    if title is null or v-'title'<>'{}' or title ~ '[[:cntrl:]]|^(氏名|住所|生年月日|社員番号|連絡先|名前)[[:space:]：:]'
      or title !~ '[^[:space:]　]' then raise exception '職種の形式が不正です'; end if;
  elsif k='income_growth' then
    y := public.door_import_yen(v->'from_year','対象年',true,2100);
    z := public.door_import_yen(v->'to_year','対象年',true,2100);
    x := public.door_import_yen(v->'from_yen','年収',true,10000000000);
    w := public.door_import_yen(v->'to_yen','年収',true,10000000000);
    if v-array['from_year','to_year','from_yen','to_yen','estimated_years'] <> '{}'
      or y<1950 or z<=y or w<x
      or (o='document_estimate') is distinct from (v ? 'estimated_years')
      or (v ? 'estimated_years' and (jsonb_typeof(v->'estimated_years')<>'array'
        or v->'estimated_years'='[]' or not (v->'estimated_years' <@ jsonb_build_array(y,z))))
    then raise exception '伸びの根拠が不正です'; end if;
  else raise exception '書類候補の項目が不正です'; end if;
end $$;

create or replace function public.create_field_candidate(p_field_key text,p_origin text,p_confidence text,
  p_document_id uuid,p_candidate jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  uid uuid := auth.uid();
  k text := p_field_key;
  doc boolean := p_origin in ('document_actual','document_estimate');
  ts timestamptz;
  expiry timestamptz;
  cid uuid;
  fv bigint;
begin
  if uid is null then raise exception 'ログインが必要です'; end if;
  if k is null or k='document_invite' or jsonb_typeof(p_candidate) is distinct from 'object'
    or p_candidate ?| array['origin','confidence']
    or coalesce(p_candidate->>'state','') not in ('confirmed','auto','unknown','undecided')
    or coalesce(p_origin,'') not in ('document_actual','document_estimate','draft','chat')
    or (not doc and (p_document_id is not null or p_confidence is not null))
  then raise exception '候補の項目・形式または出どころが不正です'; end if;
  if doc then
    if k not in ('current_income','income_growth','current_job_title') or p_candidate->>'own_words' is not null
    then raise exception '書類候補の項目または言葉が不正です'; end if;
    perform 1 from public.documents where id=p_document_id and user_id=uid and consent_at is not null for share;
    if not found then raise exception '本人の書類の同意記録が必要です'; end if;
  end if;
  if doc and k in ('current_job_title','income_growth') then
    perform public.door14_check(k,p_candidate,p_origin);
  else
    perform public.door8_change(k,null,null,null,public.door8_input(p_candidate,p_origin,p_confidence),true,false,false,null);
  end if;
  -- 6C 契約変更。候補登録では状態行も版も変えない。
  select version into fv from public.field_states where user_id=uid and field_key=k;
  ts := clock_timestamp();
  if doc then expiry := ts + interval '30 days'; end if;
  insert into public.field_candidates(user_id,field_key,origin,confidence,document_id,candidate,status,created_at,expires_at)
    values(uid,k,p_origin,p_confidence,p_document_id,p_candidate,'pending',ts,expiry) returning id into cid;
  return jsonb_build_object('candidate_id',cid,'expires_at',expiry,'field_version',fv);
exception when integrity_constraint_violation or data_exception then raise exception '候補の形式・確度または容量が不正です';
end $$;

create or replace function public.decide_field_candidate(p_candidate_id uuid,p_decision text,
  p_expected_field_version bigint,p_expected_profile_version bigint,p_expected_plan_version bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  uid uuid := auth.uid();
  k text;
  f public.field_states;
  c public.field_candidates;
  p public.profiles;
  a jsonb;
  v jsonb;
  snap jsonb;
  old_origin text;
  legacy boolean;
  manual boolean;
  result jsonb;
begin
  if uid is null then raise exception 'ログインが必要です'; end if;
  if coalesce(p_decision,'') not in ('accept','not_chosen') then raise exception '候補の決定が不正です'; end if;
  select field_key into k from public.field_candidates where id=p_candidate_id and user_id=uid;
  if not found then raise exception '候補が見つかりません'; end if;
  select * into p from public.profiles where user_id=uid for update;
  select assumptions into a from public.plans where user_id=uid for update;
  select * into f from public.field_states where user_id=uid and field_key=k for update;
  select * into c from public.field_candidates where id=p_candidate_id and user_id=uid and field_key=k for update;
  if not found or (c.status<>'pending' and not (c.status='not_chosen' and p_decision='accept'))
  then raise exception 'この候補は決定できません'; end if;
  if c.expires_at<=clock_timestamp() then raise exception '候補の期限が切れています'; end if;
  if p_decision='accept' and not c.saved_snapshot and c.origin in ('document_actual','document_estimate')
     and not exists (select from public.documents where id=c.document_id and user_id=uid and consent_at is not null)
  then raise exception '本人の書類の同意記録が必要です'; end if;
  if f.version is distinct from p_expected_field_version then raise exception '項目の更新が競合しました'; end if;
  v := public.door8_value(k,p,a);
  if p_decision='not_chosen' then
    update public.field_candidates set status='not_chosen',decided_at=clock_timestamp()
      where id=c.id and user_id=uid;
    perform public.door8_cleanup(k,v);
    return jsonb_build_object('field_version',(select version from public.field_states where user_id=uid and field_key=k),
      'profile_version',null,'plan_version',null);
  end if;

  legacy := f.state is null or f.state in ('unconfirmed','unset');
  if not legacy or v is not null then
    old_origin := case when legacy then 'legacy' else coalesce(f.origin,'direct') end;
    if old_origin in ('document_actual','document_estimate')
       and (k not in ('work_style','current_job_title','income_growth','current_income') or f.own_words is not null)
    then raise exception 'この書類由来の値は候補に退避できません'; end if;
    if legacy and starts_with(k,'milestone_') then
      manual := (a->'milestonesManual'->split_part(k,'_',2)->split_part(k,'_',3))::boolean;
    end if;
    snap := jsonb_build_object('state',case when legacy then 'confirmed' else f.state end,
      'choice_codes',coalesce(f.choice_codes,'{}'),'own_words',f.own_words,'value',v);
    if k='current_job_title' then
      perform public.door14_check(k,snap-array['choice_codes','own_words'],old_origin);
    else
      perform public.door8_change(k,null,null,null,public.door8_input(snap,old_origin,f.confidence),true,true,legacy,manual);
    end if;
    insert into public.field_candidates(user_id,field_key,candidate,origin,confidence,status,decided_at,saved_snapshot,legacy_manual)
      values(uid,k,snap,old_origin,f.confidence,'not_chosen',clock_timestamp(),true,manual);
  end if;
  if k='current_job_title' then
    if p.version is distinct from p_expected_profile_version then raise exception 'プロフィールの更新が競合しました'; end if;
    perform public.door14_check(k,c.candidate-array['choice_codes','own_words'],c.origin);
    if p.version is null then insert into public.profiles(user_id) values(uid); end if;
    update public.profiles set current_job_title=c.candidate#>>'{value,title}',
      legacy_work_style=case when legacy and p.current_job_title in
        ('会社員','会社員（管理職）','会社員（役員）','会社員＋副業・事業','自営業・フリーランス','経営者','決めていない')
        then p.current_job_title else p.legacy_work_style end,
      version=coalesce(p.version,0)+1,updated_at=now()
      where user_id=uid returning version into p.version;
    if c.origin='legacy' then
      delete from public.field_states where user_id=uid and field_key=k;
      f.version := null;
    elsif f.version is null then
      insert into public.field_states(user_id,field_key,state,origin,confidence,approved_at)
        values(uid,k,'confirmed',c.origin,c.confidence,now()) returning version into f.version;
    else
      update public.field_states set state='confirmed',origin=c.origin,confidence=c.confidence,
        approved_at=now(),updated_at=now(),version=version+1 where user_id=uid and field_key=k returning version into f.version;
    end if;
    result := jsonb_build_object('field_version',f.version,'profile_version',p.version,'plan_version',null);
  else
    -- 旧候補・退避済み正本は既に年額。新しい書類の根拠だけをここで換算する。
    if k='income_growth' and c.candidate->'value' ? 'from_year' then
      perform public.door14_check(k,c.candidate,c.origin);
      v := c.candidate->'value';
      c.candidate := jsonb_build_object('state','confirmed','value',jsonb_build_object('yen_per_year',
        round(((v->>'to_yen')::numeric-(v->>'from_yen')::numeric)/((v->>'to_year')::int-(v->>'from_year')::int))));
    end if;
    result := public.door8_change(k,p_expected_field_version,p_expected_profile_version,p_expected_plan_version,
      public.door8_input(c.candidate,c.origin,c.confidence),false,c.saved_snapshot,c.origin='legacy',c.legacy_manual);
  end if;
  update public.field_candidates set status='accepted',expires_at=null,decided_at=clock_timestamp()
    where id=c.id and user_id=uid;
  return result;
exception when integrity_constraint_violation or data_exception then raise exception '退避または復元する値の形式・容量が不正です';
end $$;

revoke all on function public.door8_value(text,public.profiles,jsonb), public.door14_check(text,jsonb,text)
  from public,anon,authenticated,service_role;
commit;
