// Appや保存先に触れず、実部品の初期描画を合成Snapshotで検査する。
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

const server = await createServer({
  configFile: false, envFile: false, esbuild: { jsx: "automatic" },
  server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true },
});
try {
  const { PlanSummary } = await server.ssrLoadModule("/src/components/PlanSummary.tsx");
  const { MoneyBreakdown } = await server.ssrLoadModule("/src/components/MoneyBreakdown.tsx");
  const { EMPTY_PROFILE } = await server.ssrLoadModule("/src/lib/userData.ts");
  const { moneySummary } = await server.ssrLoadModule("/src/lib/moneySummary.ts");
  const now = new Date(2026,0,1);
  function render(initial, callbacks = {}) {
    const props = { initial, now, client: {}, ...callbacks };
    const summary = renderToStaticMarkup(createElement(PlanSummary, props));
    const breakdown = renderToStaticMarkup(createElement(MoneyBreakdown, props));
    assert.doesNotMatch(summary, /<h1/);
    assert.match(breakdown, /<h1>お金の内訳/);
    for (const html of [summary, breakdown]) {
      assert.doesNotMatch(html, /平均|準備中|65歳の到達点|仮の数字は置いていません|今のペースで届く計算です|10年かけて上がり|needs_confirmation|yearly_1|NaN|Infinity/);
      assert.doesNotMatch(html, /<button[^>]*disabled/);
      assert.match(html, /答えた数字や前提は、触るとその1つだけ直せます。/);
    }
    return { summary, breakdown };
  }
  const empty = { profile:null, assumptions:{}, fieldStates:[], profileVersion:null, plan:null };
  const first = render(empty);
  assert.doesNotMatch(first.summary, /根拠を見る|チャット|足りないもの|<svg|約0万円/);
  assert.doesNotMatch(first.breakdown, /生涯に必要なお金|合計に入れていないもの/);
  const noop = () => {};
  const links = render(empty, { onEntrance:noop, onQuestion:noop, onBreakdown:noop, onSummary:noop });
  assert.match(links.summary, /最初から、チャットで答えてみる/);
  assert.match(links.summary, /根拠を見る/);
  assert.match(links.breakdown, /‹ まとめ/);
  for (const age of [null,40,50,51,54,55,56,59,60,62,63,64,65,68,80,85,86]) {
    const initial = { ...empty, profile: { ...EMPTY_PROFILE, age, current_income_yen:5000000, current_assets_yen:1000000 },
      assumptions: { monthlyLivingYen:200000, importantValues:["海のそば"], incomeGrowthYenPerYear:100000,
        wantDetails:{ travel:{choice:"年1回", budgetYen:100000},education:{choice:"大学まで応援",budgetYen:900000} } } };
    const { summary, breakdown } = render(initial);
    const m = moneySummary(initial, "2026-01");
    for (const html of [summary, breakdown]) {
      assert.ok(html.includes(m.assets.forecast.text));
      assert.doesNotMatch(html, /mp-bars|これまでの伸び/);
      if (m.income) assert.ok(html.includes(m.income.goal) && html.includes(m.income.required));
    }
    assert.equal(summary.includes("<svg"), age !== null && age < 65);
    assert.equal(breakdown.includes("60歳以降の収入"), age !== null && age < 60);
    assert.equal(summary.includes("65歳までの目標年収"), age >= 56 && age < 65);
    if (age >= 51 && age < 60) assert.equal(summary.match(/<path d="[^"]+V/g)?.length, 2);
    if (age === null) assert.doesNotMatch(breakdown, /mp-stack/);
    if (age === 40) {
      assert.match(breakdown,/旅行（年10万円 × 45年）/);
      assert.match(breakdown,/教育/);
      const paid = render({ ...initial, profile:{...initial.profile,current_assets_yen:500000000} });
      assert.doesNotMatch(paid.summary, /<svg|約0万円/);
      assert.match(paid.summary,/まかなえる計算/);
    }
  }
  console.log("moneyScreens tests passed");
} finally {
  await server.close();
}
