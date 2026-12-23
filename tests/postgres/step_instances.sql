begin;
set plpgsql.check_asserts=on;
\set a '00000000-0000-0000-0000-000000000093'
\set b '00000000-0000-0000-0000-000000000094'
insert into auth.users values (:'a'),(:'b');
do $$ begin
  assert not has_table_privilege('anon','step_instances','select');
  assert not has_table_privilege('authenticated','step_instances','insert,update,delete');
  assert not has_function_privilege('authenticated','door20_current(uuid,boolean)','execute');
  assert not has_function_privilege('anon','update_step_instance(text,bigint,uuid,bigint,integer,boolean,uuid,boolean)','execute');
end $$;
set local role authenticated;
set local request.jwt.claim.sub=:'a';
select add_period_goal('2026-12-01',3,'合成の目標',null,null) as goal \gset
select apply_field_change('next_step',null,null,null,
  '{"state":"confirmed","origin":"direct","value":{"month":"2026-12","text":"役割を広げる条件を、上司に1つ聞く"}}',:'goal',true,false);
select id as step from step_instances \gset
select update_step_instance('2026-12',1,id,version,1,true,null,true) from step_instances;
select set_config('test.goal',:'goal',true),set_config('test.step',:'step',true);
set local request.jwt.claim.sub=:'b';
do $$ begin
  assert not exists(select from step_instances);
  begin perform update_step_instance('2026-12',1,current_setting('test.step')::uuid,3,2,true,null,true); assert false;
  exception when raise_exception then assert sqlerrm like '%競合%'; end;
  begin perform finish_reflection('2026-11',null,'','','','','別の一歩',null,null,current_setting('test.goal')::uuid,true,null,null);
    assert false;
  exception when raise_exception then assert sqlerrm like '%競合%'; end;
  assert not exists(select from monthly_reflections);
  assert not exists(select from plans);
  assert not exists(select from step_instances);
end $$;
set local request.jwt.claim.sub=:'a';
do $$
declare s step_instances;
begin
  select * into strict s from step_instances;
  assert s.checked_item_ids='{1}' and s.completed_at is null and cardinality(s.completion_items)=2;
  begin perform update_step_instance(s.month,1,s.id,s.version-1,2,true,null,true); assert false;
  exception when raise_exception then assert sqlerrm like '%競合%'; end;
  begin perform update_step_instance(s.month,1,s.id,s.version,3,true,null,true); assert false;
  exception when invalid_parameter_value then null; end;
  perform apply_field_change('next_step',1,null,1,'{"state":"confirmed","origin":"direct","value":{"month":"2026-12","text":"役割を広げる条件を、上司に1つ聞く"}}');
  select * into strict s from step_instances;
  assert s.checked_item_ids='{1}' and s.source_field_version=2;
  s:=update_step_instance(s.month,2,s.id,s.version,2,true,null,true);
  assert s.completed_at is not null and (select status='active' from period_goals);
  begin perform update_step_instance(s.month,2,s.id,s.version,2,false,null,true); assert false;
  exception when raise_exception then assert sqlerrm like '%競合%'; end;
  perform apply_field_change('next_step',2,null,2,'{"state":"confirmed","origin":"direct","value":{"month":"2026-12","text":"次の合成文"}}');
  assert (select count(*)=2 from step_instances);
  assert (select checked_item_ids='{}' from step_instances where superseded_at is null);
  perform change_period_goal(s.period_goal_id,'delete');
  assert (select period_goal_id is null and completed_at is not null from step_instances where id=s.id);
  begin perform finish_reflection('2026-12','partial','','','','','翌月',1,3); assert false;
  exception when raise_exception then assert sqlerrm like '%競合%'; end;
  assert not exists(select from monthly_reflections);
  assert finish_reflection('2026-12','partial','','','','','翌月',3,3)=4;
  assert (select count(*)=3 from step_instances);
  assert (select text='次の合成文' from step_instances where reflection_id is not null);
  assert (select month='2027-01' and checked_item_ids='{}' from step_instances where superseded_at is null);
  assert (select assumptions->'nextStep'='{"month":"2027-01","text":"翌月"}' from plans);
end $$;
-- Same wording can start a new occurrence only on explicit restart.
do $$
declare s step_instances;
begin
  select * into strict s from step_instances where superseded_at is null;
  s:=update_step_instance(s.month,4,s.id,s.version,1,true,null,false);
  perform apply_field_change('next_step',4,null,4,
    '{"state":"confirmed","origin":"direct","value":{"month":"2027-01","text":"翌月"}}',null,false,true);
  assert (select completed_at is not null and superseded_at is not null from step_instances where id=s.id);
  assert (select checked_item_ids='{}' and completed_at is null from step_instances where source_field_version=5);
  begin perform finish_reflection('2027-01','done','','','','','次',5,5,null,false,s.id,s.version); assert false;
  exception when raise_exception then assert sqlerrm like '%競合%'; end;
  assert not exists(select from monthly_reflections where month='2027-01');
end $$;
reset role;
insert into plans(user_id,assumptions) values (:'b','{"nextStep":{"month":"2026-11","text":"旧形式の一歩"}}');
set local role authenticated;
set local request.jwt.claim.sub=:'b';
select apply_field_change('next_step',null,null,1,'{"state":"confirmed","origin":"direct","value":{"month":"2026-12","text":"新しい一歩"}}');
do $$ begin
  assert (select text='旧形式の一歩' and superseded_at is not null and completed_at is null
    from step_instances where source_field_version=0);
  assert (select text='新しい一歩' from step_instances where superseded_at is null);
end $$;
rollback;
