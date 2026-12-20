begin;

-- 0015の一括承認で不採用の再送だけを冪等に扱う。
create or replace function public.import_ai_draft(p_user_id uuid,p_payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  uid uuid := auth.uid();
  kind text := p_payload->>'kind';
  c public.field_candidates;
  d jsonb;
  r jsonb;
  pv bigint;
  lv bigint;
  fv bigint;
  accepted text[] := '{}';
  years int[] := '{}';
  y int;
  existing public.salary_history;
  has_rows boolean := false;
begin
  if uid is null or uid is distinct from p_user_id then raise exception 'ログインが必要です'; end if;
  if not (p_payload ? 'decisions') then return public.door15_import_one(uid,p_payload); end if;
  if kind is null or kind not in ('resume','withholding','payslip','restore')
    or jsonb_typeof(p_payload->'decisions') is distinct from 'array'
    or p_payload->>'current_job_title' is not null or p_payload->>'profile_current_income_yen' is not null
    or p_payload->>'salary' is not null
  then raise exception '下書きの形が正しくありません。'; end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text || ':ai_import',0));
  select version into pv from public.profiles where user_id=uid for update;
  select version into lv from public.plans where user_id=uid for update;
  if pv is distinct from (p_payload->>'profile_version')::bigint then raise exception 'プロフィールの更新が競合しました'; end if;
  if lv is distinct from (p_payload->>'plan_version')::bigint then raise exception '計画の更新が競合しました'; end if;
  perform 1 from public.field_states where user_id=uid order by field_key for update;
  -- 同じ項目の不採用を先に処理。全件、画面で見た版と本人の候補を照合する。
  for d in select value from jsonb_array_elements(p_payload->'decisions') order by value->>'decision' desc loop
    select * into c from public.field_candidates where user_id=uid and id=(d->>'id')::uuid for update;
    if not found or c.field_key not in ('current_income','current_job_title','income_growth')
      or (not c.saved_snapshot and c.origin not in ('document_actual','document_estimate'))
      or c.status not in ('pending','not_chosen')
    then raise exception '項目の更新が競合しました'; end if;
    select version into fv from public.field_states where user_id=uid and field_key=c.field_key;
    if fv is distinct from (d->>'version')::bigint then raise exception '項目の更新が競合しました'; end if;
    -- 古い一覧から再送された不採用は適用済み。本人・状態・版の照合後に限り、
    -- 決定日時や期限、項目状態を更新せず、後続の給与行などの処理を続ける。
    if c.status='not_chosen' and d->>'decision'='not_chosen' then continue; end if;
    if d->>'decision'='accept' then
      if c.field_key=any(accepted) then raise exception '同じ項目は1つだけ選んでください。'; end if;
      accepted := array_append(accepted,c.field_key);
      if d ? 'edit' then
        if c.saved_snapshot or c.expires_at<=clock_timestamp() then raise exception 'この候補は変更できません'; end if;
        if c.status='pending' then
          perform public.decide_field_candidate(c.id,'not_chosen',fv,pv,lv);
          select version into fv from public.field_states where user_id=uid and field_key=c.field_key;
        end if;
        r := public.create_field_candidate(c.field_key,c.origin,c.confidence,c.document_id,
          jsonb_build_object('state','confirmed','value',d->'edit'));
        c.id := (r->>'candidate_id')::uuid;
      end if;
    end if;
    r := public.decide_field_candidate(c.id,d->>'decision',fv,pv,lv);
    pv := coalesce((r->>'profile_version')::bigint,pv);
    lv := coalesce((r->>'plan_version')::bigint,lv);
  end loop;

  if jsonb_array_length(p_payload->'careers')>0 or jsonb_array_length(p_payload->'skills')>0 then
    if kind<>'resume' or exists(select from jsonb_array_elements(p_payload->'skills') s where (s->>'overwrite')::boolean)
    then raise exception '経歴とスキルは追加だけです。'; end if;
    perform public.door15_import_one(uid,p_payload);
    has_rows := true;
  end if;
  for d in select value from jsonb_array_elements(p_payload->'salaries') loop
    y := public.door_import_yen(d->'year','対象年',true,2100);
    if kind<>'withholding' or y=any(years) then raise exception '同じ年は1行だけ選んでください。'; end if;
    years := array_append(years,y);
    select * into existing from public.salary_history where user_id=uid and year=y for update;
    if found and (to_jsonb(existing)-array['id','user_id','created_at','updated_at']) is distinct from d->'before'
      then raise exception '項目の更新が競合しました'; end if;
    perform public.door15_import_one(uid,jsonb_build_object('kind',kind,'salary',d));
    has_rows := true;
  end loop;
  if not has_rows and p_payload->'decisions'='[]' then raise exception '入れる項目がありません。'; end if;
  return jsonb_build_object('kind',kind,'profile_version',pv,'plan_version',lv);
end $$;

commit;
