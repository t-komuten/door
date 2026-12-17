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
  const { PlanSummary } = await server.ssrLoadModule("/src/components/PlanSummary.tsx");
  const { MoneyBreakdown } = await server.ssrLoadModule("/src/components/MoneyBreakdown.tsx");
  const { EMPTY_PROFILE } = await server.ssrLoadModule("/src/lib/userData.ts");
  const { moneySummary } = await server.ssrLoadModule("/src/lib/moneySummary.ts");
  const { fieldDisplay } = await server.ssrLoadModule("/src/lib/fieldDisplay.ts");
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
    assert.doesNotMatch(summary,/仮案から、計画を完成させる|届き方を考える/);
    const m = moneySummary(initial, "2026-01");
    for (const html of [summary, breakdown]) {
      assert.ok(html.includes(m.assets.forecast.text));
      assert.doesNotMatch(html, /mp-bars|これまでの伸び/);
      if (m.income) assert.ok(html.includes(m.income.goal) && html.includes(m.income.required));
    }
    assert.equal(summary.includes("<svg"), age !== null && age < 65);
    assert.equal(breakdown.includes("60歳以降の収入"), age !== null && age < 60);
    assert.equal(summary.includes("計算したラインの64歳の年"), age >= 56 && age < 65);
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
        const { summary } = render(s, linked ? { onBreakdown: noop } : {});
        const note = (budgetLater ? "ほかにも、" : "") + "合計に入れていないものがあります。" +
          (linked ? "根拠を見ると分かります。" : "");
        assert.ok(summary.includes("<p>" + note + "</p>"));
        assert.equal(summary.includes("根拠を見ると分かります。"), linked);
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
          assert.equal(rows.length, current_income_yen === null ? 0 : 1);
          if (rows.length) assert.ok(rows[0].includes(current_income_yen ? "500万円" : "0円"));
        }
        if (current_income_yen === null && assumptions.monthlyLivingYen !== undefined)
          assert.doesNotMatch(screens.summary, /足りないものを1つだけ聞く/);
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
  const enough = render({...ordinary,profile:{...ordinary.profile,age:52,current_income_yen:5100000,current_assets_yen:0},
    assumptions:{monthlyLivingYen:102000},fieldStates:[row("income_after_60",["seventy_percent"])]});
  assert.match(enough.breakdown,/その7割の約352万円/);
  assert.match(enough.breakdown,/357万円/);
  assert.match(enough.summary,/357万円/);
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
    for (const [screen,html] of Object.entries(screens)) {
      assert.equal(occurrences(html,full),1);
      const summary = screen === "summary";
      // 内訳では未確認の前提行だけが同じ文言。調達の問いには前提文を重ねない。
      assert.equal(occurrences(html,premise),Number(summary || state==="unconfirmed"));
      assert.doesNotMatch(html,/今の資産は要確認/);
      assert.ok(html.includes("必要な年収は約780万円です。今の年収から毎年同じ幅で上げる置き方では、今年（40歳の年）の支出の積み重ねが傾きを決めます。" +
        "まず、この時期のお金をどう用意するかを見ます。</p>" + (summary ? "<p>" + premise + "</p>" : "") + "<p>" + full + "</p>"));
      assert.doesNotMatch(html,/3,220万|32,142,858|計算したラインの10年目|計算したラインの64歳の年|mp-pill|mp-grid|<svg|<table|おすすめ|推奨/);
      for (const b of buttons(html)) assert.doesNotMatch(b,/借りる|収入のあて|約780万円|mp-result|mp-amount/);
    }
    const chips = screens.summary.split(full+"</p>")[1].split("</div>")[0];
    assert.deepEqual(buttons(chips).map(b => b.replace(/<[^>]+>/g,"")),["今の資産 ✎","続けたい暮らし ✎","車 ✎"]);
    assert.doesNotMatch(screens.breakdown.split(full+"</p>")[1].split("</section>")[0],/mp-chip/);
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
    assert.match(summary,/約750万円/);
    assert.match(summary,/<svg/);
    const ticks = [...summary.matchAll(/<text x="50"[^>]*>([^<]+)<\/text>/g)].map(match => match[1]);
    assert.deepEqual(ticks,["0円","約380万","約750万"]);
    assert.match(summary,/<span>必要な年収<\/span><\/div><div class="mp-grid">/);
    assert.equal(occurrences(summary,">約750万</"),2);
    assert.doesNotMatch(summary.replace(/<svg.*?<\/svg>/gs,""),/#e4572e|gap-amount|gap-legend/);
    assert.match(summary,/<svg.*?stroke="#e4572e".*?<\/svg>/s);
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
  const only = render(house,{onBreakdown:noop}).summary;
  assert.doesNotMatch(only,/ほかにも、/);
  assert.equal(occurrences(only,"合計に入れていないものがあります。根拠を見ると分かります。"),1);
  for (const nextStep of [{month:"2026-01"},{text:"一歩"},{month:"bad",text:"一歩"}]) {
    assert.doesNotMatch(render({...empty,assumptions:{nextStep}}).summary,/まだ置いていません/);
  }
  const assets = {...ordinary,profile:{...ordinary.profile,current_assets_yen:1000000},
    assumptions:{...ordinary.assumptions,targetAssetsYen:2000000,annualReturnRate:0}};
  const bars = render(assets).summary;
  assert.match(bars,/class="mp-bars".*?width:50%.*?width:50%.*?width:100%/);
  assert.match(bars,/目標を直す・外す/);
  const css = readFileSync("src/styles.css","utf8");
  assert.match(css,/\.mp-bars span \+ span\s*\{\s*background: #e4572e;/);
  assert.doesNotMatch(css,/\.mp-[^{]+\{[^}]*\scolor:\s*#e4572e/);
  for (const current_assets_yen of [0,2000000,2500000]) {
    const html = render({...assets,profile:{...assets.profile,current_assets_yen}}).summary;
    assert.match(html,current_assets_yen === 0 ? /mp-bars.*?width:0%.*?width:100%/ : /mp-bars.*?width:100%.*?width:0%/);
    assert.equal(html.includes("オレンジが差です。"),current_assets_yen === 0);
  }
  for (const monthly_saving_yen of [5000,0,null,"bad"]) {
    const saving = render({...assets,profile:{...assets.profile,monthly_saving_yen},fieldStates:[row("monthly_saving",[],"unconfirmed")]});
    for (const html of Object.values(saving)) {
      assert.doesNotMatch(html,/積立の元本|積立が運用で|毎月の積立は要確認/);
      assert.match(html,/今の資産だけが/);
      assert.equal(occurrences(html,"この項目を開いて決めるまで、計算に入れていません。"),1);
    }
  }
  console.log("moneyScreens tests passed");
} finally {
  await server.close();
}
