// IA2 裁定8・9：遷移先は計画、チャット表示名はAIと話す。検証する導線は維持。
// Appや保存先に触れず、実部品の初期描画を合成Snapshotで検査する。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

const server = await createServer({
  configFile: false, envFile: false, esbuild: { jsx: "automatic" },
  server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true },
});
try {
  const { PlanSummary, MoneyPage } = await server.ssrLoadModule("/src/components/PlanSummary.tsx");
  const { MoneyBreakdown } = await server.ssrLoadModule("/src/components/MoneyBreakdown.tsx");
  const { EMPTY_PROFILE } = await server.ssrLoadModule("/src/lib/userData.ts");
  const { moneySummary } = await server.ssrLoadModule("/src/lib/moneySummary.ts");
  const { fieldDisplay } = await server.ssrLoadModule("/src/lib/fieldDisplay.ts");
  // 仕様変更に伴う更新：グラフと前提は独立した詳細画面で検査する。
  const { SavedEvidence, incomeRatio, checkpointFigures } = await server.ssrLoadModule("/src/components/PlanEvidence.tsx");
  const { livingComparison } = await server.ssrLoadModule("/src/components/ProvisionalPlan.tsx");
  const evidence = initial => renderToStaticMarkup(createElement(SavedEvidence,{m:moneySummary(initial,"2026-01")}));
  const now = new Date(2026,0,1);
  function render(initial, callbacks = {}) {
    const props = { initial, now, client: {}, ...callbacks };
    const summary = renderToStaticMarkup(createElement(PlanSummary, props));
    // IA再決定：独立タブを廃止。閉じた画面と同じMoneyViewで展開内容を合わせて検査する。
    const content = renderToStaticMarkup(createElement(MoneyPage, {props}, view => createElement(MoneyBreakdown,{view})));
    const breakdown = summary + content;
    // デザイン裁定7：統合した内訳だけ目安の行を外す。別画面の evidence() は従来どおり検査する。
    assert.doesNotMatch(content,/計算上の目安|計算したライン/);
    assert.doesNotMatch(summary, /<h1/);
    assert.match(summary, /aria-expanded="false".*お金の内訳/s);
    assert.doesNotMatch(summary,/mp-next|先月を振り返る|ここまでできたら完了/);
    for (const html of [summary, breakdown]) {
      assert.doesNotMatch(html, /平均|準備中|65歳の到達点|仮の数字は置いていません|今のペースで届く計算です|10年かけて上がり|needs_confirmation|yearly_1|NaN|Infinity/);
      assert.doesNotMatch(html, /<button[^>]*disabled/);
      // 仕様変更に伴う更新：末尾の操作注記を廃止。
      assert.doesNotMatch(html, /答えた数字や前提は、触るとその1つだけ直せます。/);
    }
    return { summary, breakdown };
  }
  const empty = { profile:null, assumptions:{}, fieldStates:[], profileVersion:null, plan:null };
  const first = render(empty);
  // 仕様変更に伴う更新：内訳への導線の有無を改称後も検査。
  assert.doesNotMatch(first.summary, /お金の内訳を見る|根拠を見る|チャット|足りないもの|<svg|約0万円/);
  assert.doesNotMatch(first.breakdown, /生涯に必要なお金|合計に入れていないもの/);
  const noop = () => {};
  const links = render(empty, { onEntrance:noop, onQuestion:noop, tabs:"内訳タブ", onSummary:noop });
  assert.match(links.summary, /最初から、チャットで答えてみる/);
  // 仕様変更に伴う更新（裁定6）：共通タブを残して重複リンクを除く。
  assert.match(links.summary, /内訳タブ/);
  assert.doesNotMatch(links.summary, /お金の内訳を見る ›|計画 ›/);
  // IA統合後はタブ間の戻りリンクが不要。
  assert.doesNotMatch(links.breakdown, /‹ まとめ|‹ 計画/);
  for (const age of [null,40,50,51,54,55,56,59,60,62,63,64,65,68,80,85,86]) {
    const initial = { ...empty, profile: { ...EMPTY_PROFILE, age, current_income_yen:5000000, current_assets_yen:1000000 },
      assumptions: { monthlyLivingYen:200000, importantValues:["海のそば"], incomeGrowthYenPerYear:100000,
        wantDetails:{ travel:{choice:"年1回", budgetYen:100000},education:{choice:"大学まで応援",budgetYen:900000} } } };
    const { summary, breakdown } = render(initial);
    assert.doesNotMatch(summary,/仮案から、計画を完成させる|届き方を考える/);
    const m = moneySummary(initial, "2026-01");
    // 仕様変更に伴う更新：資産と現在額は内訳のみ、目安・段差と64歳終点は詳細のみ。
    const detail = evidence(initial);
    // IA統合：比較は閉じた状態でも読め、推移と前提は展開時だけ。
    assert.match(summary,/10年後の資産.*お金の内訳/s);
    assert.doesNotMatch(summary,/mp-chart|これまでの伸び|ライン/);
    // 仕様変更に伴う更新（裁定3）：元本があっても積立未回答なら額を出さず、明示0円なら出す。
    assert.match(breakdown,/class="asset-unanswered">まだ答えていない</);
    assert.ok(!breakdown.includes(m.assets.forecast.text));
    assert.doesNotMatch(render({...initial,profile:{...initial.profile,monthly_saving_yen:0}}).breakdown,/asset-unanswered/);
    assert.ok(render({...initial,profile:{...initial.profile,monthly_saving_yen:0}}).breakdown.includes(m.assets.forecast.text));
    // IA統合：積立未回答では資産の棒は無く、年収の棒だけが該当時に出る。
    assert.equal((summary.match(/class="mp-bars"/g)??[]).length,Number(!!m.income?.required));
    assert.doesNotMatch(summary.split("10年後の資産").at(-1),/mp-bars/);
    if (m.income) {
      assert.ok(detail.includes(m.income.goal) && detail.includes(m.income.required));
      for(const html of [summary,breakdown]) assert.ok(html.includes(m.income.required));
    }
    assert.equal(detail.includes('<svg class="mp-chart"'), age !== null && age < 65);
    assert.equal(breakdown.includes("60歳以降の収入"), age !== null && age < 60);
    assert.doesNotMatch(detail,/ライン|mp-legend|mp-grid/);
    assert.equal(detail.includes("計算上の目安の64歳の年"), age >= 56 && age < 65);
    // B1：計算上の目安の段差を除き、必要年収の段差は維持。
    if (age >= 51 && age < 60) assert.equal(detail.match(/<svg class="mp-chart".*?<\/svg>/s)?.[0].match(/<path d="[^"]+V/g)?.length, 1);
    if (age === null) assert.doesNotMatch(breakdown, /mp-stack/);
    if (age === 40) {
      assert.match(breakdown,/旅行（年10万円 × 45年）/);
      assert.match(breakdown,/教育/);
      const paid = render({ ...initial, profile:{...initial.profile,current_assets_yen:500000000} });
      // 仕様変更に伴う更新：支払い済みでも絵は表示し、グラフは引き続き非表示。
      assert.doesNotMatch(paid.summary, /<svg class="mp-chart"|約0万円/);
      assert.doesNotMatch(evidence({...initial,profile:{...initial.profile,current_assets_yen:500000000}}), /mp-chart|約0万円/);
      assert.match(paid.summary,/まかなえる計算/);
    }
  }
  const ordinary = { ...empty, profile: { ...EMPTY_PROFILE, age: 40 }, assumptions: { monthlyLivingYen: 200000 } };
  const noSpending = render({ ...ordinary, assumptions: { monthlyLivingYen: 0 } });
  assert.match(noSpending.breakdown, /金額の入った支出がまだ無いので、必要な年収は出していません。/);
  assert.doesNotMatch(noSpending.breakdown, /生涯に必要なお金|必要な年収は、まだ出していません/);
  for (const current_income_yen of [null, 0]) {
    const short = render({ ...ordinary, profile: { ...EMPTY_PROFILE, age: 64, current_income_yen } });
    for (const screen of Object.values(short)) assert.doesNotMatch(screen, /64歳の年の年収として置いています/);
  }

  // 要確認だけ・家賃未反映だけ・予算なし希望もある場合を区別する。
  for (const details of [{ car: { choice: "どれも違う" } }, { house: { choice: "賃貸でいく" } }]) {
    for (const budgetLater of [true, false]) {
      const wantDetails = budgetLater ? { ...details, travel: { choice: "年1回" } } : details;
      const s = { ...ordinary, assumptions: { ...ordinary.assumptions, wantDetails } };
      for (const linked of [true, false]) {
        const { summary } = render(s, linked ? { tabs:"内訳タブ" } : {});
        // 仕様変更に伴う更新：内訳に進めるときだけ新しい案内を表示。
        const note = (budgetLater ? "ほかにも、" : "") + "合計に入れていないものがあります。" +
          (linked ? "内訳を見ると分かります。" : "");
        assert.ok(summary.includes("<p>" + note + "</p>"));
        assert.equal(summary.includes("内訳を見ると分かります。"), linked);
      }
    }
  }
  for (const age of [65, 85]) {
    for (const current_income_yen of [null, 0, 5000000]) {
      for (const assumptions of [{}, { monthlyLivingYen: 0 }, { monthlyLivingYen: 200000 }]) {
        const initial = { ...empty, profile: { ...EMPTY_PROFILE, age, current_income_yen }, assumptions };
        const screens = render(initial, { onQuestion: noop });
        for (const html of Object.values(screens)) {
          const buttons = html.match(/<button\b[^>]*>.*?<\/button>/gs) ?? [];
          const rows = buttons.filter(button => button.includes("今の年収"));
          // 仕様変更に伴う更新：IA統合で現年収の編集は差の位置へ。展開しても1行だけ。
          assert.equal(rows.length, current_income_yen === null ? 0 : 1);
          if (rows.length) assert.ok(rows[0].includes(current_income_yen ? "500万円" : "0円"));
        }
        if (current_income_yen === null && assumptions.monthlyLivingYen !== undefined)
          // 仕様変更に伴う更新：改称後も退職後に不要な1問を出さない。
          assert.doesNotMatch(screens.summary, /足りないものを1つだけ聞く|1つだけ答える/);
      }
    }
    const zeros = render({ ...ordinary, profile: { ...EMPTY_PROFILE, age },
      assumptions: { monthlyLivingYen: 200000, pensionMonthlyYen: 0, spouseIncomeYen: 0 } });
    assert.doesNotMatch(zeros.breakdown, /この計算には入っていません/);
  }
  const { startDraft } = await server.ssrLoadModule("/src/lib/fieldSave.ts");
  const savedTZ = process.env.TZ;
  try {
    process.env.TZ = "Asia/Tokyo";
    for (const [instant,expected] of [["2025-12-31T14:59:59Z","2025-12"],["2025-12-31T15:00:00Z","2026-01"]]) {
      const { localMonth } = await server.ssrLoadModule("/src/lib/moneySummary.ts");
      const m = moneySummary(empty,localMonth(new Date(instant)));
      assert.equal(startDraft(m.f.next_step,m.defs.next_step).month,expected);
    }
  } finally {
    if (savedTZ === undefined) delete process.env.TZ;
    else process.env.TZ = savedTZ;
  }

  const row = (field_key,choice_codes=[],state="confirmed") => ({field_key,choice_codes,state,origin:"direct",version:1});
  const { PlanRoad, roadLead } = await server.ssrLoadModule("/src/components/PlanRoad.tsx");
  const { scenesFor, MissingBudgets } = await server.ssrLoadModule("/src/components/PlanScenes.tsx");
  const { FIELD_CODE_RULES } = await server.ssrLoadModule("/src/lib/fieldStates.ts");
  const { planRoutes, routeFigures } = await server.ssrLoadModule("/src/lib/planRoutes.ts");
  const { conditions, flow, verdict } = await server.ssrLoadModule("/src/lib/provisionalPlan.ts");
  const { StepGuide, stepGoal } = await server.ssrLoadModule("/src/components/StepGuide.tsx");
  const { story, fundingSteps } = await server.ssrLoadModule("/src/lib/planWords.ts");
  const model = (...fieldStates) => moneySummary({...empty,fieldStates},"2026-01");
  // 複数の未定額は各1文。否定、未選択、明示0円には足さない。
  const omissionsText = m => renderToStaticMarkup(createElement(MissingBudgets,{m}));
  const missingText="は、金額がまだ決まっていないため、この目安には入っていません。";
  assert.equal(omissionsText(model(row("wish_travel",["yearly_1"]),row("wish_oldage",["rural_slow"]))),
    "<p>旅行"+missingText+"</p><p>老後のゆとり"+missingText+"</p>");
  assert.equal(omissionsText(model(row("wish_travel",["no_travel"]))),"");
  assert.equal(omissionsText(model(row("housing",["stay_current"]))),"<p>住まい"+missingText+"</p>");
  assert.equal(omissionsText(moneySummary({...empty,assumptions:{housingRent:{currentHomeMonthlyYen:0}},
    fieldStates:[row("housing",["stay_current"])]},"2026-01")),"");
  const omissions = ["not_buy","no_travel","no_children","not_applicable","nothing","other"];
  for (const key of ["housing","wish_car","wish_travel","wish_education","wish_oldage","wish_big"]) {
    for (const code of FIELD_CODE_RULES[key].codes) {
      const pictures = scenesFor(model(row(key,[code])));
      assert.deepEqual(pictures.map(s=>s.code),omissions.includes(code)?[]:[code],key+"/"+code);
      for (const picture of pictures) assert.ok(picture.title && picture.text);
      for(const state of ["undecided","unconfirmed"]) assert.deepEqual(scenesFor(model(row(key,[code],state))),[]);
    }
    const custom = {...row(key,["other"]),own_words:"合成の希望"};
    assert.deepEqual(scenesFor(model(custom)).map(s=>s.title),["合成の希望"]);
  }
  const school = row("wish_education",["public"]);
  for (const [code,extra] of [["want","留学の希望も、応援する。"],["if_wished","本人が望めば、留学も応援する。"],["not_thinking",""]]) {
    assert.equal(scenesFor(model(school,row("education_abroad",[code])))[0].text,
      "公立を中心に、学びたい気持ちを支える。"+extra);
  }
  const many = [row("housing",["buy","second_home"]),row("wish_travel",["yearly_1"]),school];
  const summary = render({...empty,fieldStates:many}).summary;
  assert.equal(summary.match(/class="scene-art"/g).length,4);
  // 仕様変更に伴う更新：IA再決定で一歩はホームのみ。絵の後の目安を維持。
  assert.match(summary,/この計画.*scene-grid.*この暮らしの目安.*income-gap/s);
  const sample = (age, income=5000000, growth=0) => moneySummary({...ordinary,
    profile:{...ordinary.profile,age,current_income_yen:income},
    assumptions:{monthlyLivingYen:200000,incomeGrowthYenPerYear:growth},
    fieldStates:[row("age"),row("monthly_living"),row("income_after_60",["keep"]),...many]},"2026-01");
  const m = sample(40);
  const c = conditions(m.f.route);
  // 仕様変更に伴う更新（裁定10）：前提の短縮後も月額の12倍以外の支出が入ると示す。
  const priced={...ordinary,profile:{...ordinary.profile,current_income_yen:5000000}};
  assert.doesNotMatch(render(priced).summary,/月額の12倍/);
  assert.match(evidence(priced),/<h2>前提<\/h2><ul><li>税金や社会保険料を引く前の額<\/li><li>月額の12倍に、大きな支出も含む額/);
  // 仕様変更に伴う更新（裁定2・3・6・8・9・10・14）：撮影時の合成条件で実額と表示額を別々に検査。
  const transfer = (growth, upliftYen) => ({...ordinary,
    profile:{...ordinary.profile,current_income_yen:5000000,current_assets_yen:0},
    assumptions:{monthlyLivingYen:200000,housingRent:{currentHomeMonthlyYen:50000},
      wantDetails:{travel:{budgetYen:100000},big:{budgetYen:300000}},wishTiming:{big:"within_5y"},
      incomeGrowthYenPerYear:growth,routePlan:{upliftYen}},
    fieldStates:[row("age"),row("current_income"),row("current_assets"),row("monthly_living"),
      row("income_after_60",["keep"]),row("housing",["stay_current"]),row("wish_travel",["yearly_1"]),
      row("wish_oldage",["rural_slow"]),row("wish_big",["learning"]),row("income_growth"),row("route",["transfer"])]});
  // graph-growth-spec.md §3：転職の上乗せは23年のうち全額換算22年。仮案の実額と概算を更新。
  const okRoute=transfer(100000,2464286);
  const facts=evidence(okRoute);
  // A1・A3：年額の見出しと成長の説明語だけ変更。
  assert.match(facts,/約510万円.*伸ばす分　年 約250万円.*この目安には入っていません。/s);
  // 修正ラウンド2：裁定14は範囲の限定のみ。前回の読み違いを訂正し、仕様書2-10どおり
  // クリップされた差だけにオレンジ #e4572e を許可する。他の要素では引き続き禁止。
  const gapFill=/<path [^>]*clip-path="url\(#[^)]+\)"[^>]*fill="#e4572e"[^>]*>/;
  assert.match(facts,gapFill);
  assert.doesNotMatch(facts.replace(gapFill,""),/#e4572e/);
  assert.doesNotMatch(facts,/約537万円|2,464,286円|<small>回答<|置き方|>1年目</);
  assert.match(facts,/60〜64歳も、60歳前と同じ年収.*85歳までの45年、月20万円の暮らし/s);
  const shown=render(okRoute);
  // デザイン裁定5：月額と道名を残し、同じ必要額を差カードの紺の棒に移す。
  assert.match(shown.summary,/月20万円ほど.*選んだ道：転職する.*income-gap.*今の年収.*mp-bars.*必要な年収<.*約800万円.*width:100%/s);
  assert.equal(shown.summary.match(/約800万円/g)?.length,1);
  assert.doesNotMatch(shown.summary.split("income-gap")[0],/必要な年収/);
  // 裁定8・9：見出しは計算結果と編集行の先頭。重複する前提だけを除く。
  assert.match(shown.breakdown,/year-table.*<h2>計算の流れ<.*必要な年収.*伸ばす分.*<h2>前提<.*85歳までの45年、月20万円の暮らし.*<h2>内訳を直す<.*今の資産.*60歳以降の収入.*60歳前と同じ/s);
  assert.doesNotMatch(shown.breakdown,/60〜64歳も、60歳前と同じ年収/);
  for (const age of [40,56]) {
    for (const current_income_yen of [null,0]) {
      const item={...ordinary, profile:{...ordinary.profile,age,current_income_yen}};
      const term=age===40 ? "10年目" : "64歳";
      const {breakdown}=render(item);
      assert.ok(breakdown.includes(current_income_yen===null ?
        "今の年収が入ると、"+term+"の年収の目安か、この時期のお金をどう用意するかの問いが出ます。仮の年収は置いていません。" :
        "今の年収が0円なので、"+term+"の年収の目安は出していません。"));
      assert.match(evidence(item),/計算上の目安の/);
    }
  }
  assert.doesNotMatch(shown.summary,/この目安には|選んだ道の10年目/);
  // IA統合：資産比較が前提より先。金額と前提の期待値は不変。
  assert.match(shown.breakdown,/年 約300万円.*asset-unanswered.*年金・配偶者の手取りは計算に入れていません。.*60歳前と同じ/s);
  assert.doesNotMatch(shown.breakdown,/あと年|約0円|積立は入っていないので/);
  // 裁定④：前提は選んだ道の線があるときだけ。0円を指定した場合は表示しない。
  const premise="選んだ道で伸ばす分は、効き始めの年から3年かけて全額まで効いていく形です";
  const growthLead="『転職する』で届くために必要な成長の線です。伸び分は3年目から、3年かけて少しずつ効いていきます。";
  assert.ok(facts.includes(premise) && facts.includes(growthLead));
  for (const noLine of [priced,transfer(100000,0),transfer(null,1000000)]) {
    const html=evidence(noLine);
    assert.ok(!html.includes(premise) && !html.includes("<th>選んだ道</th>"));
  }
  const roadPlan=moneySummary(okRoute,"2026-01");
  const roadRoutes=planRoutes(roadPlan.result,roadPlan.input,"transfer",roadPlan.f.route.upliftYen);
  const checkpoints=checkpointFigures(roadPlan,roadRoutes);
  // B1：非表示にした列の1年目の固定額は表示モデルで検証を続ける。
  assert.equal(checkpoints.rows[0].line,"約540万円");
  const road=renderToStaticMarkup(createElement(PlanRoad,{m:roadPlan,marks:flow(roadPlan).marks,figures:checkpoints}));
  assert.doesNotMatch(road,/見込み|予測|あなた|届き方|置き方/);
  // 仕様§3・§7：転職の3年目は1/3、5年目から全額。道と詳細の列が同じ節目の額になる。
  assert.deepEqual(checkpoints.rows.map(p=>p.chosen),["約510万円","約620万円","約797万円","約850万円"]);
  for (const {year,chosen} of checkpoints.rows) {
    assert.ok(road.includes(year+"年目・"+(39+year)+"歳の年</h3><div>年収 "+chosen+"</div>"));
    assert.ok(facts.includes("<td>"+chosen+"</td></tr>"));
  }
  const gapRoute=transfer(0,1000000);
  const gapPlan=moneySummary(gapRoute,"2026-01");
  const option=planRoutes(gapPlan.result,gapPlan.input,"transfer",1000000).option;
  // 仕様§3：同じ100万円を保存しても段階適用で必要額が増え、差の表示も変わる。
  assert.deepEqual([option.required,option.offered,option.difference],[3396104,1000000,2396104]);
  assert.ok(evidence(gapRoute).includes(premise) && !evidence(gapRoute).includes(growthLead));
  // A1〜A3：差と本人の額を混同せず、どちらも概数で示す。
  assert.match(evidence(gapRoute),/あと年 約240万円 伸ばすと届く計算です/);
  assert.match(evidence(gapRoute),/伸ばす分　年 約100万円/);
  assert.doesNotMatch(facts.match(/<svg class="mp-chart".*?<\/table>/s)[0],/計算上の目安|<circle/);
  assert.doesNotMatch(facts,/毎年同じ幅で上がる形|自分で置いた10年後の年収とは別です/);
  assert.doesNotMatch(evidence(gapRoute),/年目が決めています/);
  const phrases=["今と同じくらいの暮らし","今よりも少し豊かな暮らし","今より豊かな暮らし","今よりぐっと豊かな暮らし"];
  for (const [index,boundary] of [1.25,1.5,2].entries()) {
    assert.equal(livingComparison(boundary),phrases[index]);
    assert.equal(livingComparison(boundary+0.000001),phrases[index+1]);
  }
  assert.equal(livingComparison(3128/1800),phrases[2]);
  assert.equal(incomeRatio(m),m.result.actual.requiredYen/5000000);
  for(const plan of [sample(40,0),sample(40,null),sample(null),sample(65)]) {
    assert.equal(incomeRatio(plan),null);
    assert.equal(livingComparison(incomeRatio(plan)),null);
  }
  const missing=model();
  assert.equal(roadLead(planRoutes(missing.result,missing.input),"baseline",c),null);
  const reached=sample(40,9000000);
  // m1：上乗せなしで届く場合は転職の効果と誤解されないよう、根拠・詳細と同じ現職の到達文を検査する。
  assert.equal(roadLead(planRoutes(reached.result,reached.input,"transfer"),"transfer",c),
    "これまでの伸びが続いた場合、今の仕事のままで生涯の合計に届く計算です。");
  // 裁定③：未達時は現職のみ見込み、上乗せの道は計算。管理職を避ける場合も含む全7名称で固定。
  // A2：全7名称の接続を維持し、選んだ道の不足額を冒頭にも出す。
  const { minimumText } = await server.ssrLoadModule("/src/lib/moneyAmounts.ts");
  const expert = {...c,exclusion_codes:["no_management"]};
  for (const [key,preferences,phrase] of [
    ["baseline",c,"今の仕事を続ける道では"],
    ["internal",c,"社内で役割を広げる道では"],
    ["combo",c,"社内で役割＋副業・複業の道では"],
    ["transfer",c,"転職する道では"],
    ["independent",{...c,direction_codes:["independent"]},"起業・独立する道では"],
    ["internal",expert,"社内で専門性を深める道では"],
    ["combo",expert,"社内で専門性＋副業・複業の道では"],
  ]) {
    const routes = planRoutes(m.result,m.input,key,key === "baseline" ? null : 1);
    const e = routes.option;
    assert.equal(roadLead(routes,key,preferences),phrase+(key==="baseline" ? "、10年目の目安に、まだ届かない見込みです。" :
      "、あと年 "+minimumText(e.difference,e.required,e.offered)+" 伸ばす分が足りず、10年目の目安にまだ届かない計算です。"));
  }
  // 仕様§3・裁定③：段階適用後の必要額と1円不足の境界で、新しい到達文と未達文を検査。
  for (const [amount,gap] of [[1331169,0],[1331168,1]]) {
    const r = planRoutes(m.result,m.input,"transfer",amount);
    assert.equal(r.option.difference,gap);
    assert.equal(roadLead(r,"transfer",c),gap ? "転職する道では、あと年 約1円 伸ばす分が足りず、10年目の目安にまだ届かない計算です。" : growthLead);
    assert.equal(verdict(r,"transfer",c).includes("差は消さずに"),!!gap);
    assert.equal(roadLead(r,"check",c),null);
  }
  for (const [age,income,growth] of [[40,5000000,0],[40,9000000,0],[40,9000000,-1000000],[40,5000000,null],[55,9000000,0],[56,9000000,0],[63,9000000,0],[64,9000000,0]]) {
    const plan=sample(age,income,growth);
    const r=planRoutes(plan.result,plan.input,"baseline");
    const lead=roadLead(r,"baseline",c);
    if (age>55 || growth===null) assert.equal(lead,null);
    else assert.match(lead,r.kind==="reaches"?/望む暮らしに届く見込みです。/:/まだ届かない見込みです。/);
    const road=renderToStaticMarkup(createElement(PlanRoad,{m:plan,marks:flow(plan).marks,figures:routeFigures(plan.result,plan.input,r)}));
    // 仕様変更に伴う更新：年収画面は現在地と終点だけ。旗と付記は道のみ、暮らしの再掲なし。
    assert.doesNotMatch(road,/その暮らしの中身|家を買って暮らす/);
    const incomeRoad=renderToStaticMarkup(createElement(PlanRoad,{m:plan,marks:flow(plan).marks,figures:null,income:true}));
    assert.match(incomeRoad,/今の仕事を続けた見込み.*road-track.*現在地/s);
    assert.doesNotMatch(incomeRoad,/ライン|今月の一歩は|計算上の目安|road-flag|12倍/);
    // 仕様変更に伴う更新（裁定4）：年収画面に次の地点の強調を付けない。
    assert.doesNotMatch(incomeRoad,/data-next="true"/);
    assert.match(road,/data-next="true"/);
    assert.equal(incomeRoad.match(/road-stop/g).length,2);
    assert.ok(incomeRoad.includes(age>55?"64歳の年":"10年目"));
    assert.equal(road.match(/次はここ/g).length,1);
    assert.equal(road.match(/road-flag/g).length,1);
    if(age>55) {
      assert.doesNotMatch(road,/10年目/);
      assert.equal(road.match(/・64歳の年/g).length,1);
    }
  }
  // 仕様変更に伴う更新：裁定7。通常・短期とも1年目だけを示し、本人の文も維持。
  for (const [key,year] of [["baseline",3],["internal",3],["combo",3],["transfer",3],["independent",5],["check",null]]) {
    const words=story(key,[],false,"10年目の仕事",0);
    const goal=stepGoal(key,c,words,false);
    if(year) {
      assert.equal(goal,"1年目『"+words.milestones[0][0]+"』につながる一歩です。");
      assert.doesNotMatch(goal,/3年目|5年目|通って/);
      const short=story(key,[],false,"64歳の年の仕事",0);
      assert.equal(stepGoal(key,c,short,false,year-1),"1年目『"+short.milestones[0][0]+"』につながる一歩です。");
      const one=stepGoal(key,c,short,false,1,"本人の言葉");
      assert.match(one,/1年目『本人の言葉』につながる一歩です。$/);
      assert.doesNotMatch(one,/3年目|5年目|通って/);
    }
    else assert.match(goal,/道を選ぶ前に、これまでの伸びを確かめる/);
    for(const [label,reason] of words.steps) {
      const html=renderToStaticMarkup(createElement(StepGuide,{goal,label,reason,routed:true}));
      assert.ok(html.includes(label) && html.includes(reason) && html.includes("step-item"));
    }
  }
  for (const dir of [[],["undecided"],["stay"],["specialist"],["transfer"],["independent"],["challenge"],["stay","challenge"]]) {
    const words=story(undefined,dir,false,"10年目の仕事");
    const goal=stepGoal(undefined,{...c,direction_codes:dir},words,false);
    for (const [label,reason] of [...words.steps,...fundingSteps]) {
      assert.match(renderToStaticMarkup(createElement(StepGuide,{goal,label,reason,routed:false})),/step-item">[^<]+た<\/span>/);
    }
  }
  // 仕様変更に伴う更新：60歳の段差と両方の金額は詳細で照合。
  const enoughPlan = {...ordinary,profile:{...ordinary.profile,age:52,current_income_yen:5100000,current_assets_yen:0},
    assumptions:{monthlyLivingYen:102000},fieldStates:[row("income_after_60",["seventy_percent"])]};
  const enough = render(enoughPlan);
  assert.match(evidence(enoughPlan),/その7割の約352万円/);
  assert.match(evidence(enoughPlan),/357万円/);
  // デザイン裁定7・9：内訳では目安の357万円だけ削除。別画面・計算値と60歳以降の固有額は維持。
  assert.doesNotMatch(enough.summary,/357万円/);
  assert.equal(moneySummary(enoughPlan,"2026-01").income.goal,"357万円");
  assert.doesNotMatch(enough.breakdown,/357万円|60歳から64歳までの年収は、7割/);
  assert.match(enough.breakdown,/その7割の約352万円.*内訳を直す.*60歳以降の収入.*7割/s);
  assert.doesNotMatch(enough.summary,/<svg/);
  const car = {
    ...ordinary, profile:{...ordinary.profile,current_income_yen:5000000,current_assets_yen:0},
    assumptions:{monthlyLivingYen:200000,carPaymentCode:"cash",wishTiming:{car:"within_1y"},
      wantDetails:{car:{budgetYen:3000000},education:{budgetYen:1},big:{budgetYen:1}}},
    fieldStates:[row("age"),row("income_after_60",["keep"]),row("monthly_living"),row("wish_car",["maintain"]),
      row("wish_education",["public"]),row("wish_big",["learning"])],
  };
  const occurrences = (html,text) => html.split(text).length-1;
  const buttons = html => html.match(/<button\b[^>]*>.*?<\/button>/gs) ?? [];
  for (const [amount,state,premise] of [
    [1,"confirmed","入れた今の資産は、全部を計画に使えるものとして、すでに計算に入っています。"],
    [0,"confirmed","今の資産は0円で置いています。"],
    [1,"unknown","今の資産は分からないままなので、計算には入れていません。"],
    [1,"unconfirmed","今の資産は、この項目を開いて決めるまで、計算に入れていません。"],
    [null,"unset","今の資産は、まだ計算に入れていません。"],
  ]) {
    const screens = render({...car,profile:{...car.profile,current_assets_yen:amount},
      fieldStates:[...car.fieldStates,row("current_assets",[],state)]});
    const full = "この時期のお金は、どう用意しますか。資産から" + (state==="confirmed" && amount ? "、ほかにも" : "") +
      "用意できる分はありますか。借りる分はありますか。時期をずらせるもの、金額を変えられるものはありますか。" +
      "収入のあてはありますか。どれか1つに決めなくても大丈夫です。この問いへの答えは、まだ数字には入れていません。";
    // 仕様変更に伴う更新：長い問いを箇条書きにする。項目の全文と並びも従来どおり照合。
    const fundingHtml = html => html.replace(/<ul class="funding-points">(.*?)<\/ul>/gs,
      (_,items)=>"<p>"+items.replace(/<\/?li>/g,"")+"</p>");
    for (const [screen,page] of Object.entries(screens)) {
      assert.match(page,/<ul class="funding-points"><li>この時期のお金は、どう用意しますか。<\/li>/);
      const html=fundingHtml(page);
      assert.equal(occurrences(html,full),1);
      assert.equal(occurrences(html,"まず、この時期のお金をどう用意するかを見ます。"),1);
      const summary = screen === "summary";
      // IA統合：展開時も上の問いと前提・編集チップは1組。未確認時だけ編集行にも注記がある。
      assert.equal(occurrences(html,premise),1 + Number(!summary && state==="unconfirmed"));
      assert.doesNotMatch(html,/今の資産は要確認/);
      // 仕様変更に伴う更新（裁定10）：作り手の表現だけを短縮し、資金繰りの条件を維持。
      assert.doesNotMatch(html,/置き方/);
      assert.ok(html.includes("必要な年収は約780万円です。今の年収から毎年同じ幅で上がる形では、今年（40歳の年）の支出の積み重ねが傾きを決めます。" +
        "まず、この時期のお金をどう用意するかを見ます。</p>" + "<p>" + premise + "</p>" + "<p>" + full + "</p>"));
      // 仕様変更に伴う更新：資金繰りの車の挿絵と詳細グラフを区別。
      // 仕様変更に伴う更新：改称後も資金の問いでは到達点を表示しない。
      assert.doesNotMatch(html,/3,220万|32,142,858|計算したライン|計算上の目安の10年目|計算上の目安の64歳の年|mp-pill|mp-grid|<svg class="mp-chart"|<table|おすすめ|推奨/);
      for (const b of buttons(html)) assert.doesNotMatch(b,/借りる|収入のあて|約780万円|mp-result|mp-amount/);
    }
    const chips = fundingHtml(screens.summary).split(full+"</p>")[1].split("</div>")[0];
    assert.deepEqual(buttons(chips).map(b => b.replace(/<[^>]+>/g,"")),["今の資産 ✎","続けたい暮らし ✎","車 ✎"]);
    assert.deepEqual(buttons(fundingHtml(screens.breakdown).split(full+"</p>")[1].split("</section>")[0]), buttons(chips));
    assert.ok(screens.breakdown.includes("車（10年ごとに5回分）　現金"));
    assert.doesNotMatch(screens.breakdown,/金利は含めていません/);
  }
  for (const [carPaymentCode,label] of [[null,"5年ローン（仮案）"],["loan_3y","3年ローン"],["loan_5y","5年ローン"],["loan_7y","7年ローン"]]) {
    const s = {...car,assumptions:{...car.assumptions,carPaymentCode},fieldStates:car.fieldStates.map(r =>
      r.field_key==="wish_car" ? row("wish_car",["two_cars"]) : r)};
    const {summary,breakdown} = render(s);
    assert.ok(breakdown.includes("車（2台分の合計を、10年ごとに5回分）　"+label));
    assert.equal(occurrences(breakdown,"金利は含めていません。"),1);
    assert.equal(occurrences(breakdown,"計算期間の最後を越える返済分は、最後の年にまとめて入れています。"),Number(carPaymentCode==="loan_7y"));
    // 仕様変更に伴う更新：到達点は詳細画面で照合。
    assert.match(evidence(s),/約750万円/);
    // 仕様変更に伴う更新：詳細の実額・目盛・線・終点・表を確認し、凡例の行を禁止。
    const detail=evidence(s);
    assert.doesNotMatch(summary,/mp-chart|year-table/);
    const ticks = [...detail.matchAll(/<text x="50"[^>]*>([^<]+)<\/text>/g)].map(match => match[1]);
    // B1：軸と表は表示を残す系列に合わせる。到達点の金額自体は上で検査。
    assert.deepEqual(moneySummary(s,"2026-01").income.axis,["0円","約380万円","約750万円"]);
    assert.deepEqual(ticks,["0円","約360万","約710万"]);
    assert.match(detail,/<svg class="mp-chart".*?stroke="#8a93a8" stroke-width="2" stroke-dasharray="3 4".*?<text [^>]*>必要な年収<\/text>.*?>10年目<\/text>.*?<\/svg>.*?<table class="year-table".*?計算上の目安の10年目/s);
    assert.equal(occurrences(detail,">約750万</"),0);
    assert.doesNotMatch(detail,/mp-legend|#e4572e|gap-amount|gap-legend/);
    for (const html of [summary,breakdown]) for (const b of buttons(html))
      assert.doesNotMatch(b,/約750万円|約710万円|mp-result|mp-amount|働く年数|生涯に必要なお金/);
  }
  const lone = { ...car,assumptions:{monthlyLivingYen:200000,wantDetails:{car:{budgetYen:3000000}}},
    fieldStates:[row("wish_car",["other"])] };
  assert.equal(occurrences(render(lone).breakdown,"時期を決めていないもの（車）"),1);
  for (const timing of [null,"timing_undecided"]) {
    for (const budgetYen of [null,0,3000000]) {
      for (const carPaymentCode of [null,"cash","loan_3y","loan_5y","loan_7y"]) {
        // 未設定は保存キーがなく、読み取り後の timing が null になる。
        const s = {...lone,assumptions:{...lone.assumptions,carPaymentCode,wishTiming:timing ? {car:timing} : {},
          wantDetails:{car:{budgetYen}}}};
        const m = moneySummary(s,"2026-01");
        assert.equal(m.f.wish_car.timing,timing);
        assert.equal(m.f.wish_car.carPaymentCode,carPaymentCode);
        const status = fieldDisplay(m.f.wish_car,m.defs.wish_car);
        const {summary,breakdown} = render(s);
        for (const text of [status.value,...status.help,m.wishes[0].answer,summary,breakdown])
          assert.doesNotMatch(text,/現金|年ローン|金利は含めていません/);
        assert.equal(occurrences(breakdown,"時期を決めていないもの（車）"),Number(!!budgetYen));
      }
    }
  }
  for (const [carPaymentCode,label] of [[null,"5年ローン（仮案）"],["cash","現金"],["loan_3y","3年ローン"]]) {
    const s = {...lone,assumptions:{...lone.assumptions,carPaymentCode,wishTiming:{car:"within_3y"}}};
    const m = moneySummary(s,"2026-01");
    assert.ok(fieldDisplay(m.f.wish_car,m.defs.wish_car).value.includes(label));
    assert.ok(m.wishes[0].answer.includes(label));
    const {breakdown} = render(s);
    assert.ok(breakdown.includes("車　"+label));
    assert.equal(occurrences(breakdown,"金利は含めていません。"),Number(carPaymentCode!=="cash"));
  }
  for (const state of ["undecided","unknown","unset","confirmed"]) {
    const s = {...car,fieldStates:[row("wish_car",state==="confirmed"?["no_car"]:[],state)]};
    assert.doesNotMatch(render(s).breakdown,/現金|年ローン/);
  }
  for (const choice of ["2台持ち","買い替える"]) {
    const s = {...car,assumptions:{...car.assumptions,carPaymentCode:choice==="2台持ち"?"cash":"bad",
      wantDetails:{car:{choice,budgetYen:3000000}}},fieldStates:[]};
    assert.doesNotMatch(render(s).breakdown,/10年ごとに|5年ローン（仮案）/);
  }
  for (const [age,state] of [[70,"unconfirmed"],[70,null],[70,"zero"]]) {
    const s = {...empty,profile:{...EMPTY_PROFILE,age},assumptions:state?{monthlyLivingYen:state==="zero"?0:12}:{},
      fieldStates:state==="unconfirmed"?[row("monthly_living",[],state)]:[]};
    const m = moneySummary(s,"2026-01");
    assert.match(m.defs.pension_monthly.description,/いま受け取っている年金/);
    for (const html of Object.values(render(s))) {
      assert.match(html,/<h2>必要な年収<\/h2>/);
      assert.equal(occurrences(html,"65歳まで働く前提の逆算なので、ここでは必要な年収を出していません。"),1);
      assert.doesNotMatch(html,/選んだ暮らしと、いま置いている分|答えた希望|金額の入った支出|必要な年収はまだ/);
    }
  }
  assert.equal(occurrences(render({...ordinary,assumptions:{},fieldStates:[row("age",[],"unconfirmed")]}).summary,
    "答えていないものがあっても、計画はこのまま眺められます。"),1);
  for (const [state,text] of [["unknown","続けたい暮らしは分からないままなので、"],
    ["unconfirmed","続けたい暮らしは、この項目を開いて決めるまで、"]]) {
    assert.equal(occurrences(render({...ordinary,fieldStates:[row("monthly_living",[],state)]}).summary,text),1);
  }
  const house = {...ordinary,assumptions:{...ordinary.assumptions,housingRent:{rentUntilPurchaseYen:2000}},
    fieldStates:[row("housing",["buy"])]};
  const only = render(house,{tabs:"内訳タブ"}).summary;
  assert.doesNotMatch(only,/ほかにも、/);
  // 仕様変更に伴う更新：内訳への案内は引き続き1回だけ。
  assert.equal(occurrences(only,"合計に入れていないものがあります。内訳を見ると分かります。"),1);
  // IA再決定：一歩の部分入力時の非表示条件をホームでも検査。
  const {GoalArea} = await server.ssrLoadModule("/src/components/GoalArea.tsx");
  for (const nextStep of [{month:"2026-01"},{text:"一歩"},{month:"bad",text:"一歩"}]) {
    assert.doesNotMatch(renderToStaticMarkup(createElement(GoalArea,{initial:{...empty,assumptions:{nextStep}},now,client:{}})),/まだ置いていません|今月の一歩は、まだ決めていません/);
  }
  const assets = {...ordinary,profile:{...ordinary.profile,current_assets_yen:1000000},
    assumptions:{...ordinary.assumptions,targetAssetsYen:2000000,annualReturnRate:0}};
  // 仕様変更に伴う更新：未回答と0円を区別し、明示0円で従来の比率・差額を維持。差は灰色。
  assert.doesNotMatch(render(assets).summary,/mp-bars|いまのペースの見込み/);
  // 仕様変更に伴う更新：内訳でのみ明示0円の比較・積立未確認時の除外を検査。
  assert.doesNotMatch(render(assets).breakdown,/mp-bars|いまのペースの見込み/);
  assets.profile.monthly_saving_yen=0;
  const bars = render(assets).breakdown;
  assert.match(bars,/class="mp-bars".*?width:50%.*?width:50%.*?width:100%/);
  assert.match(bars,/目標を直す・外す/);
  const css = readFileSync("src/styles.css","utf8");
  // 裁定5・6：金額行を棒の間に入れたため、棒の差分だけに同じ灰色を指定する。
  assert.match(css,/\.mp-bars > div\[aria-hidden\] span \+ span\s*\{\s*background: #8a93a8;/);
  const assetCard=render(assets).summary.split("10年後の資産（")[1].split("</section>")[0];
  assert.match(assetCard,/mp-amount.*いまのペースの見込みとの差は約100万円です。.*いまのペースの見込み<.*約100万円.*mp-bars.*自分で決めた資産目標.*200万円.*width:100%/s);
  assert.doesNotMatch(assetCard,/出どころ：回答|（10年後）/);
  assert.doesNotMatch(css,/\.mp-[^{]+\{[^}]*\scolor:\s*#e4572e/);
  for (const current_assets_yen of [0,2000000,2500000]) {
    const html = render({...assets,profile:{...assets.profile,current_assets_yen}}).breakdown;
    assert.match(html,current_assets_yen === 0 ? /mp-bars.*?width:0%.*?width:100%/ : /mp-bars.*?width:100%.*?width:0%/);
    assert.doesNotMatch(html,/オレンジが差です。/);
    assert.equal(html.includes("いまのペースの見込みとの差は"),current_assets_yen === 0);
  }
  for (const monthly_saving_yen of [5000,0,null,"bad"]) {
    const saving = render({...assets,profile:{...assets.profile,monthly_saving_yen},fieldStates:[row("monthly_saving",[],"unconfirmed")]});
    assert.doesNotMatch(saving.summary,/積立の元本|積立が運用で|今の資産だけが/);
    for (const html of [saving.breakdown]) {
      assert.doesNotMatch(html,/積立の元本|積立が運用で|毎月の積立は要確認/);
      // 仕様変更に伴う更新（裁定3）：未確認でも金額・重複説明を出さず、確認の案内は一度だけ。
      assert.doesNotMatch(html,/今の資産だけが/);
      assert.match(html,/asset-unanswered">まだ答えていない</);
      assert.equal(occurrences(html,"この項目を開いて決めるまで、計算に入れていません。"),1);
    }
  }
  // IA：2組の横棒は従来の正本の円額からのみ作る。表示の丸めで小差を消さない。
  const both = {...assets,profile:{...assets.profile,current_income_yen:4000000}};
  const required = moneySummary(both,"2026-01").result.actual.requiredYen;
  for (const yen of [0,4000000,required-1,required,required+1]) {
    const snapshot = {...both,profile:{...both.profile,current_income_yen:yen}};
    const { summary } = render(snapshot);
    const scale = Math.max(yen,required);
    const bars = [...summary.matchAll(/<div class="mp-bars".*?<\/div><\/div>/gs)];
    assert.equal(bars.length,2);
    assert.deepEqual([...bars[0][0].matchAll(/width:([0-9.e+-]+)%/g)].map(m=>Number(m[1])),
      [yen,Math.max(0,required-yen),required].map(n=>n/scale*100));
    assert.equal(summary.includes("今の年収で足りる"),yen>=required);
    assert.match(bars[1][0],/width:50%.*width:50%.*width:100%/);
    assert.ok(summary.indexOf("plan-scenes") < bars[0].index && bars[1].index < summary.indexOf("お金の内訳"));
  }
  const noAge = render({...both,profile:{...both.profile,age:null}}).summary;
  assert.doesNotMatch(noAge,/mp-bars|必要な年収 約|見込みとの差|目標に届いています/);
  for (const snapshot of [
    {...both,profile:{...both.profile,current_assets_yen:null}},
    {...both,assumptions:{...both.assumptions,targetAssetsYen:null}}
  ]) {
    const {summary}=render(snapshot);
    assert.equal((summary.match(/class="mp-bars"/g)??[]).length,1);
    assert.doesNotMatch(summary,/見込みとの差|目標に届いています/);
  }
  console.log("moneyScreens tests passed");
} finally {
  await server.close();
}
