begin;
set local plpgsql.check_asserts=on;
insert into auth.users values ('00000000-0000-0000-0000-000000000096'),('00000000-0000-0000-0000-000000000097');
insert into public.income_age_bands values
  ('00000000-0000-0000-0000-000000000096',25,3170000,'self_estimate'),
  ('00000000-0000-0000-0000-000000000097',30,6280000,'self_estimate');
insert into public.wishes(user_id,category,choice,note,created_at) values
  ('00000000-0000-0000-0000-000000000096','work_preference','first','旧文',now()-interval '1 day'),
  ('00000000-0000-0000-0000-000000000096','work_preference','first','合成A',now()),
  ('00000000-0000-0000-0000-000000000096','work_preference','second','合成B',now()),
  ('00000000-0000-0000-0000-000000000096','other','first','別区分',now()),
  ('00000000-0000-0000-0000-000000000096','work_preference','third','対象外',now()),
  ('00000000-0000-0000-0000-000000000097','work_preference','first','合成C',now());
do $$ begin
  assert not has_table_privilege('anon','public.income_age_bands','select');
  assert not has_function_privilege('anon','public.my_work_quotes()','execute');
  assert not has_table_privilege('authenticated','public.wishes','select');
  assert not has_table_privilege('authenticated','public.income_age_bands','insert,update,delete');
  begin
    insert into income_age_bands values ('00000000-0000-0000-0000-000000000096',22,12,'self_estimate');
    raise exception 'invalid band';
  exception when check_violation then null; end;
  begin
    insert into income_age_bands values ('00000000-0000-0000-0000-000000000096',20,12,'actual');
    raise exception 'annual source';
  exception when check_violation then null; end;
end $$;
set local role authenticated;
do $$ begin
  assert not exists (select from public.income_age_bands);
  assert not exists (select from public.my_work_quotes());
end $$;
set local request.jwt.claim.sub='00000000-0000-0000-0000-000000000096';
do $$ begin
  assert (select array_agg(age_from)=array[25]::smallint[] from public.income_age_bands);
  assert (select array_agg(quote order by slot)=array['合成A','合成B'] from public.my_work_quotes());
end $$;
set local request.jwt.claim.sub='00000000-0000-0000-0000-000000000097';
do $$ begin
  assert (select array_agg(age_from)=array[30]::smallint[] from public.income_age_bands);
  assert (select array_agg(quote)=array['合成C'] from public.my_work_quotes());
end $$;
rollback;
