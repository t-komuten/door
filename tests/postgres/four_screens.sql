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
-- Legacy whole-plan writes cannot grant approval, even when creating the plan.
set local request.jwt.claim.sub=:'b';
do $$
declare
  bogus jsonb := '{"approvedMilestones":{"internal":{"1":"別の文になっている"}}}';
  next_version bigint;
begin
  begin
    perform save_own_plan(auth.uid(),null,10,null,null,null,bogus);
    assert false, 'M1: legacy insert accepted a new approval';
  exception when insufficient_privilege then null; end;
  select plan_version into strict next_version from save_own_plan(auth.uid(),null,10,null,null,null,'{}');
  assert next_version=1;
  begin
    perform save_own_plan(auth.uid(),1,10,null,null,null,bogus);
    assert false, 'M1: legacy update accepted a new approval';
  exception when insufficient_privilege then null; end;
  assert (select version=1 and assumptions='{}' from plans);
end $$;

reset role;
update plans set assumptions=null where user_id=:'b';
insert into field_states(user_id,field_key,state,origin,choice_codes,approved_at)
  values(:'b','route','confirmed','direct','{internal}',now());
set local role authenticated;
do $$
declare
  expected jsonb := '{"internal":{"1":"連携が円滑に進行している"}}';
  bad jsonb;
  rejected text;
  v bigint;
