-- 束2B-1 R2。本番未適用。承認前に適用しない。
-- 適用前に0001〜0006、関数所有者・権限、RLS、既存assumptionsとバックアップを確認。
-- 戻す場合は呼出側を前版に戻し、RPCの実行権限を取り消す。保存済みデータは削除しない。
begin;
do $$
begin
  perform user_id, age, current_income_yen, current_assets_yen, monthly_saving_yen, version, updated_at
    from public.profiles limit 0;
  perform user_id, assumptions, target_income_yen, target_assets_yen, version, updated_at from public.plans limit 0;
  perform user_id, field_key, state, origin, confidence, choice_codes, own_words, approved_at, version, updated_at
    from public.field_states limit 0;
  perform id,user_id,field_key,candidate,origin,confidence,status,document_id,created_at,decided_at,expires_at
    from public.field_candidates limit 0;
  perform 'public.field_choice_codes_valid(text[])'::regprocedure,
    'public.door_has_identifier(text)'::regprocedure, 'public.door_plan_assumptions_are_valid(jsonb)'::regprocedure;
  if exists (select from pg_class where oid in ('public.field_states'::regclass,'public.field_candidates'::regclass)
             and not relrowsecurity)
     or exists (select from unnest(array['anon','authenticated','service_role']) role_name
                where has_function_privilege(role_name,'public.field_choice_codes_valid(text[])','execute')) then
    raise exception '0007: 項目テーブルのRLSまたは検査関数の権限が想定と異なります';
  end if;
  if exists (select from pg_proc where pronamespace='public'::regnamespace
             and (proname='apply_field_change' or starts_with(proname,'door7_'))) then
    raise exception '0007: 保存関数が既に存在します';
  end if;
end $$;

create function public.door7_codes(k text, v jsonb) returns text[]
language plpgsql immutable set search_path='' as $$
declare
  rules constant jsonb := $rules$
{
  "family": {"single": false, "codes": ["alone", "partner", "children", "parents", "siblings_relatives", "other"], "exclusive": ["alone", "other"]},
  "region": {"single": true, "codes": ["tokyo_center", "greater_tokyo", "regional_city", "rural_suburb", "other"], "exclusive": []},
  "work_style": {"single": false, "codes": ["employee", "manager", "executive", "side_business", "freelance", "business_owner", "not_working", "other"], "exclusive": ["not_working", "other"]},
  "housing": {"single": false, "codes": ["buy", "replace", "second_home", "stay_current", "rent", "not_buy", "other"], "exclusive": ["stay_current", "rent", "not_buy", "other"]},
  "wish_car": {"single": true, "codes": ["maintain", "replace", "buy_new", "two_cars", "no_car", "other"], "exclusive": []},
  "wish_travel": {"single": false, "codes": ["yearly_1", "yearly_2_3", "yearly_4_plus", "every_few_years", "no_travel", "other"], "exclusive": ["no_travel", "other"]},
  "wish_education": {"single": false, "codes": ["public", "private_option", "through_university", "through_graduate", "no_children", "not_applicable", "other"], "exclusive": ["no_children", "not_applicable", "other"]},
  "education_abroad": {"single": true, "codes": ["want", "if_wished", "not_thinking"], "exclusive": []},
  "wish_oldage": {"single": false, "codes": ["current_level", "hobbies_travel", "rural_slow", "keep_working", "near_family", "other"], "exclusive": ["other"]},
  "wish_big": {"single": false, "codes": ["nothing", "large_replacement", "hobby", "business_investment", "learning", "other"], "exclusive": ["nothing", "other"]},
  "income_after_60": {"single": true, "codes": ["keep", "seventy_percent", "fifty_percent"], "exclusive": []},
  "route": {"single": true, "codes": ["baseline", "internal", "combo", "transfer", "independent", "check"], "exclusive": []},
  "timing_code": {"single": true, "codes": ["within_1y", "within_3y", "within_5y", "within_10y", "timing_undecided"], "exclusive": []},
  "job_content_code": {"single": true, "codes": ["specialist_tech", "sales_customer", "planning_management", "operations", "other", "unknown"], "exclusive": []},
  "usable_time_code": {"single": true, "codes": ["none", "weekly_2h", "weekly_5h", "weekly_10h", "unknown"], "exclusive": []},
  "exclusion_codes": {"single": false, "codes": ["no_management", "no_relocate", "no_more_hours", "no_dip"], "exclusive": []},
  "direction_codes": {"single": false, "codes": ["specialist", "transfer", "independent", "challenge", "stay", "undecided"], "exclusive": ["undecided"]}
}
$rules$;
  rule jsonb := rules->k;
  codes text[];
