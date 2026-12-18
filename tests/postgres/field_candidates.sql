-- 前提確認5点裁定（bundle6c-codex-questions-adjudication.md）裁定②・③
-- 0012以前の履歴検査。6Cの契約変更は弱体化ではない。
-- 0014以降は登録で unconfirmed を作らず、書類の不採用でも元の30日期限を保つ。
-- 旧版の期待値はここに残し、新版は document_confirmation.sql で状態行全体を照合する。
begin;
set plpgsql.check_asserts=on;
insert into auth.users values (:'a');
insert into documents(id,user_id,kind,consent_at) values (:'a',:'a','test',now()),(:'b',:'b','test',now());
insert into profiles(user_id,current_income_yen) values (:'a',123);
do $$
declare r text; fn record;
begin
  foreach r in array array['anon','authenticated','service_role'] loop
    for fn in select oid,proname from pg_proc where pronamespace='public'::regnamespace
      and (starts_with(proname,'door8_') or proname in ('create_field_candidate','decide_field_candidate',
        'delete_expired_field_candidates','field_choice_codes_valid'))
    loop
      assert has_function_privilege(r,fn.oid,'execute') =
        (r='authenticated' and not starts_with(fn.proname,'door8_') and fn.proname<>'field_choice_codes_valid');
    end loop;
  end loop;
end $$;
set local role authenticated;
set local request.jwt.claim.sub=:'a';
do $$
declare
  a uuid := auth.uid();
  b uuid := '00000000-0000-0000-0000-000000000002';
  c uuid;
  d uuid;
  r jsonb;
  x jsonb;
  val jsonb := '{"state":"confirmed","value":{"yen":456}}';
begin
  foreach x in array array['{"own_words":"自由文"}','{"origin":"direct"}','{"confidence":null}',
    '{"value":{"yen":10000000001}}','{"value":{"yen":1,"body":"本文"}}','{"expires_at":null}',
    '{"state":"unset"}','{"state":"unconfirmed"}']::jsonb[] loop
    begin
      perform create_field_candidate('current_income','document_actual','high',a,val||x);
      assert false;
    exception when raise_exception then null; end;
  end loop;
  begin
    perform create_field_candidate('scene','chat',null,null,'{"state":"confirmed","value":{"text":"a@example.com"}}');
    assert false;
  exception when raise_exception then null; end;
  begin
    perform create_field_candidate('current_assets','document_actual',null,a,val);
    assert false;
  exception when raise_exception then null; end;
  begin
    perform create_field_candidate('current_income','legacy',null,null,val);
    assert false;
  exception when raise_exception then null; end;
  foreach d in array array[null,b] loop
    begin
      perform create_field_candidate('current_income','document_actual',null,d,val);
      assert false;
    exception when raise_exception then null; end;
  end loop;
  r := create_field_candidate('current_income','document_actual','high',a,val);
  c := (r->>'candidate_id')::uuid;
  assert (select expires_at=created_at+interval '30 days' and status='pending' from field_candidates where id=c);
  assert (select current_income_yen=123 and version=1 from profiles);
  assert (select state='unconfirmed' and version=1 from field_states);
  perform set_config('request.jwt.claim.sub',b::text,true);
  begin
    perform decide_field_candidate(c,'accept',1,1,null);
    assert false;
  exception when raise_exception then assert sqlerrm like '%見つかりません%'; end;
  perform set_config('request.jwt.claim.sub',a::text,true);
  begin
    perform decide_field_candidate(c,'accept',1,2,null);
    assert false;
  exception when raise_exception then assert sqlerrm like '%競合%'; end;
  assert (select count(*)=1 and bool_and(status='pending') from field_candidates);
  perform decide_field_candidate(c,'accept',1,1,null);
  assert (select current_income_yen=456 from profiles);
  assert (select status='accepted' and expires_at is null from field_candidates where id=c);
  select id into strict d from field_candidates where origin='legacy';
  r := decide_field_candidate(d,'accept',2,2,null);
  assert r->'field_version'='null'::jsonb and not exists(select from field_states);
  assert (select current_income_yen=123 from profiles);
  select id into strict d from field_candidates where status='not_chosen' and origin='document_actual'
    and confidence='high' and document_id is null and not (candidate ? 'origin');
  perform decide_field_candidate(d,'accept',null,3,null);
  assert (select current_income_yen=456 from profiles);
  perform apply_field_change('current_income',1,4,null,'{"state":"unknown"}');
  c := (create_field_candidate('current_income','document_estimate','low',a,val)->>'candidate_id')::uuid;
  assert (select state='unknown' and version=2 from field_states);
  perform decide_field_candidate(c,'accept',2,5,null);
  select id into strict d from field_candidates where origin='direct' and candidate->>'state'='unknown';
  perform decide_field_candidate(d,'accept',3,6,null);
  assert (select state='unknown' and origin is null and confidence is null from field_states);
  assert (select current_income_yen is null from profiles);
