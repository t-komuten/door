\set a '00000000-0000-0000-0000-000000000021'
\set b '00000000-0000-0000-0000-000000000022'
begin;
set plpgsql.check_asserts=on;
insert into auth.users values (:'a'),(:'b');
insert into documents(id,user_id,kind,consent_at) values (:'a',:'a','withholding',now()),(:'b',:'b','resume',now());
insert into profiles(user_id,current_income_yen,current_job_title) values (:'a',123,'営業');
set local role authenticated;
set local request.jwt.claim.sub=:'a';
do $$
declare
  a uuid:=auth.uid();
  c uuid; d uuid;
  v jsonb:='{"state":"confirmed","value":{"yen":456}}';
  g jsonb:='{"state":"confirmed","value":{"from_year":2020,"from_yen":101,"to_year":2022,"to_yen":106}}';
  t jsonb:='{"state":"confirmed","value":{"title":"開発"}}';
  k text;
begin
  assert claim_document_prompt('gate') and claim_document_prompt('invite');
  assert not claim_document_prompt('gate') and not claim_document_prompt('invite');
  foreach k in array array['document_invite','work_style','current_assets'] loop
    begin perform create_field_candidate(k,'document_actual',null,a,v); assert false;
    exception when raise_exception then null; end;
  end loop;
  begin perform create_field_candidate('current_job_title','document_actual',null,a,
    jsonb_set(t,'{value,title}','"a@example.com"')); assert false;
  exception when raise_exception then assert sqlerrm like '%候補の形式%'; end;
  begin perform create_field_candidate('income_growth','document_actual',null,a,
    jsonb_set(g,'{value,to_yen}','99')); assert false;
  exception when raise_exception then null; end;
  begin perform create_field_candidate('current_income','document_actual',null,'00000000-0000-0000-0000-000000000022',v); assert false;
  exception when raise_exception then null; end;
  c:=(create_field_candidate('current_income','document_actual','high',a,v)->>'candidate_id')::uuid;
  d:=(create_field_candidate('income_growth','document_actual','low',a,g)->>'candidate_id')::uuid;
  -- 6C 契約変更（弱体化ではない）。0008の unconfirmed 生成に代わり、DB状態行を一切作らない。
  assert not exists(select from field_states);
  assert not exists(select from plans);
  assert (select version=1 and current_income_yen=123 from profiles);
  assert (select candidate=g and expires_at=created_at+interval '30 days' from field_candidates where id=d);
  perform decide_field_candidate(c,'not_chosen',null,1,null);
  assert (select expires_at=created_at+interval '30 days' from field_candidates where id=c);
  perform decide_field_candidate(d,'accept',null,1,null);
  assert (select assumptions->>'incomeGrowthYenPerYear'='3' from plans);
  perform decide_field_candidate(c,'accept',null,1,1);
  assert (select current_income_yen=456 from profiles);
  select id into strict d from field_candidates where field_key='current_income' and saved_snapshot and expires_at is null;
  perform decide_field_candidate(d,'accept',1,2,1);
  assert (select current_income_yen=123 from profiles);
  assert not exists(select from field_states where field_key='current_income');
  select id into strict d from field_candidates where field_key='current_income' and status='not_chosen' and saved_snapshot;
  perform decide_field_candidate(d,'accept',null,3,1);
  assert (select current_income_yen=456 from profiles);
  assert (select state='confirmed' and origin='document_actual' and confidence='high' from field_states where field_key='current_income');
  c:=(create_field_candidate('current_job_title','document_actual',null,a,t)->>'candidate_id')::uuid;
  perform decide_field_candidate(c,'accept',null,4,1);
  assert (select current_job_title='開発' and version=5 from profiles);
  select id into strict d from field_candidates where field_key='current_job_title' and saved_snapshot;
  perform decide_field_candidate(d,'accept',1,5,1);
  assert (select current_job_title='営業' from profiles);
end $$;
reset role;
-- 同じ入力を用意し、片方は本人RPC、残りは全利用者のpurgeで処理。
do $$
declare
  u uuid;
  k text;
  r text;
