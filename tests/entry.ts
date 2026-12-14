import assert from "node:assert";
import { assetSeries, lifePlan, precisionLevel, projectAssets, requiredTotalMonthlySavingYen } from "../src/lib/calc";
import { unknownAmounts } from "../src/lib/coachCheck";
import { buildCareerHtml, buildResumeHtml } from "../src/lib/exportDocs";

// 資産見込み: 2,000万 + 月20万・年5%・10年 ≈ 6,345万円（表示年利どおり・月末積立。詳細は tests/numbers.ts）
const input = { currentIncomeYen: 0, currentAssetsYen: 20_000_000, monthlySavingYen: 200_000,
  targetAssetsYen: 100_000_000, years: 10, annualReturnRate: 0.05 };
const projected = projectAssets(input);
assert.ok(projected > 63_000_000 && projected < 65_000_000, `projected=${projected}`);
const req = requiredTotalMonthlySavingYen(input);
assert.ok(req > 420_000 && req < 450_000, `required=${req}`);
assert.equal(projectAssets({ ...input, annualReturnRate: 0, monthlySavingYen: 0 }), 20_000_000);

// 金額チェック: 入力にある金額は通し、無い金額は弾く
assert.deepEqual(unknownAmounts("差は3,600万円です", [36_000_000]), []);
assert.deepEqual(unknownAmounts("月50万円に上げましょう", [200_000]), [500_000]);
assert.deepEqual(unknownAmounts("金額の話はしません", [200_000]), []);

// 出力: 匿名版で氏名・会社名が伏せられる
const exp = {
  name: "山田太郎", anonymous: true, includeIncome: false,
  careers: [{ company_name: "秘密株式会社", title: "部長", start_ym: "2020-04", end_ym: null,
    summary: "事業を伸ばした", achievements: ["■実績", "・売上を伸ばした"], sort_order: 0 }],
  skills: [{ category_code: "management", level: 4, note: "組織づくり", source: "manual" }],
  salary: [], exportProfile: { education: "○○大学 卒業", selfPr: "粘り強い" },
  dateLabel: "2026年12月13日",
};
const career = buildCareerHtml(exp);
assert.ok(!career.includes("山田太郎") && !career.includes("秘密株式会社"));
assert.ok(career.includes("A社") && career.includes("●●●●○") && career.includes("■実績"));
const resume = buildResumeHtml({ ...exp, anonymous: false });
assert.ok(resume.includes("山田太郎") && resume.includes("秘密株式会社"));

// 生涯逆算: 生活費月30万×12×50年=1.8億、家4,000万 → 生涯2.2億、必要年収=2.2億÷35÷0.7
const lp = lifePlan({ age: 35, monthlyLivingYen: 300_000,
  wishes: { house: { budgetYen: 40_000_000 } } });
assert.equal(lp.lifetimeYen, 220_000_000);
assert.equal(lp.onceYen, 40_000_000);
assert.equal(lp.yearlyYen, 180_000_000);
assert.equal(lp.requiredIncomeYen, Math.round(220_000_000 / 30 / 0.7));
assert.equal(lifePlan({ age: 35 }).requiredIncomeYen, null);
assert.equal(precisionLevel([true, false, false, false]).label, "ざっくり");
assert.equal(precisionLevel([true, true, true, true]).label, "精密");
const series = assetSeries({ currentAssetsYen: 0, monthlySavingYen: 100_000, annualReturnRate: 0 },
  () => 100_000);
assert.equal(series[10].value, 12_000_000);

console.log("all logic tests passed", { projected, req });
