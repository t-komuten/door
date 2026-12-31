#!/usr/bin/env bash
# Fresh disposable PostgreSQL cluster only. Use a local socket or CI loopback.
set -euo pipefail
[[ ${PGHOST:?} == /* || $PGHOST == 127.0.0.1 ]]
cd "$(dirname "$0")/../.."
createdb door_schema_test
db=(psql -X -v ON_ERROR_STOP=1 -d door_schema_test)
"${db[@]}" -f tests/postgres/setup.sql
for file in supabase/migrations/000[1-5]_*.sql; do
  "${db[@]}" -f "$file"
done
migration=supabase/migrations/0006_field_states_candidates.sql
"${db[@]}" -f tests/postgres/fixtures.sql -f "$migration" -f tests/postgres/checks.sql

# A second application must stop at preflight, not at an unrelated SQL error.
if result=$("${db[@]}" -f "$migration" 2>&1); then
  echo "Unexpected success applying 0006 twice" >&2
  exit 1
fi
grep -F '0006: field tables or profiles.version already present' <<<"$result"
echo "0006 preflight stopped as expected"

save=supabase/migrations/0007_field_save_rpc.sql
"${db[@]}" -f "$save" -f tests/postgres/field_save.sql
if result=$("${db[@]}" -f "$save" 2>&1); then
  echo "Unexpected success applying 0007 twice" >&2
  exit 1
fi
grep -F '0007: 保存関数が既に存在します' <<<"$result"

"${db[@]}" -f supabase/migrations/0008_field_candidates_rpc.sql \
  -f supabase/migrations/0010_stay_current_housing_cost.sql

car=supabase/migrations/0011_car_payment.sql
if result=$("${db[@]}" -c "begin; insert into auth.users values ('00000000-0000-0000-0000-000000000001');
  insert into plans(user_id,assumptions) values ('00000000-0000-0000-0000-000000000001',
    jsonb_build_object('carPaymentCode','bad'))" -f "$car" 2>&1); then
  echo "0011 accepted invalid existing payment" >&2
  exit 1
fi
grep -F '0011: 既存の車の支払い方が不正です' <<<"$result"
"${db[@]}" -f "$car" -f tests/postgres/field_save.sql -f tests/postgres/field_candidates.sql \
  -f tests/postgres/stay_current.sql -f tests/postgres/car_payment.sql

plan=supabase/migrations/0012_provisional_plan.sql
if result=$("${db[@]}" -c "begin; insert into auth.users values ('00000000-0000-0000-0000-000000000001');
  insert into plans(user_id,assumptions) values ('00000000-0000-0000-0000-000000000001',
    jsonb_build_object('nextStep',jsonb_build_object('reason','理由だけ')))" -f "$plan" 2>&1); then
  echo "0012 accepted a reason without a step" >&2
  exit 1
fi
grep -F '一歩の年月または本文が不正です' <<<"$result"
# 同じ利用者の道が必要。他の利用者の正しい選択では補えない。
first_year="insert into auth.users values ('00000000-0000-0000-0000-000000000012'),('00000000-0000-0000-0000-000000000013');
  insert into plans(user_id,assumptions) values
    ('00000000-0000-0000-0000-000000000012','{\"routePlan\":{\"firstYearCode\":\"confirmed\",\"firstYearWords\":\"確認\"}}'),
    ('00000000-0000-0000-0000-000000000013','{\"routePlan\":{\"firstYearCode\":\"undecided\"}}');
  insert into field_states(user_id,field_key,state,origin,choice_codes) values
    ('00000000-0000-0000-0000-000000000013','route','auto','draft','{transfer}');"
route_row="insert into field_states(user_id,field_key,origin,approved_at,state,choice_codes) values
  ('00000000-0000-0000-0000-000000000012','route','direct',now(),"
for row in "" "$route_row 'confirmed','{}')" "$route_row 'unconfirmed','{internal}')" \
  "$route_row 'confirmed','{internal,combo}')" "$route_row 'confirmed','{bad}')"; do
  if result=$("${db[@]}" -c "begin; $first_year $row" -f "$plan" 2>&1); then
    echo "0012 accepted a first year without one valid route" >&2
    exit 1
  fi
  if [[ $row == *'{bad}'* ]]; then
    grep -F '選択コードまたは組み合わせが不正です' <<<"$result"
  else
    grep -F '0012: 既存の1年確認に対応する道が不正です' <<<"$result"
  fi
done
"${db[@]}" -c "$first_year $route_row 'confirmed','{internal}')" -f "$plan" -f tests/postgres/provisional_plan.sql
# 0012で置き換えた実関数でも、旧4スイートを同じ順序で再実行。
"${db[@]}" -f tests/postgres/field_save.sql -f tests/postgres/field_candidates.sql \
  -f tests/postgres/stay_current.sql -f tests/postgres/car_payment.sql

"${db[@]}" -f tests/postgres/ai_limits.sql

# Separate connections contend for a single user's slot across both kinds.
user_id=00000000-0000-0000-0000-000000000003
"${db[@]}" -c "insert into auth.users values ('$user_id')"
reserve() {
  "${db[@]}" -qAtc "set role service_role;
    select reserve_ai_usage_v2('$user_id','$1',gen_random_uuid(),$2)->>'result'"
}
results=$(reserve coach null & reserve extract "'resume'" & wait)
[[ $(sort <<<"$results") == $'busy\nreserved' ]]
[[ $("${db[@]}" -Atc "select count(*) from ai_usage where user_id='$user_id'") == 1 ]]
echo "0009 concurrent reservations passed"

# 前提確認5点裁定（bundle6c-codex-questions-adjudication.md）裁定②・③
# 6C 契約変更（弱体化ではない）。旧版の検査も上でそのまま実行し、新版では候補登録前後の不変を検査する。
"${db[@]}" -f supabase/migrations/0013_purge_expired_document_candidates.sql \
  -f supabase/migrations/0014_document_candidates.sql \
  -f supabase/migrations/0015_document_confirmation.sql \
  -f supabase/migrations/0016_document_review.sql \
  -f supabase/migrations/0017_document_decline_retry.sql \
  -f tests/postgres/document_confirmation.sql

"${db[@]}" -f supabase/migrations/0018_export_profile.sql -f tests/postgres/export_profile.sql
"${db[@]}" -f tests/postgres/chat_sentence.sql
"${db[@]}" -f supabase/migrations/0019_goals_reflection.sql -f tests/postgres/goals.sql
"${db[@]}" -f supabase/migrations/0020_step_instances.sql -f tests/postgres/goals.sql -f tests/postgres/step_instances.sql

echo '0020 concurrent final check: two connections, same step and version'
owner=00000000-0000-0000-0000-000000000095
"${db[@]}" -v owner="$owner" <<'SQL'
insert into auth.users values (:'owner');
set role authenticated;
set request.jwt.claim.sub=:'owner';
select apply_field_change('next_step',null,null,null,
  '{"state":"confirmed","origin":"direct","value":{"month":"2026-12","text":"役割を広げる条件を、上司に1つ聞く"}}',null,true,false);
select (update_step_instance(month,source_field_version,id,version,1,true,null,true)).version from step_instances;
SQL
last_check() {
  "${db[@]}" -qAt -v owner="$owner" -f tests/postgres/last_check.sql
}
results=$(
  last_check & first=$!
  last_check & second=$!
  wait "$first" || exit 1
  wait "$second" || exit 1
)
echo "$results"
[[ $(sort <<<"$results") == $'completed\nconflict' ]]
"${db[@]}" -v owner="$owner" <<'SQL'
set role authenticated;
set request.jwt.claim.sub=:'owner';
set plpgsql.check_asserts=on;
do $$ begin
  assert (select count(*)=1 from step_instances), 'duplicate or missing step';
  assert (select completed_at is not null and checked_item_ids='{1,2}' and version=3 from step_instances),
    'final check must commit exactly once';
end $$;
SQL
echo '0020 concurrent final check passed'

"${db[@]}" -f supabase/migrations/0021_me.sql -f tests/postgres/me.sql

"${db[@]}" -f supabase/migrations/0022_four_screens.sql -f tests/postgres/four_screens.sql \
  -f tests/postgres/step_instances.sql -f tests/postgres/goals.sql

echo '0022 concurrent draft updates: same owner, session and timestamp'
memo_session=00000000-0000-0000-0000-000000000096
"${db[@]}" -q -v owner="$owner" -v memo="$memo_session" <<'SQL'
set role authenticated;
set request.jwt.claim.sub=:'owner';
select save_weekly_draft(:'memo',current_date,'同じ入力',null);
SQL
draft_update() {
  "${db[@]}" -qAt -v owner="$owner" -v memo="$memo_session" -f tests/postgres/weekly_update.sql
}
results=$(
  draft_update & first=$!
  draft_update & second=$!
  wait "$first" || exit 1
  wait "$second" || exit 1
)
echo "$results"
[[ $(sort <<<"$results") == $'conflict\nupdated' ]]
echo '0022 concurrent draft updates passed'

"${db[@]}" -f supabase/migrations/0023_edit_period_goal.sql -f tests/postgres/edit_period_goal.sql
echo '0023 goal edits passed'
