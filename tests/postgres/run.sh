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
"${db[@]}" -f "$plan" -f tests/postgres/provisional_plan.sql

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
