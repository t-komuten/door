-- Each worker reads the same committed version. Hold the winner's lock until
-- PostgreSQL reports the other worker waiting on it, not just for a fixed delay.
begin;
set local application_name='door_last_check';
set local statement_timeout='20s';
set local plpgsql.check_asserts=on;
set local role authenticated;
set local request.jwt.claim.sub=:'owner';
do $$
declare
  s step_instances;
  deadline timestamptz := clock_timestamp()+interval '10 seconds';
begin
  select * into strict s from step_instances;
  assert s.checked_item_ids='{1}' and s.completed_at is null and s.version=2, 'unexpected initial checklist';
  begin
    s := update_step_instance(s.month,s.source_field_version,s.id,s.version,2,true,null,true);
  exception when raise_exception then
    assert sqlerrm='項目の更新が競合しました', sqlerrm;
    perform set_config('test.result','conflict',true);
    return;
  end;
  assert s.completed_at is not null and s.checked_item_ids='{1,2}' and s.version=3, 'unexpected completion';
  loop
    perform pg_stat_clear_snapshot();
    exit when exists(select from pg_stat_activity where application_name='door_last_check'
        and pg_backend_pid()=any(pg_blocking_pids(pid)));
    if clock_timestamp()>=deadline then raise exception 'no concurrent last-check waiter observed'; end if;
    perform pg_sleep(0.02);
  end loop;
  perform set_config('test.result','completed',true);
end $$;
select current_setting('test.result');
commit;
