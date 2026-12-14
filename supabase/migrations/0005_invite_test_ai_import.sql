-- D.O.O.R. 招待テスト前必須修正 第3束（AI・個人情報）: H-07/H-08 の DB 側
--
-- 0003（安全・保存）・0004（数字・入力）の後に適用する。0003/0004 は書き換えない。
-- 適用前に docs/invite-test-ai-privacy-preflight.md の事前確認を必ず実行すること。
-- 本番DBの実状態は 2026-12-14 のローカル作業では未確認。この SQL はローカルに
-- Postgres が無く未実行であり、適用前の確認と、適用後の合成データ確認が必須。
--
-- AI下書きの取り込みを import_ai_draft の1トランザクションにする:
--   * 経歴・スキル・給与・プロフィールのどれかで失敗したら、全部戻る。
--     「経歴だけ入って再取り込みで重複」を起こさない。
--   * 画面の検証（src/lib/draftImport.ts）を信じ切らず、型・長さ・件数・年/年月・
--     金額範囲・定型の連絡先をここでも確かめる。上限は画面・Edge Function と同じ値。
--   * 重複候補の経歴は、本人が画面で承知した（allow_duplicate）ときだけ入れる。
--   * 同年の給与は、本人が確認したときだけ置き換える。画面で見ていた既存行と
--     状態が変わっていたら止める（源泉徴収の実績を推定で無言置換しない）。
--   * 年不明・額面なし・空の下書きは受け付けない。
--
-- 既存データの扱い（黙って削除・統合しない）:
--   * user_skills に同じ利用者・同じカテゴリが複数ある場合は、どちらを残すか
--     判断できないため、この migration は何も削除せずに停止する。
--   * 経歴の既存重複は履歴として残す（停止も削除もしない）。取り込み時の
--     重複候補判定で、これ以上増やす前に本人へ確認する。
--
-- 適用順序: バックアップと事前確認 → 0003 → 0004 → この migration →
-- Edge Functions → 対応フロント。この migration 後・新フロント前の旧画面は
-- 旧来の直接 insert で取り込めてしまうため、利用者が入力しない時間帯に
-- フロントまで続けて反映すること。

begin;

do $$
begin
  if exists (
    select 1 from public.user_skills
    where category_code is not null
    group by user_id, category_code having count(*) > 1
  ) then
    raise exception 'user_skills に同じ利用者・同じカテゴリの複数行があります。事前確認手順で残す行を決めてから再実行してください（この migration は削除しません）';
  end if;
end $$;

create unique index if not exists user_skills_user_category_unique
  on public.user_skills (user_id, category_code);

-- 2026-12-14 本番読み取りで、0001 にあるはずの salary_history の
-- (user_id, year) 一意制約が無いことを確認。import_ai_draft の
-- on conflict (user_id, year) はこれが無いと実行時に失敗する。
-- 同年複数行があれば、どれを残すか判断できないため削除せず停止する。
do $$
begin
  if exists (
    select 1 from public.salary_history
    group by user_id, year having count(*) > 1
  ) then
    raise exception 'salary_history に同じ利用者・同じ年の複数行があります。事前確認手順で残す行を決めてから再実行してください（この migration は削除しません）';
  end if;
end $$;

create unique index if not exists salary_history_user_year_unique
  on public.salary_history (user_id, year);

