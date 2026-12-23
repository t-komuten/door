begin;
set plpgsql.check_asserts=on;
\set a '00000000-0000-0000-0000-000000000091'
\set b '00000000-0000-0000-0000-000000000092'
insert into auth.users values (:'a'),(:'b');
do $$
declare t text;
begin
  foreach t in array array['period_goals','weekly_memos','monthly_reflections'] loop
    assert not has_table_privilege('authenticated',t,'insert,update,delete');
    assert not has_table_privilege('anon',t,'select');
  end loop;
  assert not has_function_privilege('anon','finish_reflection(text,text,text,text,text,text,text,bigint,bigint)','execute');
end $$;
set local role authenticated;
set local request.jwt.claim.sub=:'a';
select add_period_goal('2026-12-01',3,'準備','work',1) as goal \gset
select add_weekly_memo('2027-01-01','メモ');
select add_weekly_memo('2027-01-02','もう一つ');
do $$ begin
  assert (select period_end='2027-02-28' and tag='work' from period_goals);
  assert (select count(*)=2 from weekly_memos where week_start='2026-12-28');
  begin perform add_period_goal('2026-12-01',2,'準備',null,null); assert false;
  exception when invalid_parameter_value then null; end;
  begin perform add_period_goal('2026-12-01',6,'準備','other',null); assert false;
  exception when check_violation then null; end;
  assert finish_reflection('2026-12','partial','言葉','','よかったこと','','話を聞く',null,null)=1;
  assert (select assumptions->'nextStep'='{"month":"2027-01","text":"話を聞く"}' from plans);
  assert (select state='confirmed' and origin='direct' from field_states where field_key='next_step');
  begin perform finish_reflection('2026-12',null,'','','','','重複',1,1); assert false;
  exception when unique_violation then null; end;
  begin perform finish_reflection('2027-01',null,'','','','','競合',2,1); assert false;
  exception when raise_exception then assert sqlerrm like '%競合%'; end;
  begin perform finish_reflection('2027-01',null,'','','','',repeat('字',501),1,1); assert false;
  exception when raise_exception then null; end;
  assert (select count(*)=1 from monthly_reflections);
  assert (select step_note='言葉' and next_step_approved from monthly_reflections);
  assert finish_reflection('2027-01',null,'','','','',null,null,null) is null;
  assert (select not next_step_approved from monthly_reflections where month='2027-01');
  assert (select version=1 and assumptions#>>'{nextStep,text}'='話を聞く' from plans);
  assert finish_reflection('2027-02','done','','','','','相談する',1,1)=2;
  assert (select assumptions->'nextStep'='{"month":"2027-03","text":"相談する"}' from plans);
end $$;
set local request.jwt.claim.sub=:'b';
select set_config('test.goal',:'goal',true);
do $$ begin
  assert not exists(select from period_goals);
  assert not exists(select from weekly_memos);
  assert not exists(select from monthly_reflections);
  begin perform change_period_goal(current_setting('test.goal')::uuid,'delete'); assert false;
  exception when no_data_found then null; end;
  assert finish_reflection('2026-12',null,'','','','',null,null,null) is null;
  assert not exists(select from plans);
end $$;
set local request.jwt.claim.sub=:'a';
select change_period_goal(:'goal','done');
do $$ begin assert (select status='done' from period_goals); end $$;
select change_period_goal(:'goal','delete');
do $$ begin assert not exists(select from period_goals); end $$;
rollback;
