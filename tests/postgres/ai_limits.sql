set timezone = 'UTC';
insert into auth.users values ('00000000-0000-0000-0000-000000000001'),('00000000-0000-0000-0000-000000000002') on conflict do nothing;
-- 実際の旧スキーマで作った行をそのまま移行する。
insert into ai_usage(user_id,kind,status,created_at)
select '00000000-0000-0000-0000-000000000001', 'coach', s, t::timestamptz
from (values ('completed','2030-01-31 14:59:59Z'), ('completed','2030-01-31 15:00Z'),
             ('failed','2030-01-31 15:01Z'), ('reserved','2030-01-31 15:10Z')) v(s,t);
create temp table legacy as select id, to_jsonb(u) as original from ai_usage u;
\ir ../../supabase/migrations/0009_ai_limits.sql

begin;
set local timezone = 'UTC';
create or replace function public.ai_clock() returns timestamptz language sql volatile
set search_path = '' as $$ select '2030-02-01 00:20+09'::timestamptz $$;

do $$
declare
  r text;
  f text;
begin
  assert not exists (select from legacy l left join ai_usage u using(id)
    where u.id is null or u.idempotency_key is not null or to_jsonb(u)-'idempotency_key' <> l.original);
  foreach r in array array['anon','authenticated','service_role'] loop
    foreach f in array array['reserve_ai_usage(uuid,text,text)','ai_clock()','ai_counts(uuid,timestamptz)'] loop
      assert not has_function_privilege(r,f,'execute'), f;
    end loop;
    assert has_function_privilege(r,'reserve_ai_usage_v2(uuid,text,uuid,text)','execute') = (r='service_role');
    assert has_function_privilege(r,'finalize_ai_usage(uuid,text,int,int)','execute') = (r='service_role');
    assert has_function_privilege(r,'my_ai_usage()','execute') = (r='authenticated');
  end loop;
end $$;

set local role service_role;
do $$
declare
  a uuid := '00000000-0000-0000-0000-000000000001';
  b uuid := '00000000-0000-0000-0000-000000000002';
  k uuid;
  res jsonb;
  state text;
begin
  begin
    perform reserve_ai_usage_v2(a,'chat',gen_random_uuid());
    raise exception 'coach 以外に相談枠が作られました';
  exception when invalid_parameter_value then null;
  end;
  foreach state in array array['completed','failed','expired'] loop
    k := gen_random_uuid();
    res := reserve_ai_usage_v2(a,'extract',k,'resume');
    assert res->>'result' = 'reserved';
    assert reserve_ai_usage_v2(a,'extract',k,'resume')->>'result' = 'existing_reserved';
    assert reserve_ai_usage_v2(a,'coach',gen_random_uuid())->>'result' = 'busy';
    if state = 'expired' then
      -- テストデータの時刻変更は所有者に戻してから行う。
      exit;
    end if;
    assert finalize_ai_usage((res->>'id')::uuid,state);
    assert reserve_ai_usage_v2(a,'extract',k,'resume')->>'result' = 'existing_' || state;
  end loop;
  -- 同じキーも別の本人であれば独立。
  assert reserve_ai_usage_v2(b,'coach',k)->>'result' = 'reserved';
end $$;
reset role;

set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$ begin
  assert (select count(*) = 2 from my_ai_usage());
  assert (select used = 1 and monthly_limit = 30 and remaining = 29 from my_ai_usage() where kind='coach');
  assert (select used = 2 and monthly_limit = 10 and remaining = 8 from my_ai_usage() where kind='extract');
  assert not exists (select from ai_usage where user_id <> auth.uid());
end $$;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$ begin
  assert (select used = 0 from my_ai_usage() where kind='extract');
  assert (select used = 1 from my_ai_usage() where kind='coach');
end $$;
reset role;

do $$
declare
  a uuid := '00000000-0000-0000-0000-000000000001';
  u ai_usage;
  res jsonb;
  k text;
  n int;
begin
  update ai_usage set created_at=ai_clock()-interval '10 minutes'
    where user_id=a and kind='extract' and status='reserved' returning * into strict u;
  begin
    insert into ai_usage(user_id,kind,idempotency_key) values(a,'coach',u.idempotency_key);
    raise exception '同じ利用者のキー重複を許しました';
  exception when unique_violation then null;
  end;
  assert not finalize_ai_usage(u.id,'completed');
  assert reserve_ai_usage_v2(a,'extract',u.idempotency_key,'resume')->>'result' = 'existing_expired';
  assert (select count(*)=3 from documents where user_id=a and ai_usage_id is not null);
  assert (select count(*)=3 from ai_usage where user_id=a and idempotency_key is not null);
  assert (select used=1 from ai_counts(a,ai_clock()) where kind='extract');

  -- 直近の2件に失敗8件を追加。種類をまたいでも11件目は記録しない。
  for i in 1..8 loop
    res := reserve_ai_usage_v2(a,'coach',gen_random_uuid());
    assert res->>'result'='reserved';
    assert finalize_ai_usage((res->>'id')::uuid,'failed');
  end loop;
  assert reserve_ai_usage_v2(a,'extract',gen_random_uuid(),'resume')->>'result'='rate';
  assert (select count(*)=11 from ai_usage where user_id=a and idempotency_key is not null);
  assert (select count(*)=3 from documents where user_id=a and ai_usage_id is not null);

  update ai_usage set created_at=ai_clock()-interval '10 minutes'
    where user_id=a and idempotency_key is not null;
  foreach k in array array['coach','extract'] loop
    n := case when k='coach' then 30 else 10 end;
    insert into ai_usage(user_id,kind,status,created_at)
      select a,k,'completed',ai_clock()-interval '12 minutes' from generate_series(1,n-2);
    res := reserve_ai_usage_v2(a,k,gen_random_uuid(),case when k='extract' then 'resume' end);
    assert res->>'result'='reserved';
    assert finalize_ai_usage((res->>'id')::uuid,'completed');
    assert reserve_ai_usage_v2(a,k,gen_random_uuid(),case when k='extract' then 'resume' end)->>'result'='limit';
    assert (select used=n and remaining=0 from ai_counts(a,ai_clock()) where kind=k);
  end loop;
  assert (select count(*)=13 from ai_usage where user_id=a and idempotency_key is not null);
end $$;

-- 束7C。両画面の予約引数は aiEdge.mjs で照合。共通枠が残り1回の実DBで
-- 生成失敗・検査落ちが枠を消費せず、最終成功後には予約自体が増えないことを確認。
do $$
declare
  person uuid := gen_random_uuid();
  reservation jsonb;
begin
  insert into auth.users values (person);
  insert into ai_usage(user_id,kind,status,created_at)
    select person,'coach','completed',ai_clock()-interval '12 minutes' from generate_series(1,29);
  for i in 1..3 loop
    reservation := reserve_ai_usage_v2(person,'coach',gen_random_uuid(),null);
    assert reservation->>'result'='reserved';
    assert finalize_ai_usage((reservation->>'id')::uuid,case when i=3 then 'completed' else 'failed' end);
    assert (select remaining=case when i=3 then 0 else 1 end from ai_counts(person,ai_clock()) where kind='coach');
  end loop;
  assert reserve_ai_usage_v2(person,'coach',gen_random_uuid(),null)->>'result'='limit';
  assert (select count(*)=32 from ai_usage where user_id=person);
end $$;
rollback;
