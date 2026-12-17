-- 既存の関数を同じシグネチャで置換し、所有者と実行権限を引き継ぐ。
begin;

-- 調査が必要な既存値は変更せず、トランザクション全体を止める。
lock table public.plans, public.field_states in share row exclusive mode;
do $$
declare selected text[];
begin
  if exists (select from public.field_states where field_key='income_growth' and cardinality(choice_codes)>0)
  then raise exception '0012: 既存の年収の伸びが不正です'; end if;
  -- 道のコード規則は0011と同じ。1年確認には本人の選択済みの道が1つ必要。
  for selected in
    select f.choice_codes from public.plans p
    left join public.field_states f on f.user_id=p.user_id and f.field_key='route'
      and f.state in ('confirmed','auto')
    where p.assumptions->'routePlan' ? 'firstYearCode'
  loop
    if cardinality(selected) is distinct from 1 then
      raise exception '0012: 既存の1年確認に対応する道が不正です';
    end if;
    perform public.door7_codes('route',to_jsonb(selected));
  end loop;
end $$;

create or replace function public.door7_codes(k text, v jsonb) returns text[]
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
  "income_growth": {"single": true, "codes": ["declining"], "exclusive": []},
  "first_year_code": {"single": true, "codes": ["confirmed", "undecided"], "exclusive": []},
  "route": {"single": true, "codes": ["baseline", "internal", "combo", "transfer", "independent", "check"], "exclusive": []},
  "car_payment_code": {"single": true, "codes": ["cash", "loan_3y", "loan_5y", "loan_7y"], "exclusive": []},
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

create or replace function public.door7_check_plan(a jsonb) returns void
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
     or not public.door_jsonb_yen_is_valid(nullif(h->'currentHomeMonthlyYen','null'),100000000)
     or not public.door_jsonb_yen_is_valid(h->'rentUntilPurchaseYen',100000000)
     or not public.door_jsonb_yen_is_valid(r->'upliftYen',10000000000)
  then raise exception '家賃または上乗せ額が範囲外または整数ではありません'; end if;
  if a->'carPaymentCode' <> 'null'::jsonb then
    perform public.door7_codes('car_payment_code',jsonb_build_array(a->'carPaymentCode'));
  end if;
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
  if r ? 'firstYearCode' then
    perform public.door7_codes('first_year_code',jsonb_build_array(r->'firstYearCode'));
  end if;
  if coalesce(r->>'firstYearCode'='confirmed',false) <> (r ? 'firstYearWords') then
    raise exception '計画の項目の形式が不正です';
  end if;
  perform public.door7_text(r->'firstYearWords',500);
  if step ?| array['month','text','reason'] then
    perform public.door7_text(step->'reason',500);
    if not (step ?& array['month','text']) or step->>'month' is null or step->>'text' is null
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

-- 新しい葉が存在する計画だけを検査。異常時には関数の置換もロールバックする。
do $$
declare a jsonb;
begin
  for a in select assumptions from public.plans
    where assumptions->'routePlan' ?| array['firstYearCode','firstYearWords']
       or assumptions->'nextStep' ? 'reason'
  loop
    perform public.door7_check_plan(a);
  end loop;
end $$;

