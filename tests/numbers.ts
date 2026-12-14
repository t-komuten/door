import assert from "node:assert";
import { readFileSync } from "node:fs";
import {
  assetSeries, effectiveWishBudgetYen, isWishWanted, lifePlan, monthlyRateFromAnnual,
  normalizeWishDetails, projectAssets, projectAssetsBreakdown,
  requiredTotalMonthlySavingYen, withWishChoice,
} from "../src/lib/calc";
import { NUMBER_SPECS, WISH_BUDGET_SPECS, parseNumberInput } from "../src/lib/format";
import { SKILL_LABELS } from "../src/lib/types";

// --- 表示年利どおりの式（2026-12-14決定） ---
const input = { currentIncomeYen: 0, currentAssetsYen: 20_000_000, monthlySavingYen: 200_000,
  targetAssetsYen: 100_000_000, years: 10, annualReturnRate: 0.05 };
// 資産2,000万円＋月20万円・年5%・10年＝約6,345万円（積立は月末）
assert.equal(projectAssets(input), 63_450_525);
// 年5%は本当に年5%。年利÷12の月次複利（実効5.12%）へ戻らない。
assert.ok(Math.abs(Math.pow(1 + monthlyRateFromAnnual(0.05), 12) - 1.05) < 1e-12);
assert.equal(projectAssets({ ...input, currentAssetsYen: 10_000_000, monthlySavingYen: 0, years: 1 }),
  10_500_000);
assert.equal(projectAssets({ ...input, monthlySavingYen: 0 }),
  Math.round(20_000_000 * Math.pow(1.05, 10)));
// 0%・0年・マイナス利回り
assert.equal(projectAssets({ ...input, annualReturnRate: 0 }), 20_000_000 + 200_000 * 120);
assert.equal(projectAssets({ ...input, years: 0 }), 20_000_000);
assert.equal(projectAssets({ ...input, currentAssetsYen: 10_000_000, monthlySavingYen: 0,
  years: 1, annualReturnRate: -0.10 }), 9_000_000);
// 内訳は総額と同じ関数で、合計が必ず一致する（マイナス利回りでも）
for (const rate of [0.05, 0, -0.10, 0.30]) {
  const b = projectAssetsBreakdown({ ...input, annualReturnRate: rate });
  assert.equal(b.grownCurrentAssetsYen + b.contributedYen + b.contributionGainYen, b.totalYen);
  assert.equal(b.totalYen, projectAssets({ ...input, annualReturnRate: rate }));
  assert.equal(b.contributedYen, 200_000 * 120);
}
// 必要積立は「総額」。今の積立額を変えても必要総額は変わらず、その額で目標に届く。
const requiredTotal = requiredTotalMonthlySavingYen(input);
assert.equal(requiredTotal, requiredTotalMonthlySavingYen({ ...input, monthlySavingYen: 900_000 }));
assert.ok(projectAssets(input, requiredTotal) >= input.targetAssetsYen);
assert.ok(projectAssets(input, requiredTotal - 1) < input.targetAssetsYen + 200);
assert.equal(requiredTotalMonthlySavingYen({ ...input, targetAssetsYen: 10_000_000 }), 0);
assert.equal(requiredTotalMonthlySavingYen({ ...input, annualReturnRate: 0 }),
  Math.ceil((100_000_000 - 20_000_000) / 120));
assert.ok(projectAssets({ ...input, annualReturnRate: 0 },
  requiredTotalMonthlySavingYen({ ...input, annualReturnRate: 0 })) >= 100_000_000);
// グラフ系列は総額と同じ前提（一定積立なら各年が projectAssets と一致）
const series = assetSeries(
  { currentAssetsYen: 20_000_000, monthlySavingYen: 200_000, annualReturnRate: 0.05 },
  () => 200_000);
assert.equal(series[10].value, projectAssets(input));
assert.equal(series[5].value, projectAssets({ ...input, years: 5 }));
assert.equal(series[0].value, 20_000_000);

