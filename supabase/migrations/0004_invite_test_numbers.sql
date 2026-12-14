-- D.O.O.R. 招待テスト前必須修正 第2束（数字・入力）: H-04 / H-06 / H-10 の DB 側
--
-- 0003_invite_test_safety.sql の後に適用する。0003 は書き換えない
-- （安全・保存の束と数字の束を、適用履歴の上でも分けて追えるようにするため）。
-- 適用前に docs/invite-test-numbers-preflight.md の事前確認を必ず実行すること。
-- 本番DBの実状態は 2026-12-14 のローカル作業では未確認。
--
-- 既存データの扱い（黙って誤解釈・削除しない）:
--   * 旧フロントは plans.required_income_yen に「本人の年収目標」を入れていた。
--     その値は必要な年収（ルール逆算）とも目標とも断定できないため、
--     required_income_yen_legacy_20261214 へそのまま移して残し、
--     required_income_yen は null に戻す。新しい保存で逆算値が入る。
--     この移し替えは legacy 列を初めて作るときだけ行う（再実行で新しい逆算値を消さない）。
--   * 年収目標の正本は assumptions.targetIncomeYen。plans.target_income_yen は
--     その写しで、列を初めて作るときに assumptions からだけ埋める。
--     legacy 値から目標を推測して埋めることはしない。
--   * 範囲外・形の崩れた既存値があれば、この migration は修正も削除もせず停止する。
--
-- 適用順序: バックアップと事前確認 → 0003 → この migration →
-- Edge Functions（extract-document のスキル一覧）→ 対応フロント。
-- この migration 後・新フロント前の旧画面は、古い形の save_own_plan を呼ぶため
-- 計画を保存できない（上書きより安全側）。利用者が入力しない時間帯を選ぶこと。

begin;