begin
  foreach r in array array['anon','authenticated','service_role'] loop
    assert not has_function_privilege(r,'public.purge_expired_document_candidates()','execute');
    assert not has_function_privilege(r,'public.door13_cleanup(uuid,text,jsonb)','execute');
    assert not has_function_privilege(r,'public.door15_import_one(uuid,jsonb)','execute');
  end loop;
  foreach u in array array['00000000-0000-0000-0000-000000000031','00000000-0000-0000-0000-000000000032',
    '00000000-0000-0000-0000-000000000033']::uuid[] loop
    insert into auth.users values(u);
    insert into profiles(user_id,current_income_yen) values(u,123);
    foreach k in array array['current_income','income_growth','work_style'] loop
      insert into field_states(user_id,field_key,state) values(u,k,'unconfirmed');
      insert into field_candidates(user_id,field_key,candidate,origin,status,created_at,expires_at)
        values(u,k,'{}','document_actual','pending',now()-interval '1 day',now());
    end loop;
    insert into field_candidates(user_id,field_key,candidate,origin,status,expires_at)
      values(u,'work_style','{}','document_estimate','pending',now()+interval '1 day'),
        (u,'region','{}','draft','pending',now()-interval '1 day');
    insert into field_candidates(user_id,field_key,candidate,origin,status,decided_at,expires_at)
      values(u,'current_income','{}','document_actual','not_chosen',now(),now()-interval '1 day'),
        (u,'current_income','{}','document_actual','accepted',now(),null);
  end loop;
end $$;
set local role authenticated;
set local request.jwt.claim.sub='00000000-0000-0000-0000-000000000031';
do $$ begin
  assert delete_expired_field_candidates()=3;
  begin perform decide_field_candidate((select id from field_candidates where status='not_chosen'),'accept',null,1,null);
    assert false; exception when raise_exception then assert sqlerrm like '%期限%'; end;
end $$;
reset role;
do $$ declare u uuid; begin
  assert purge_expired_document_candidates()=6;
  assert purge_expired_document_candidates()=0;
  for u in select id from auth.users where id::text like '%003_' loop
    assert (select count(*)=4 from field_candidates where user_id=u);
    assert not exists(select from field_states where user_id=u and field_key='current_income');
    assert (select count(*)=1 from field_states where user_id=u and field_key='income_growth' and state='unset' and version=2);
    assert (select count(*)=1 from field_states where user_id=u and field_key='work_style' and state='unconfirmed' and version=1);
  end loop;
end $$;
set local role authenticated;
set local request.jwt.claim.sub='00000000-0000-0000-0000-000000000032';
do $$ begin assert delete_expired_field_candidates()=0; end $$;
set local request.jwt.claim.sub=:'b';
do $$
declare
  p jsonb:='{"kind":"withholding","decisions":[],"salaries":[
    {"year":2021,"gross_yen":111,"source":"ai_withholding","existing_expected":false},
    {"year":2022,"gross_yen":222,"source":"ai_withholding","existing_expected":false}]}';
  c uuid;
begin
  c:=(create_field_candidate('current_income','document_actual','high',auth.uid(),
    '{"state":"confirmed","value":{"yen":222}}')->>'candidate_id')::uuid;
  p:=jsonb_set(p,'{decisions}',jsonb_build_array(jsonb_build_object('id',c,'decision','accept')));
  begin perform import_ai_draft(auth.uid(),jsonb_set(p,'{salaries,1,gross_yen}','-1')); assert false;
    exception when invalid_parameter_value then null; end;
  begin perform import_ai_draft(auth.uid(),jsonb_set(p,'{salaries,1,year}','2021')); assert false;
    exception when raise_exception then assert sqlerrm like '%同じ年%'; end;
  assert not exists(select from salary_history);
  assert not exists(select from profiles);
  assert (select status='pending' from field_candidates where id=c);
  perform import_ai_draft(auth.uid(),p);
  assert (select count(*)=2 and sum(gross_yen)=333 from salary_history);
  assert (select current_income_yen=222 from profiles);
