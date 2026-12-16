\set a '00000000-0000-0000-0000-000000000001'
\set b '00000000-0000-0000-0000-000000000002'
begin;
set plpgsql.check_asserts = on;
insert into auth.users values (:'a');
insert into profiles(user_id,age,family_type,region) values (:'a',30,'旧家族','旧地域');
insert into plans(user_id,assumptions) values (:'a',
  '{"future":null,"wants":["旧家"],"wantDetails":{"house":{"choice":"旧選択","budgetYen":123},"education":{"note":"旧","studyAbroadChoice":"旧"}}}');
do $$
declare r text;
begin
  foreach r in array array['anon','authenticated','service_role'] loop
    assert has_function_privilege(r,'public.apply_field_change(text,bigint,bigint,bigint,jsonb)','execute')=(r='authenticated');
    assert not exists (select from pg_proc where pronamespace='public'::regnamespace
      and (starts_with(proname,'door7_') or proname='field_choice_codes_valid') and has_function_privilege(r,oid,'execute'));
  end loop;
end $$;
create function pg_temp.denied() returns void language plpgsql as $$
begin
  perform public.apply_field_change('age',null,null,null,'{"state":"unset"}');
  assert false;
exception when insufficient_privilege then return;
end $$;
set local role anon;
select pg_temp.denied();
set local role service_role;
select pg_temp.denied();
set local role authenticated;
do $$
begin
  begin
    perform apply_field_change('age',null,null,null,'{"state":"unset"}');
    assert false;
  exception when raise_exception then assert sqlerrm='ログインが必要です'; end;
end $$;
set local request.jwt.claim.sub = :'a';

-- 実際に見える世代を使用。競合の試験は下で明示的に古い世代を渡す。
create function pg_temp.save(k text, c jsonb) returns jsonb language sql as $$
  select apply_field_change(k,(select version from field_states where field_key=k),
    (select version from profiles),(select version from plans),
    '{"state":"confirmed","origin":"direct"}'::jsonb || c)