// --- H-05 否定選択・願い解除・結果ジャンプ ---
const livingOnly = lifePlan({ age: 35, monthlyLivingYen: 300_000 });
const negated = lifePlan({ age: 35, monthlyLivingYen: 300_000, wishes: {
  house: { choice: "買わない", budgetYen: 40_000_000 },
  car: { choice: "持たない（カーシェア等）", budgetYen: 5_000_000 },
  travel: { choice: "行かない", budgetYen: 1_000_000 },
  education: { choice: "対象なし", budgetYen: 15_000_000 },
  oldage: { choice: "決めていない", budgetYen: 10_000_000 },
  big: { choice: "今はない", budgetYen: 20_000_000 },
} });
assert.equal(negated.lifetimeYen, livingOnly.lifetimeYen);
assert.equal(negated.requiredIncomeYen, livingOnly.requiredIncomeYen);
for (const [key, choice] of [
  ["house", "賃貸でいく"], ["house", "今の家に住み続ける"], ["car", "持たない"],
  ["education", "子どもはいない"], ["big", "特になし"],
] as const) {
  assert.equal(effectiveWishBudgetYen(key, { choice, budgetYen: 1_000_000 }), 0, `${key}/${choice}`);
}
// 選択した時点で保存する予算も0円。願いチップを外す（決めていない）も同じ。
assert.equal(withWishChoice("house", { choice: "買いたい", budgetYen: 40_000_000 }, "買わない").budgetYen, 0);
assert.equal(withWishChoice("travel", { choice: "ある", budgetYen: 1_000_000 }, "決めていない").budgetYen, 0);
assert.equal(withWishChoice("house", { budgetYen: 40_000_000 }, "買いたい").budgetYen, 40_000_000);
// 結果ジャンプで advance() を通らなくても、保存前正規化と計算の両方で残らない。
const jumped = normalizeWishDetails({
  house: { choice: "買わない", budgetYen: 40_000_000 },
  travel: { choice: "年1回", budgetYen: 500_000 },
});
assert.equal(jumped.house?.budgetYen, 0);
assert.equal(jumped.travel?.budgetYen, 500_000);
// 受け皿（どれも違う）と予算だけの旧データは、明示した予算として入れる。
assert.equal(effectiveWishBudgetYen("big", { choice: "どれも違う", budgetYen: 3_000_000 }), 3_000_000);
assert.equal(effectiveWishBudgetYen("house", { budgetYen: 40_000_000 }), 40_000_000);
assert.equal(isWishWanted("house", "買いたい"), true);
assert.equal(isWishWanted("house", "買わない"), false);
assert.equal(isWishWanted("house", "どれも違う"), false);
assert.equal(isWishWanted("house", undefined), false);

// --- 2026-12-14決定: 年齢を入れるまで必要な年収は出さない ---
{
  const missing = lifePlan({
    age: null, monthlyLivingYen: 300_000, pensionMonthlyYen: 150_000,
    spouseIncomeYen: 3_000_000,
    wishes: {
      house: { choice: "買う", budgetYen: 40_000_000 },
      car: { choice: "買い替える", budgetYen: 5_000_000 },
      travel: { choice: "年1回", budgetYen: 500_000 },
    },
  });
  assert.equal(missing.ageMissing, true);
  assert.equal(missing.requiredIncomeYen, null);
  assert.deepEqual(missing.items, []); // 生活費年数・車台数を含む生涯内訳を作らない
  for (const v of [missing.onceYen, missing.yearlyYen, missing.lifetimeYen,
    missing.netLifetimeYen, missing.workingYears, missing.lifeYears]) {
    assert.equal(v, null);
  }
  assert.equal(missing.pensionYen, 150_000 * 12 * 20); // 入力前提そのものは消さない
  const present = lifePlan({ age: 35, monthlyLivingYen: 300_000,
    wishes: { car: { choice: "買い替える", budgetYen: 5_000_000 } } });
  assert.equal(present.ageMissing, false);
  if (!present.ageMissing) {
    assert.equal(present.lifeYears, 50);
    assert.equal(present.workingYears, 30);
    assert.equal(present.lifetimeYen, 300_000 * 12 * 50 + 5_000_000 * 5);
    assert.equal(present.requiredIncomeYen,
      Math.round(present.lifetimeYen / 30 / 0.7));
    assert.ok(present.items.some((i) => i.label === "車（5台分）"));
  }
}