-- ---------------------------------------------------------------------------
-- H-10: assumptions（JSON）内の数値検証。フロント src/lib/format.ts と同じ上限。
-- 未知の項目は将来の追加に備えて通す。既知の数値項目だけ、型・整数・範囲を見る。
-- ---------------------------------------------------------------------------
create or replace function public.door_jsonb_yen_is_valid(p_value jsonb, p_max bigint)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  n numeric;
begin
  if p_value is null then
    return true; -- 項目そのものがない
  end if;
  if jsonb_typeof(p_value) <> 'number' then
    return false;
  end if;
  n := (p_value #>> '{}')::numeric;
  return n = trunc(n) and n >= 0 and n <= p_max;
end;
$$;

create or replace function public.door_plan_assumptions_are_valid(p jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  r record;
  detail jsonb;
  rate jsonb;
begin
  if p is null then
    return true;
  end if;
  if jsonb_typeof(p) <> 'object' then
    return false;
  end if;

  for r in
    select * from (values
      ('targetAssetsYen',   100000000000::bigint),
      ('targetIncomeYen',    10000000000::bigint),
      ('spouseIncomeYen',    10000000000::bigint),
      ('monthlyLivingYen',     100000000::bigint),
      ('pensionMonthlyYen',    100000000::bigint)
    ) as t(key, max_yen)
  loop
    if not public.door_jsonb_yen_is_valid(p -> r.key, r.max_yen) then
      return false;
    end if;
  end loop;

  rate := p -> 'annualReturnRate';
  -- OR の短絡評価は保証されないため、数値でない値を cast しないよう case で順序を固定する。
  -- PL/pgSQL の if 内では case 側の then と混ざらないよう括弧が必須。
  if rate is not null and (case
    when jsonb_typeof(rate) <> 'number' then true
    else (rate #>> '{}')::numeric < -0.10 or (rate #>> '{}')::numeric > 0.30
  end) then
    return false;
  end if;

  if p -> 'wantDetails' is not null then
    if jsonb_typeof(p -> 'wantDetails') <> 'object' then
      return false;
    end if;
    for r in
      select * from (values
        ('house',     10000000000::bigint),
        ('car',         500000000::bigint),
        ('travel',     1000000000::bigint),
        ('education',  5000000000::bigint),
        ('oldage',    10000000000::bigint),
        ('big',       10000000000::bigint)
      ) as t(key, max_yen)
    loop
      detail := p -> 'wantDetails' -> r.key;
      if detail is not null and (
        jsonb_typeof(detail) <> 'object'
        or not public.door_jsonb_yen_is_valid(detail -> 'budgetYen', r.max_yen)
      ) then
        return false;
      end if;
    end loop;
  end if;

  if p -> 'milestones' is not null then
    if jsonb_typeof(p -> 'milestones') <> 'object' then
      return false;
    end if;
    for r in select jsonb_object_keys(p -> 'milestones') as key
    loop
      detail := p -> 'milestones' -> r.key;
      if jsonb_typeof(detail) <> 'object'
        or not public.door_jsonb_yen_is_valid(detail -> 'incomeYen', 10000000000::bigint)
        or not public.door_jsonb_yen_is_valid(detail -> 'assetsYen', 100000000000::bigint)
      then
        return false;
      end if;
    end loop;
  end if;

  return true;
end;
$$;

revoke all on function public.door_jsonb_yen_is_valid(jsonb, bigint)
  from public, anon, authenticated;
revoke all on function public.door_plan_assumptions_are_valid(jsonb)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 停止条件: 範囲外の既存値を黙って修正・削除しない
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from public.profiles
    where (age is not null and age not between 0 and 120)
       or (current_income_yen is not null and current_income_yen not between 0 and 10000000000)
       or (current_assets_yen is not null and current_assets_yen not between 0 and 100000000000)
       or (monthly_saving_yen is not null and monthly_saving_yen not between 0 and 100000000)
  ) then
    raise exception 'profiles に範囲外の数値があります。事前確認手順で判断してから再実行してください（この migration は修正しません）';
  end if;

  if exists (
    select 1 from public.salary_history
    where year not between 1950 and 2100
       or (gross_yen is not null and gross_yen not between 0 and 10000000000)
       or (social_insurance_yen is not null and social_insurance_yen not between 0 and 10000000000)
       or (tax_yen is not null and tax_yen not between 0 and 10000000000)
       or (take_home_yen is not null and take_home_yen not between 0 and 10000000000)
  ) then
    raise exception 'salary_history に範囲外の数値があります。事前確認手順で判断してから再実行してください';
  end if;

  if exists (
    select 1 from public.plans
    where (target_years is not null and target_years not between 1 and 50)
       or (target_assets_yen is not null and target_assets_yen not between 0 and 100000000000)
       or not public.door_plan_assumptions_are_valid(assumptions)
  ) then
    raise exception 'plans に範囲外または形の崩れた数値があります。事前確認手順で判断してから再実行してください';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- H-04: スキルカテゴリをフロント（SKILL_LABELS）・AI（SKILL_CODES）と一致させる。
-- 不足分（data / newbiz を含む）だけを追加し、既存の表示名は上書きしない。
-- ---------------------------------------------------------------------------
insert into public.skill_categories (code, label) values
  ('sales', '営業'),
  ('marketing', 'マーケティング'),
  ('cs', 'CS（カスタマーサクセス・サポート）'),
  ('product', 'プロダクト'),
  ('hr_org', '人事・組織'),
  ('bizdev', '経営企画'),
  ('engineering', '開発・エンジニアリング'),
  ('design', 'デザイン'),
  ('finance', '財務・経理'),
  ('legal', '法務'),
  ('operations', 'オペレーション'),
  ('data', 'データ分析'),
  ('newbiz', '新規事業'),
  ('management', 'マネジメント'),
  ('other', 'その他')
on conflict (code) do nothing;

-- 2026-12-14 本番読み取りで、0001 にあるはずの
-- user_skills.category_code → skill_categories の外部キーが無いことを確認。
-- 無いと画面の直接 insert で一覧外コードを入れられる。既存値が一覧外なら
-- 修正・削除せず停止し、外部キーが既にある環境では何もしない。
do $$
begin
  if exists (
    select 1 from public.user_skills u
    where u.category_code is not null
      and not exists (select 1 from public.skill_categories c where c.code = u.category_code)
  ) then
    raise exception 'user_skills にカテゴリ一覧外のコードがあります。事前確認手順で判断してから再実行してください';
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.user_skills'::regclass
      and confrelid = 'public.skill_categories'::regclass
      and contype = 'f'
  ) then
    alter table public.user_skills
      add constraint user_skills_category_code_fkey
      foreign key (category_code) references public.skill_categories (code);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- H-06: 必要な年収（ルール逆算）と本人の年収目標を分ける
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'plans'
      and column_name = 'required_income_yen_legacy_20261214'
  ) then
    alter table public.plans add column required_income_yen_legacy_20261214 bigint;
    -- 旧値は出所を断定できないため、そのまま legacy に残して逆算列は未設定へ戻す。
    update public.plans
    set required_income_yen_legacy_20261214 = required_income_yen,
        required_income_yen = null
    where required_income_yen is not null;
  end if;

  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'plans'
      and column_name = 'target_income_yen'
  ) then
    alter table public.plans add column target_income_yen bigint;
    -- 正本は assumptions.targetIncomeYen。そこにある値だけを写す。
    update public.plans
    set target_income_yen = (assumptions ->> 'targetIncomeYen')::bigint
    where assumptions ? 'targetIncomeYen';
  end if;
end $$;

comment on column public.plans.required_income_yen is
  'ルール逆算の必要な年収（生涯必要額から）。本人の目標ではない。未逆算は null';
comment on column public.plans.target_income_yen is
  '本人が置いた10年後の年収目標の写し。正本は assumptions.targetIncomeYen';
comment on column public.plans.required_income_yen_legacy_20261214 is
  '2026-12-14以前に required_income_yen へ入っていた出所不明の旧値。表示・計算には使わない';

