begin;
set plpgsql.check_asserts=on;
\set a '00000000-0000-0000-0000-000000000091'
\set b '00000000-0000-0000-0000-000000000092'
insert into auth.users values (:'a'),(:'b');

do $$
declare fn regprocedure := 'public.edit_period_goal(uuid,text,integer,text)';
begin
  assert has_function_privilege('authenticated',fn,'execute');
  assert not has_function_privilege('anon',fn,'execute');
  assert not has_function_privilege('service_role',fn,'execute');
  assert not has_table_privilege('authenticated','period_goals','update');
end $$;

set local role authenticated;
do $$ begin
  perform edit_period_goal(gen_random_uuid(),'未認証',3,null);
  assert false, 'missing identity accepted';
exception when insufficient_privilege then null;
end $$;
set local request.jwt.claim.sub=:'a';
select add_period_goal('2031-12-01',3,'最初の目標','work',3) as goal \gset
select record_home_action('goal',:'goal','seen');
reset role;
insert into step_instances(user_id,month,text,period_goal_id,source_field_version,completion_items)
  values(:'a','2032-01','紐づく一歩',:'goal',1,'{条件}');
select set_config('test.goal',:'goal',true);
set local role authenticated;
set local request.jwt.claim.sub=:'b';
do $$
declare g uuid := current_setting('test.goal')::uuid;
begin
  assert not exists(select from period_goals where id=g);
  begin
    update period_goals set text='直接更新' where id=g;
    assert false, 'direct UPDATE by other user did not raise 42501';
  exception when sqlstate '42501' then null; end;
  begin
    perform edit_period_goal(g,'別の利用者',6,null);
    assert false, 'foreign goal updated';
  exception when no_data_found then null; end;
end $$;

set local request.jwt.claim.sub=:'a';
do $$
declare g uuid := current_setting('test.goal')::uuid; n integer;
begin
  assert (select text='最初の目標' and tag='work' and period_end='2032-02-29' from period_goals where id=g);
  begin
    update period_goals set text='直接更新' where id=g;
    assert false, 'direct UPDATE by owner did not raise 42501';
  exception when sqlstate '42501' then null; end;
  perform edit_period_goal(g,'修正した目標',6,'self');
  assert (select text='修正した目標' and tag='self' and period_start='2031-12-01'
    and period_end='2032-05-31' and milestone_year=3 and status='active' from period_goals where id=g);
  perform edit_period_goal(g,'タグなし',12,null);
  assert (select tag is null and period_end='2032-11-30' from period_goals where id=g);
  perform edit_period_goal(g,'最終案',3,'work');
  foreach n in array array[null,0,4,13] loop
    begin
      perform edit_period_goal(g,'不正な期間',n,null);
      assert false, 'invalid period accepted';
    exception when invalid_parameter_value then null; end;
  end loop;
  begin
    perform edit_period_goal(g,'不正なタグ',6,'other');
    assert false, 'invalid tag accepted';
  exception when check_violation then null; end;
  begin
    perform edit_period_goal(g,'  ',6,null);
    assert false, 'empty text accepted';
  exception when check_violation then null; end;
  assert (select count(*)=1 from period_goals);
  assert (select text='最終案' and period_end='2032-02-29' and tag='work' from period_goals where id=g);
  assert (select period_goal_id=g and version=1 from step_instances);
  assert (select revision=g::text and answer='seen' from home_answers where subject='goal');
  perform change_period_goal(g,'done');
  begin
    perform edit_period_goal(g,'完了後の遅延保存',3,null);
    assert false, 'completed goal updated';
  exception when no_data_found then null; end;
end $$;

-- Delete an active goal, then replay a valid edit against its original ID.
select add_period_goal('2032-01-01',3,'削除する目標',null,null) as deleted_goal \gset
select set_config('test.deleted_goal',:'deleted_goal',true);
do $$
declare g uuid := current_setting('test.deleted_goal')::uuid;
begin
  assert exists(select from period_goals where id=g and status='active');
  perform change_period_goal(g,'delete');
  assert not exists(select from period_goals where id=g);
  begin
    perform edit_period_goal(g,'削除後の遅延保存',6,'self');
    assert false, 'edit of deleted goal did not raise P0002';
  exception when sqlstate 'P0002' then null; end;
end $$;

-- Check physical absence independently of the caller's RLS visibility.
reset role;
do $$ begin
  assert not exists(select from period_goals where id=current_setting('test.deleted_goal')::uuid),
    'deleted goal restored by edit';
end $$;
rollback;
