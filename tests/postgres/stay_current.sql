begin;
set plpgsql.check_asserts=on;
insert into auth.users values (:'a');
set local role authenticated;
set local request.jwt.claim.sub=:'a';

do $$
declare
  stay jsonb := '{"state":"confirmed","origin":"direct","choice_codes":["stay_current"]}';
  clear_cost jsonb := stay || '{"value":{"current_home_monthly_yen":null}}';
  cost jsonb := stay || '{"value":{"current_home_monthly_yen":100000000}}';
  buy jsonb := '{"state":"confirmed","origin":"direct","choice_codes":["buy"],
    "value":{"budget_yen":123,"timing_code":"within_3y","rent_until_purchase_yen":45}}';
  old_plan jsonb;
  with_cost jsonb;
  x jsonb;
  c uuid;
  fv bigint := 0;
  uid uuid := auth.uid();
begin
  foreach x in array array[stay,stay||'{"value":null}',stay||'{"value":{}}',clear_cost] loop
    perform apply_field_change('housing',nullif(fv,0),null,null,x);
    fv := fv+1;
    assert not exists(select from plans);
    assert (select version=fv and state='confirmed' and choice_codes=array['stay_current'] from field_states);
  end loop;

  perform apply_field_change('housing',4,null,null,buy);
  select assumptions into strict old_plan from plans;
  perform apply_field_change('housing',5,null,1,cost);
  with_cost := jsonb_set(old_plan,'{housingRent,currentHomeMonthlyYen}','100000000');
  assert (select assumptions=with_cost and version=2 from plans);
  fv := 6;
  foreach x in array array[stay,stay||'{"value":null}',stay||'{"value":{"budget_yen":null}}',cost] loop
    begin
      perform apply_field_change('housing',fv,null,1,x);
      assert false;
    exception when raise_exception then assert sqlerrm like '計画%競合%'; end;
    begin
      perform apply_field_change('housing',fv-1,null,2,x);
      assert false;
    exception when raise_exception then assert sqlerrm like '項目%競合%'; end;
    perform apply_field_change('housing',fv,null,2,x);
    fv := fv+1;
    assert (select version=fv from field_states);
    assert (select assumptions=with_cost and version=2 from plans);
  end loop;

  foreach x in array array[
    '{"value":{"budget_yen":0}}','{"value":{"timing_code":"within_3y"}}',
    '{"value":{"monthly_rent_yen":1}}','{"value":{"rent_until_purchase_yen":1}}',
    '{"value":{"extra":null}}','{"state":"auto","origin":"draft"}',
    '{"state":"auto","origin":"standard"}','{"state":"auto","origin":"derived"}',
    '{"value":{"current_home_monthly_yen":-1}}','{"value":{"current_home_monthly_yen":1.2}}',
    '{"value":{"current_home_monthly_yen":100000001}}','{"value":{"current_home_monthly_yen":"1"}}',
    '{"choice_codes":["buy"]}','{"choice_codes":["rent"]}','{"choice_codes":["other"]}',
    '{"choice_codes":["not_buy"]}','{"choice_codes":["stay_current","buy"]}'
  ]::jsonb[] loop
    begin
      perform apply_field_change('housing',10,null,2,cost||x);
      assert false, x;
    exception when raise_exception then null; end;
    begin
      perform create_field_candidate('housing','draft',null,null,(cost||x)-'origin');
      assert false, x;
    exception when raise_exception then null; end;
  end loop;

  perform apply_field_change('housing',10,null,2,'{"state":"undecided"}');
  perform apply_field_change('housing',11,null,2,stay||'{"choice_codes":["not_buy"]}');
  assert (select assumptions=with_cost and version=2 from plans);
  perform apply_field_change('housing',12,null,2,clear_cost);
  perform apply_field_change('housing',13,null,3,clear_cost);
  assert (select assumptions=old_plan and version=3 from plans);

  perform apply_field_change('housing',14,null,3,cost);
  perform apply_field_change('housing',15,null,4,stay||'{"choice_codes":["rent"],"value":{"monthly_rent_yen":76}}');
  assert (select assumptions->'housingRent'='{"monthlyRentYen":76}' from plans);
  perform apply_field_change('housing',16,null,5,cost);
  perform apply_field_change('housing',17,null,6,buy);
  assert (select assumptions=old_plan from plans);

  c := (create_field_candidate('housing','draft',null,null,cost-'origin')->>'candidate_id')::uuid;
  perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',true);
  begin
    perform decide_field_candidate(c,'accept',18,null,7);
    assert false;
  exception when raise_exception then assert sqlerrm like '%見つかりません%'; end;
  perform set_config('request.jwt.claim.sub',uid::text,true);
  perform decide_field_candidate(c,'accept',18,null,7);
  assert (select assumptions=with_cost from plans);
  select id into strict c from field_candidates where status='not_chosen';
  perform decide_field_candidate(c,'accept',19,null,8);
  assert (select assumptions=old_plan from plans);
  select id into strict c from field_candidates where status='not_chosen';
  perform decide_field_candidate(c,'accept',20,null,9);
  assert (select assumptions=with_cost from plans);
  foreach x in array array[stay,cost] loop
    c := (create_field_candidate('housing','draft',null,null,x-'origin')->>'candidate_id')::uuid;
    perform decide_field_candidate(c,'accept',(select version from field_states),null,10);
    assert (select assumptions=with_cost and version=10 from plans);
  end loop;
  assert (select version=23 from field_states);
