begin;

-- origin 単独の CHECK だけを特定し、期限の複合 CHECK は残す。
do $$
declare constraint_name name;
begin
  select conname into strict constraint_name from pg_constraint
  where conrelid='public.field_candidates'::regclass and contype='c'
    and conkey=array[(select attnum from pg_attribute
      where attrelid='public.field_candidates'::regclass and attname='origin')];
  execute format('alter table public.field_candidates drop constraint %I',constraint_name);
end $$;
-- 不採用の提案と退避した正本を区別する。空の旧予算も復元対象。
alter table public.field_candidates
  add check (origin in ('range','standard','direct','document_actual','document_estimate','draft','chat','derived','legacy')),
  add column saved_snapshot boolean not null default false,
  add column legacy_manual boolean,
  add check (not saved_snapshot or status <> 'pending'),
  add check (origin <> 'legacy' or saved_snapshot);

-- 0007 の適用処理を共有。検査だけの場合は空の計画上で組み立て、正本を読み書きしない。
create function public.door8_change(
  p_field_key text, p_expected_field_version bigint, p_expected_profile_version bigint,
  p_expected_plan_version bigint, p_change jsonb,
  validate_only boolean, saved boolean, legacy boolean, manual boolean
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  uid uuid := auth.uid();
  k text := p_field_key;
  s text := p_change->>'state';
  o text := p_change->>'origin';
  conf text := p_change->>'confidence';
  words text := p_change->>'own_words';
  codes text[];
  v jsonb := nullif(p_change->'value','null');
  allowed text[];
  required_key text;
  profile_item boolean := k in ('age','current_income','current_assets','monthly_saving');
  state_only boolean := k in ('region','work_style','education_abroad','income_after_60','document_invite');
  wish boolean := k in ('housing','wish_car','wish_travel','wish_education','wish_oldage','wish_big');
  narrative boolean := k in ('scene','story_origin','story_now','story_next','story_ten_years','chat_sentence');
  milestone text[] := regexp_match(k,'^milestone_([135])_(income|assets)$');
  negative boolean;
  keep_old boolean;
  a jsonb;
  fv bigint;
  pv bigint;
  lv bigint;
  n bigint;
  key_name text;
  pair record;
begin
  if uid is null then raise exception 'ログインが必要です'; end if;
  if k is null or jsonb_typeof(p_change) is distinct from 'object' or s is null
     or s not in ('confirmed','auto','unset','unknown','undecided')
     or p_change - array['state','origin','confidence','choice_codes','own_words','value'] <> '{}'
     or jsonb_typeof(v)<>'object' then raise exception '項目・状態または保存形式が不正です'; end if;
  if o not in ('range','standard','direct','document_actual','document_estimate','draft','chat','derived')
     or (s in ('confirmed','auto')) <> (o is not null)
     or (conf is not null and (conf not in ('high','low') or o is null or o not in ('document_actual','document_estimate')))
  then raise exception '出どころまたは確度が不正です'; end if;
  if s='auto' and (o not in ('standard','draft','derived') or narrative
     or k in ('age','family','region','work_style','values','income_after_60','document_invite'))
  then raise exception 'この項目または出どころでは自動保存できません'; end if;
  perform public.door7_text(nullif(p_change->'own_words','null'),500);
  codes := public.door7_codes(k,coalesce(p_change->'choice_codes','[]'));
  negative := codes && array['not_buy','stay_current','no_car','no_travel','no_children','not_applicable','nothing'];
  keep_old := not saved and wish and (negative or s='undecided');
  if negative and s<>'confirmed' then raise exception '否定の選択は本人の確定が必要です'; end if;
  if s in ('unknown','undecided','unset') and cardinality(codes)>0
     or s='unset' and words is not null
     or not (saved and wish and (negative or s='undecided')) and (negative or s in ('unknown','undecided','unset')) and jsonb_strip_nulls(v)<>'{}'
  then raise exception '状態または否定の選択と値が一致しません'; end if;

  case
    when state_only then
      if v is not null then raise exception 'この項目に値は指定できません'; end if;
      allowed := '{}';
    when k='family' then
      allowed := array['child_count'];
      if not legacy and v->>'child_count' is not null and not ('children'=any(codes)) then raise exception '子どもが未選択です'; end if;
    when wish then
      allowed := array['budget_yen','timing_code'];
      if k='housing' then
        allowed := allowed || array['monthly_rent_yen','rent_until_purchase_yen'];
        if not (legacy or (saved and (negative or s='undecided'))) and (v->>'monthly_rent_yen' is not null and not ('rent'=any(codes))
           or v->>'rent_until_purchase_yen' is not null and not (codes && array['buy','replace','second_home']))
        then raise exception '住まいの選択と家賃が一致しません'; end if;
      end if;
    when k='route' then
      allowed := array['uplift_yen','job_content_code','usable_time_code','exclusion_codes','direction_codes','direction_words'];
      if v->'direction_codes'='null' or v->'exclusion_codes'='null' then raise exception '方向と条件は配列で指定してください'; end if;
    when k='next_step' then allowed := array['month','text']; required_key := 'text';
    else
      required_key := case
        when narrative then 'text' when k='values' then 'items' when k='age' then 'age'
        when k='annual_return_rate' then 'rate' when k='income_growth' then 'yen_per_year'
        when profile_item or milestone is not null or k in ('monthly_living','pension_monthly','spouse_income','target_income','target_assets') then 'yen'
      end;
      if required_key is null then raise exception '未対応の項目です'; end if;
      allowed := array[required_key];
  end case;
  if v - allowed <> '{}' then raise exception '値に未対応のキーがあります'; end if;
  if s in ('confirmed','auto') then
    -- 旧scene・storyの未変更の本文は再検査せず、今回の入力だけを検査する。
    if k='scene' or starts_with(k,'story_') then perform public.door7_text(v->'text',500); end if;
    if (narrative or k in ('education_abroad','income_after_60','document_invite')) and words is not null
    then raise exception 'この項目に別の言葉は保存できません'; end if;
    if required_key is not null then
      if v->>required_key is null then raise exception '値が必要です'; end if;
    elsif not legacy and k<>'document_invite' and cardinality(codes)=0 and words is null then
      if k<>'route' or (v->>'uplift_yen' is null and v->>'direction_words' is null
        and coalesce(v->'direction_codes','[]')='[]' and coalesce(v->'exclusion_codes','[]')='[]')
      then raise exception '選択または言葉が必要です'; end if;
    end if;
  end if;

  if validate_only then
    a := '{}';
  else
    -- 行なし同士の競合は一意制約で検出。既存行は正本→状態の順に固定。
    if profile_item then
      select version into pv from public.profiles where user_id=uid for update;
      if pv is distinct from p_expected_profile_version then raise exception 'プロフィールの更新が競合しました'; end if;
    elsif not state_only then
      -- 旧予算を保持する場合も計画を先にロックし、世代だけ確認する。
      select version,assumptions into lv,a from public.plans where user_id=uid for update;
      if lv is distinct from p_expected_plan_version then raise exception '計画の更新が競合しました'; end if;
      a := coalesce(a,'{}');
    end if;
    select version into fv from public.field_states where user_id=uid and field_key=k for update;
    if fv is distinct from p_expected_field_version then raise exception '項目の更新が競合しました'; end if;

  end if;
  if profile_item then
    if not public.door_jsonb_yen_is_valid(nullif(v->required_key,'null'),case k
      when 'age' then 85 when 'monthly_saving' then 100000000 when 'current_assets' then 100000000000 else 10000000000 end)
    then raise exception '年齢または金額が範囲外または整数ではありません'; end if;
    n := nullif(v->required_key,'null')::bigint;
    if k='age' and n<18 then raise exception '年齢が範囲外です'; end if;
    if validate_only then return null; end if;
    if pv is null then insert into public.profiles(user_id) values(uid); end if;
    update public.profiles set
      age=case when k='age' then n::int else age end,
      current_income_yen=case when k='current_income' then n else current_income_yen end,
      current_assets_yen=case when k='current_assets' then n else current_assets_yen end,
      monthly_saving_yen=case when k='monthly_saving' then n else monthly_saving_yen end,
      version=coalesce(pv,0)+1,updated_at=now()
    where user_id=uid returning version into pv;
  elsif not state_only and not keep_old then
    case
      when wish then
        key_name := case when k='housing' then 'house' else substr(k,6) end;
        a := public.door7_put(a,array['wantDetails',key_name,'budgetYen'],v->'budget_yen');
        if k='housing' then
          a := public.door7_put(a,'{housingRent,monthlyRentYen}',v->'monthly_rent_yen');
          a := public.door7_put(a,'{housingRent,rentUntilPurchaseYen}',v->'rent_until_purchase_yen');
          a := public.door7_put(a,'{housingRent,timingCode}',v->'timing_code');
        else
          a := public.door7_put(a,array['wishTiming',key_name],v->'timing_code');
        end if;
      when milestone is not null then
        a := public.door7_put(a,array['milestones',milestone[1],milestone[2]||'Yen'],v->'yen');
        a := public.door7_put(a,array['milestonesManual',milestone[1],milestone[2]],
          case when legacy then to_jsonb(manual) when s in ('confirmed','auto') then to_jsonb(s='confirmed') end);
      when k='route' then
        for pair in select * from (values
          ('uplift_yen','upliftYen'),('job_content_code','jobContentCode'),('usable_time_code','usableTimeCode'),
          ('exclusion_codes','exclusionCodes'),('direction_codes','directionCodes'),('direction_words','directionWords')
        ) as mapping(src,dest) loop
          a := public.door7_put(a,array['routePlan',pair.dest],v->pair.src);
        end loop;
      when k='next_step' then
        a := public.door7_put(a,'{nextStep,month}',v->'month');
        a := public.door7_put(a,'{nextStep,text}',v->'text');
      when starts_with(k,'story_') then
        key_name := case when k='story_ten_years' then 'tenYears' else substr(k,7) end;
        a := public.door7_put(a,array['story',key_name],v->'text');
      when k='family' then a := public.door7_put(a,'{familyChildCount}',v->'child_count');
      else
        key_name := case k
          when 'income_growth' then 'incomeGrowthYenPerYear' when 'monthly_living' then 'monthlyLivingYen'
          when 'pension_monthly' then 'pensionMonthlyYen' when 'spouse_income' then 'spouseIncomeYen'
          when 'annual_return_rate' then 'annualReturnRate' when 'target_assets' then 'targetAssetsYen'
          when 'target_income' then 'targetIncomeYen' when 'values' then 'importantValues'
          when 'scene' then 'scene' when 'chat_sentence' then 'chatSentence' end;
        a := public.door7_put(a,array[key_name],v->required_key);
    end case;
    perform public.door7_check_plan(a);
    if validate_only then return null; end if;
    if lv is null then
      insert into public.plans(user_id,assumptions,target_income_yen,target_assets_yen)
      values(uid,a,(a->'targetIncomeYen')::bigint,(a->'targetAssetsYen')::bigint) returning version into lv;
    else
      update public.plans set assumptions=a,version=version+1,updated_at=now(),
        target_income_yen=case when k='target_income' then (a->'targetIncomeYen')::bigint else target_income_yen end,
        target_assets_yen=case when k='target_assets' then (a->'targetAssetsYen')::bigint else target_assets_yen end
      where user_id=uid returning version into lv;
    end if;
  end if;
  if validate_only then return null; end if;
  if legacy then
    delete from public.field_states where user_id=uid and field_key=k;
    fv := null;
  elsif fv is null then
    insert into public.field_states(user_id,field_key,state,origin,confidence,choice_codes,own_words,approved_at)
      values(uid,k,s,o,conf,codes,words,case when s='confirmed' then now() end) returning version into fv;
  else
    update public.field_states set state=s,origin=o,confidence=conf,choice_codes=codes,own_words=words,
      approved_at=case when s='confirmed' then now() end,updated_at=now(),version=version+1
      where user_id=uid and field_key=k returning version into fv;
  end if;
  return jsonb_build_object('field_version',fv,'profile_version',pv,'plan_version',lv);
exception
  when unique_violation then raise exception '初回保存が競合しました';
  when check_violation or data_exception then raise exception '保存する値の形式または範囲が不正です';
end $$;

create or replace function public.apply_field_change(
  p_field_key text, p_expected_field_version bigint, p_expected_profile_version bigint,
  p_expected_plan_version bigint, p_change jsonb
) returns jsonb language sql security definer set search_path='' as $$
  select public.door8_change($1,$2,$3,$4,$5,false,false,false,null)
$$;

-- 退避対象のキーだけを読み出す。旧ラベルや未知キーを候補に移さない。
create function public.door8_value(k text, p public.profiles, a jsonb) returns jsonb
language plpgsql immutable set search_path='' as $$
declare
  v jsonb;
  name text;
  m text[] := regexp_match(k,'^milestone_([135])_(income|assets)$');
  r jsonb := a->'routePlan';
begin
  case
    when k='age' then v := jsonb_build_object('age',p.age);
    when k='current_income' then v := jsonb_build_object('yen',p.current_income_yen);
    when k='current_assets' then v := jsonb_build_object('yen',p.current_assets_yen);
    when k='monthly_saving' then v := jsonb_build_object('yen',p.monthly_saving_yen);
    when k='family' then v := jsonb_build_object('child_count',a->'familyChildCount');
    when k='housing' then
      v := jsonb_build_object('budget_yen',a#>'{wantDetails,house,budgetYen}',
        'timing_code',a#>'{housingRent,timingCode}','monthly_rent_yen',a#>'{housingRent,monthlyRentYen}',
        'rent_until_purchase_yen',a#>'{housingRent,rentUntilPurchaseYen}');
    when starts_with(k,'wish_') then
      name := substr(k,6);
      v := jsonb_build_object('budget_yen',a->'wantDetails'->name->'budgetYen','timing_code',a->'wishTiming'->name);
    when m is not null then v := jsonb_build_object('yen',a->'milestones'->m[1]->(m[2]||'Yen'));
    when k='route' then
      v := jsonb_build_object('uplift_yen',r->'upliftYen','job_content_code',r->'jobContentCode',
        'usable_time_code',r->'usableTimeCode','direction_words',r->'directionWords',
        'exclusion_codes',r->'exclusionCodes','direction_codes',r->'directionCodes');
    when k='next_step' then v := jsonb_build_object('month',a#>'{nextStep,month}','text',a#>'{nextStep,text}');
    when starts_with(k,'story_') then
      name := case when k='story_ten_years' then 'tenYears' else substr(k,7) end;
      v := jsonb_build_object('text',a->'story'->name);
    when k='values' then v := jsonb_build_object('items',a->'importantValues');
    when k='scene' then v := jsonb_build_object('text',a->'scene');
    when k='chat_sentence' then v := jsonb_build_object('text',a->'chatSentence');
    when k='annual_return_rate' then v := jsonb_build_object('rate',a->'annualReturnRate');
    when k='income_growth' then v := jsonb_build_object('yen_per_year',a->'incomeGrowthYenPerYear');
    else
      name := case k when 'monthly_living' then 'monthlyLivingYen' when 'pension_monthly' then 'pensionMonthlyYen'
        when 'spouse_income' then 'spouseIncomeYen' when 'target_assets' then 'targetAssetsYen'
        when 'target_income' then 'targetIncomeYen' end;
      v := jsonb_build_object('yen',a->name);
  end case;
  -- 旧画面の未記入欄は退避・後始末とも値なし。新規本文の検証は変えない。
  if (k='scene' or starts_with(k,'story_')) and jsonb_typeof(v->'text')='string'
     and v->>'text' !~ '[^[:space:]　 ]' then
    return null;
  end if;
  return nullif(jsonb_strip_nulls(v),'{}');
end $$;

create function public.door8_input(c jsonb, o text, conf text) returns jsonb
language sql immutable set search_path='' as $$
  select c || jsonb_build_object(
    'origin',case when c->>'state' in ('unknown','undecided') then null
                  when o='legacy' then 'direct' else o end,
    'confidence',case when c->>'state' not in ('unknown','undecided') then conf end)
$$;

create function public.create_field_candidate(p_field_key text,p_origin text,p_confidence text,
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
    if k not in ('current_income','income_growth','work_style') or p_candidate->>'own_words' is not null
    then raise exception '書類候補の項目または言葉が不正です'; end if;
    perform 1 from public.documents where id=p_document_id and user_id=uid and consent_at is not null for share;
    if not found then raise exception '本人の書類の同意記録が必要です'; end if;
  end if;
  perform public.door8_change(k,null,null,null,public.door8_input(p_candidate,p_origin,p_confidence),true,false,false,null);
  insert into public.field_states as f(user_id,field_key,state) values(uid,k,'unconfirmed')
    on conflict(user_id,field_key) do update set state='unconfirmed',version=f.version+1,updated_at=now()
    where f.state='unset';
  select version into fv from public.field_states where user_id=uid and field_key=k;
  ts := clock_timestamp();
  if doc then expiry := ts + interval '30 days'; end if;
  insert into public.field_candidates(user_id,field_key,origin,confidence,document_id,candidate,status,created_at,expires_at)
    values(uid,k,p_origin,p_confidence,p_document_id,p_candidate,'pending',ts,expiry) returning id into cid;
  return jsonb_build_object('candidate_id',cid,'expires_at',expiry,'field_version',fv);
exception when integrity_constraint_violation or data_exception then raise exception '候補の形式・確度または容量が不正です';
end $$;

-- 呼出側で正本、状態、候補の順にロック済み。
create function public.door8_cleanup(k text,v jsonb) returns void
language plpgsql set search_path='' as $$
begin
  if not exists (select from public.field_candidates where user_id=auth.uid() and field_key=k and status='pending') then
    if v is null then
      update public.field_states set state='unset',version=version+1,updated_at=now()
        where user_id=auth.uid() and field_key=k and state='unconfirmed';
    else
      delete from public.field_states where user_id=auth.uid() and field_key=k and state='unconfirmed';
    end if;
  end if;
end $$;

create function public.decide_field_candidate(p_candidate_id uuid,p_decision text,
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
    update public.field_candidates set status='not_chosen',expires_at=null,decided_at=clock_timestamp()
      where id=c.id and user_id=uid;
    perform public.door8_cleanup(k,v);
    return jsonb_build_object('field_version',(select version from public.field_states where user_id=uid and field_key=k),
      'profile_version',null,'plan_version',null);
  end if;

  legacy := f.state is null or f.state in ('unconfirmed','unset');
  if not legacy or v is not null then
    old_origin := case when legacy then 'legacy' else coalesce(f.origin,'direct') end;
    if old_origin in ('document_actual','document_estimate')
       and (k not in ('work_style','income_growth','current_income') or f.own_words is not null)
    then raise exception 'この書類由来の値は候補に退避できません'; end if;
    if legacy and starts_with(k,'milestone_') then
      manual := (a->'milestonesManual'->split_part(k,'_',2)->split_part(k,'_',3))::boolean;
    end if;
    snap := jsonb_build_object('state',case when legacy then 'confirmed' else f.state end,
      'choice_codes',coalesce(f.choice_codes,'{}'),'own_words',f.own_words,'value',v);
    perform public.door8_change(k,null,null,null,public.door8_input(snap,old_origin,f.confidence),true,true,legacy,manual);
    insert into public.field_candidates(user_id,field_key,candidate,origin,confidence,status,decided_at,saved_snapshot,legacy_manual)
      values(uid,k,snap,old_origin,f.confidence,'not_chosen',clock_timestamp(),true,manual);
  end if;
  result := public.door8_change(k,p_expected_field_version,p_expected_profile_version,p_expected_plan_version,
    public.door8_input(c.candidate,c.origin,c.confidence),false,c.saved_snapshot,c.origin='legacy',c.legacy_manual);
  update public.field_candidates set status='accepted',expires_at=null,decided_at=clock_timestamp()
    where id=c.id and user_id=uid;
  return result;
exception when integrity_constraint_violation or data_exception then raise exception '退避または復元する値の形式・容量が不正です';
end $$;

create function public.delete_expired_field_candidates() returns integer
language plpgsql security definer set search_path='' as $$
declare
  uid uuid := auth.uid();
  p public.profiles;
  a jsonb;
  k text;
  cutoff timestamptz := clock_timestamp();
  n integer := 0;
  removed integer;
begin
  if uid is null then raise exception 'ログインが必要です'; end if;
  select * into p from public.profiles where user_id=uid for update;
  select assumptions into a from public.plans where user_id=uid for update;
  perform 1 from public.field_states where user_id=uid order by field_key for update;
  for k in select distinct field_key from public.field_candidates where user_id=uid
    and origin in ('document_actual','document_estimate') and status='pending' and expires_at<=cutoff order by field_key
  loop
    delete from public.field_candidates where user_id=uid and field_key=k
      and origin in ('document_actual','document_estimate') and status='pending' and expires_at<=cutoff;
    get diagnostics removed = row_count;
    n := n + removed;
    if removed>0 then perform public.door8_cleanup(k,public.door8_value(k,p,a)); end if;
  end loop;
  return n;
end $$;

revoke all on function public.door8_change(text,bigint,bigint,bigint,jsonb,boolean,boolean,boolean,boolean),
  public.door8_value(text,public.profiles,jsonb), public.door8_input(jsonb,text,text), public.door8_cleanup(text,jsonb),
  public.create_field_candidate(text,text,text,uuid,jsonb),
  public.decide_field_candidate(uuid,text,bigint,bigint,bigint), public.delete_expired_field_candidates()
  from public,anon,authenticated,service_role;
grant execute on function public.create_field_candidate(text,text,text,uuid,jsonb),
  public.decide_field_candidate(uuid,text,bigint,bigint,bigint), public.delete_expired_field_candidates()
  to authenticated;
commit;
