set plpgsql.check_asserts = on;
do $$
begin
  assert (select count(*) = 1 from profiles);
  assert (select version = 1 and to_jsonb(p) - 'version' = (select data from old_profile) from profiles p);
  assert (select count(*) = 1 from plans);
  assert (select to_jsonb(p) = (select data from old_plan) from plans p);
  assert not exists (select from field_states);
  assert not exists (select from field_candidates);
end $$;

create function pg_temp.expect_error(stmt text, expected text) returns void language plpgsql as $$
begin
  begin
    execute stmt;
  exception when others then
    if sqlstate = expected then return; end if;
    raise;
  end;
  raise exception 'Expected SQLSTATE % for %', expected, stmt;
end $$;

insert into field_states(user_id, field_key, state)
  select id, 'age', 'unknown' from auth.users;
insert into documents(id, user_id, kind) values (:'a', :'a', 'test');
insert into field_candidates(user_id, field_key, candidate, origin, status)
  select id, 'age', '{"value":32}', 'direct', 'pending' from auth.users;

set request.jwt.claim.sub = :'a';
set role authenticated;
do $$
declare
  tbl text;
begin
  foreach tbl in array array['field_states', 'field_candidates'] loop
    assert not has_table_privilege(tbl, 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER');
    perform pg_temp.expect_error(format('insert into %I default values', tbl), '42501');
    perform pg_temp.expect_error(format('update %I set field_key = field_key', tbl), '42501');
    perform pg_temp.expect_error(format('delete from %I', tbl), '42501');
  end loop;
  assert (select count(*) = 1 and bool_and(user_id = auth.uid()) from field_states);
  assert (select count(*) = 1 and bool_and(user_id = auth.uid()) from field_candidates);
end $$;
reset role;
set role anon;
select pg_temp.expect_error('select * from field_states', '42501');
select pg_temp.expect_error('select * from field_candidates', '42501');
reset role;

-- Each update starts from a valid row. A different failure (e.g. UNIQUE) fails the test.
do $$
declare
  change text;
begin
  perform pg_temp.expect_error('update profiles set version = 0', '23514');
  foreach change in array array[
    $q$field_key = 'invalid'$q$, $q$origin = 'invalid'$q$, $q$origin = 'legacy'$q$,
    $q$confidence = 'invalid'$q$
  ] loop
    perform pg_temp.expect_error('update field_states set ' || change, '23514');
    perform pg_temp.expect_error('update field_candidates set ' || change, '23514');
  end loop;
  foreach change in array array[
    $q$state = 'invalid'$q$, 'version = 0',
    $q$state = 'unset', origin = 'direct'$q$,
    $q$state = 'unset', confidence = 'low'$q$,
    $q$state = 'unset', approved_at = now()$q$,
    $q$state = 'unset', choice_codes = '{a}'$q$,
    $q$state = 'unset', own_words = 'x'$q$,
    $q$state = 'confirmed', approved_at = now()$q$,
    $q$state = 'confirmed', origin = 'direct'$q$,
    $q$own_words = repeat('字', 501)$q$, $q$own_words = ''$q$, $q$own_words = E' \t　'$q$,
    $q$choice_codes = '{a,a}'$q$, $q$choice_codes = '{A}'$q$, $q$choice_codes = '{a,NULL}'$q$,
    $q$choice_codes = array[repeat('a', 65)]$q$,
    $q$choice_codes = array(select 'a' || i from generate_series(1,21) i)$q$
  ] loop
    perform pg_temp.expect_error('update field_states set ' || change, '23514');
  end loop;
  foreach change in array array[
    $q$status = 'invalid'$q$, $q$candidate = '[]'$q$,
    $q$candidate = jsonb_build_object('values', (select jsonb_agg(i) from generate_series(1,2000) i))$q$,
    'decided_at = now()', $q$status = 'accepted'$q$, $q$status = 'not_chosen'$q$,
    $q$status = 'superseded'$q$, $q$origin = 'document_actual'$q$,
    $q$origin = 'document_estimate', expires_at = created_at$q$,
    $q$origin = 'document_actual', expires_at = created_at + interval '30 days 1 second'$q$
  ] loop
    perform pg_temp.expect_error('update field_candidates set ' || change, '23514');
  end loop;
end $$;

update field_states set state = 'confirmed', origin = 'range', approved_at = now(),
  own_words = repeat('字', 500), choice_codes = array(select 'a' || i from generate_series(1,20) i);
update field_candidates set origin = 'document_estimate', expires_at = created_at + interval '30 days';
select pg_temp.expect_error('update field_candidates set document_id = auth.uid() where user_id <> auth.uid()', '23503');
update field_candidates set document_id = :'a' where user_id = :'a';
delete from documents where id = :'a';
update field_candidates set status = 'not_chosen', decided_at = now(), expires_at = null;
do $$
begin
  assert (select count(*) = 1 from field_candidates where user_id = auth.uid() and document_id is null);
end $$;
delete from auth.users where id = :'a';
do $$
begin
  assert (select count(*) = 1 and bool_and(user_id <> auth.uid()) from field_states);
  assert (select count(*) = 1 and bool_and(user_id <> auth.uid()) from field_candidates);
end $$;
