begin;
set plpgsql.check_asserts=on;
\set a '00000000-0000-0000-0000-000000000089'
\set b '00000000-0000-0000-0000-000000000090'
insert into auth.users values (:'a'),(:'b');
insert into plans(user_id,assumptions) values (:'a','{"story":{"origin":"合成"}}');
insert into field_states(user_id,field_key,state,origin,choice_codes,approved_at)
  values(:'a','route','confirmed','direct','{internal}',now());
do $$ declare t text;
begin
  foreach t in array array['monthly_insights','home_answers','shelf_cleared','reflection_next_steps'] loop
    assert not has_table_privilege('anon',t,'select');
    assert not has_table_privilege('authenticated',t,'insert,update,delete');
    assert (select relrowsecurity from pg_class where oid=t::regclass);
  end loop;
end $$;
set local role authenticated;
set local request.jwt.claim.sub=:'a';
select record_insight('合成の気づき');
select record_home_action('target_assets','1','later');
select record_home_action('target_assets','1','clear');
do $$
declare k uuid := gen_random_uuid(); v timestamptz; v2 timestamptz;
begin
  assert (select count(*)=1 from monthly_insights);
  assert (select answer='later' and created_at=now() from home_answers);
  assert (select count(*)=1 from shelf_cleared);
  v:=save_weekly_draft(k,current_date,'下書き',null);
  v2:=save_weekly_draft(k,current_date,'編集済み',v);
  assert v2>v;
  perform set_config('test.memo',k::text,true),set_config('test.updated',v2::text,true);
  begin perform save_weekly_draft(k,current_date,'古い版',v); assert false;
  exception when raise_exception then assert sqlerrm like '%競合%'; end;
  begin perform save_weekly_draft(gen_random_uuid(),current_date,'別の入力',v2); assert false;
  exception when raise_exception then assert sqlerrm like '%競合%'; end;
  assert (select count(*)=1 and min(text)='編集済み' from weekly_memos);
  assert approve_milestone('internal',3,'役割を広げている',1)=2;
  begin perform approve_milestone('internal',3,'古くなっている',1); assert false;
  exception when raise_exception then assert sqlerrm like '%競合%'; end;
  begin perform approve_milestone('combo',3,'役割を広げている',2); assert false;
  exception when raise_exception then assert sqlerrm like '%競合%'; end;
  assert (select assumptions#>>'{approvedMilestones,internal,3}'='役割を広げている'
    and assumptions#>>'{story,origin}'='合成' from plans);
  assert finish_reflection('2030-12',null,'','','','','決めた一歩',null,2)=3;
  perform apply_field_change('next_step',1,null,3,
    '{"state":"confirmed","origin":"direct","value":{"month":"2031-01","text":"差し替え"}}');
  assert (select s.text='決めた一歩' and s.month='2031-01' and s.superseded_at is not null
    from reflection_next_steps n join step_instances s on s.id=n.step_id);
  begin perform finish_reflection('2031-01','partial','','','','','失敗',99,4); assert false;
  exception when raise_exception then assert sqlerrm like '%競合%'; end;
  assert (select count(*)=1 from monthly_reflections);
  assert (select count(*)=1 from reflection_next_steps);
end $$;
set local request.jwt.claim.sub=:'b';
do $$ begin
  assert not exists(select from monthly_insights);
  assert not exists(select from home_answers);
  assert not exists(select from shelf_cleared);
  assert not exists(select from reflection_next_steps);
  begin perform save_weekly_draft(current_setting('test.memo')::uuid,current_date,'別人',current_setting('test.updated')::timestamptz); assert false;
  exception when raise_exception then assert sqlerrm like '%競合%'; end;
  begin perform approve_milestone('internal',1,'別の目標になっている',4); assert false;
  exception when raise_exception then assert sqlerrm like '%競合%'; end;
end $$;
rollback;
