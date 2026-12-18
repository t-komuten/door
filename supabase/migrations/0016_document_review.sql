begin;

-- 0015の対応表を両方の登録経路が通る本人用関数に集約する。
create or replace function public.create_field_candidate(p_field_key text,p_origin text,p_confidence text,
  p_document_id uuid,p_candidate jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  uid uuid := auth.uid();
  k text := p_field_key;
  doc boolean := p_origin in ('document_actual','document_estimate');
  doc_kind public.documents.kind%type;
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
    select kind into doc_kind from public.documents
      where id=p_document_id and user_id=uid and consent_at is not null for share;
    if not found then raise exception '本人の書類の同意記録が必要です'; end if;
    if not coalesce(case doc_kind
      when 'resume' then k='current_job_title' and p_origin='document_actual'
      when 'payslip' then k='current_income' and p_origin='document_estimate'
      when 'withholding' then k in ('current_income','income_growth')
        and p_origin in ('document_actual','document_estimate') end,false)
    then raise exception '書類候補の種類が不正です'; end if;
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

-- 一括登録は書類由来に限定。種別・項目・出どころの照合は上の共通処理で行う。
create or replace function public.register_document_candidates(p_key uuid,p_items jsonb) returns setof public.field_candidates
language plpgsql security definer set search_path='' as $$
declare uid uuid := auth.uid(); doc public.documents; item jsonb; result jsonb;
begin
  select d.* into doc from public.documents d join public.ai_usage u on u.id=d.ai_usage_id
    where u.user_id=uid and d.user_id=uid and u.kind='extract' and u.status='completed'
      and u.idempotency_key=p_key and d.consent_at is not null for update of d;
  if not found then raise exception '本人の書類の同意記録が必要です'; end if;
  if exists(select from public.field_candidates where document_id=doc.id and user_id=uid)
    then raise exception 'この書類の候補は登録済みです'; end if;
  for item in select value from jsonb_array_elements(p_items) loop
    if coalesce(item->>'origin','') not in ('document_actual','document_estimate')
    then raise exception '書類候補の種類が不正です'; end if;
    result := public.create_field_candidate(item->>'key',item->>'origin',item->>'confidence',doc.id,
      jsonb_build_object('state','confirmed','value',item->'value'));
    return query update public.field_candidates
      set document_year=public.door_import_yen(item->'year','対象年',false,2100)
      where id=(result->>'candidate_id')::uuid and user_id=uid returning *;
  end loop;
end $$;

-- 旧働き方ラベルは働き方としてのみ保持し、復元可能な職種にしない。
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
  legacy_style boolean;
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
  legacy_style := k='current_job_title' and legacy and p.current_job_title is not null
    and p.current_job_title in
      ('会社員','会社員（管理職）','会社員（役員）','会社員＋副業・事業','自営業・フリーランス','経営者','決めていない');
  if not legacy_style and (not legacy or v is not null) then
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
      legacy_work_style=case when legacy_style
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

-- 表示可否の照会では消費しない。表示後の記録には0015のclaim_document_promptを使う。
create function public.document_prompt_available(p_prompt text) returns boolean
language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and p_prompt in ('gate','invite')
    and not exists(select from public.document_prompts where user_id=auth.uid() and prompt=p_prompt)
$$;
revoke all on function public.document_prompt_available(text) from public,anon,authenticated,service_role;
grant execute on function public.document_prompt_available(text) to authenticated;

commit;
