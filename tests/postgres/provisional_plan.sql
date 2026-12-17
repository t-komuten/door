\set a '00000000-0000-0000-0000-000000000001'
begin;
set plpgsql.check_asserts=on;
insert into auth.users values (:'a');
insert into plans(user_id,assumptions) values (:'a','{"future":null}');
do $$
begin
  assert not exists(select from pg_proc cross join unnest(array['authenticated','anon','service_role']) r
    where pronamespace='public'::regnamespace and proname in ('door7_codes','door7_check_plan','door8_change','door8_value')
    and has_function_privilege(r,oid,'execute'));
end $$;
set local role authenticated;
set local request.jwt.claim.sub=:'a';
do $$
declare
  base jsonb := '{"state":"confirmed","origin":"direct"}';
  route jsonb := base || '{"choice_codes":["internal"]}';
  first_year jsonb := '{"first_year_code":"confirmed","first_year_words":"条件を確かめる"}';
  step jsonb := '{"month":"2026-04","text":"書き出す"}';
  down jsonb := '{"state":"confirmed","origin":"range","choice_codes":["declining"]}';
  bad jsonb;
  k text;
  v jsonb;
  before_plan jsonb;
  before_codes text[];
  lv bigint := 1;
  c uuid;
begin
  -- 直接保存はrangeであっても、decliningと数値（0を含む）は排他。
  begin
    perform apply_field_change('income_growth',null,null,lv,down || '{"value":{"yen_per_year":0}}');
    assert false;
  exception when raise_exception then assert sqlerrm='状態または否定の選択と値が一致しません'; end;
  -- 候補はrangeを出どころにできない。数値を付けなくてもdeclining自体が拒否される。
  begin
    perform create_field_candidate('income_growth','draft',null,null,down-'origin');
    assert false;
  exception when raise_exception then assert sqlerrm='状態または否定の選択と値が一致しません'; end;
  begin
    perform create_field_candidate('income_growth','range',null,null,down-'origin');
    assert false;
  exception when raise_exception then assert sqlerrm='候補の項目・形式または出どころが不正です'; end;
  for k,bad in select * from (values
    ('next_step',base || '{"value":{"reason":"理由"}}'),
    ('next_step',base || jsonb_build_object('value',step||jsonb_build_object('reason',repeat('文',501)))),
    ('route',route || '{"value":{"first_year_code":"confirmed"}}'),
    ('route',route || '{"value":{"first_year_words":"確認"}}'),
    ('route',route || '{"value":{"first_year_code":"undecided","first_year_words":"確認"}}'),
    ('route',route || jsonb_build_object('value',first_year||jsonb_build_object('first_year_words',repeat('文',501)))),
    ('income_growth',down || '{"value":{"yen_per_year":0}}'),
    ('income_growth',down || '{"origin":"direct"}'),
    ('income_growth',base)
  ) as cases(key,change) loop
    begin
      perform apply_field_change(k,null,null,lv,bad);
      assert false;
    exception when raise_exception then assert sqlerrm not like '%競合%'; end;
    begin
      perform create_field_candidate(k,'draft',null,null,bad-'origin');
      assert false;
    exception when raise_exception then assert sqlerrm not like '%競合%'; end;
  end loop;
  perform apply_field_change('next_step',null,null,lv,base||jsonb_build_object('value',step||'{"reason":"条件が分かる"}'));
  perform apply_field_change('route',null,null,lv+1,route||jsonb_build_object('value',first_year||'{"uplift_yen":300}'));
  perform apply_field_change('income_growth',null,null,lv+2,down);
  lv := lv+3;
  select assumptions into strict before_plan from plans;
  assert before_plan#>>'{nextStep,reason}'='条件が分かる';
  assert before_plan->'routePlan'='{"upliftYen":300,"firstYearCode":"confirmed","firstYearWords":"条件を確かめる"}';
  assert not before_plan ? 'incomeGrowthYenPerYear';
  for k,v in select * from (values
    ('next_step','{"state":"confirmed","value":{"month":"2026-05","text":"次"}}'::jsonb),
    ('route','{"state":"confirmed","choice_codes":["transfer"]}'::jsonb),
    ('income_growth','{"state":"confirmed","value":{"yen_per_year":-10000}}'::jsonb)
  ) as cases(key,change) loop
    select choice_codes into strict before_codes from field_states where field_key=k;
    c := (create_field_candidate(k,'draft',null,null,v)->>'candidate_id')::uuid;
    perform decide_field_candidate(c,'accept',1,null,lv);
    assert (select case k when 'route' then not assumptions ? 'routePlan'
      when 'next_step' then not (assumptions->'nextStep' ? 'reason')
      else assumptions->>'incomeGrowthYenPerYear'='-10000' end from plans);
    select id into strict c from field_candidates where field_key=k and saved_snapshot and status='not_chosen';
    perform decide_field_candidate(c,'accept',2,null,lv+1);
    assert (select assumptions=before_plan from plans);
    assert (select choice_codes=before_codes and state='confirmed' from field_states where field_key=k);
    lv := lv+2;
  end loop;
  perform apply_field_change('next_step',3,null,lv,base||jsonb_build_object('value',step));
  assert (select assumptions->'nextStep'=step from plans);
  perform apply_field_change('route',3,null,lv+1,route||jsonb_build_object('value',first_year||'{"uplift_yen":400}'));
  assert (select assumptions#>>'{routePlan,firstYearWords}'='条件を確かめる' from plans);
  perform apply_field_change('route',4,null,lv+2,base||'{"choice_codes":["transfer"]}'||jsonb_build_object('value',first_year));
  assert (select not assumptions ? 'routePlan' from plans);
  perform apply_field_change('route',5,null,lv+3,base||'{"choice_codes":["transfer"],"value":{"first_year_code":"undecided"}}');
  assert (select assumptions->'routePlan'='{"firstYearCode":"undecided"}' from plans);
  perform apply_field_change('income_growth',3,null,lv+4,base||'{"value":{"yen_per_year":0}}');
  assert (select choice_codes='{}' from field_states where field_key='income_growth');
  perform apply_field_change('income_growth',4,null,lv+5,down);
  assert (select not assumptions ? 'incomeGrowthYenPerYear' and assumptions ? 'future' from plans);
  assert (select choice_codes='{declining}' and origin='range' from field_states where field_key='income_growth');
  perform apply_field_change('route',6,null,lv+6,base||'{"choice_codes":["transfer"]}'||
    jsonb_build_object('value',first_year||jsonb_build_object('first_year_words',repeat('文',500))));
  perform apply_field_change('next_step',4,null,lv+7,base||
    jsonb_build_object('value',step||jsonb_build_object('reason',repeat('文',500))));
  assert (select length(assumptions#>>'{routePlan,firstYearWords}')=500 and
    length(assumptions#>>'{nextStep,reason}')=500 from plans);
end $$;
rollback;
