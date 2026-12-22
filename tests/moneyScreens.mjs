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
  // 仕様変更に伴う更新：グラフと前提は独立した詳細画面で検査する。
  const { SavedEvidence, incomeRatio } = await server.ssrLoadModule("/src/components/PlanEvidence.tsx");
  const { livingComparison } = await server.ssrLoadModule("/src/components/ProvisionalPlan.tsx");
  const evidence = initial => renderToStaticMarkup(createElement(SavedEvidence,{m:moneySummary(initial,"2026-01")}));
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
  const links = render(empty, { onEntrance:noop, onQuestion:noop, onBreakdown:noop, onSummary:noop });
  assert.match(links.summary, /最初から、チャットで答えてみる/);
  assert.match(links.summary, /お金の内訳を見る ›/);
  assert.match(links.breakdown, /‹ まとめ/);
  for (const age of [null,40,50,51,54,55,56,59,60,62,63,64,65,68,80,85,86]) {
    const initial = { ...empty, profile: { ...EMPTY_PROFILE, age, current_income_yen:5000000, current_assets_yen:1000000 },
      assumptions: { monthlyLivingYen:200000, importantValues:["海のそば"], incomeGrowthYenPerYear:100000,
        wantDetails:{ travel:{choice:"年1回", budgetYen:100000},education:{choice:"大学まで応援",budgetYen:900000} } } };
    const { summary, breakdown } = render(initial);
    assert.doesNotMatch(summary,/仮案から、計画を完成させる|届き方を考える/);
    const m = moneySummary(initial, "2026-01");
    // 仕様変更に伴う更新：資産と現在額は内訳のみ、目安・段差と64歳終点は詳細のみ。
    const detail = evidence(initial);
    assert.doesNotMatch(summary,/10年後の資産|mp-chart|mp-bars|これまでの伸び|ライン/);
    assert.ok(breakdown.includes("まだ答えていない") && breakdown.includes(m.assets.forecast.text));
    assert.ok(render({...initial,profile:{...initial.profile,monthly_saving_yen:0}}).breakdown.includes(m.assets.forecast.text));
    assert.doesNotMatch(breakdown,/mp-bars|これまでの伸び/);
    if (m.income) {
      assert.ok(detail.includes(m.income.goal) && detail.includes(m.income.required));
      for(const html of [summary,breakdown]) assert.ok(html.includes(m.income.required));
    }
    assert.equal(detail.includes('<svg class="mp-chart"'), age !== null && age < 65);
    assert.equal(breakdown.includes("60歳以降の収入"), age !== null && age < 60);
    assert.doesNotMatch(detail,/ライン|mp-legend|mp-grid/);
    assert.equal(detail.includes("計算上の目安の64歳の年"), age >= 56 && age < 65);
    if (age >= 51 && age < 60) assert.equal(detail.match(/<svg class="mp-chart".*?<\/svg>/s)?.[0].match(/<path d="[^"]+V/g)?.length, 2);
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
        const { summary } = render(s, linked ? { onBreakdown: noop } : {});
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
          // 仕様変更に伴う更新：現年収編集は内訳へ移動。
          assert.equal(rows.length, html===screens.summary || current_income_yen === null ? 0 : 1);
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
  // 仕様変更に伴う更新：まとめのバッジ。
  assert.match(summary,/この計画.*scene-grid.*今月の一歩.*この暮らしの目安/s);
  const sample = (age, income=5000000, growth=0) => moneySummary({...ordinary,
    profile:{...ordinary.profile,age,current_income_yen:income},
    assumptions:{monthlyLivingYen:200000,incomeGrowthYenPerYear:growth},
    fieldStates:[row("age"),row("monthly_living"),row("income_after_60",["keep"]),...many]},"2026-01");
  const m = sample(40);
  const c = conditions(m.f.route);
  // 仕様変更に伴う更新：目安の説明を前提の箇条書きに移動。
  const priced={...ordinary,profile:{...ordinary.profile,current_income_yen:5000000}};
  assert.doesNotMatch(render(priced).summary,/月額の12倍/);
  assert.match(evidence(priced),/<h2>前提<\/h2><ul><li>税金や社会保険料を引く前の額<\/li><li>毎月ではない大きな支出も含むため、月額の12倍とは違う額になります。/);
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
  assert.match(roadLead(planRoutes(reached.result,reached.input,"transfer"),"transfer",c),/望む暮らしに届く見込みです。/);
  // 仕様変更に伴う更新：未達時の接続を、管理職を避ける場合も含む全7名称で固定。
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
    assert.equal(roadLead(routes,key,preferences),phrase+"、10年目の目安に、まだ届かない見込みです。");
  }
  // 仕様変更に伴う更新：1円不足の文だけ改め、到達時の文と境界は維持。
  for (const [amount,gap] of [[1273292,0],[1273291,1]]) {
    const r = planRoutes(m.result,m.input,"transfer",amount);
    assert.equal(r.option.difference,gap);
    assert.equal(roadLead(r,"transfer",c),gap ? "転職する道では、10年目の目安に、まだ届かない見込みです。" :
      "『転職する』の道なら、10年目には、望む暮らしに届く見込みです。");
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
    assert.equal(incomeRoad.match(/road-stop/g).length,2);
    assert.ok(incomeRoad.includes(age>55?"64歳の年":"10年目"));
    assert.equal(road.match(/次はここ/g).length,1);
    assert.equal(road.match(/road-flag/g).length,1);
    if(age>55) {
      assert.doesNotMatch(road,/10年目/);
      assert.equal(road.match(/・64歳の年/g).length,1);
    }
  }
  // 仕様変更に伴う更新：全て1年目を経由し、3・5年目または64歳の終点へ。
  for (const [key,year] of [["baseline",3],["internal",3],["combo",3],["transfer",3],["independent",5],["check",null]]) {
    const words=story(key,[],false,"10年目の仕事",0);
    const goal=stepGoal(key,c,words,false);
    if(year) {
      assert.ok(goal.includes("1年目『"+words.milestones[0][0]+"』を通って、"+year+"年目『"+words.milestones[[1,3,5].indexOf(year)][0]+"』へ向かう一歩です。"));
      const short=story(key,[],false,"64歳の年の仕事",0);
      assert.ok(stepGoal(key,c,short,false,year-1).includes("64歳の年『"+short.destination[0]+"』へ向かう一歩です。"));
      const one=stepGoal(key,c,short,false,1,"本人の言葉");
      assert.match(one,/1年目『本人の言葉』に向けた一歩です。$/);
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
  for(const html of Object.values(enough)) assert.doesNotMatch(html,/357万円/);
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
      const summary = screen === "summary";
      // 内訳では未確認の前提行だけが同じ文言。調達の問いには前提文を重ねない。
      assert.equal(occurrences(html,premise),Number(summary || state==="unconfirmed"));
      assert.doesNotMatch(html,/今の資産は要確認/);
      assert.ok(html.includes("必要な年収は約780万円です。今の年収から毎年同じ幅で上げる置き方では、今年（40歳の年）の支出の積み重ねが傾きを決めます。" +
        "まず、この時期のお金をどう用意するかを見ます。</p>" + (summary ? "<p>" + premise + "</p>" : "") + "<p>" + full + "</p>"));
      // 仕様変更に伴う更新：資金繰りの車の挿絵と詳細グラフを区別。
      // 仕様変更に伴う更新：改称後も資金の問いでは到達点を表示しない。
      assert.doesNotMatch(html,/3,220万|32,142,858|計算したライン|計算上の目安の10年目|計算上の目安の64歳の年|mp-pill|mp-grid|<svg class="mp-chart"|<table|おすすめ|推奨/);
      for (const b of buttons(html)) assert.doesNotMatch(b,/借りる|収入のあて|約780万円|mp-result|mp-amount/);
    }
    const chips = fundingHtml(screens.summary).split(full+"</p>")[1].split("</div>")[0];
    assert.deepEqual(buttons(chips).map(b => b.replace(/<[^>]+>/g,"")),["今の資産 ✎","続けたい暮らし ✎","車 ✎"]);
    assert.doesNotMatch(fundingHtml(screens.breakdown).split(full+"</p>")[1].split("</section>")[0],/mp-chip/);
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
    assert.deepEqual(ticks,["0円","約380万","約750万"]);
    assert.match(detail,/<svg class="mp-chart".*?stroke="#8a93a8" stroke-width="2" stroke-dasharray="3 4".*?<text [^>]*>必要な年収<\/text>.*?>10年目<\/text>.*?<\/svg>.*?<table class="year-table".*?計算上の目安の10年目/s);
    assert.equal(occurrences(detail,">約750万</"),2);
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
  const only = render(house,{onBreakdown:noop}).summary;
  assert.doesNotMatch(only,/ほかにも、/);
  // 仕様変更に伴う更新：内訳への案内は引き続き1回だけ。
  assert.equal(occurrences(only,"合計に入れていないものがあります。内訳を見ると分かります。"),1);
  // 仕様変更に伴う更新：既存の一歩があるときは改称後の空表示も出さない。
  for (const nextStep of [{month:"2026-01"},{text:"一歩"},{month:"bad",text:"一歩"}]) {
    assert.doesNotMatch(render({...empty,assumptions:{nextStep}}).summary,/まだ置いていません|今月の一歩は、まだ決めていません/);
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
  assert.match(css,/\.mp-bars span \+ span\s*\{\s*background: #8a93a8;/);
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
      assert.match(html,/今の資産だけが/);
      assert.equal(occurrences(html,"この項目を開いて決めるまで、計算に入れていません。"),1);
    }
  }
  console.log("moneyScreens tests passed");
} finally {
  await server.close();
}
