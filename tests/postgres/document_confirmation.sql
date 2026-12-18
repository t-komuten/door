\set a '00000000-0000-0000-0000-000000000021'
\set b '00000000-0000-0000-0000-000000000022'
begin;
set plpgsql.check_asserts=on;
insert into auth.users values (:'a'),(:'b');
insert into documents(id,user_id,kind,consent_at) values (:'a',:'a','withholding',now()),(:'b',:'b','resume',now());
insert into documents(id,user_id,kind,consent_at) values
  ('00000000-0000-0000-0000-000000000023',:'a','resume',now()),
  ('00000000-0000-0000-0000-000000000024',:'b','withholding',now());
insert into profiles(user_id,current_income_yen,current_job_title) values (:'a',123,'営業');
set local role authenticated;
set local request.jwt.claim.sub=:'a';
do $$
declare
  a uuid:=auth.uid();
  resume_id uuid:='00000000-0000-0000-0000-000000000023';
  c uuid; d uuid;
  v jsonb:='{"state":"confirmed","value":{"yen":456}}';
  g jsonb:='{"state":"confirmed","value":{"from_year":2020,"from_yen":101,"to_year":2022,"to_yen":106}}';
  t jsonb:='{"state":"confirmed","value":{"title":"開発"}}';
  k text;
