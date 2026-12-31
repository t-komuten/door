begin;

-- The existing text, tag and date constraints apply to edits as well as inserts.
-- Keep the original start, ID, milestone and all references to this goal.
create function public.edit_period_goal(p_id uuid, p_text text, p_months integer, p_tag text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null then raise insufficient_privilege; end if;
  if p_months is null or p_months not in (3,6,12) then raise invalid_parameter_value; end if;

  update public.period_goals
     set text = p_text, tag = p_tag,
         period_end = (period_start + make_interval(months => p_months))::date - 1,
         updated_at = now()
   where id = p_id and user_id = auth.uid() and status = 'active';
  if not found then raise no_data_found; end if;
end $$;

revoke all on function public.edit_period_goal(uuid,text,integer,text) from public, anon, service_role;
grant execute on function public.edit_period_goal(uuid,text,integer,text) to authenticated;

commit;