-- ---------------------------------------------------------------------------
-- H-10: 列の範囲制約（フロント検証の二重防御。広い上限で正当な高額を拒否しない）
-- ---------------------------------------------------------------------------
do $$
declare
  r record;
begin
  for r in
    select * from (values
      ('profiles', 'profiles_age_range',
       'age is null or age between 0 and 120'),
      ('profiles', 'profiles_current_income_range',
       'current_income_yen is null or current_income_yen between 0 and 10000000000'),
      ('profiles', 'profiles_current_assets_range',
       'current_assets_yen is null or current_assets_yen between 0 and 100000000000'),
      ('profiles', 'profiles_monthly_saving_range',
       'monthly_saving_yen is null or monthly_saving_yen between 0 and 100000000'),
      ('salary_history', 'salary_history_year_range',
       'year between 1950 and 2100'),
      ('salary_history', 'salary_history_amounts_range',
       '(gross_yen is null or gross_yen between 0 and 10000000000)'
       || ' and (social_insurance_yen is null or social_insurance_yen between 0 and 10000000000)'
       || ' and (tax_yen is null or tax_yen between 0 and 10000000000)'
       || ' and (take_home_yen is null or take_home_yen between 0 and 10000000000)'),
      ('plans', 'plans_target_years_range',
       'target_years is null or target_years between 1 and 50'),
      ('plans', 'plans_target_assets_range',
       'target_assets_yen is null or target_assets_yen between 0 and 100000000000'),
      ('plans', 'plans_target_income_range',
       'target_income_yen is null or target_income_yen between 0 and 10000000000'),
      -- 逆算値は入力の組み合わせで大きくなり得るため、入力上限より広く取る。
      ('plans', 'plans_required_income_range',
       'required_income_yen is null or required_income_yen between 0 and 1000000000000')
    ) as t(table_name, constraint_name, definition)
  loop
    if not exists (
      select 1 from pg_constraint
      where conname = r.constraint_name
        and conrelid = ('public.' || r.table_name)::regclass
    ) then
      execute format('alter table public.%I add constraint %I check (%s)',
        r.table_name, r.constraint_name, r.definition);
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 計画保存 RPC: 逆算と目標を分けて受け、数値と写しの一致を守る。
-- 所有者・世代（version）の扱いは 0003 のまま変えない。
-- ---------------------------------------------------------------------------
drop function if exists public.save_own_plan(uuid, bigint, int, bigint, bigint, jsonb);

create or replace function public.save_own_plan(
  p_user_id uuid,
  p_expected_version bigint,
  p_target_years int,
  p_target_assets_yen bigint,
  p_required_income_yen bigint,
  p_target_income_yen bigint,
  p_assumptions jsonb
)
returns table (plan_id uuid, plan_version bigint, plan_updated_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or auth.uid() <> p_user_id then
    raise exception 'plan owner does not match authenticated user'
      using errcode = '42501';
  end if;
  if p_assumptions is null or jsonb_typeof(p_assumptions) <> 'object'
     or not public.door_plan_assumptions_are_valid(p_assumptions) then
    raise exception 'assumptions contain a number outside the allowed range'
      using errcode = '22023';
  end if;
  if (p_target_years is not null and p_target_years not between 1 and 50)
     or (p_required_income_yen is not null
         and p_required_income_yen not between 0 and 1000000000000) then
    raise exception 'plan number outside the allowed range' using errcode = '22023';
  end if;
  -- 列は assumptions の写し。食い違う保存は受け付けない。
  if p_target_income_yen is distinct from (p_assumptions ->> 'targetIncomeYen')::bigint
     or p_target_assets_yen is distinct from (p_assumptions ->> 'targetAssetsYen')::bigint then
    raise exception 'plan columns do not match assumptions' using errcode = '22023';
  end if;

  if p_expected_version is null then
    return query
      insert into public.plans (
        user_id, target_years, required_income_yen, target_income_yen,
        target_assets_yen, assumptions, computed_at, version, updated_at
      ) values (
        p_user_id, coalesce(p_target_years, 10), p_required_income_yen,
        p_target_income_yen, p_target_assets_yen, p_assumptions, now(), 1, now()
      )
      on conflict (user_id) do nothing
      returning plans.id, plans.version, plans.updated_at;
  else
    return query
      update public.plans
      set target_years = coalesce(p_target_years, 10),
          required_income_yen = p_required_income_yen,
          target_income_yen = p_target_income_yen,
          target_assets_yen = p_target_assets_yen,
          assumptions = p_assumptions,
          computed_at = now(),
          version = plans.version + 1,
          updated_at = now()
      where plans.user_id = p_user_id
        and plans.version = p_expected_version
      returning plans.id, plans.version, plans.updated_at;
  end if;
end;
$$;

revoke all on function public.save_own_plan(uuid, bigint, int, bigint, bigint, bigint, jsonb)
  from public, anon;
grant execute on function public.save_own_plan(uuid, bigint, int, bigint, bigint, bigint, jsonb)
  to authenticated;

commit;
