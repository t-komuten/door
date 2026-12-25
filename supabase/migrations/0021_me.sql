begin;

alter table public.careers add column employment_type text
  check (employment_type in ('employee', 'contractor', 'executive'));

-- 本人が年代ごとに置いた概数。年次の給与実績・計算の入力とは別にする。
create table public.income_age_bands (
  user_id uuid not null references auth.users(id) on delete cascade,
  age_from smallint not null check (age_from in (20,25,30,35)),
  amount_yen bigint not null check (amount_yen between 0 and 10000000000),
  source text not null check (source = 'self_estimate'),
  primary key (user_id, age_from)
);
alter table public.income_age_bands enable row level security;
create policy own_rows on public.income_age_bands for select to authenticated
  using (user_id = (select auth.uid()));
revoke all on public.income_age_bands from public, anon, authenticated;
grant select on public.income_age_bands to authenticated;

-- wishes 本体の権限は開かない。本人の引用2枠に限定し、各枠の最新行だけを読む。
create function public.my_work_quotes()
returns table (slot text, quote text)
language sql stable security definer set search_path = ''
as $$
  select q.choice, q.note
  from (
    select distinct on (w.choice) w.choice, w.note
    from public.wishes w
    where w.user_id = auth.uid()
      and w.category = 'work_preference'
      and w.choice in ('first','second')
    order by w.choice, w.created_at desc nulls last, w.id desc
  ) q
  where nullif(btrim(q.note),'') is not null
  order by q.choice
$$;
revoke all on function public.my_work_quotes() from public, anon, authenticated;
grant execute on function public.my_work_quotes() to authenticated;

commit;
