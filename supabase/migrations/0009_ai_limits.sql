begin;

alter table public.ai_usage add column idempotency_key uuid,
  add constraint ai_usage_user_key unique (user_id, idempotency_key);

revoke all on function public.reserve_ai_usage(uuid,text,text)
  from public, anon, authenticated, service_role;

-- ロック取得後の時刻を使う。合成テストだけで固定時計に差し替える。
create function public.ai_clock() returns timestamptz
language sql volatile set search_path = '' as $$ select clock_timestamp() $$;
revoke all on function public.ai_clock() from public, anon, authenticated, service_role;

-- 入口相談と自由チャットは同じ coach 枠。予約日の日本時間で月を決める。
create function public.ai_counts(p_user uuid, p_now timestamptz)
returns table(kind text, used bigint, monthly_limit int, remaining bigint)
language sql stable set search_path = '' as $$
  with bounds as (
    select date_trunc('month', p_now at time zone 'Asia/Tokyo') as start_jst
  )
  select k.name, count(u.id), k.cap, greatest(0, k.cap - count(u.id))
  from (values ('coach',30), ('extract',10)) k(name,cap)
  cross join bounds
  left join public.ai_usage u on u.user_id = p_user and u.kind = k.name
    and u.created_at >= (start_jst at time zone 'Asia/Tokyo')
    and u.created_at < ((start_jst + interval '1 month') at time zone 'Asia/Tokyo')
    and (u.status = 'completed' or
         (u.status = 'reserved' and u.created_at > p_now - interval '10 minutes'))
  group by k.name, k.cap
$$;
revoke all on function public.ai_counts(uuid,timestamptz) from public, anon, authenticated, service_role;

create function public.my_ai_usage()
returns table(kind text, used bigint, monthly_limit int, remaining bigint)
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'ログインが必要です' using errcode = '42501';
  end if;
  return query select * from public.ai_counts(auth.uid(), public.ai_clock());
end;
$$;
revoke all on function public.my_ai_usage() from public, anon, service_role;
grant execute on function public.my_ai_usage() to authenticated;

create function public.reserve_ai_usage_v2(
  p_user_id uuid, p_kind text, p_key uuid, p_document_kind text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  t timestamptz;
  previous text;
  usage_id uuid;
  busy boolean;
  attempts bigint;
begin
  if p_user_id is null or p_key is null then
    raise exception '利用者と送信キーが必要です' using errcode = '22023';
  end if;
  if p_kind is null or p_kind not in ('coach','extract')
     or (p_kind = 'coach' and p_document_kind is not null)
     or (p_kind = 'extract' and coalesce(p_document_kind,'') not in ('resume','payslip','withholding')) then
    raise exception '利用の種類と書類の種類が一致しません' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));
  t := public.ai_clock();
  select case when status = 'reserved' and created_at <= t - interval '10 minutes'
              then 'expired' else status end into previous
    from public.ai_usage where user_id = p_user_id and idempotency_key = p_key;
  if found then
    return jsonb_build_object('result', 'existing_' || previous);
  end if;

  select bool_or(status = 'reserved'), count(*) into busy, attempts
    from public.ai_usage where user_id = p_user_id and created_at > t - interval '10 minutes';
  if busy then return '{"result":"busy"}'; end if;
  if attempts >= 10 then return '{"result":"rate"}'; end if;
  if exists (select from public.ai_counts(p_user_id,t) c where c.kind = p_kind and c.remaining = 0) then
    return '{"result":"limit"}';
  end if;

  insert into public.ai_usage(user_id,kind,status,created_at,idempotency_key)
    values(p_user_id,p_kind,'reserved',t,p_key) returning id into usage_id;
  if p_kind = 'extract' then
    insert into public.documents(user_id,kind,status,consent_at,ai_usage_id)
      values(p_user_id,p_document_kind,'consent_recorded',t,usage_id);
  end if;
  return jsonb_build_object('result','reserved','id',usage_id);
end;
$$;
revoke all on function public.reserve_ai_usage_v2(uuid,text,uuid,text) from public, anon, authenticated;
grant execute on function public.reserve_ai_usage_v2(uuid,text,uuid,text) to service_role;

create or replace function public.finalize_ai_usage(
  p_usage_id uuid,
  p_status text,
  p_tokens_in int default 0,
  p_tokens_out int default 0
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner_id uuid;
  t timestamptz;
begin
  if p_status is null or p_status not in ('completed', 'failed') then
    raise exception '利用状態が不正です' using errcode = '22023';
  end if;
  if coalesce(p_tokens_in, 0) < 0 or coalesce(p_tokens_out, 0) < 0 then
    raise exception 'トークン数は負にできません' using errcode = '22023';
  end if;

  -- 完了と期限切れ後の次の予約も、同じ利用者ロックの内側で判定する。
  select user_id into owner_id from public.ai_usage where id = p_usage_id;
  if not found then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text, 0));
  t := public.ai_clock();
  update public.ai_usage
  set status = p_status,
      tokens_in = coalesce(p_tokens_in, 0),
      tokens_out = coalesce(p_tokens_out, 0),
      completed_at = t
  where id = p_usage_id and status = 'reserved'
    and created_at > t - interval '10 minutes';
  if not found then
    return false;
  end if;

  update public.documents
  set status = case when p_status = 'completed' then 'extracted' else 'failed' end
  where ai_usage_id = p_usage_id;
  return true;
end;
$$;
revoke all on function public.finalize_ai_usage(uuid,text,int,int) from public, anon, authenticated;
grant execute on function public.finalize_ai_usage(uuid,text,int,int) to service_role;
commit;
