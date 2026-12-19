begin;
set plpgsql.check_asserts=on;
\set a '00000000-0000-0000-0000-000000000061'
\set b '00000000-0000-0000-0000-000000000062'
insert into auth.users values (:'a'),(:'b');
insert into plans(user_id, target_years, required_income_yen, target_income_yen, target_assets_yen, assumptions)
  values(:'b',8,456,789,123,'{"targetAssetsYen":123,"targetIncomeYen":789,"unknownOld":{"untouched":true}}');
do $$ begin
  assert not has_function_privilege('anon','public.save_export_profile(bigint,jsonb)','execute');
  assert not has_function_privilege('service_role','public.save_export_profile(bigint,jsonb)','execute');
end $$;
set local role authenticated;
do $$ begin
  begin perform save_export_profile(null,'{}'); assert false;
  exception when insufficient_privilege then null; end;
end $$;
set local request.jwt.claim.sub=:'a';
do $$
declare
  t jsonb:='{"summary":"要約","education":"学歴","qualifications":"資格","selfPr":"強み"}';
  bad jsonb;
begin
  -- 他人の版を指定しても更新できない。所有者はログイン情報からだけ決める。
  begin perform save_export_profile(1,t); assert false;
  exception when raise_exception then assert sqlerrm like '%競合%'; end;
  foreach bad in array array[null::jsonb,'null','[]',t-'summary',t||'{"name":"合成"}',
    t||'{"targetIncomeYen":123}',t||'{"education":{}}',t||'{"selfPr":null}',t||'{"summary":1}'] loop
    begin perform save_export_profile(null,bad); assert false;
    exception when invalid_parameter_value then null; end;
  end loop;
  assert not exists(select from plans);
  assert save_export_profile(null,t)=1;
  begin perform save_export_profile(null,t); assert false;
  exception when raise_exception then assert sqlerrm like '%競合%'; end;
  assert (select assumptions=jsonb_build_object('exportProfile',t) from plans);
  assert not exists(select from field_states);
end $$;
set local request.jwt.claim.sub=:'b';
do $$
declare
  t jsonb:='{"summary":"保存済み","education":"","qualifications":"","selfPr":"一行目\n二行目"}';
  old jsonb;
begin
  select to_jsonb(p)-array['version','updated_at'] into strict old from plans p;
  assert old->'assumptions'='{"targetAssetsYen":123,"targetIncomeYen":789,"unknownOld":{"untouched":true}}';
  assert save_export_profile(1,t)=2;
  begin perform save_export_profile(1,t||'{"summary":"古い版"}'); assert false;
  exception when raise_exception then assert sqlerrm like '%競合%'; end;
  assert (select version=2 and to_jsonb(p)-array['version','updated_at']=
    jsonb_set(old,'{assumptions,exportProfile}',t) from plans p);
  assert not exists(select from field_states);
end $$;
rollback;
\echo 'export profile passed'