end $$;
-- 6B の完了した同意記録から登録。抽出、選択、確定を異なる操作として検査する。
reset role;
do $$
declare a uuid:='00000000-0000-0000-0000-000000000021'; r jsonb;
begin
  r:=reserve_ai_usage_v2(a,'extract',a,'withholding');
  assert finalize_ai_usage((r->>'id')::uuid,'completed');
end $$;
set local role authenticated;
set local request.jwt.claim.sub=:'a';
do $$
declare
  before jsonb;
  p jsonb;
  ids uuid[];
  items jsonb:='[
   {"key":"current_income","value":{"yen":555},"year":2023,"confidence":"high","origin":"document_actual"},
   {"key":"current_income","value":{"yen":555},"year":2023,"confidence":"low","origin":"document_actual"}]';
begin
  perform apply_field_change('current_income',1,6,1,'{"state":"unset"}');
  select jsonb_agg(to_jsonb(s) order by field_key) into before from field_states s;
  select array_agg(id) into ids from register_document_candidates(auth.uid(),items);
  assert cardinality(ids)=2 and ids[1]<>ids[2];
  assert (select count(*)=2 from field_candidates where id=any(ids) and document_year=2023);
  assert before=(select jsonb_agg(to_jsonb(s) order by field_key) from field_states s);
  begin perform register_document_candidates(auth.uid(),items); assert false;
  exception when raise_exception then assert sqlerrm like '%登録済み%'; end;
  p:=jsonb_build_object('kind','withholding','profile_version',7,'plan_version',1,
    'decisions',jsonb_build_array(jsonb_build_object('id',ids[1],'decision','accept','version',2,'edit','{"yen":678}'::jsonb),
      jsonb_build_object('id',ids[2],'decision','not_chosen','version',2)));
  begin perform import_ai_draft(auth.uid(),p||'{"profile_version":6}'); assert false;
  exception when raise_exception then assert sqlerrm like '%競合%'; end;
  perform import_ai_draft(auth.uid(),p);
  assert (select current_income_yen=678 and version=8 from profiles);
  assert (select count(*)=2 from field_candidates where id=any(ids) and status='not_chosen' and expires_at is not null);
  assert (select count(*)=1 from field_states where field_key='current_income' and version=3 and state='confirmed');
  -- 承認直後の同じ項目を、読み直した版で再編集。
  perform apply_field_change('current_income',3,8,1,'{"state":"confirmed","origin":"direct","value":{"yen":789}}');
  assert (select current_income_yen=789 from profiles);
end $$;
set local request.jwt.claim.sub=:'b';
do $$
declare p jsonb:='{"kind":"resume","decisions":[],"profile_version":1,
    "careers":[{"title":"開発","allow_duplicate":false}],"skills":[{"category_code":"sales","overwrite":false}]}';
  s jsonb;
begin
  perform import_ai_draft(auth.uid(),p);
  begin perform import_ai_draft(auth.uid(),jsonb_set(p,'{skills,0,overwrite}','true')); assert false;
  exception when raise_exception then assert sqlerrm like '%追加%'; end;
  begin perform import_ai_draft(auth.uid(),jsonb_set(p,'{careers,0,title}','"a@example.com"')); assert false;
  exception when invalid_parameter_value then null; end;
  assert (select count(*)=1 from careers);
  assert (select count(*)=1 from user_skills);
  select jsonb_build_object('kind','withholding','profile_version',1,'decisions','[]'::jsonb,
    'salaries',jsonb_build_array(jsonb_build_object('year',2022,'gross_yen',777,'source','ai_withholding',
      'existing_expected',true,'expected_existing_source','ai_withholding','overwrite_confirmed',false,
      'before',to_jsonb(h)-array['id','user_id']))) into s from salary_history h where year=2022;
  begin perform import_ai_draft(auth.uid(),s); assert false;
  exception when invalid_parameter_value then assert sqlerrm like '%置き換え%'; end;
  assert (select gross_yen=222 from salary_history where year=2022);
  perform import_ai_draft(auth.uid(),jsonb_set(s,'{salaries,0,overwrite_confirmed}','true'));
  assert (select gross_yen=777 from salary_history where year=2022);
end $$;
rollback;
\echo 'document confirmation and purge passed'