end $$;

do $$
declare
  v jsonb := '{"state":"confirmed","choice_codes":["buy"],"value":{"budget_yen":123,"timing_code":"within_1y","rent_until_purchase_yen":45}}';
  c uuid;
  d uuid;
  old jsonb;
begin
  perform apply_field_change('housing',null,null,null,v||'{"origin":"direct"}');
  select assumptions into old from plans;
  perform apply_field_change('housing',1,null,1,'{"state":"undecided"}');
  c := (create_field_candidate('housing','draft',null,null,
    '{"state":"confirmed","choice_codes":["rent"],"value":{"monthly_rent_yen":78}}')->>'candidate_id')::uuid;
  assert (select expires_at is null from field_candidates where id=c);
  perform decide_field_candidate(c,'accept',2,null,1);
  select id into strict d from field_candidates where field_key='housing' and origin='direct' and status='not_chosen';
  perform decide_field_candidate(d,'accept',3,null,2);
  assert (select assumptions=old from plans);
  assert (select state='undecided' and origin is null from field_states where field_key='housing');
  select id into strict d from field_candidates where field_key='housing' and status='not_chosen';
  perform decide_field_candidate(d,'accept',4,null,3);
  assert (select assumptions#>>'{housingRent,monthlyRentYen}'='78' from plans);
end $$;

do $$
declare
  c uuid;
  v jsonb := '{"state":"confirmed","choice_codes":["employee"]}';
begin
  c := (create_field_candidate('work_style','document_actual',null,auth.uid(),v)->>'candidate_id')::uuid;
  perform create_field_candidate('work_style','document_actual',null,auth.uid(),v);
  perform decide_field_candidate(c,'not_chosen',1,null,null);
  assert (select expires_at is null from field_candidates where id=c);
  assert (select state='unconfirmed' from field_states where field_key='work_style');
  perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',true);
  perform create_field_candidate('work_style','document_actual',null,auth.uid(),v);
end $$;
reset role;
update field_candidates set created_at=now()-interval '31 days',expires_at=now()-interval '1 day'
  where status='pending';
set local role authenticated;
set local request.jwt.claim.sub=:'a';
do $$
declare c uuid; n integer;
begin
  select id into strict c from field_candidates where status='pending';
  begin
    perform decide_field_candidate(c,'accept',1,null,null);
    assert false;
  exception when raise_exception then assert sqlerrm like '%期限%'; end;
  perform create_field_candidate('income_growth','document_estimate',null,auth.uid(),
    '{"state":"confirmed","value":{"yen_per_year":-1}}');
  select count(*) into n from field_candidates;
  assert delete_expired_field_candidates()=1;
  assert (select count(*)=n-1 from field_candidates);
  assert (select state='unset' and version=2 from field_states where field_key='work_style');
  assert not exists(select from field_candidates where id=c);
  assert delete_expired_field_candidates()=0;
end $$;
set local request.jwt.claim.sub=:'b';
do $$ begin assert delete_expired_field_candidates()=1; end $$;

reset role;
delete from documents where id=:'a';
set local role authenticated;
set local request.jwt.claim.sub=:'a';
do $$
declare c uuid;
begin
  select id into strict c from field_candidates where field_key='income_growth' and status='pending';
  begin
    perform decide_field_candidate(c,'accept',1,null,4);
    assert false;
  exception when raise_exception then assert sqlerrm like '%同意%'; end;
end $$;

-- 検証通過後に合成データを壊し、実際の CHECK と原子性を確認。
reset role;
create function pg_temp.invalid_codes() returns trigger language plpgsql as $$
begin
  new.choice_codes := array['invalid!'];
  return new;
end $$;
create trigger invalid_codes before update on field_states
  for each row execute function pg_temp.invalid_codes();
set local role authenticated;
do $$
declare c uuid;
begin
  c := (create_field_candidate('region','chat',null,null,
    '{"state":"confirmed","choice_codes":["greater_tokyo"]}')->>'candidate_id')::uuid;
  begin
    perform decide_field_candidate(c,'accept',1,null,null);
    assert false;
  exception when raise_exception then assert sqlerrm like '%形式または範囲%'; end;
  assert (select status='pending' from field_candidates where id=c);
  assert (select state='unconfirmed' from field_states where field_key='region');
end $$;
rollback;

-- 旧画面の空欄は退避しない。隣接する旧キー・未知キーはそのまま残す。
begin;
set plpgsql.check_asserts=on;
insert into auth.users values (:'a');
insert into plans(user_id,assumptions) values (:'a',
  '{"scene":"","story":{"origin":"","now":" \t　 \n","next":" 以前の本文 ","future":null},"wants":["旧選択"],"extra":{"x":1}}');
set local role authenticated;
set local request.jwt.claim.sub=:'a';
do $$
declare
  expected jsonb;
  proposal jsonb := '{"state":"confirmed","value":{"text":"新本文"}}';
  k text;
  c uuid;
  r jsonb;
  pv bigint;
  bad text;
begin
  select assumptions,version into strict expected,pv from plans;
  c := (create_field_candidate('scene','chat',null,null,proposal)->>'candidate_id')::uuid;
  perform decide_field_candidate(c,'not_chosen',1,null,null);
  assert (select state='unset' from field_states where field_key='scene');
  assert (select assumptions=expected and version=pv from plans);

  foreach k in array array['scene','story_origin','story_now'] loop
    r := create_field_candidate(k,'chat',null,null,proposal);
    perform decide_field_candidate((r->>'candidate_id')::uuid,'accept',(r->>'field_version')::bigint,null,pv);
    pv := pv+1;
    expected := jsonb_set(expected,case when k='scene' then array['scene'] else array['story',substr(k,7)] end,
      '"新本文"');
    assert (select assumptions=expected and version=pv from plans);
    assert not exists (select from field_candidates where field_key=k and (origin='legacy' or saved_snapshot));
  end loop;

  c := (create_field_candidate('story_next','draft',null,null,proposal)->>'candidate_id')::uuid;
  perform decide_field_candidate(c,'accept',1,null,pv);
  select id into strict c from field_candidates where field_key='story_next' and origin='legacy'
    and candidate#>>'{value,text}'=' 以前の本文 ' and status='not_chosen';
  r := decide_field_candidate(c,'accept',2,null,pv+1);
  assert r->'field_version'='null'::jsonb and not exists(select from field_states where field_key='story_next');
  assert (select assumptions=expected from plans);
  select id into strict c from field_candidates where field_key='story_next' and status='not_chosen';
  perform decide_field_candidate(c,'accept',null,null,pv+2);
  assert (select assumptions=jsonb_set(expected,'{story,next}','"新本文"') from plans);

  foreach bad in array array['　 ',repeat('文',501),'a@example.com'] loop
    begin
      perform create_field_candidate('scene','chat',null,null,jsonb_set(proposal,'{value,text}',to_jsonb(bad)));
      assert false;
    exception when raise_exception then assert sqlerrm like '%文章%'; end;
  end loop;
end $$;

reset role;
update plans set assumptions=jsonb_set(assumptions,'{story,tenYears}','"a@example.com"')
  where user_id=:'a';
set local role authenticated;
do $$
declare c uuid; pv bigint;
begin
  select version into strict pv from plans;
  c := (create_field_candidate('story_ten_years','chat',null,null,
    '{"state":"confirmed","value":{"text":"新本文"}}')->>'candidate_id')::uuid;
  begin
    perform decide_field_candidate(c,'accept',1,null,pv);
    assert false;
  exception when raise_exception then assert sqlerrm like '%連絡先%'; end;
  assert not exists(select from field_candidates where field_key='story_ten_years' and saved_snapshot);
end $$;
reset role;
update plans set assumptions=jsonb_set(assumptions,'{story,tenYears}',to_jsonb(repeat('文',501)))
  where user_id=:'a';
set local role authenticated;
do $$
begin
  perform decide_field_candidate((select id from field_candidates where field_key='story_ten_years' and status='pending'),
    'accept',1,null,(select version from plans));
  assert false;
exception when raise_exception then assert sqlerrm like '%長さ%'; end $$;
rollback;
