import assert from "node:assert";
import { readFileSync } from "node:fs";
import {
  FIELD_CODE_RULES, FIELD_KEYS, FIELD_STATES, FIELD_ORIGINS, CONFIDENCES, CANDIDATE_STATUSES,
  originCategory, weakestOrigin, type OriginCategory,
} from "../src/lib/fieldStates";

const sql = readFileSync("supabase/migrations/0006_field_states_candidates.sql", "utf8");
function checkList(column: string, expected: readonly string[], count: number, source=sql) {
  const pattern = new RegExp("check \\(" + column + " in \\(([^)]+)\\)\\)", "g");
  const matches = [...source.matchAll(pattern)];
  assert.equal(matches.length, count, column);
  for (const match of matches) {
    assert.deepEqual(match[1].split(",").map(s => s.trim()), expected.map(s => "'" + s + "'"));
  }
}
// 0006の38項目を維持し、0014で両テーブルに職種だけを追加。
const original = FIELD_KEYS.filter(k => k !== "current_job_title");
checkList("field_key", original, 2);
assert.equal(original.length, 38);
const added = readFileSync("supabase/migrations/0014_document_candidates.sql","utf8");
checkList("field_key", FIELD_KEYS, 2, added);
checkList("state", FIELD_STATES, 1);
checkList("origin", FIELD_ORIGINS, 2);
checkList("confidence", CONFIDENCES, 2);
checkList("status", CANDIDATE_STATUSES, 1);
assert.equal(FIELD_KEYS.length, 39);
assert.ok(!FIELD_ORIGINS.some(origin => String(origin) === "legacy"));

for (const origin of FIELD_ORIGINS) {
  const expected = origin === "document_actual" ? "実績"
    : ["range", "direct", "chat"].includes(origin) ? "回答" : "推定";
  assert.equal(originCategory({ state: "confirmed", origin }), expected);
  assert.equal(originCategory({ state: "unknown", origin }), "未確認");
  assert.equal(originCategory({ state: "unconfirmed", origin }), "未確認");
}
assert.equal(originCategory({ state: "unset", origin: null }), "未確認");
assert.equal(originCategory("legacy"), "以前の入力");
assert.equal(weakestOrigin([]), "未確認");

// 以前の入力は推定より弱く、未確認より強い。入力順に依存しない。
const order: OriginCategory[] = ["実績", "回答", "推定", "以前の入力", "未確認"];
for (const [i, weaker] of order.entries()) {
  for (const stronger of order.slice(0, i + 1)) {
    assert.equal(weakestOrigin([stronger, weaker]), weaker);
    assert.equal(weakestOrigin([weaker, stronger]), weaker);
  }
}

const migration = readFileSync("supabase/migrations/0007_field_save_rpc.sql", "utf8");
const { income_growth, first_year_code, ...carRules } = FIELD_CODE_RULES;
const { car_payment_code, ...originalRules } = carRules;
assert.deepEqual(income_growth.codes, ["declining"]);
assert.deepEqual(first_year_code.codes, ["confirmed","undecided"]);
const planMigration = readFileSync("supabase/migrations/0012_provisional_plan.sql","utf8");
assert.deepEqual(JSON.parse(planMigration.split("$rules$")[1]), FIELD_CODE_RULES);
assert.deepEqual(JSON.parse(migration.split("$rules$")[1]), originalRules);
const carMigration = readFileSync("supabase/migrations/0011_car_payment.sql", "utf8");
assert.deepEqual(JSON.parse(carMigration.split("$rules$")[1]), carRules);
assert.deepEqual(car_payment_code.codes, ["cash", "loan_3y", "loan_5y", "loan_7y"]);
for (const rule of Object.values(FIELD_CODE_RULES)) {
  assert.equal(new Set(rule.codes).size, rule.codes.length);
  for (const code of rule.exclusive) assert.ok((rule.codes as readonly string[]).includes(code));
}