begin
  if jsonb_typeof(v) is distinct from 'array' then raise exception '選択コードは配列で指定してください'; end if;
  codes := array(select jsonb_array_elements_text(v));
  if not public.field_choice_codes_valid(codes)
     or exists (select from unnest(codes) c where not coalesce((rule->'codes') ? c,false))
     or (cardinality(codes)>1 and ((rule->>'single')::boolean or (rule->'exclusive') ?| codes))
  then raise exception '選択コードまたは組み合わせが不正です'; end if;
  return codes;
end $$;

create function public.door7_text(v jsonb, lim int) returns void
language plpgsql immutable strict set search_path='' as $$
declare t text := v #>> '{}';
begin
  if jsonb_typeof(v)<>'string' or length(t)>lim or t !~ '[^[:space:]　 ]' then
    raise exception '文章の形式・長さ・空白を確認してください';
  end if;
  if public.door_has_identifier(t) then raise exception '連絡先を含む文章は保存できません'; end if;
end $$;

-- 指定した葉だけを変更する。既存の兄弟キー（未知キーやJSON nullを含む）は維持。
create function public.door7_put(a jsonb, path text[], v jsonb) returns jsonb
language plpgsql immutable set search_path='' as $$
declare parent jsonb;
begin
  if v is null or v='null' then
    if a #> path is null then return a; end if;
    a := a #- path;
    -- 最後の葉を外した場合だけ空になった入れ物も外す。
    while cardinality(path)>1 loop
      path := path[1:cardinality(path)-1];
      exit when a #> path is distinct from '{}'::jsonb;
      a := a #- path;
    end loop;
    return a;
  end if;
  if cardinality(path)>1 then
    parent := coalesce(a->path[1],'{}');
    if jsonb_typeof(parent)<>'object' then raise exception '計画の保存先がオブジェクトではありません'; end if;
    v := public.door7_put(parent,path[2:],v);
  end if;
  return jsonb_set(a,array[path[1]],v);
end $$;

-- 0004の全検査に加え、今回の保存対象以外も含む新キーを検査。
create function public.door7_check_plan(a jsonb) returns void
language plpgsql immutable set search_path='' as $$
declare
  h jsonb := a->'housingRent';
  r jsonb := a->'routePlan';
  step jsonb := a->'nextStep';
  items jsonb := a->'importantValues';
  growth jsonb := a->'incomeGrowthYenPerYear';
  k text;
  v jsonb;