create or replace function public.door8_change(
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
  prior_codes text[];
  v jsonb := nullif(p_change->'value','null');
  allowed text[];
  required_key text;
  profile_item boolean := k in ('age','current_income','current_assets','monthly_saving');
  state_only boolean := k in ('region','work_style','education_abroad','income_after_60','document_invite');
  wish boolean := k in ('housing','wish_car','wish_travel','wish_education','wish_oldage','wish_big');
  narrative boolean := k in ('scene','story_origin','story_now','story_next','story_ten_years','chat_sentence');
  milestone text[] := regexp_match(k,'^milestone_([135])_(income|assets)$');
  negative boolean;
  stay boolean;
  previous_plan jsonb;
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
  stay := k='housing' and 'stay_current'=any(codes);
  keep_old := not saved and wish and (negative or s='undecided');
  if negative and s<>'confirmed' then raise exception '否定の選択は本人の確定が必要です'; end if;
  if s in ('unknown','undecided','unset') and cardinality(codes)>0
     or s='unset' and words is not null
     or not (saved and wish and (negative or s='undecided')) and (negative or s in ('unknown','undecided','unset')) and
        jsonb_strip_nulls(case when stay then v - 'current_home_monthly_yen' else v end)<>'{}'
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
      if k='wish_car' then
        allowed := allowed || array['car_payment_code'];
        if v->>'car_payment_code' is not null then
          perform public.door7_codes('car_payment_code',jsonb_build_array(v->'car_payment_code'));
        end if;
      end if;
      if k='housing' then
        allowed := allowed || array['monthly_rent_yen','rent_until_purchase_yen','current_home_monthly_yen'];
        if not stay and not (legacy or (saved and (negative or s='undecided')))
           and v->>'current_home_monthly_yen' is not null
        then raise exception '今の家の月額は住み続ける場合のみ指定できます'; end if;
        if not (legacy or (saved and (negative or s='undecided'))) and (v->>'monthly_rent_yen' is not null and not ('rent'=any(codes))
           or v->>'rent_until_purchase_yen' is not null and not (codes && array['buy','replace','second_home']))
        then raise exception '住まいの選択と家賃が一致しません'; end if;
      end if;
    when k='route' then
      allowed := array['uplift_yen','job_content_code','usable_time_code','exclusion_codes','direction_codes','direction_words',
        'first_year_code','first_year_words'];
      if (v->>'first_year_code' is not null or v->>'first_year_words' is not null)
        and cardinality(codes)<>1 then raise exception '計画の項目の形式が不正です'; end if;
      if v->'direction_codes'='null' or v->'exclusion_codes'='null' then raise exception '方向と条件は配列で指定してください'; end if;
    when k='next_step' then allowed := array['month','text','reason']; required_key := 'text';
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
    if k='income_growth' and cardinality(codes)>0 then
      if s<>'confirmed' or o<>'range' or v is not null then
        raise exception '状態または否定の選択と値が一致しません';
      end if;
    elsif required_key is not null then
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
    select version,choice_codes into fv,prior_codes from public.field_states where user_id=uid and field_key=k for update;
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
  elsif not state_only and (not keep_old or (stay and v ? 'current_home_monthly_yen')) then
    previous_plan := a;
    case
      -- 新規入力は今の家の月額のみ。退避からの復元は下の全キー書き戻しを使う。
      when stay and not saved then
        a := public.door7_put(a,'{housingRent,currentHomeMonthlyYen}',v->'current_home_monthly_yen');
      when wish then
        key_name := case when k='housing' then 'house' else substr(k,6) end;
        a := public.door7_put(a,array['wantDetails',key_name,'budgetYen'],v->'budget_yen');
        if k='housing' then
          a := public.door7_put(a,'{housingRent,currentHomeMonthlyYen}',v->'current_home_monthly_yen');
          a := public.door7_put(a,'{housingRent,monthlyRentYen}',v->'monthly_rent_yen');
          a := public.door7_put(a,'{housingRent,rentUntilPurchaseYen}',v->'rent_until_purchase_yen');
          a := public.door7_put(a,'{housingRent,timingCode}',v->'timing_code');
        else
          a := public.door7_put(a,array['wishTiming',key_name],v->'timing_code');
          if k='wish_car' then
            a := public.door7_put(a,'{carPaymentCode}',v->'car_payment_code');
          end if;
        end if;
      when milestone is not null then
        a := public.door7_put(a,array['milestones',milestone[1],milestone[2]||'Yen'],v->'yen');
        a := public.door7_put(a,array['milestonesManual',milestone[1],milestone[2]],
          case when legacy then to_jsonb(manual) when s in ('confirmed','auto') then to_jsonb(s='confirmed') end);
      when k='route' then
        for pair in select * from (values
          ('uplift_yen','upliftYen'),('job_content_code','jobContentCode'),('usable_time_code','usableTimeCode'),
          ('exclusion_codes','exclusionCodes'),('direction_codes','directionCodes'),('direction_words','directionWords'),
          ('first_year_code','firstYearCode'),('first_year_words','firstYearWords')
        ) as mapping(src,dest) loop
          a := public.door7_put(a,array['routePlan',pair.dest],v->pair.src);
        end loop;
      when k='next_step' then
        a := public.door7_put(a,'{nextStep,month}',v->'month');
        a := public.door7_put(a,'{nextStep,text}',v->'text');
        a := public.door7_put(a,'{nextStep,reason}',v->'reason');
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
    -- 道を替えたら旧確認を持ち越さない。退避した正本の復元は確認を含めて行う。
    if k='route' and not saved and cardinality(prior_codes)>0 and prior_codes<>codes then
      a := public.door7_put(a,'{routePlan,firstYearCode}',null);
      a := public.door7_put(a,'{routePlan,firstYearWords}',null);
    end if;
    if stay and not saved and a=previous_plan then
      null; -- 競合照合済み。計画行を作成・更新せず項目だけ進める。
    elsif lv is null then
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

create or replace function public.door8_value(k text, p public.profiles, a jsonb) returns jsonb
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
        'current_home_monthly_yen',a#>'{housingRent,currentHomeMonthlyYen}',
        'rent_until_purchase_yen',a#>'{housingRent,rentUntilPurchaseYen}');
    when starts_with(k,'wish_') then
      name := substr(k,6);
      v := jsonb_build_object('budget_yen',a->'wantDetails'->name->'budgetYen','timing_code',a->'wishTiming'->name);
      if k='wish_car' then
        v := v || jsonb_build_object('car_payment_code',a->'carPaymentCode');
      end if;
    when m is not null then v := jsonb_build_object('yen',a->'milestones'->m[1]->(m[2]||'Yen'));
    when k='route' then
      v := jsonb_build_object('uplift_yen',r->'upliftYen','job_content_code',r->'jobContentCode',
        'usable_time_code',r->'usableTimeCode','direction_words',r->'directionWords',
        'exclusion_codes',r->'exclusionCodes','direction_codes',r->'directionCodes',
        'first_year_code',r->'firstYearCode','first_year_words',r->'firstYearWords');
    when k='next_step' then v := jsonb_build_object('month',a#>'{nextStep,month}','text',a#>'{nextStep,text}',
      'reason',a#>'{nextStep,reason}');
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

commit;
