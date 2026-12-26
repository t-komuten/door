-- Hold the winning update open until the other connection has reached its lock.
begin;
set local application_name='door_weekly_update';
set local statement_timeout='20s';
set local plpgsql.check_asserts=on;
set local role authenticated;
set local request.jwt.claim.sub=:'owner';
set local test.memo=:'memo';
do $$
declare
  prior timestamptz;
  saved timestamptz;
  deadline timestamptz := clock_timestamp()+interval '10 seconds';
begin
  select updated_at into strict prior from weekly_memos where text='同じ入力';
  begin
    saved:=save_weekly_draft(current_setting('test.memo')::uuid,current_date,'更新済み',prior);
  exception when raise_exception then
    assert sqlerrm='メモの更新が競合しました',sqlerrm;
    perform set_config('test.result','conflict',true);
    return;
  end;
  assert saved>prior and (select count(*)=1 from weekly_memos where text='更新済み' and updated_at=saved);
  loop
    perform pg_stat_clear_snapshot();
    exit when exists(select from pg_stat_activity where application_name='door_weekly_update'
      and pg_backend_pid()=any(pg_blocking_pids(pid)));
    if clock_timestamp()>=deadline then raise exception 'no concurrent weekly update waiter observed'; end if;
    perform pg_sleep(0.02);
  end loop;
  perform set_config('test.result','updated',true);
end $$;
select current_setting('test.result');
commit;
