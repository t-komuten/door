begin;

-- 文章4項目だけを一括で置き換える。計算列・他の前提・項目状態は更新しない。
create function public.save_export_profile(p_expected_version bigint, p_text jsonb)
returns bigint language plpgsql security definer set search_path='' as $$
declare
  uid uuid := auth.uid();
  saved bigint;
begin
  if uid is null then raise exception 'ログインが必要です' using errcode='42501'; end if;
  if jsonb_typeof(p_text) is distinct from 'object'
    or not (p_text ?& array['summary','education','qualifications','selfPr'])
    or p_text - array['summary','education','qualifications','selfPr'] <> '{}'
    or exists(select 1 from jsonb_each(p_text) where jsonb_typeof(value)<>'string')
  then raise exception '出力用の文章の形式が不正です' using errcode='22023'; end if;

  if p_expected_version is null then
    insert into public.plans(user_id,assumptions)
      values(uid,jsonb_build_object('exportProfile',p_text))
      on conflict(user_id) do nothing returning version into saved;
  else
    update public.plans
      set assumptions=jsonb_set(coalesce(assumptions,'{}'),'{exportProfile}',p_text),
          version=version+1, updated_at=now()
      where user_id=uid and version=p_expected_version returning version into saved;
  end if;
  if saved is null then raise exception '計画の更新が競合しました'; end if;
  return saved;
end $$;

revoke all on function public.save_export_profile(bigint,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.save_export_profile(bigint,jsonb) to authenticated;
commit;
