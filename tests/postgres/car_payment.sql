begin;
set plpgsql.check_asserts=on;
insert into auth.users values (:'a');
insert into plans(user_id,assumptions) values (:'a','{"future":null,"wantDetails":{"car":{"extra":1}}}');
do $$
begin
  begin
    perform door7_check_plan('{"carPaymentCode":"bad"}');
    assert false;
  exception when raise_exception then assert sqlerrm like '選択コード%'; end;
end $$;
set local role authenticated;
set local request.jwt.claim.sub=:'a';
do $$
declare
  car jsonb := '{"state":"confirmed","origin":"direct","choice_codes":["maintain"]}';
  details jsonb := '{"budget_yen":301,"timing_code":"within_1y"}';
  other jsonb := '{"future":null,"wantDetails":{"car":{"extra":1}}}';
  expected jsonb := '{"future":null,"wantDetails":{"car":{"extra":1,"budgetYen":301}},"wishTiming":{"car":"within_1y"}}';
  fv bigint;
  lv bigint := 1;
  k text;
  x jsonb;
  code text;
  c uuid;
  old jsonb;
begin
  foreach code in array array['cash','loan_3y','loan_5y','loan_7y',null] loop
    x := car || jsonb_build_object('value',details || jsonb_build_object('car_payment_code',code));
    perform apply_field_change('wish_car',fv,null,lv,x);
    fv := coalesce(fv,0)+1;
    lv := lv+1;
    assert (select assumptions=expected || case when code is null then '{}'::jsonb
      else jsonb_build_object('carPaymentCode',code) end from plans);
  end loop;
  foreach k in array array['wish_car','housing','wish_travel','wish_big','wish_education','wish_oldage'] loop
    x := '{"state":"confirmed","origin":"direct","choice_codes":["other"]}'::jsonb ||
      jsonb_build_object('value',jsonb_build_object('car_payment_code',case when k='wish_car' then 'bad' else 'cash' end));
    begin
      perform apply_field_change(k,case when k='wish_car' then fv end,null,lv,x);
      assert false;
    exception when raise_exception then assert sqlerrm like '選択コード%' or sqlerrm like '値に未対応%'; end;
    begin
      perform create_field_candidate(k,'draft',null,null,x-'origin');
      assert false;
    exception when raise_exception then assert sqlerrm like '選択コード%' or sqlerrm like '値に未対応%'; end;
  end loop;

  x := car || jsonb_build_object('value',details || '{"car_payment_code":"cash"}');
  perform apply_field_change('wish_car',fv,null,lv,x);
  fv := fv+1;
  lv := lv+1;
  old := expected || '{"carPaymentCode":"cash"}';
  for x in select unnest(array[car||'{"choice_codes":["no_car"]}','{"state":"undecided"}'::jsonb]) loop
    begin
      perform apply_field_change('wish_car',fv,null,lv-1,x);
      assert false;
    exception when raise_exception then assert sqlerrm like '計画%競合%'; end;
    begin
      perform apply_field_change('wish_car',fv-1,null,lv,x);
      assert false;
    exception when raise_exception then assert sqlerrm like '項目%競合%'; end;
    perform apply_field_change('wish_car',fv,null,lv,x);
    fv := fv+1;
    assert (select assumptions=old and version=lv from plans);
  end loop;

  -- 省略を含む候補は項目全体。退避は「決めていない」の裏の値も復元する。
  c := (create_field_candidate('wish_car','draft',null,null,
    (car-'origin') || '{"value":{"budget_yen":123}}')->>'candidate_id')::uuid;
  assert (select assumptions=old from plans);
  perform decide_field_candidate(c,'accept',fv,null,lv);
  assert (select assumptions=jsonb_set(other,'{wantDetails,car,budgetYen}','123') from plans);
  select id into strict c from field_candidates where saved_snapshot and status='not_chosen'
    and candidate#>>'{value,car_payment_code}'='cash';
  perform decide_field_candidate(c,'accept',fv+1,null,lv+1);
  assert (select assumptions=old from plans);
  assert (select state='undecided' from field_states);
  c := (create_field_candidate('wish_car','draft',null,null,
    (car-'origin') || '{"value":{"car_payment_code":"loan_3y"}}')->>'candidate_id')::uuid;
  perform decide_field_candidate(c,'not_chosen',fv+2,null,lv+2);
  assert (select assumptions=old from plans);
  perform decide_field_candidate(c,'accept',fv+2,null,lv+2);
  assert (select assumptions=other || '{"carPaymentCode":"loan_3y"}' from plans);
  fv := fv+3;
  lv := lv+3;
  foreach x in array array['{"state":"unknown"}','{"state":"unset"}']::jsonb[] loop
    perform apply_field_change('wish_car',fv,null,lv,car||jsonb_build_object('value',details||'{"car_payment_code":"loan_5y"}'));
    perform apply_field_change('wish_car',fv+1,null,lv+1,x);
    fv := fv+2;
    lv := lv+2;
    assert (select assumptions=other from plans);
  end loop;
end $$;
rollback;

-- 期限があるのは書類候補だけ。掃除と、車の候補を選ばなかった場合の後始末を区別する。
begin;
insert into auth.users values (:'a');
insert into documents(id,user_id,kind,consent_at) values (:'a',:'a','test',now());
insert into plans(user_id,assumptions) values (:'a','{"carPaymentCode":"loan_7y"}');
set local role authenticated;
set local request.jwt.claim.sub=:'a';
do $$ begin
  begin
    perform create_field_candidate('wish_car','document_actual',null,auth.uid(),
      '{"state":"confirmed","choice_codes":["maintain"],"value":{"car_payment_code":"cash"}}');
    assert false;
  exception when raise_exception then assert sqlerrm like '書類候補%'; end;
  perform create_field_candidate('wish_car','draft',null,null,
    '{"state":"confirmed","choice_codes":["maintain"],"value":{"car_payment_code":"cash"}}');
  perform create_field_candidate('work_style','document_actual',null,auth.uid(),
    '{"state":"confirmed","choice_codes":["employee"]}');
end $$;
reset role;
update field_candidates set created_at=now()-interval '31 days', expires_at=now()-interval '1 day'
  where origin='document_actual' and status='pending';
set local role authenticated;
do $$
declare c uuid;
begin
  assert delete_expired_field_candidates()=1;
  select id into strict c from field_candidates where field_key='wish_car' and status='pending'
    and expires_at is null and candidate#>>'{value,car_payment_code}'='cash';
  assert (select assumptions='{"carPaymentCode":"loan_7y"}' from plans);
  perform decide_field_candidate(c,'not_chosen',1,null,1);
  assert not exists(select from field_states where field_key='wish_car');
  assert (select assumptions='{"carPaymentCode":"loan_7y"}' from plans);
  perform decide_field_candidate(c,'accept',null,null,1);
  assert (select assumptions='{"carPaymentCode":"cash"}' from plans);
  select id into strict c from field_candidates where saved_snapshot and origin='legacy';
  perform decide_field_candidate(c,'accept',1,null,2);
  assert (select assumptions='{"carPaymentCode":"loan_7y"}' from plans);
  assert not exists(select from field_states where field_key='wish_car');
end $$;
rollback;