$$;
do $$
declare result jsonb;
begin
  assert not exists (select from field_states);
  result := pg_temp.save('monthly_living','{"value":{"yen":0}}');
  assert result='{"field_version":1,"profile_version":null,"plan_version":2}';
  assert (select count(*)=1 and bool_and(approved_at is not null) from field_states);
  assert (select assumptions='{"monthlyLivingYen":0,"future":null,"wants":["旧家"],"wantDetails":{"house":{"choice":"旧選択","budgetYen":123},"education":{"note":"旧","studyAbroadChoice":"旧"}}}' from plans);
  perform pg_temp.save('age','{"value":{"age":85}}');
  perform pg_temp.save('document_invite','{}');
  perform pg_temp.save('education_abroad','{"choice_codes":["if_wished"]}');
  perform pg_temp.save('income_after_60','{"state":"undecided","origin":null}');
  perform pg_temp.save('work_style','{"choice_codes":["employee","side_business"]}');
  perform pg_temp.save('region','{"choice_codes":["regional_city"]}');
  assert (select age=85 and version=2 and family_type='旧家族' and region='旧地域' from profiles);
  assert (select version=2 from plans);
  perform pg_temp.save('age','{"state":"unknown","origin":null,"own_words":"あとで"}');
  assert (select age is null from profiles);
  perform pg_temp.save('family','{"choice_codes":["children","partner"],"value":{"child_count":3}}');
  perform pg_temp.save('housing','{"choice_codes":["buy"],"value":{"budget_yen":0,"rent_until_purchase_yen":10,"timing_code":"within_3y"}}');
  declare
    change jsonb;
    before_plan jsonb;
    before_field jsonb;
    lv bigint;
    fv bigint;
  begin
    select to_jsonb(p),version into before_plan,lv from plans p;
    foreach change in array array[
      '{"state":"confirmed","origin":"direct","choice_codes":["stay_current"]}'::jsonb,
      '{"state":"undecided","value":{"budget_yen":null}}'::jsonb
    ] loop
      select to_jsonb(f),version into before_field,fv from field_states f where field_key='housing';
      begin
        perform apply_field_change('housing',fv,null,lv-1,change);
        assert false;
      exception when raise_exception then assert sqlerrm like '計画%競合%'; end;
      assert (select to_jsonb(f)=before_field from field_states f where field_key='housing');
      assert (select to_jsonb(p)=before_plan from plans p);
      result := apply_field_change('housing',fv,null,lv,change);
      assert result @> jsonb_build_object('plan_version',lv,'field_version',fv+1);
      assert (select state=change->>'state' from field_states where field_key='housing');
      assert (select to_jsonb(p)=before_plan from plans p);
    end loop;
  end;
  assert (select assumptions @> '{"familyChildCount":3,"wantDetails":{"house":{"budgetYen":0,"choice":"旧選択"}},"housingRent":{"rentUntilPurchaseYen":10,"timingCode":"within_3y"}}' from plans);
  perform pg_temp.save('housing','{"state":"unset","origin":null}');
  assert (select assumptions#>'{wantDetails,house}'='{"choice":"旧選択"}' from plans);
  perform pg_temp.save('wish_car','{"choice_codes":["two_cars"],"value":{"budget_yen":null}}');
  assert (select assumptions#>'{wantDetails,car,budgetYen}' is null from plans);
  perform pg_temp.save('wish_car','{"choice_codes":["other"],"own_words":"車","value":{"budget_yen":500000000}}');
  perform pg_temp.save('wish_car','{"choice_codes":["no_car"]}');
  assert (select assumptions#>>'{wantDetails,car,budgetYen}'='500000000' from plans);
  perform pg_temp.save('milestone_3_assets','{"value":{"yen":45}}');
  assert (select assumptions @> '{"milestonesManual":{"3":{"assets":true}},"milestones":{"3":{"assetsYen":45}}}' from plans);
  perform pg_temp.save('milestone_3_assets','{"state":"auto","origin":"derived","value":{"yen":0}}');
  assert (select assumptions#>>'{milestonesManual,3,assets}'='false' from plans);
  perform pg_temp.save('milestone_3_assets','{"state":"unset","origin":null}');
  assert (select assumptions#>'{milestonesManual,3,assets}' is null and assumptions#>'{milestones,3,assetsYen}' is null from plans);
  perform pg_temp.save('target_income','{"value":{"yen":10000000000}}');
  perform pg_temp.save('target_assets','{"value":{"yen":100000000000}}');
  assert (select target_income_yen=10000000000 and target_assets_yen=100000000000 and
    assumptions @> '{"targetIncomeYen":10000000000,"targetAssetsYen":100000000000}' from plans);
  perform pg_temp.save('route','{"value":{"uplift_yen":0}}');
  perform pg_temp.save('route','{"choice_codes":["independent"],"value":{"uplift_yen":10000000000,"direction_codes":["stay"],"exclusion_codes":["no_dip"],"direction_words":"方向","job_content_code":"unknown","usable_time_code":"none"}}');
  perform pg_temp.save('next_step','{"value":{"month":"2031-12","text":"一歩"}}');
  perform pg_temp.save('next_step','{"value":{"month":"2000-01","text":"別の月"}}');
  perform pg_temp.save('values','{"value":{"items":["時間"]}}');
  perform pg_temp.save('story_ten_years','{"value":{"text":"未来"}}');
  perform pg_temp.save('income_growth','{"value":{"yen_per_year":-10000000000}}');
  assert (select assumptions @> '{"routePlan":{"upliftYen":10000000000,"directionCodes":["stay"]},"nextStep":{"month":"2000-01","text":"別の月"},"importantValues":["時間"],"story":{"tenYears":"未来"},"incomeGrowthYenPerYear":-10000000000}' from plans);
end $$;

do $$
declare t record; old_plan jsonb; old_profile jsonb; old_states jsonb; lv bigint;
begin
  select version into lv from plans;
  perform public.save_own_plan(auth.uid(),lv,10,target_assets_yen,null,target_income_yen,assumptions) from plans;
  select to_jsonb(p) into old_plan from plans p;
  select to_jsonb(p) into old_profile from profiles p;
  select jsonb_agg(f order by field_key) into old_states from field_states f;
  for t in select * from (values
    ('income_after_60','{"state":"auto","origin":"standard","choice_codes":["seventy_percent"]}'),
    ('bad','{}'), ('region','{"choice_codes":["bad"]}'),
    ('age','{"user_id":"other","value":{"age":23}}'),('age','{"value":{"age":20,"bad":null}}'),
    ('family','{"choice_codes":["alone","partner"]}'),('family','{"choice_codes":["partner","partner"]}'),
    ('region','{"choice_codes":["other","tokyo_center"]}'),('age','{"value":{"age":17}}'),
    ('current_assets','{"value":{"yen":100000000001}}'),('monthly_living','{"value":{"yen":0.1}}'),
    ('age','{"value":{"age":"30"}}'),('age','{"choice_codes":["other"],"value":{"age":30}}'),
    ('annual_return_rate','{"value":{"rate":0.31}}'),('income_growth','{"value":{"yen_per_year":-10000000001}}'),
    ('region',jsonb_build_object('own_words',repeat('字',501))::text),
    ('region','{"own_words":"a@example.org"}'),('scene','{"value":{"text":"a@example.org"}}'),
    ('values','{"value":{"items":["　"]}}'),('values','{"value":{"items":[]}}'),
    ('age','{"state":"unknown","origin":null,"value":{"age":18}}'),
    ('wish_car','{"state":"undecided","origin":null,"value":{"budget_yen":0}}'),
    ('housing','{"choice_codes":["not_buy"],"value":{"budget_yen":1}}'),
    ('housing','{"choice_codes":["rent"],"value":{"rent_until_purchase_yen":1}}'),
    ('age','{"state":"unconfirmed","value":{"age":25}}'),('current_income','{"state":"auto","value":{"yen":1}}'),
    ('age','{"state":"auto","origin":"derived","value":{"age":25}}'),
    ('age','{"confidence":"high","value":{"age":25}}'),('family','{"choice_codes":["partner"],"value":{"child_count":1}}'),
    ('next_step','{"value":{"month":"2000-13","text":"一歩"}}'),
    ('wish_car','{"choice_codes":["maintain"],"value":{"timing_code":"later"}}'),
    ('route','{"value":{"uplift_yen":-1}}'),('route','{"value":{"uplift_yen":0.5}}'),
    ('route','{"value":{"uplift_yen":10000000001}}'),('route','{"value":{"direction_codes":["undecided","stay"]}}'),
    ('route','{"value":{"direction_words":"a@example.org"}}'),('route','{"value":{"job_content_code":"unknown"}}'),
    ('document_invite','{"state":"auto","origin":"draft"}'),('region','{}'),('age','{}')
  ) x(k,c) loop
    begin
      perform pg_temp.save(t.k,t.c::jsonb);
      assert false, t.k;
    exception when raise_exception then assert sqlerrm not like '%@%'; end;
  end loop;
  for t in select * from (values
    ('age',1,3,null,'{"age":30}'),('age',2,2,null,'{"age":30}'),
    ('target_income',1,null,lv,'{"yen":1}'),('target_income',2,null,lv+1,'{"yen":1}'),
    ('scene',1,null,lv+1,'{"text":"場面"}')
  ) x(k,f,p,l,v) loop
    begin
      perform apply_field_change(t.k,t.f,t.p,t.l,'{"state":"confirmed","origin":"direct"}'::jsonb || jsonb_build_object('value',t.v::jsonb));
      assert false;
    exception when raise_exception then assert sqlerrm like '%競合%'; end;
  end loop;
  assert (select to_jsonb(p)=old_plan and version=lv+1 from plans p);
  assert (select to_jsonb(p)=old_profile from profiles p);
  assert (select jsonb_agg(f order by field_key)=old_states from field_states f);
end $$;

-- 旧本文は変更対象だけ検査する。ほかの旧値はそのまま残る。
reset role;
update plans set assumptions=assumptions || '{"scene":"","story":{"origin":""}}' where user_id=:'a';
set local role authenticated;
select pg_temp.save('monthly_living','{"value":{"yen":42}}');
do $$
begin
  assert (select assumptions @> '{"monthlyLivingYen":42,"scene":"","story":{"origin":""}}' from plans);
end $$;
reset role;
update plans set assumptions=jsonb_set(assumptions,'{story,now}',to_jsonb(repeat('字',501)))
  || '{"scene":"old@example.org"}' where user_id=:'a';
set local role authenticated;
do $$
declare old_plan jsonb; k text; t text;
begin
  select assumptions into old_plan from plans;
  perform pg_temp.save('story_origin','{"value":{"text":"修正"}}');
  assert (select assumptions=jsonb_set(old_plan,'{story,origin}','"修正"') from plans);
  foreach k in array array['scene','story_origin'] loop
    foreach t in array array['','　 ',repeat('字',501),'new@example.org'] loop
      begin
        perform pg_temp.save(k,jsonb_build_object('value',jsonb_build_object('text',t)));
        assert false;
      exception when raise_exception then assert sqlerrm like '文章%' or sqlerrm like '連絡先%'; end;
    end loop;
  end loop;
end $$;

set local request.jwt.claim.sub = :'b';
do $$
begin
  assert (select count(*)=1 and bool_and(state='confirmed' and version=1) from field_states);
  assert not exists (select from profiles);
  assert not exists (select from plans);
  declare change jsonb; fv bigint;
  begin
    foreach change in array array[
      '{"state":"confirmed","origin":"direct","choice_codes":["no_car"]}'::jsonb,
      '{"state":"undecided"}'::jsonb
    ] loop
      begin
        perform apply_field_change('wish_car',fv,null,1,change);
        assert false;
      exception when raise_exception then assert sqlerrm like '計画%競合%'; end;
      assert apply_field_change('wish_car',fv,null,null,change) @> '{"plan_version":null}';
      assert not exists (select from plans);
      fv := coalesce(fv,0)+1;
      assert (select version=fv and state=change->>'state' from field_states where field_key='wish_car');
    end loop;
  end;
  begin
    perform apply_field_change('age',1,1,null,'{"state":"unset"}');
    assert false;
  exception when raise_exception then assert sqlerrm like '%競合%'; end;
  begin
    perform apply_field_change('scene',null,null,1,'{"state":"unset"}');
    assert false;
  exception when raise_exception then assert sqlerrm like '%競合%'; end;
  assert pg_temp.save('age','{"value":{"age":18}}') @> '{"field_version":2,"profile_version":1}';
  assert pg_temp.save('target_assets','{"value":{"yen":0}}') @> '{"field_version":1,"plan_version":1}';
  assert (select age=18 from profiles);
  assert (select target_assets_yen=0 and assumptions='{"targetAssetsYen":0}' from plans);
end $$;
reset role;
update plans set assumptions=assumptions || '{"routePlan":{"upliftYen":-1}}' where user_id=:'b';
set local role authenticated;
do $$
begin
  begin
    perform pg_temp.save('scene','{"value":{"text":"場面"}}');
    assert false;
  exception when raise_exception then assert sqlerrm like '%上乗せ%'; end;
  assert not exists (select from field_states where field_key='scene');
end $$;
rollback;