begin
  assert document_prompt_available('gate') and document_prompt_available('invite');
  assert document_prompt_available('gate') and document_prompt_available('invite');
  assert not document_prompt_available('other');
  assert claim_document_prompt('gate') and claim_document_prompt('invite');
  assert not document_prompt_available('gate') and not document_prompt_available('invite');
  assert not claim_document_prompt('gate') and not claim_document_prompt('invite');
  foreach k in array array['document_invite','work_style','current_assets'] loop
    begin perform create_field_candidate(k,'document_actual',null,a,v); assert false;
    exception when raise_exception then null; end;
  end loop;
  begin perform create_field_candidate('current_job_title','document_actual',null,resume_id,
    jsonb_set(t,'{value,title}','"a@example.com"')); assert false;
  exception when raise_exception then assert sqlerrm like '%候補の形式%'; end;
  begin perform create_field_candidate('income_growth','document_actual',null,a,
    jsonb_set(g,'{value,to_yen}','99')); assert false;
  exception when raise_exception then null; end;
  -- 再レビュー裁定（bundle6c-rereview-adjudication.md）第5節 R4。検査の識別力を回復する是正であり、弱体化ではない。
  -- 直後の成功例と同じ同意済み源泉徴収票・項目・出どころ・確度・値で、所有者だけが異なる。
  begin perform create_field_candidate('current_income','document_actual','high','00000000-0000-0000-0000-000000000024',v); assert false;
  exception when raise_exception then assert sqlerrm='本人の書類の同意記録が必要です'; end;
  c:=(create_field_candidate('current_income','document_actual','high',a,v)->>'candidate_id')::uuid;
  d:=(create_field_candidate('income_growth','document_actual','low',a,g)->>'candidate_id')::uuid;
  -- 前提確認5点裁定（bundle6c-codex-questions-adjudication.md）裁定②・③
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
  -- 第二レビュー裁定（bundle6c-second-review-adjudication.md）第3節 M2。契約是正であり弱体化ではない。
  -- withholding→職種の旧成功例は拒否し、resumeで承認・復元の成功を別に検証する。
  begin perform create_field_candidate('current_job_title','document_actual',null,a,t); assert false;
  exception when raise_exception then assert sqlerrm='書類候補の種類が不正です'; end;
  c:=(create_field_candidate('current_job_title','document_actual',null,resume_id,t)->>'candidate_id')::uuid;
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
  assert document_prompt_available('gate') and document_prompt_available('invite');
  -- 第二レビュー裁定（bundle6c-second-review-adjudication.md）第3節 M2。契約是正であり弱体化ではない。
  -- resume→年収の旧成功例は拒否し、withholdingで複数年の一括承認を別に検証する。
  begin perform create_field_candidate('current_income','document_actual','high',auth.uid(),
    '{"state":"confirmed","value":{"yen":222}}'); assert false;
  exception when raise_exception then assert sqlerrm='書類候補の種類が不正です'; end;
  c:=(create_field_candidate('current_income','document_actual','high','00000000-0000-0000-0000-000000000024',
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
  edited_id uuid;
  y_before jsonb;
  retry jsonb;
  decision text;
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
  -- M1 明細取得が失敗しても、コミット済みの編集元と承認された別候補が同時に残る。
  assert (select count(*)=1 from field_candidates src join field_candidates edited
    on edited.document_id=src.document_id and edited.field_key=src.field_key and edited.id<>src.id
    where src.id=ids[1] and src.status='not_chosen' and src.candidate#>>'{value,yen}'='555'
      and edited.status='accepted' and edited.candidate#>>'{value,yen}'='678' and edited.expires_at is null);
  -- 再々レビュー minor 2。ケースBの古い候補一覧から、同年のYの不採用だけが再送される。
  select to_jsonb(y) into strict y_before from field_candidates y where id=ids[2];
  select id into strict edited_id from field_candidates
    where document_id=(select document_id from field_candidates where id=ids[1])
      and field_key='current_income' and status='accepted' and candidate#>>'{value,yen}'='678';
  retry:=jsonb_build_object('kind','withholding','profile_version',8,'plan_version',1,
    'decisions',jsonb_build_array(jsonb_build_object('id',ids[2],'decision','not_chosen','version',3)),
    'salaries','[{"year":2023,"gross_yen":555,"source":"ai_withholding","existing_expected":false}]'::jsonb);
  assert not exists(select from salary_history where year=2023);
  perform import_ai_draft(auth.uid(),retry);
  assert (select gross_yen=555 and source='ai_withholding' from salary_history where year=2023);
  assert (select to_jsonb(y)=y_before from field_candidates y where id=ids[2]);
  assert (select current_income_yen=678 and version=8 from profiles);
  assert (select status='accepted' and candidate#>>'{value,yen}'='678' from field_candidates where id=edited_id);
  assert (select version=3 from field_states where field_key='current_income');

  -- 承認済みへの再決定と、古い版での復元は引き続き拒否する。
  retry:=retry-'salaries';
  foreach decision in array array['accept','not_chosen'] loop
    begin
      perform import_ai_draft(auth.uid(),jsonb_set(jsonb_set(retry,'{decisions,0,id}',to_jsonb(edited_id)),
        '{decisions,0,decision}',to_jsonb(decision)));
      assert false;
    exception when raise_exception then assert sqlerrm='項目の更新が競合しました'; end;
  end loop;
  retry:=jsonb_set(retry,'{decisions,0,decision}','"accept"');
  begin
    perform import_ai_draft(auth.uid(),jsonb_set(retry,'{decisions,0,version}','2'));
    assert false;
  exception when raise_exception then assert sqlerrm='項目の更新が競合しました'; end;
  assert (select to_jsonb(y)=y_before from field_candidates y where id=ids[2]);
  -- 承認直後の同じ項目を、読み直した版で再編集。
  perform apply_field_change('current_income',3,8,1,'{"state":"confirmed","origin":"direct","value":{"yen":789}}');
  assert (select current_income_yen=789 from profiles);
  -- 現在の版で明示的に選び直したYは復元できる。
  perform import_ai_draft(auth.uid(),jsonb_set(jsonb_set(retry,'{profile_version}','9'),'{decisions,0,version}','4'));
  assert (select current_income_yen=555 and version=10 from profiles);
  assert (select status='accepted' from field_candidates where id=ids[2]);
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
-- M2 第二レビュー裁定（bundle6c-second-review-adjudication.md）第3節。
-- 同じ有効な値で種別・項目・出どころだけを変え、本人用・一括の両経路を照合する。
reset role;
do $$
declare
  u uuid := '00000000-0000-0000-0000-000000000025';
  kind text;
  r jsonb;
begin
  assert not has_function_privilege('anon','public.document_prompt_available(text)','execute');
  insert into auth.users values(u);
  insert into profiles(user_id,current_job_title) values(u,'会社員');
  foreach kind in array array['resume','withholding','payslip'] loop
    r:=reserve_ai_usage_v2(u,'extract',gen_random_uuid(),kind);
    assert finalize_ai_usage((r->>'id')::uuid,'completed');
  end loop;
end $$;
set local request.jwt.claim.sub='00000000-0000-0000-0000-000000000025';
set local role authenticated;
do $$
declare
  doc record;
  k text;
  o text;
  v jsonb;
  allowed boolean;
  batch boolean;
  n int := 0;
begin
  for doc in select d.id,d.kind,u.idempotency_key from documents d join ai_usage u on d.ai_usage_id=u.id loop
    foreach k in array array['current_income','income_growth','current_job_title'] loop
      foreach o in array array['document_actual','document_estimate'] loop
        allowed := case doc.kind
          when 'resume' then k='current_job_title' and o='document_actual'
          when 'payslip' then k='current_income' and o='document_estimate'
          when 'withholding' then k in ('current_income','income_growth') end;
        v := case k
          when 'current_income' then '{"yen":456}'::jsonb
          when 'current_job_title' then '{"title":"開発"}'::jsonb
          else '{"from_year":2020,"from_yen":101,"to_year":2022,"to_yen":106}'::jsonb end;
        if k='income_growth' and o='document_estimate' then v:=v||'{"estimated_years":[2020]}'; end if;
        foreach batch in array array[false,true] loop
          begin
            if batch then
              perform register_document_candidates(doc.idempotency_key,
                jsonb_build_array(jsonb_build_object('key',k,'origin',o,'value',v)));
            else
              perform create_field_candidate(k,o,null,doc.id,jsonb_build_object('state','confirmed','value',v));
            end if;
            assert allowed and (select count(*)=1 from field_candidates where document_id=doc.id
              and field_key=k and origin=o and status='pending');
            -- 成功分も巻き戻し、次の組合せが「登録済み」で弾かれないようにする。
            raise sqlstate 'Z0001';
          exception
            when sqlstate 'Z0001' then null;
            when raise_exception then assert not allowed and sqlerrm='書類候補の種類が不正です',sqlerrm;
          end;
          n:=n+1;
        end loop;
      end loop;
    end loop;
  end loop;
  assert n=36;
  perform create_field_candidate('housing','draft',null,null,
    '{"state":"confirmed","choice_codes":["rent"],"value":{"monthly_rent_yen":78}}');
  perform create_field_candidate('region','chat',null,null,
    '{"state":"confirmed","choice_codes":["greater_tokyo"]}');
  assert (select count(*)=2 from field_candidates where document_id is null and expires_at is null);
end $$;

-- m1 旧働き方だけの状態から職種を確定し、本物の職種を置き換えて復元する。
do $$
declare
  doc uuid := (select id from documents where kind='resume');
  c uuid;
begin
  assert not exists(select from field_states where field_key='current_job_title');
  c:=(create_field_candidate('current_job_title','document_actual',null,doc,
    '{"state":"confirmed","value":{"title":"開発"}}')->>'candidate_id')::uuid;
  perform decide_field_candidate(c,'accept',null,1,null);
  assert (select current_job_title='開発' and legacy_work_style='会社員' from profiles);
  assert (select state='confirmed' from field_states where field_key='current_job_title');
  assert not exists(select from field_candidates where field_key='current_job_title' and saved_snapshot);
  c:=(create_field_candidate('current_job_title','document_actual',null,doc,
    '{"state":"confirmed","value":{"title":"営業"}}')->>'candidate_id')::uuid;
  perform decide_field_candidate(c,'accept',1,2,null);
  select id into strict c from field_candidates where field_key='current_job_title' and saved_snapshot
    and candidate#>>'{value,title}'='開発' and expires_at is null;
  perform decide_field_candidate(c,'accept',2,3,null);
  assert (select current_job_title='開発' and legacy_work_style='会社員' from profiles);
  assert (select state='confirmed' and version=3 from field_states where field_key='current_job_title');
  assert not exists(select from field_candidates where candidate#>>'{value,title}'='会社員');
end $$;
rollback;
\echo 'document confirmation and purge passed'