-- ---------------------------------------------------------------------------
-- 検証の部品。例外文は画面にそのまま出るため日本語にし、書類内容は含めない。
-- ---------------------------------------------------------------------------
create or replace function public.door_has_identifier(p text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p is not null and (
    translate(p, '０１２３４５６７８９－（）', '0123456789-()')
      ~ '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}'
    or translate(p, '０１２３４５６７８９－（）', '0123456789-()')
      ~ '〒 ?[0-9]{3}-?[0-9]{4}'
    or translate(p, '０１２３４５６７８９－（）', '0123456789-()')
      ~ '(^|[^0-9])0[0-9]{1,4}[-()][0-9]{1,4}[-()][0-9]{3,4}([^0-9]|$)'
    or translate(p, '０１２３４５６７８９－（）', '0123456789-()')
      ~ '(^|[^0-9])0[0-9]{9,10}([^0-9]|$)'
    or translate(p, '０１２３４５６７８９－（）', '0123456789-()')
      ~ '(^|[^0-9])[0-9]{4}[- ][0-9]{4}[- ][0-9]{4}([^0-9]|$)'
    or translate(p, '０１２３４５６７８９－（）', '0123456789-()')
      ~ '(^|[^0-9])[0-9]{12}([^0-9]|$)'
  );
$$;

create or replace function public.door_import_text(p jsonb, p_max int, p_label text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v text;
begin
  if p is null or p = 'null'::jsonb then
    return null;
  end if;
  if jsonb_typeof(p) <> 'string' then
    raise exception '%の形が正しくありません。', p_label using errcode = '22023';
  end if;
  v := btrim(p #>> '{}');
  if v = '' then
    return null;
  end if;
  if length(v) > p_max then
    raise exception '%が長すぎます（%文字まで）。', p_label, p_max using errcode = '22023';
  end if;
  if public.door_has_identifier(v) then
    raise exception '%に連絡先らしき文字列があります。その部分を消してください。', p_label
      using errcode = '22023';
  end if;
  return v;
end;
$$;

create or replace function public.door_import_ym(p jsonb, p_label text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v text;
begin
  v := public.door_import_text(p, 7, p_label);
  if v is null then
    return null;
  end if;
  -- 形が違う文字列を int へ変換しないよう、case で順序を固定する。
  -- PL/pgSQL の if 内では case 側の then と混ざらないよう括弧が必須。
  if (case when v ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
          then substring(v from 1 for 4)::int not between 1950 and 2100
          else true end) then
    raise exception '%は 2020-04 の形（1950〜2100年）で入れてください。', p_label
      using errcode = '22023';
  end if;
  return v;
end;
$$;

create or replace function public.door_import_yen(
  p jsonb, p_label text, p_required boolean, p_max bigint
)
returns bigint
language plpgsql
immutable
set search_path = ''
as $$
declare
  n numeric;
begin
  if p is null or p = 'null'::jsonb then
    if p_required then
      raise exception '%がありません。', p_label using errcode = '22023';
    end if;
    return null;
  end if;
  if jsonb_typeof(p) <> 'number' then
    raise exception '%の形が正しくありません。', p_label using errcode = '22023';
  end if;
  n := (p #>> '{}')::numeric;
  if n <> trunc(n) or n < 0 or n > p_max then
    raise exception '%が範囲外です。', p_label using errcode = '22023';
  end if;
  return n::bigint;
end;
$$;

create or replace function public.door_import_bool(p jsonb, p_label text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p is null or p = 'null'::jsonb then
    return false;
  end if;
  if jsonb_typeof(p) <> 'boolean' then
    raise exception '%の形が正しくありません。', p_label using errcode = '22023';
  end if;
  return (p #>> '{}')::boolean;
end;
$$;

-- 重複候補のキー。会社名が無い経歴は同一性を判定できないので null。
-- 画面側は NFKC 正規化まで行うため、画面のほうが少し広く候補にする。
create or replace function public.door_career_key(
  p_company text, p_title text, p_start text, p_end text
)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_company is null or btrim(p_company) = '' then null
    else lower(regexp_replace(p_company, '[[:space:]　]+', '', 'g'))
      || '|' || lower(regexp_replace(coalesce(p_title, ''), '[[:space:]　]+', '', 'g'))
      || '|' || coalesce(btrim(p_start), '')
      || '|' || coalesce(btrim(p_end), '')
  end;
$$;

revoke all on function public.door_has_identifier(text) from public, anon, authenticated;
revoke all on function public.door_import_text(jsonb, int, text) from public, anon, authenticated;
revoke all on function public.door_import_ym(jsonb, text) from public, anon, authenticated;
revoke all on function public.door_import_yen(jsonb, text, boolean, bigint) from public, anon, authenticated;
revoke all on function public.door_import_bool(jsonb, text) from public, anon, authenticated;
revoke all on function public.door_career_key(text, text, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 取り込み本体。所有者は認証利用者と一致したときだけ書く（0003 と同じ考え方）。
-- ---------------------------------------------------------------------------
create or replace function public.import_ai_draft(p_user_id uuid, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_kind text;
  v_careers jsonb;
  v_skills jsonb;
  v_salary jsonb;
  v_job_title text;
  v_profile_income bigint;
  r record;
  a record;
  v_company text; v_title text; v_start text; v_end text; v_summary text;
  v_achievements jsonb; v_text text; v_key text; v_sort int;
  v_code text; v_note text; v_seen text[] := '{}'; v_count int;
  v_year int; v_mul int; v_max bigint;
  v_gross bigint; v_si bigint; v_tax bigint; v_take bigint; v_source text;
  v_existing_found boolean; v_existing_source text;
  v_careers_inserted int := 0; v_skills_inserted int := 0; v_skills_updated int := 0;
begin
  if auth.uid() is null or auth.uid() <> p_user_id then
    raise exception '利用者を確認できませんでした。' using errcode = '42501';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception '下書きの形が正しくありません。' using errcode = '22023';
  end if;
  v_kind := p_payload ->> 'kind';
  if v_kind is null or v_kind not in ('resume', 'payslip', 'withholding') then
    raise exception '書類の種類が正しくありません。' using errcode = '22023';
  end if;
  v_careers := coalesce(p_payload -> 'careers', '[]'::jsonb);
  v_skills := coalesce(p_payload -> 'skills', '[]'::jsonb);
  v_salary := p_payload -> 'salary';
  if jsonb_typeof(v_careers) <> 'array' or jsonb_typeof(v_skills) <> 'array' then
    raise exception '下書きの形が正しくありません。' using errcode = '22023';
  end if;
  v_job_title := public.door_import_text(p_payload -> 'current_job_title', 200, '今の仕事・役割');
  v_profile_income := public.door_import_yen(
    p_payload -> 'profile_current_income_yen', 'プロフィールの年収', false, 10000000000);

  -- 同じ利用者の並行取り込みを直列化し、重複判定と書き込みの間を空けない。
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text || ':ai_import', 0));

  if v_kind = 'resume' then
    if (v_salary is not null and v_salary <> 'null'::jsonb) or v_profile_income is not null then
      raise exception '経歴の下書きに給与が混ざっています。' using errcode = '22023';
    end if;
    if jsonb_array_length(v_careers) > 20 or jsonb_array_length(v_skills) > 15 then
      raise exception '一度に取り込める件数を超えています。' using errcode = '22023';
    end if;
    if jsonb_array_length(v_careers) = 0 and jsonb_array_length(v_skills) = 0
       and v_job_title is null then
      raise exception '入れる項目がありません。' using errcode = '22023';
    end if;

    select coalesce(max(sort_order), -1) + 1 into v_sort
    from public.careers where user_id = p_user_id;

    for r in
      select value, ordinality
      from jsonb_array_elements(v_careers) with ordinality as t(value, ordinality)
    loop
      if jsonb_typeof(r.value) <> 'object' then
        raise exception '経歴%の形が正しくありません。', r.ordinality using errcode = '22023';
      end if;
      v_company := public.door_import_text(r.value -> 'company_name', 200, '経歴' || r.ordinality || 'の会社名');
      v_title := public.door_import_text(r.value -> 'title', 200, '経歴' || r.ordinality || 'の役職');
      v_start := public.door_import_ym(r.value -> 'start_ym', '経歴' || r.ordinality || 'の開始年月');
      v_end := public.door_import_ym(r.value -> 'end_ym', '経歴' || r.ordinality || 'の終了年月');
      v_summary := public.door_import_text(r.value -> 'summary', 4000, '経歴' || r.ordinality || 'の内容');
      if v_company is null and v_title is null and v_summary is null then
        raise exception '経歴%が空です。', r.ordinality using errcode = '22023';
      end if;
      if v_start is not null and v_end is not null and v_end < v_start then
        raise exception '経歴%の終了が開始より前です。', r.ordinality using errcode = '22023';
      end if;
      -- 配列でない値に jsonb_array_length を当てないよう、case で順序を固定する。
      -- PL/pgSQL の if 内では case 側の then と混ざらないよう括弧が必須。
      if (case when jsonb_typeof(coalesce(r.value -> 'achievements', '[]'::jsonb)) = 'array'
              then jsonb_array_length(coalesce(r.value -> 'achievements', '[]'::jsonb)) > 20
              else true end) then
        raise exception '経歴%の実績は20項目までです。', r.ordinality using errcode = '22023';
      end if;
      v_achievements := '[]'::jsonb;
      for a in
        select value, ordinality
        from jsonb_array_elements(coalesce(r.value -> 'achievements', '[]'::jsonb))
          with ordinality as t(value, ordinality)
      loop
        v_text := public.door_import_text(
          a.value, 1000, '経歴' || r.ordinality || 'の実績' || a.ordinality);
        if v_text is null then
          raise exception '経歴%の実績に空の項目があります。', r.ordinality using errcode = '22023';
        end if;
        v_achievements := v_achievements || to_jsonb(v_text);
      end loop;

      v_key := public.door_career_key(v_company, v_title, v_start, v_end);
      -- このトランザクションで入れた行も見えるため、下書き内の重複もここで止まる。
      if v_key is not null
         and not public.door_import_bool(r.value -> 'allow_duplicate', '重複の確認')
         and exists (
           select 1 from public.careers
           where user_id = p_user_id
             and public.door_career_key(company_name, title, start_ym, end_ym) = v_key
         ) then
        raise exception '経歴%は登録済みと重複する可能性があります。画面を読み込み直して確認してください。',
          r.ordinality using errcode = '22023';
      end if;

      insert into public.careers (
        user_id, company_name, title, start_ym, end_ym, summary, achievements, sort_order
      ) values (
        p_user_id, v_company, v_title, v_start, v_end, v_summary, v_achievements, v_sort
      );
      v_sort := v_sort + 1;
      v_careers_inserted := v_careers_inserted + 1;
    end loop;

    for r in
      select value, ordinality
      from jsonb_array_elements(v_skills) with ordinality as t(value, ordinality)
    loop
      if jsonb_typeof(r.value) <> 'object' then
        raise exception 'スキル%の形が正しくありません。', r.ordinality using errcode = '22023';
      end if;
      v_code := public.door_import_text(r.value -> 'category_code', 50, 'スキルのカテゴリ');
      v_note := public.door_import_text(r.value -> 'note', 1000, 'スキルのメモ');
      if v_code is null or not exists (
        select 1 from public.skill_categories where code = v_code
      ) then
        raise exception 'スキルのカテゴリが不明です。' using errcode = '22023';
      end if;
      if v_code = any (v_seen) then
        raise exception '同じスキルが下書きに2つあります。' using errcode = '22023';
      end if;
      v_seen := v_seen || v_code;

      select count(*) into v_count from public.user_skills
      where user_id = p_user_id and category_code = v_code;
      if v_count > 1 then
        raise exception '登録済みスキルが複数あるため取り込めません。運営者に確認してください。'
          using errcode = '22023';
      elsif v_count = 1 then
        if not public.door_import_bool(r.value -> 'overwrite', 'スキルの置き換え確認') then
          raise exception '登録済みのスキルがあります。画面を読み込み直して確認してください。'
            using errcode = '22023';
        end if;
        -- メモだけ置き換え、level は残す。
        update public.user_skills set note = v_note, source = 'ai_draft'
        where user_id = p_user_id and category_code = v_code;
        v_skills_updated := v_skills_updated + 1;
      else
        insert into public.user_skills (user_id, category_code, note, source)
        values (p_user_id, v_code, v_note, 'ai_draft');
        v_skills_inserted := v_skills_inserted + 1;
      end if;
    end loop;

    if v_job_title is not null then
      insert into public.profiles (user_id, current_job_title, updated_at)
      values (p_user_id, v_job_title, now())
      on conflict (user_id) do update
        set current_job_title = excluded.current_job_title, updated_at = now();
    end if;

  else
    if jsonb_array_length(v_careers) > 0 or jsonb_array_length(v_skills) > 0
       or v_job_title is not null then
      raise exception '給与の下書きに経歴が混ざっています。' using errcode = '22023';
    end if;
    if v_salary is null or jsonb_typeof(v_salary) <> 'object' then
      raise exception '金額の下書きがありません。' using errcode = '22023';
    end if;
    v_year := public.door_import_yen(v_salary -> 'year', '対象年', true, 2100)::int;
    if v_year < 1950 then
      raise exception '対象年は1950〜2100年で入れてください。' using errcode = '22023';
    end if;
    v_mul := case when v_kind = 'payslip' then 12 else 1 end;
    v_max := case when v_kind = 'payslip' then 833333333 else 10000000000 end;
    v_gross := public.door_import_yen(v_salary -> 'gross_yen', '額面', true, v_max);
    v_si := public.door_import_yen(v_salary -> 'social_insurance_yen', '社会保険料', false, v_max);
    v_tax := public.door_import_yen(v_salary -> 'tax_yen', '税金', false, v_max);
    v_take := public.door_import_yen(v_salary -> 'take_home_yen', '手取り', false, v_max);
    v_source := v_salary ->> 'source';
    if v_source is distinct from
       (case when v_kind = 'payslip' then 'ai_payslip_estimate' else 'ai_withholding' end) then
      raise exception '記録の出所が書類の種類と合いません。' using errcode = '22023';
    end if;
    if v_profile_income is not null
       and (v_kind <> 'payslip' or v_profile_income <> v_gross * 12) then
      raise exception 'プロフィールの年収が下書きの推定と合いません。' using errcode = '22023';
    end if;

    select coalesce(source, '') into v_existing_source from public.salary_history
    where user_id = p_user_id and year = v_year;
    v_existing_found := found;
    if v_existing_found is distinct from
         public.door_import_bool(v_salary -> 'existing_expected', '既存記録の確認')
       or (v_existing_found
           and v_existing_source is distinct from coalesce(v_salary ->> 'expected_existing_source', '')) then
      raise exception '収入の記録が、画面で見ていた状態と変わっています。読み込み直して確認してください。'
        using errcode = '22023';
    end if;
    if v_existing_found
       and not public.door_import_bool(v_salary -> 'overwrite_confirmed', '置き換えの確認') then
      raise exception '%年の記録が登録済みです。置き換えの確認が必要です。', v_year
        using errcode = '22023';
    end if;

    insert into public.salary_history (
      user_id, year, gross_yen, social_insurance_yen, tax_yen, take_home_yen, source
    ) values (
      p_user_id, v_year, v_gross * v_mul,
      case when v_si is null then null else v_si * v_mul end,
      case when v_tax is null then null else v_tax * v_mul end,
      case when v_take is null then null else v_take * v_mul end,
      v_source
    )
    on conflict (user_id, year) do update
      set gross_yen = excluded.gross_yen,
          social_insurance_yen = excluded.social_insurance_yen,
          tax_yen = excluded.tax_yen,
          take_home_yen = excluded.take_home_yen,
          source = excluded.source;

    if v_profile_income is not null then
      insert into public.profiles (user_id, current_income_yen, updated_at)
      values (p_user_id, v_profile_income, now())
      on conflict (user_id) do update
        set current_income_yen = excluded.current_income_yen, updated_at = now();
    end if;
  end if;

  return jsonb_build_object(
    'kind', v_kind,
    'careers_inserted', v_careers_inserted,
    'skills_inserted', v_skills_inserted,
    'skills_updated', v_skills_updated,
    'salary_year', v_year
  );
end;
$$;

revoke all on function public.import_ai_draft(uuid, jsonb) from public, anon;
grant execute on function public.import_ai_draft(uuid, jsonb) to authenticated;

commit;
