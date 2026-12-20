begin;
-- 本人RPCと定期削除で同じ後処理を共有。auth.uid() の偽装はしない。
create function public.door13_cleanup(uid uuid, k text, v jsonb) returns void
language plpgsql set search_path='' as $$
begin
  if not exists (select from public.field_candidates where user_id=uid and field_key=k and status='pending') then
    if v is null then
      update public.field_states set state='unset',version=version+1,updated_at=now()
        where user_id=uid and field_key=k and state='unconfirmed';
    else
      delete from public.field_states where user_id=uid and field_key=k and state='unconfirmed';
    end if;
  end if;
end $$;

create or replace function public.door8_cleanup(k text,v jsonb) returns void
language sql set search_path='' as $$ select public.door13_cleanup(auth.uid(),k,v) $$;

create function public.purge_expired_document_candidates() returns integer
language plpgsql security definer set search_path='' as $$
declare
  uid uuid;
  p public.profiles;
  a jsonb;
  item record;
  n integer := 0;
begin
  for uid in select distinct user_id from public.field_candidates
    where origin in ('document_actual','document_estimate') and status='pending' and expires_at<=now()
    order by user_id
  loop
    -- 本人RPCと同じ順でロック。待っている間に承認された行は削除しない。
    select * into p from public.profiles where user_id=uid for update;
    select assumptions into a from public.plans where user_id=uid for update;
    perform 1 from public.field_states where user_id=uid order by field_key for update;
    for item in
      with removed as (
        delete from public.field_candidates where user_id=uid
          and origin in ('document_actual','document_estimate') and status='pending' and expires_at<=now()
        returning field_key
      ) select field_key, count(*) as total from removed group by field_key
    loop
      n := n + item.total;
      perform public.door13_cleanup(uid,item.field_key,public.door8_value(item.field_key,p,a));
    end loop;
  end loop;
  return n;
end $$;
revoke all on function public.door13_cleanup(uuid,text,jsonb), public.purge_expired_document_candidates()
  from public,anon,authenticated,service_role;
commit;
