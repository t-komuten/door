// IA2 裁定8・9：遷移先は計画、チャット表示名はAIと話す。検証する導線は維持。
// 実画面と同じ4Eの結果、合成データの新3タブ、単問、項目定義を検査する。
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

const server = await createServer({
  configFile: false, envFile: false, esbuild: { jsx: "automatic" },
  server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true },
});
try {
  const load = path => server.ssrLoadModule("/src/" + path);
  const { SavedEvidence } = await load("components/PlanEvidence.tsx");
  const { PlanSummary } = await load("components/PlanSummary.tsx");
  const { Future, Me } = await load("components/PlanTabs.tsx");
  const { EntranceQuestions } = await load("components/EntranceQuestions.tsx");
  const { FieldEditSheet } = await load("components/FieldEditSheet.tsx");
  const { futureDefinitions, questions, order } = await load("lib/fieldDefinitions.ts");
  const { moneySummary } = await load("lib/moneySummary.ts");
  const { validDefinition, startDraft, enter, buildChange } = await load("lib/fieldSave.ts");
  const { NUMBER_SPECS } = await load("lib/format.ts");
  const now = new Date(2026, 0, 1);
  const { careerTimeline } = await load("lib/me.ts");
  const job = (company_name,sort_order,start_ym,end_ym=null)=>({company_name,sort_order,start_ym,end_ym});
  // 凍結版。登録順で隣接する同社の空白だけをつなぎ、軸と期間の年月差を同じ単位で検査。
  const jobs=[job("甲",2,"2016-01","2018-03"),job("甲",1,"2014-01","2015-06"),
    job("乙",3,"2019-05","2020-05"),job("甲",4,"2023-03")];
  const timeline=careerTimeline(jobs,now);
  assert.equal(timeline.firstYear,2009);
  assert.deepEqual(timeline.rows.map(r=>r.company),["甲","乙","甲"]);
  assert.deepEqual(timeline.rows[2].bar,{left:100*60/204,width:100*50/204,duration:"4年2ヶ月"});
  assert.deepEqual(timeline.rows[0].bar,{left:100*170/204,width:100*34/204,duration:"2年10ヶ月"});
  assert.equal(timeline.rows[0].current,true);
  assert.equal(timeline.rows[1].bar.duration,"1年");
  assert.equal(jobs[0].start_ym,"2016-01");
  const older=careerTimeline([job("丙",0,"2006-03")],now);
  assert.equal(older.firstYear,2006);
  assert.deepEqual(older.rows[0].bar,{left:0,width:100,duration:"19年10ヶ月"});
  assert.equal(careerTimeline([job("丁",0,null)],now).rows[0].bar,null);
  assert.deepEqual(careerTimeline([],now).rows,[]);
  // M1：現在は2026年1月。未来行が隣接しても、正常行単独の位置・期間・役職・形態を保つ。
  const pastJob={...job("甲",1,"2020-01","2021-01"),title:"担当",employment_type:"contractor",achievements:[]};
  const currentJob={...pastJob,end_ym:null,title:"現職の役割"};
  const futureJob={...job("甲",2,"2027-01","2028-01"),title:"未来の役割",employment_type:"executive",achievements:[]};
  const futureOpen={...futureJob,company_name:"乙",end_ym:null};
  const pastRow=careerTimeline([pastJob],now).rows[0];
  const currentRow=careerTimeline([currentJob],now).rows[0];
  assert.equal(pastRow.bar.duration,"1年");
  assert.equal(currentRow.bar.duration,"6年");
  assert.deepEqual(careerTimeline([pastJob,futureJob],now).rows[0],pastRow,"M1 A: past bar");
  assert.deepEqual(careerTimeline([currentJob,futureJob],now).rows[0],currentRow,"M1 B: current role and form");
  const withFuture=careerTimeline([currentJob,futureOpen],now);
  assert.deepEqual(withFuture.rows[0],currentRow,"M1 C: current job first");
  assert.equal(withFuture.rows[1].current,false);
  assert.equal(withFuture.rows[1].bar,null);
  // 開始だけが古い未来終了行、開始不明、逆転期間も軸・集約に使わない。登録順の区切りは残す。
  for (const invalid of [{...futureJob,start_ym:"2005-01"},job("甲",2,null),job("甲",2,"2005-01","2004-12")]) {
    const mixed=careerTimeline([currentJob,invalid,{...pastJob,sort_order:3}],now);
    assert.equal(mixed.firstYear,2009);
    assert.deepEqual(mixed.rows.slice(0,2),[currentRow,pastRow]);
    assert.equal(mixed.rows[2].bar,null);
  }
  const empty = { profile:null, assumptions:{}, fieldStates:[], profileVersion:null, plan:null };
  const row = (field_key,choice_codes=[],state="confirmed") => ({ user_id:"synthetic", field_key, choice_codes,
    state, origin:"direct", version:1, confidence:null, approved_at:null, own_words:null, updated_at:"" });
  const ordinary = { ...empty, profile:{ age:40, current_income_yen:5000000, current_assets_yen:0 },
    assumptions:{monthlyLivingYen:200000}, fieldStates:[row("age"),row("monthly_living"),row("current_income")] };
  const model = s => moneySummary(s,"2026-01");
  function render(component, initial, extra={}) {
    const html = renderToStaticMarkup(createElement(component,{initial,client:{},now,careers:[],...extra}));
    assert.doesNotMatch(html,/準備中|試作・合成データ|試す|今の材料|実績の1枚|書類で確かめる|話しながら決められます|自動の目安|精度|NaN|Infinity|illustrations\//);
    return html;
  }
  for (const key of order) {
    const html = render(EntranceQuestions,empty,{mode:"review",single:true,startKey:key});
    for (const other of order) assert.equal(html.includes(questions[other].title),key===other,key);
    assert.doesNotMatch(html,/progress-count|<nav|大事にしたいこと/);
  }
  for (const [key,definition] of Object.entries(model(empty).defs)) {
    const sheet = render(FieldEditSheet,empty,{definition,snapshot:empty});
    // 2026-12-23 IA裁定：4タブへの移設で旧まとめは「これから」、一歩は「ホーム」。表示先のみ更新。
    assert.equal(sheet.includes("直すと、計画の表示も変わります。"),
      key==="target_assets" || (definition.kind==="number" && definition.calculated),key);
  }
  assert.equal(Object.keys(futureDefinitions).length,12);
  for (const [key,def] of Object.entries(futureDefinitions)) {
    assert.ok(validDefinition(def) && def.key===key && def.calculated===false);
    const f = model(empty).f[key];
    const sheet = render(FieldEditSheet,empty,{definition:def,snapshot:empty});
    // 2026-12-23 IA裁定：4タブへの移設で旧まとめは「これから」、一歩は「ホーム」。表示先のみ更新。
    assert.doesNotMatch(sheet,/直すと、計画|fe-impact/);
    if (key.startsWith("milestone_")) assert.ok(!def.remove && !def.unknown);
    if (def.kind==="number") {
      const spec = key.endsWith("income") ? NUMBER_SPECS.annualIncomeYen : NUMBER_SPECS.assetsYen;
      assert.equal(def.amount.spec,spec);
      for (const n of [0,spec.max,spec.max+1]) {
        const {change} = buildChange(f,def,enter(startDraft(f),"value",String(n)));
        if (n>spec.max) assert.equal(change,null);
        else assert.deepEqual(change.value,{yen:n});
      }
    } else {
      assert.match(sheet,/この言葉は、必要な年収の計算には入れていません。/);
      for (const n of [500,501]) assert.equal(!!buildChange(f,def,{...startDraft(f),text:"あ".repeat(n)}).change,n===500);
    }
  }
  for (const s of [empty,ordinary,{...ordinary,assumptions:{}},
    {...ordinary, fieldStates:[row("monthly_living",[],"unconfirmed")]},
    {...ordinary, fieldStates:[row("monthly_living",[],"unknown")]},
    {...ordinary,profile:{...ordinary.profile,current_income_yen:20000000}},
    {...ordinary,profile:{...ordinary.profile,current_assets_yen:500000000}},
    ...[null,55,56,64,65,85].map(age=>({...ordinary,profile:{...ordinary.profile,age}}))]) {
    const m = model(s), html = render(Future,s);
    // 仕様変更に伴う更新：これからは次の地点、目安・64歳終点・各年の数値は詳細へ。
    const detail=renderToStaticMarkup(createElement(SavedEvidence,{m}));
    if (!m.income) assert.ok(m.reason && html.includes(m.reason));
    else {
      assert.match(html,/根拠とグラフを見る/);
      for (const text of [m.income.required,m.income.goal,m.income.pill]) if (text) assert.ok(detail.includes(text),text);
      if(m.income.shortNote) assert.match(detail,/64歳の年/);
      assert.doesNotMatch(detail,/計算したライン/);
      // B1：目安の金額列を外す。全節目は今の年収の参考額を表示。
      if (m.income.chart) {
        const { moneyText } = await load("lib/fieldDisplay.ts");
        assert.match(detail,/<th>今の年収のまま（参考）<\/th>/);
        assert.doesNotMatch(detail,/<th>計算上の目安<\/th>/);
        const amount = moneyText(m.result.actual.target.points[0].actualYen);
        for (const point of m.grid) assert.ok(detail.includes(point.year+"年目・"+(m.age+point.year-1)+"歳の年</span></th><td>"+amount+"</td>"));
      }
    }
    assert.equal(detail.includes("<svg"),!!m.income?.chart);
    assert.equal(detail.includes('class="year-table"'),!!m.income?.chart);
    assert.match(html,/次はここ.*自分で置いた10年後の年収/s);
    assert.doesNotMatch(html,/mp-chart|途中の数字は、置きたくなったときで大丈夫です。/);
    // 仕様変更に伴う更新：自由記述の見出しの非表示。
    assert.doesNotMatch(html,/[135]年後の(資産|年収)|書いた言葉/);
  }
  const car = {...ordinary, assumptions:{...ordinary.assumptions,carPaymentCode:"cash",
    wishTiming:{car:"within_1y"},wantDetails:{car:{budgetYen:3000000}}},
    fieldStates:[...ordinary.fieldStates,row("income_after_60",["keep"]),row("wish_car",["maintain"])]};
  const manual = { milestones:{1:{incomeYen:6120000,assetsYen:7520000},3:{incomeYen:9750000}},
    milestonesManual:{1:{income:true,assets:true},3:{income:false}} };
  const stages = html => [...html.matchAll(/<section data-year="([135])"[^>]*>(.*?)<\/section>/gs)]
    .map(([,year,body]) => ({year,body}));
  const stageActions = html => [...html.matchAll(/class="stage-add"[^>]*>(年収を置く|資産を置く)/g)].map(m => m[1]);
  const blank = stages(render(Future,empty));
  assert.deepEqual(blank.map(s=>s.year),["1","3","5"]);
  for (const {body} of blank) {
    assert.equal(body.match(/class="stage-actions"/g)?.length,1);
    assert.deepEqual(stageActions(body),["年収を置く","資産を置く"]);
    assert.doesNotMatch(body,/まだ決めていない|まだ答えていない|残り|未確認|[!！円]|stage-rows|<input|<textarea/);
  }
  const withStages = { ...ordinary, assumptions:{...ordinary.assumptions,...manual,targetIncomeYen:9870000,
    milestones:{...manual.milestones,5:{assetsYen:0}},
    milestonesManual:{...manual.milestonesManual,5:{assets:true}}} };
  const stageRows = stages(render(Future,withStages));
  assert.deepEqual(stageRows.map(s=>stageActions(s.body)),[[],["年収を置く","資産を置く"],["年収を置く"]]);
  assert.doesNotMatch(stageRows[0].body,/stage-actions/);
  assert.match(stageRows[0].body,/612万円.*752万円/);
  assert.doesNotMatch(stageRows[1].body,/975万円|stage-rows/);
  assert.match(stageRows[2].body,/45歳の年の資産.*>0円</);
  const before = model({...ordinary,assumptions:{...ordinary.assumptions,targetIncomeYen:9870000}});
  const after = model(withStages);
  assert.ok(before.income.required && before.income.goal && before.income.chart && before.grid.length);
  assert.deepEqual(after.income,before.income);
  assert.deepEqual(after.grid,before.grid);
  assert.equal(after.f.target_income.value,before.f.target_income.value);
  const edit = (s,key) => render(FieldEditSheet,s,{snapshot:s,definition:futureDefinitions[key] ?? model(s).defs[key]});
  assert.ok(after.f.milestone_3_income.displayable); // 現在額と目標のある旧自動値
  for (const s of [withStages,{...withStages,fieldStates:[row("milestone_3_income",[],"auto")]}]) {
    const html = edit(s,"milestone_3_income");
    assert.match(html,/この数字は、必要な年収の計算には入れていません。/);
    assert.match(html,/<input [^>]*value=""/);
    assert.match(html,/<button [^>]*disabled="">変更を保存/);
    assert.doesNotMatch(html,/975|外す|分からない|自動の目安|このままで決める|fe-impact/);
  }
  assert.match(edit(withStages,"milestone_1_income"),/<input [^>]*value="612万円"/);
  assert.match(edit(withStages,"target_income"),/<input [^>]*value="987万円"/);
  assert.match(edit(withStages,"current_income"),/<input [^>]*value="500万円"/);
  for (const data of [{},{targetIncomeYen:9870000},manual,{targetIncomeYen:0}]) {
    const s = {...car,assumptions:{...car.assumptions,...data}};
    const html = render(Future,s);
    // 仕様変更に伴う更新：箇条書きの区切りだけ外し、資金の問いの全文を照合。
    assert.ok(html.replaceAll("</li><li>","").includes(model(s).income.funding.question));
    assert.deepEqual(stageActions(html),Array(data===manual ? 2 : 3).fill("資産を置く"));
    // 仕様変更に伴う更新：資金の問いのときは改称後も到達点を隠す。
    assert.doesNotMatch(html,/10年後の年収|年後の目標|65歳までの目標|計算したラインの|計算上の目安の|1年後の年収|<svg|mp-grid|987万円|612万円|975万円/);
    assert.equal(html.includes("自分で置いた数字は、そのまま残しています。"),!!Object.keys(data).length);
    if (data===manual) assert.match(html,/752万円/);
  }
  // 仕様変更に伴う更新：操作注記を削除し、未設定の除外は維持。
  const tail = "決めていないものは、計算に入れていません。";
  const foot = (fieldStates,assumptions,expected) => {
    const html = render(Future,{...empty,fieldStates,assumptions});
    assert.equal(html.split(tail).length,2);
    assert.doesNotMatch(html,/合計は、金額が決まったものだけです。|答えた数字や前提は、触ると/);
    assert.deepEqual(html.match(/金額を置いていない希望（.*?）は、希望として残しています。/g) ?? [],
      expected ? ["金額を置いていない希望（"+expected+"）は、希望として残しています。"] : []);
    assert.ok(html.includes(tail+"</p>"+(expected ? "<p>金額を置いていない希望（"+expected+"）は、希望として残しています。</p>" : "")+"</section>"));
  };
  foot([],{},null);
  foot([row("housing",[],"undecided"),row("wish_big",["nothing"]),row("wish_car",["no_car"]),
    row("wish_travel",["no_travel"]),row("wish_education",["not_applicable"]),row("wish_oldage",[],"unset")],{},null);
  foot([row("wish_oldage",["current_level"]),row("wish_car",["maintain"])],
    {wantDetails:{oldage:{budgetYen:0},car:{budgetYen:1000000}}},null);
  foot([row("wish_travel",["yearly_1"]),row("wish_big",["nothing"]),row("housing",["rent"])],
    {housingRent:{monthlyRentYen:50000}},"旅行");
  foot([row("wish_big",["learning"]),row("wish_oldage",["hobbies_travel"]),row("wish_education",["public"]),
    row("wish_travel",["yearly_1"]),row("wish_car",["maintain"]),row("housing",["buy"])],{},
    "家・車・旅行・子どもの教育・老後・大きなやりたいこと");
  foot([{...row("housing"),own_words:"合成の希望"},row("wish_car",[],"unconfirmed")],{},"家");
  const sheet = render(FieldEditSheet,car,{definition:model(car).defs.wish_car,snapshot:car});
  for (const title of ["現金","3年ローン","5年ローン","7年ローン"]) assert.ok(sheet.includes(">"+title+"</button>"));
  const long = "空".repeat(500)+"末";
  const words = {...ordinary,assumptions:{...ordinary.assumptions,...manual,targetIncomeYen:9870000,
    targetAssetsYen:12340000,scene:"主の文",story:{tenYears:"別の文",origin:long,now:"いまの文",next:"次の文"}}};
  const future = render(Future,words);
  for (const t of ["主の文","別の文","いまの文","次の文",long,"612万円","752万円","987万円","1,234万円",
    "以前の文は500文字より長いため、この画面では直せません。文はそのまま残しています。"]) assert.ok(future.includes(t),t);
  assert.doesNotMatch(future,/975万円|3年後の年収/);
  // 仕様変更に伴う更新：自由記述の見出しの位置。
  assert.ok(future.indexOf("主の文")<future.indexOf("書いた言葉") && future.indexOf("別の文")>future.indexOf("書いた言葉"));
  assert.ok(!future.match(/<button\b[^>]*>.*?<\/button>/gs).some(b=>b.includes(long)));
  assert.equal(render(Future,{...words,assumptions:{...words.assumptions,scene:"別の文"}}).split("別の文").length,2);
  assert.doesNotMatch(render(Me,empty),/0円|ここまでの道|大事にしたいこと/);
  // M1：プロフィールの役職がない場合も、未来行を見出しに採用しない。
  assert.match(render(Me,ordinary,{careers:[currentJob,futureOpen]}),/class="me-role">現職の役割</);
  assert.doesNotMatch(render(Me,ordinary,{careers:[futureOpen]}),/class="me-role"/);
  const me = render(Me,{...ordinary,profile:{...ordinary.profile,current_job_title:"合成の仕事"}},
    {careers:[{title:"合成の経歴",achievements:[]}]});
  assert.match(me,/合成の仕事.*ここまでの道.*合成の経歴/s);
  // F1：下書き経由の新規登録と、既に重複のある職歴の表示を別々に固定。
  const { draftToEdit, buildImport } = await load("lib/draftImport.ts");
  const career={company_name:"合成の会社", summary:"合成の担当業務", achievements:["合成の担当業務","別の成果","合成の担当業務の補足"]};
  const existing={careers:[],skills:[]};
  const draftEdit=draftToEdit({kind:"resume",careers:[career]},existing);
  assert.deepEqual(buildImport(draftEdit,existing).payload.careers[0].achievements,career.achievements.slice(1));
  const history=render(Me,ordinary,{careers:[career]});
  assert.equal(history.split(">合成の担当業務<").length,2);
  assert.match(history,/合成の担当業務<.*別の成果.*合成の担当業務の補足/);
  assert.equal(career.achievements.length,3);
  // C2・C3：固有の表示をまとめに移し、未回答の価値観の編集先も残す。
  assert.doesNotMatch(render(PlanSummary,empty),/考え方の方向|話して残したこと|ここまでできたら完了/);
  assert.match(render(PlanSummary,empty),/<button[^>]*>大事にしたいこと/);
  const { stepReason } = await load("lib/planWords.ts");
  assert.equal(stepReason("条件が見えれば、試算の上乗せに根拠が付きます。"),"条件が見えれば、試算の伸び分に根拠が付きます。");
  assert.equal(stepReason("副業の上乗せという一番大きい前提、払う相手がいるかどうかが分かります。"),
    "副業で伸ばす分という一番大きい前提、払う相手がいるかどうかが分かります。");
  // IA再決定：一歩の全状態はホーム、大事にしたいことはこれからに分けて固定する。
  const { GoalArea } = await load("components/GoalArea.tsx");
  const home = initial => render(GoalArea, initial);
  // H11 は未決定を説明せず、問いと選択肢を開いて表示する。
  assert.doesNotMatch(home(empty),/まだ決めていません/);
  assert.match(home(empty),/今月、何から始めよう.*自分で書く/s);
  const legacy = {...empty,assumptions:{importantValues:["合成の言葉"],decisions:{use:"合成の方向"},
    nextStep:{month:"2025-12",text:"前月の文"}}};
  const previous = home(legacy);
  // IA2 裁定6：前月の一歩は日々の記録だけに移す。今月の状態と非表示を別々に固定。
  assert.match(previous,/今月、何から始めよう/);
  assert.doesNotMatch(previous,/前月の文/);
  assert.doesNotMatch(previous,/合成の言葉|考え方の方向|合成の方向|決めたくなったとき/);
  const plan = render(PlanSummary,legacy);
  assert.match(plan,/合成の言葉/);
  assert.doesNotMatch(plan,/mp-next|前月の文|考え方の方向|合成の方向/);
  assert.match(home({...empty,assumptions:{decideFirst:"以前の文"}}),/以前の入力.*以前の文/);
  const today={...ordinary,assumptions:{nextStep:{month:"2026-01",text:"今月の合成文"}}};
  assert.match(render(Future,today),/next-stop.*今月の合成文/s);
  assert.doesNotMatch(render(Future,today),/mp-next|ここまでできたら完了/);
  // IA2：H1・H2・H8は専用の位置、残りは優先順。H10と非保存の推定値を混ぜない。
  const { homeTasks,pendingDocuments }=await load("lib/homeTasks.ts");
  const { period }=await load("lib/goals.ts");
  const winter={status:"active",period_start:"2025-12-01",period_end:"2026-02-28"};
  assert.equal(period(winter),"12月〜2月");
  assert.equal(period(winter,true),"2025年12月〜2026年2月");
  const records={goals:[],memos:[],completed:false};
  const shelf=(m,r=records,docs=false)=>homeTasks(m,"2026-01",r,docs);
  const none=shelf(model(empty));
  assert.ok(none.review && none.needsStep && none.needsGoal);
  assert.equal(none.tasks[0].id,"H3");
  assert.ok(none.tasks.every(t=>["H3","H5"].includes(t.id)));
  assert.deepEqual(none.tasks,shelf(model(empty),{...records,memos:[{text:"合成"}]}).tasks);
  const stored=model({...today,fieldStates:[...today.fieldStates,row("next_step")],assumptions:{...ordinary.assumptions,...today.assumptions}});
  const active=shelf(stored,{...records,completed:true,goals:[winter]});
  assert.ok(!active.review && !active.needsStep && !active.needsGoal);
  assert.ok(active.tasks.some(t=>t.field==="route"));
  for(const key of ["target_assets","milestone_1_income","milestone_5_assets"])
    assert.ok(active.tasks.some(t=>t.id==="H5" && t.field===key));
  const edited=model({...empty,fieldStates:[row("target_assets",[],"undecided"),row("current_assets",[],"auto")]});
  const exp={...winter,period_end:"2025-12-31"};
  const mixed=shelf(edited,{...records,goals:[exp,{...exp,status:"done"}]},true);
  assert.deepEqual(mixed.tasks.slice(0,5).map(t=>t.id),["H7","H9","H3","H4","H5"]);
  assert.equal(mixed.tasks[3].field,"current_assets");
  assert.ok(!mixed.tasks.some(t=>t.field==="target_assets"));
  assert.ok(!shelf(model({...empty,fieldStates:[row("current_assets")]})).tasks.some(t=>t.id==="H4"));
  const funding=shelf({...stored,income:{...stored.income,funding:{}}});
  assert.equal(funding.tasks.at(-1).id,"H6");
  assert.ok(!funding.tasks.some(t=>t.field==="route" || t.field==="milestone_1_income"));
  assert.ok(!active.tasks.some(t=>t.id==="H6"));
  const doc={status:"pending",expires_at:"2026-02-01T00:00:00Z"};
  assert.equal(pendingDocuments([doc],0),true);
  assert.equal(pendingDocuments([{...doc,status:"not_chosen"},{...doc,saved_snapshot:true},
    {...doc,expires_at:"1970-01-01T00:00:00Z"}],0),false);
  // P1/P6。元の費目ごとの円額は維持し、購入前家賃を含む住まいだけ集約する。
  const { LifePlan, Career, breakdown, thickness }=await load("components/Reading.tsx");
  const full={...ordinary,assumptions:{monthlyLivingYen:385000,
    housingRent:{timingCode:"within_3y",rentUntilPurchaseYen:90000},carPaymentCode:"cash",
    wishTiming:{car:"within_5y",big:"within_5y"},
    wantDetails:{house:{budgetYen:39400000},car:{budgetYen:2120000},travel:{budgetYen:350000},
      education:{budgetYen:19200000},oldage:{budgetYen:8700000},big:{budgetYen:15300000}}},
    fieldStates:[...ordinary.fieldStates,row("housing",["buy"]),row("wish_car",["buy_new"]),
      row("wish_education",["through_university"]),row("wish_oldage",["hobbies_travel"]),
      row("wish_travel",["yearly_2_3"]),row("wish_big",["business_investment"])]};
  const costs=breakdown(model(full));
  assert.deepEqual(costs.map(c=>c.label),["日々の暮らし","住まい","子どもの教育","車","旅と趣味","老後の暮らし","事業への挑戦"]);
  assert.deepEqual(costs.map(c=>c.group),[0,0,1,1,1,2,2]);
  assert.equal(costs[1].yen,39400000+24*90000);
  assert.equal(costs.reduce((sum,r)=>sum+r.yen,0),model(full).total);
  assert.deepEqual(breakdown({...model(full),expenses:[{field:"housing",yen:0}]}),[]);
  const reading=render(LifePlan,full);
  assert.equal(reading.match(/class="scene-art"/g)?.length,6);
  assert.match(reading,/必要な年収は .*約.*今の年収 およそ500万円.*差は、年.*約.*お金の内訳.*キャリア/s);
  for(const component of [Career,LifePlan]) {
    assert.doesNotMatch(render(component,empty),/万円|約[0-9]|cost-bar|growth|id="income"/);
    assert.doesNotMatch(render(component,full),/仮案|直せる|✎|年収を置く|資産を置く|field-tag|mp-quote|mp-row/);
  }
  assert.match(render(Career,empty),/次はここ/);
  assert.equal(thickness(7500000),3);
  assert.equal(thickness(18000000),7.2);
  assert.equal(thickness(40000000),14);
  // S6 検収裁定。現年収が基準未満なら現在からの伸びに比例し、上限は共通。
  assert.equal(thickness(7500000,7500000),6);
  assert.equal(thickness(11250000,7500000),9);
  assert.equal(thickness(18000000,7500000),14);
  assert.equal(thickness(15000000,15000000),6);
  assert.equal(thickness(18000000,18000000),7.2);
  assert.equal(thickness(0,0),0);
  assert.equal(thickness(7500000,null),3);
  const double={...ordinary,fieldStates:[...ordinary.fieldStates,row("housing",["buy","second_home"])]};
  const grouped=render(LifePlan,double);
  assert.equal(grouped.match(/class="scene-art"/g)?.length,1);
  assert.match(grouped,/家を買って暮らす.*二つの拠点で暮らす/s);
  console.log("planTabs tests passed");
} finally { await server.close(); }