end $$;
rollback;

-- 状態行のない旧計画。未知キーと旧ラベルを含め、計画全体を比較する。
begin;
insert into auth.users values (:'a');
insert into plans(user_id,assumptions) values (:'a',
  '{"scene":"旧","story":{"origin":"旧"},"wantDetails":{"house":{"choice":"旧","budgetYen":123}},
    "housingRent":{"future":true,"timingCode":"within_3y","monthlyRentYen":12,"rentUntilPurchaseYen":34}}');
set local role authenticated;
set local request.jwt.claim.sub=:'a';
do $$
declare
  old_plan jsonb;
  with_cost jsonb;
  cleared jsonb := '{"scene":"旧","story":{"origin":"旧"},"wantDetails":{"house":{"choice":"旧"}},
    "housingRent":{"future":true}}';
  stay jsonb := '{"state":"confirmed","choice_codes":["stay_current"],"value":{"current_home_monthly_yen":0}}';
  unknown_value jsonb := '{"state":"unknown","own_words":"検討中"}';
  c uuid;
begin
  select assumptions into strict old_plan from plans;
  with_cost := jsonb_set(old_plan,'{housingRent,currentHomeMonthlyYen}','0');
  c := (create_field_candidate('housing','draft',null,null,stay)->>'candidate_id')::uuid;
  perform decide_field_candidate(c,'accept',1,null,1);
  assert (select assumptions=with_cost from plans);
  select id into strict c from field_candidates where origin='legacy';
  perform decide_field_candidate(c,'accept',2,null,2);
  assert not exists(select from field_states);
  assert (select assumptions=old_plan from plans);

  select id into strict c from field_candidates where status='not_chosen';
  perform decide_field_candidate(c,'accept',null,null,3);
  assert (select assumptions=with_cost from plans);
  c := (create_field_candidate('housing','chat',null,null,unknown_value)->>'candidate_id')::uuid;
  perform decide_field_candidate(c,'accept',1,null,4);
  assert (select assumptions=cleared and version=5 from plans);
  assert (select state='unknown' and own_words='検討中' from field_states);
  select id into strict c from field_candidates where status='not_chosen' and origin='draft';
  perform decide_field_candidate(c,'accept',2,null,5);
  assert (select assumptions=with_cost from plans);

  perform apply_field_change('housing',3,null,6,unknown_value);
  assert (select assumptions=cleared and version=7 from plans);
  assert (select state='unknown' and own_words='検討中' from field_states);
  select id into strict c from field_candidates where status='not_chosen' and origin='legacy';
  perform decide_field_candidate(c,'accept',4,null,7);
  perform apply_field_change('housing',null,null,8,stay||'{"origin":"direct"}');
  assert (select assumptions=with_cost from plans);
  perform apply_field_change('housing',1,null,9,'{"state":"unset"}');
  assert (select assumptions=cleared and version=10 from plans);
  perform apply_field_change('housing',2,null,10,'{"state":"unset"}');
  assert (select assumptions=cleared and version=11 from plans);
end $$;
rollback;