// --- H-10 数値検証 ---
const yenSpec = NUMBER_SPECS.assetsYen;
const okValue = (raw: string, spec = yenSpec) => {
  const r = parseNumberInput(raw, spec);
  assert.equal(r.ok, true, raw);
  return r.ok ? r.value : null;
};
assert.equal(okValue("5000000"), 5_000_000);
assert.equal(okValue("5,000,000円"), 5_000_000);
assert.equal(okValue("５００万円"), 5_000_000);
assert.equal(okValue("500万"), 5_000_000);
assert.equal(okValue("1.2億円"), 120_000_000);
assert.equal(okValue("1億2000万円"), 120_000_000);
assert.equal(okValue("500.5万円"), 5_005_000);
assert.equal(okValue("0"), 0);
assert.equal(okValue(""), null); // 空欄だけが未入力へ戻す
assert.equal(okValue("100000000", NUMBER_SPECS.monthlyYen), 100_000_000);
for (const raw of ["500万円くらい", "abc", "円", "1e7", "-500万円", "500.5円", "999999999999999"]) {
  const r = parseNumberInput(raw, yenSpec);
  assert.equal(r.ok, false, raw); // 不正は null 化せず理由を返す＝元の値を消さない
  if (!r.ok) assert.ok(r.message.includes("元の値はそのまま"), raw);
}
assert.equal(parseNumberInput("100000001", NUMBER_SPECS.monthlyYen).ok, false);
assert.equal(parseNumberInput("6億円", WISH_BUDGET_SPECS.car).ok, false);
assert.equal(okValue("5億円", WISH_BUDGET_SPECS.car), 500_000_000);
const rateSpec = NUMBER_SPECS.annualReturnPercent;
assert.equal(okValue("5", rateSpec), 5);
assert.equal(okValue("4.5%", rateSpec), 4.5);
assert.equal(okValue("-10", rateSpec), -10);
assert.equal(okValue("30", rateSpec), 30);
for (const raw of ["", "30.01", "-10.01", "4.567", "500", "5万円"]) {
  assert.equal(parseNumberInput(raw, rateSpec).ok, false, raw);
}

// --- H-04 スキルカテゴリのフロント／AI／DB一致 ---
const frontCodes = Object.keys(SKILL_LABELS).sort();
const extract = readFileSync("supabase/functions/extract-document/index.ts", "utf8");
const aiLine = /const SKILL_CODES = \[([^\]]+)\]/.exec(extract);
if (!aiLine) throw new Error("SKILL_CODES not found");
const aiCodes = [...aiLine[1].matchAll(/"([a-z_]+)"/g)].map((m) => m[1]).sort();
assert.deepEqual(aiCodes, frontCodes);
const migration = readFileSync("supabase/migrations/0004_invite_test_numbers.sql", "utf8");
const insertBlock = /insert into public\.skill_categories[\s\S]*?on conflict \(code\) do nothing;/
  .exec(migration);
if (!insertBlock) throw new Error("skill_categories insert not found");
const dbCodes = [...insertBlock[0].matchAll(/\('([a-z_]+)',/g)].map((m) => m[1]).sort();
assert.deepEqual(dbCodes, frontCodes);
assert.ok(frontCodes.includes("data") && frontCodes.includes("newbiz"));

// --- H-06 / H-10 の静的回帰（表示の出所、列の分離、既存データを消さない） ---
const app = readFileSync("src/App.tsx", "utf8");
assert.equal(app.includes("assump.targetIncomeYen ?? plan.requiredIncomeYen"), false);
assert.ok(app.includes("const requiredIncome = plan.requiredIncomeYen;"));
assert.ok(app.includes("p_required_income_yen: job.requiredIncomeYen,"));
assert.ok(app.includes("p_target_income_yen: job.assumptions.targetIncomeYen ?? null,"));
assert.equal(app.includes("numOrNull"), false);
assert.ok(migration.includes("required_income_yen_legacy_20261214"));
assert.ok(migration.includes("assumptions ? 'targetIncomeYen'"));
assert.ok(migration.includes(
  "grant execute on function public.save_own_plan(uuid, bigint, int, bigint, bigint, bigint, jsonb)"));
assert.ok(migration.includes("plans.version = p_expected_version"));
assert.equal(/delete\s+from\s+public\.(plans|profiles|salary_history)/i.test(migration), false);
// 2026-12-14 本番で欠けていたカテゴリ外部キーを、一覧外コードでは停止してから補う。
assert.ok(migration.includes("user_skills_category_code_fkey"));
assert.ok(migration.includes("カテゴリ一覧外のコードがあります"));

console.log("all numbers tests passed", { projected: projectAssets(input), requiredTotal });