begin
  if not public.door_plan_assumptions_are_valid(a) then raise exception '計画の金額・利率または形式が不正です'; end if;
  foreach k in array array['housingRent','wishTiming','routePlan','nextStep','story','milestonesManual'] loop
    if jsonb_typeof(a->k)<>'object' then raise exception '計画の項目の形式が不正です'; end if;
  end loop;
  if growth is not null then
    if jsonb_typeof(growth)<>'number' then raise exception '年収の増減は数値で指定してください'; end if;
    if not public.door_jsonb_yen_is_valid(to_jsonb(abs(growth::numeric)),10000000000) then
      raise exception '年収の増減が範囲外または整数ではありません';
    end if;
  end if;
  if a->'familyChildCount' not in ('1'::jsonb,'2'::jsonb,'3'::jsonb) then raise exception '子どもの人数が不正です'; end if;
  if not public.door_jsonb_yen_is_valid(h->'monthlyRentYen',100000000)
     or not public.door_jsonb_yen_is_valid(h->'rentUntilPurchaseYen',100000000)
     or not public.door_jsonb_yen_is_valid(r->'upliftYen',10000000000)
  then raise exception '家賃または上乗せ額が範囲外または整数ではありません'; end if;
  for v in select h->'timingCode' union all
    select value from jsonb_each(a->'wishTiming') where key in ('car','travel','education','oldage','big')
  loop
    if v is not null then perform public.door7_codes('timing_code',jsonb_build_array(v)); end if;
  end loop;
  if r ? 'jobContentCode' then perform public.door7_codes('job_content_code',jsonb_build_array(r->'jobContentCode')); end if;
  if r ? 'usableTimeCode' then perform public.door7_codes('usable_time_code',jsonb_build_array(r->'usableTimeCode')); end if;
  perform public.door7_codes('exclusion_codes',coalesce(r->'exclusionCodes','[]'));
  perform public.door7_codes('direction_codes',coalesce(r->'directionCodes','[]'));
  perform public.door7_text(r->'directionWords',500);
  if step ?| array['month','text'] then
    if not (step ?& array['month','text']) or step->>'month' is null
       or step->>'month' !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then raise exception '一歩の年月または本文が不正です'; end if;
    perform public.door7_text(step->'text',500);
  end if;
  if items is not null then
    if jsonb_typeof(items)<>'array' then raise exception '大事にしたいことは配列で指定してください'; end if;
    if jsonb_array_length(items) not between 1 and 10 then raise exception '大事にしたいことの件数が不正です'; end if;
    for v in select jsonb_array_elements(items) loop perform public.door7_text(v,200); end loop;
  end if;
  perform public.door7_text(a->'chatSentence',500);
  foreach k in array array['1','3','5'] loop
    v := a->'milestonesManual'->k;
    if jsonb_typeof(v)<>'object' or jsonb_typeof(v->'income')<>'boolean' or jsonb_typeof(v->'assets')<>'boolean'
    then raise exception '節目の手修正印が不正です'; end if;
  end loop;
end $$;

create function public.apply_field_change(
  p_field_key text, p_expected_field_version bigint, p_expected_profile_version bigint,
  p_expected_plan_version bigint, p_change jsonb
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
  keep_old := wish and (negative or s='undecided');
  if negative and s<>'confirmed' then raise exception '否定の選択は本人の確定が必要です'; end if;
  if s in ('unknown','undecided','unset') and cardinality(codes)>0
     or s='unset' and words is not null
     or (negative or s in ('unknown','undecided','unset')) and jsonb_strip_nulls(v)<>'{}'
  then raise exception '状態または否定の選択と値が一致しません'; end if;

  case
    when state_only then
      if v is not null then raise exception 'この項目に値は指定できません'; end if;
      allowed := '{}';
    when k='family' then
      allowed := array['child_count'];
      if v->>'child_count' is not null and not ('children'=any(codes)) then raise exception '子どもが未選択です'; end if;
    when wish then
      allowed := array['budget_yen','timing_code'];
      if k='housing' then
        allowed := allowed || array['monthly_rent_yen','rent_until_purchase_yen'];
        if v->>'monthly_rent_yen' is not null and not ('rent'=any(codes))
           or v->>'rent_until_purchase_yen' is not null and not (codes && array['buy','replace','second_home'])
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
    elsif k<>'document_invite' and cardinality(codes)=0 and words is null then
      if k<>'route' or (v->>'uplift_yen' is null and v->>'direction_words' is null
        and coalesce(v->'direction_codes','[]')='[]' and coalesce(v->'exclusion_codes','[]')='[]')
      then raise exception '選択または言葉が必要です'; end if;
    end if;
  end if;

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

  if profile_item then
    if not public.door_jsonb_yen_is_valid(nullif(v->required_key,'null'),case k
      when 'age' then 85 when 'monthly_saving' then 100000000 when 'current_assets' then 100000000000 else 10000000000 end)
    then raise exception '年齢または金額が範囲外または整数ではありません'; end if;
    n := nullif(v->required_key,'null')::bigint;
    if k='age' and n<18 then raise exception '年齢が範囲外です'; end if;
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
          case when s in ('confirmed','auto') then to_jsonb(s='confirmed') end);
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
  if fv is null then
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

revoke all on function public.door7_codes(text,jsonb), public.door7_text(jsonb,int),
  public.door7_put(jsonb,text[],jsonb), public.door7_check_plan(jsonb),
  public.apply_field_change(text,bigint,bigint,bigint,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.apply_field_change(text,bigint,bigint,bigint,jsonb) to authenticated;
commit;