begin
  assert (select assumptions is null from plans);
  begin
    perform approve_milestone('transfer',1,'連携が進行している',1);
    assert false, 'M2: unselected route';
  exception when raise_exception then assert sqlerrm like '%競合%'; end;
  assert (select version=1 and assumptions is null from plans), 'M2: failed approval advanced version';
  assert approve_milestone('internal',1,'連携が円滑に進行している',1)=2;
  assert (select version=2 and assumptions->'approvedMilestones'=expected from plans), 'M2: missing approved text';

  foreach bad in array array['null'::jsonb,'{}'::jsonb,'{"internal":{"1":"変わっている"}}'::jsonb] loop
    begin
      perform save_own_plan(auth.uid(),2,10,null,null,null,jsonb_build_object('approvedMilestones',bad));
      assert false, 'M1: legacy deletion or replacement';
    exception when insufficient_privilege then null; end;
  end loop;
  select plan_version into strict v from save_own_plan(auth.uid(),2,10,null,null,null,'{"scene":"合成"}');
  assert v=3 and (select assumptions->'approvedMilestones'=expected and assumptions->>'scene'='合成' from plans),
    'M1: omitted key must survive the old format';
  select plan_version into strict v from save_own_plan(auth.uid(),3,10,null,null,null,
    jsonb_build_object('approvedMilestones',expected));
  assert v=4;
  assert not exists(select from save_own_plan(auth.uid(),3,10,null,null,null,'{}'));
  assert approve_milestone('internal',3,'経験が伝わっている',4)=5;
  assert (select assumptions#>>'{approvedMilestones,internal,3}'='経験が伝わっている'
    and assumptions#>>'{approvedMilestones,internal,1}'='連携が円滑に進行している' from plans);

  foreach rejected in array array['5まんえん','４万円','四万円','ごまんえん','50ドル','五どる','５ マ ン エ ン','五十ユーロ','USD50','ごせんえん','五十ぽんど','伍円','50 dollars',
    '50カナダドル','50人民元','５０ニュージーランド・ドル','五十英国ポンド',
    '50スイスフラン','50 Canadian dollars','50中国人民元','ごじゅうカナダドル','50カナダのドル',
    '50 British pounds','50（カナダ）ドル',
    -- Kana-only quantities must fail even without a digit or kanji to reject.
    'ごじゅう (British) pounds','ごじゅう（カナダ）ドル',
    '５ 回','三件','さんかい',
    '年収を増やして','ねんしゅうをあげて','きゅうりょうをふやして','増額を提案して','収入をアップして'] loop
    begin
      perform approve_milestone('internal',5,rejected||'と伝えている',5);
      assert false, 'M3/R1: accepted '||rejected;
    exception when invalid_parameter_value then null; end;
  end loop;
  assert (select version=5 and assumptions#>'{approvedMilestones,internal,5}' is null from plans);

  -- Try to replace a real, already-approved milestone at its current version.
  foreach rejected in array array['生活費を増やしましょう。','生活費を増やすよう提案している',
                                  'せいかつひをふやすよう提案している'] loop
    begin
      perform approve_milestone('internal',3,rejected,5);
      assert false, 'R1: accepted living cost increase: '||rejected;
    exception when invalid_parameter_value then null; end;
    assert (select version=5 and assumptions#>>'{approvedMilestones,internal,3}'='経験が伝わっている' from plans),
      'R1: approval changed text or version';
  end loop;

  -- Approval still needs a sentence describing a state.
  assert approve_milestone('internal',5,'生活費の記録が円滑に続いている',5)=6;
  assert approve_milestone('internal',10,'「円滑に進みました」と伝えている',6)=7;
  assert (select version=7 and assumptions#>>'{approvedMilestones,internal,5}'='生活費の記録が円滑に続いている'
    and assumptions#>>'{approvedMilestones,internal,10}'='「円滑に進みました」と伝えている' from plans);
end $$;

-- A valid timestamp is insufficient once another input has started.
do $$
declare
  a uuid:=gen_random_uuid();
  b uuid:=gen_random_uuid();
  va timestamptz;
  vb timestamptz;
begin
  va:=save_weekly_draft(a,current_date,'最初',null);
  va:=save_weekly_draft(a,current_date,'継続',va);
  vb:=save_weekly_draft(b,current_date,'次',null);
  begin
    perform save_weekly_draft(a,current_date,'遅延',va);
    assert false, 'R2: old session with current timestamp';
  exception when raise_exception then assert sqlerrm like '%競合%'; end;
  begin
    perform save_weekly_draft(a,current_date,'再作成',null);
    assert false, 'R2: reused ended session';
  exception when raise_exception then assert sqlerrm like '%競合%'; end;
  assert save_weekly_draft(b,current_date,'次の続き',vb)>vb;
  assert (select count(*)=2 and bool_and(text in ('継続','次の続き')) from weekly_memos);
  perform add_weekly_memo(current_date,'旧入力欄からの新規メモ');
  begin
    perform save_weekly_draft(b,current_date,'遅延',(select updated_at from weekly_memos where text='次の続き'));
    assert false, 'R2: a legacy insert also closes its predecessor';
  exception when raise_exception then assert sqlerrm like '%競合%'; end;
end $$;

-- Simulate an otherwise valid session in the previous week, with a known
-- latest timestamp and no successor in that week.
reset role;
insert into weekly_memos(id,user_id,week_start,text,created_at)
values(md5(:'b'||:'a')::uuid,:'b',date_trunc('week',current_date::timestamp)::date-7,'先週',now()-interval '7 days');
set local role authenticated;
do $$
declare old weekly_memos;
begin
  select * into strict old from weekly_memos where text='先週';
  begin
    perform save_weekly_draft('00000000-0000-0000-0000-000000000089',old.week_start+6,'遅延',old.updated_at);
    assert false, 'R2: past week';
  exception when invalid_parameter_value then null;
    when raise_exception then assert sqlerrm like '%競合%'; end;
  assert (select text='先週' and updated_at=old.updated_at from weekly_memos where id=old.id);
  assert not has_table_privilege('authenticated','weekly_memo_heads','select,insert,update,delete');
  assert not has_function_privilege('authenticated',
    'door22_save_plan_body(uuid,bigint,int,bigint,bigint,bigint,jsonb)','execute');
  assert not has_table_privilege('authenticated','plans','insert,update,delete');
end $$;
rollback;
