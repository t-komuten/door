import assert from "node:assert";
import { calculateLifePlan, type LifePlanInput } from "../src/lib/lifePlanMapping";
import { planRoutes, routeFigures, type Route } from "../src/lib/planRoutes";
import { story } from "../src/lib/planWords";
import { moneySummary } from "../src/lib/moneySummary";
import { allowed, flow, savedRoute, growthAnswer, growthChange, routeChange, conditions, stepChange, verdict } from "../src/lib/provisionalPlan";
import { parseNumberInput, NUMBER_SPECS } from "../src/lib/format";
import { lifePlanInputFrom, readPlan } from "../src/lib/readAdapter";
import { buildChange, requestFrom, resolveUncertain, saveBasis, startDraft } from "../src/lib/fieldSave";
import { moneyDefinitions } from "../src/lib/fieldDefinitions";
import type { FieldStateRow } from "../src/lib/fieldStates";
import type { Snapshot } from "../src/lib/userData";

const base: LifePlanInput = { age:40, currentAssetsYen:0, currentIncomeYen:5000000, incomeAfter60:1,
  incomeGrowthYenPerYear:0, spouseIncomeYen:0, pensionMonthlyYen:0, livingMonthlyYen:200000, targetAssetsYen:null };
function solve(diff: Partial<LifePlanInput> = {}, key?: Route, value?: number) {
  const input = { ...base,...diff };
  const plan = calculateLifePlan(input);
  const before = structuredClone(plan);
  const result = planRoutes(plan,input,key,value);
  assert.deepEqual(plan,before);
  return result;
}
const ordinary = calculateLifePlan(base);
// 4E の X と Y は同じ入力、同じ整数円のまま。
assert.deepEqual([ordinary.actual?.requiredYen,ordinary.actual?.target?.actualYen],[6171429,6428572]);
const normal = solve();
if (normal.kind !== "uplift") throw Error("uplift");
const { internal,combo,transfer,independent } = normal.estimates;
assert.deepEqual(internal,combo);
if (internal.kind !== "uplift" || transfer.kind !== "uplift" || independent.kind !== "uplift") throw Error("paths");
// graph-growth-spec.md §3：3年で全額になるため、25年・23年・21年の上乗せは全額換算で各1年分減る。
assert.deepEqual([internal.required,transfer.required,independent.required],[1220239,1331169,1464286]);
for (const difference of [0,1,12345]) {
  const offered = transfer.required-difference;
  assert.deepEqual(solve({},"transfer",offered).option,
    { kind:"uplift",required:1331169,offered,difference,bindingYear:45 });
}
// 伸びなし・60歳未満の転職。3年目の一括加算や、全額に達した後の増加を検出する。
const staged = solve({},"transfer",3000000);
assert.deepEqual(staged.chosen?.map(p => p.actualYen),
  [5000000,5000000,5000000,6000000,7000000,8000000,8000000,8000000,8000000,8000000,8000000]);
assert.deepEqual(solve({},"transfer",0).chosen,[]);
assert.deepEqual(solve({},"transfer",0).option,
  {...transfer,offered:0,difference:transfer.required});

// 各制約を別計算で検査。仮案で全て満たし、全額を1円下げると決定年に不足する。
// 各年の手取りを「円×300」で積算して、端数の切り上げによる見かけの到達を避ける。
for (const [age,key,start] of [[40,"internal",1],[40,"combo",1],[40,"transfer",3],[40,"independent",5],
  [57,"transfer",3],[59,"independent",5],[60,"independent",5],[62,"transfer",3],[64,"internal",1]] as const) {
  const input = {...base,age,incomeAfter60:0.7 as const};
  const plan = calculateLifePlan(input);
  const route = planRoutes(plan,input,key);
  const e = route.option;
  if (e?.kind !== "uplift" || !route.chosen) throw Error("missing proposal");
  assert.equal(e.offered,e.required);
  assert.equal(e.difference,0);
  let total = 0, lower = 0, checked = false;
  for (const {year,gapYen} of plan.constraints) {
    const y = age + year - 1;
    const percent = y >= 65 ? 0 : age < 60 && y >= 60 ? 49 : 70;
    const parts = year < start ? 0 : year === start ? 1 : year === start+1 ? 2 : 3;
    const gross = 5000000 * 3 + e.required * parts;
    total += gross * percent;
    lower += (gross - parts) * percent;
    assert.ok(total >= gapYen * 300);
    if (year === e.bindingYear) {
      assert.ok(lower < gapYen * 300);
      checked = true;
    }
    if (year <= route.h) {
      const rate = age < 60 && y >= 60 ? 7 : 10;
      assert.equal(route.chosen[year].actualYen,Math.ceil(gross * rate / 30));
    }
  }
  assert.ok(checked);
}
// 1年目に不足。後からいくら上乗せしても埋まらない。
const early = solve({currentIncomeYen:3300000},"transfer",10000000000);
const beforeStart = {kind:"unavailable",reason:"early",year:1};
assert.deepEqual(early.option,{...beforeStart,remaining:{year:2,yen:180000}});
assert.deepEqual(early.estimates?.independent,beforeStart);
// 60歳開始の独立は最終年だけ1/3。残額はその手取りを差し引いた後で円に切り上げる。
assert.deepEqual(solve({age:60,currentIncomeYen:3300000},"independent",100000).option,
  {...beforeStart,remaining:{year:25,yen:48426667}});
for (const key of ["transfer","independent"] as const) {
  const diff = {currentIncomeYen:3300000};
  const transfer = key === "transfer";
  for (const value of [undefined,0]) assert.deepEqual(solve(diff,key,value).option,beforeStart);
  // 45年分の支出1億800万円に対し25年分の手取り5775万円。段階適用で上乗せは全額換算22年または20年（仕様§3）。
  assert.deepEqual(solve(diff,key,100000).option,{...beforeStart,
    remaining:{year:45,yen:transfer ? 48710000 : 48850000}});
  for (const value of [100000000,10000000000]) {
    assert.deepEqual(solve(diff,key,value).option,{...beforeStart,
      remaining:{year:transfer ? 2 : 4,yen:transfer ? 180000 : 360000}});
  }
}
// 仕様§3の段階適用で初めの2年の手取りが合計7万円減る。56歳開始では60歳以降だけ49%、60歳開始では全就労年が実額の70%。
for (const [age,year,yen] of [[56,29,51960000],[60,25,48310000]]) {
  assert.deepEqual(solve({age,incomeAfter60:0.7,currentIncomeYen:3300000},"transfer",100000).option,
    {...beforeStart,remaining:{year,yen}});
}
// 同額の不足が続く場合は最初の最大年。1年目が70,000円、2年目も同額。
const tied = solve({currentIncomeYen:3200000,incomeGrowthYenPerYear:100000,
  currentAssetsYen:0,livingMonthlyYen:200000,spouseIncomeYen:20000},"transfer",100000000);
assert.deepEqual(tied.option,{...beforeStart,remaining:{year:1,yen:70000}});
const tiny = solve({currentIncomeYen:3428571},"transfer",100000000);
assert.deepEqual(tiny.option,{...beforeStart,remaining:{year:2,yen:1}});
assert.equal(solve({livingMonthlyYen:null,travel:{state:"confirmed",codes:["yearly_1"],
  timing:null,budgetYen:100000}}).reason,"livingMissing");
assert.equal(solve({livingMonthlyYen:null}).reason,"noExpenses");
assert.equal(solve({currentIncomeYen:3000000}).reason,"earlyConstraint");
assert.equal(solve({age:65}).reason,"retired");
for (const bad of [{age:null},{currentIncomeYen:null},{currentIncomeYen:0},{livingMonthlyYen:0}])
  assert.equal(solve(bad).kind,"unavailable");
for (const age of [51,56,59,60,62,63,64]) {
  const r = solve({age,incomeAfter60:0.7},"internal");
  if (r.kind !== "uplift" || r.option?.kind !== "uplift") throw Error("age");
  const h = Math.min(10,65-age);
  assert.equal(r.h,h);
  assert.equal(r.continued.length,h+1);
  assert.equal(r.continued[h].actualYen,age < 60 ? 3500000 : 5000000);
  // 仕様§4・裁定①：社内の上乗せは63歳開始で2/3、64歳開始で1/3まで。60歳の扱いは維持。
  const finalExtra = r.option.required * (age === 64 ? 1 : age === 63 ? 2 : 3) / 3;
  assert.equal(r.chosen[h].actualYen,Math.ceil((5000000+finalExtra)*(age<60?7:10)/10));
  if (age < 60) assert.equal(r.continued[60-age].actualYen,5000000);
  if (age >= 63) assert.deepEqual(r.estimates.transfer,{kind:"unavailable",reason:"outside",year:3});
  if (age >= 61) assert.deepEqual(r.estimates.independent,{kind:"unavailable",reason:"outside",year:5});
  if (age >= 60) assert.deepEqual(r,solve({age,incomeAfter60:0.5},"internal"));
}
const huge = solve({age:64,livingMonthlyYen:100000000},"internal");
assert.ok(huge.option?.kind === "uplift" && huge.option.required > NUMBER_SPECS.annualIncomeYen.max);
const enough = solve({currentIncomeYen:9000000});
assert.ok(enough.enough && enough.kind==="reaches");
const negative = solve({currentIncomeYen:9000000,incomeGrowthYenPerYear:-1000000});
assert.ok(negative.enough && negative.kind==="uplift");
// 仕様§3：減収時も段階適用後の24年分で必要な全額を逆算。
assert.deepEqual(negative.estimates?.internal,
  {kind:"uplift",required:4928572,offered:4928572,bindingYear:45,difference:0});
assert.equal(negative.continued?.[10].actualYen,0);
const mild = solve({currentIncomeYen:9000000,incomeGrowthYenPerYear:-100000});
assert.ok(mild.enough && mild.kind==="reaches");
assert.deepEqual(mild.estimates?.internal,{kind:"reaches"});
const covered = {currentAssetsYen:200000000};
assert.equal(calculateLifePlan({...base,...covered}).actual?.requiredYen,0);
assert.equal(solve(covered).kind,"reaches");
const reaches = solve({incomeGrowthYenPerYear:200000},"internal");
if (reaches.kind !== "reaches") throw Error("baseline");
assert.equal(reaches.enough,false);
for (const estimate of Object.values(reaches.estimates)) assert.deepEqual(estimate,{kind:"reaches"});
assert.deepEqual(reaches.chosen,[]);
assert.equal(reaches.continued[1].actualYen,5200000);
// 1〜10年目に1段ずつ、11〜25年目は同額。25年目まで伸ばすと誤って届くケース。
const stopped = solve({incomeGrowthYenPerYear:100000});
assert.equal(stopped.continued?.[10].actualYen,6000000);
// 仕様§3：伸びは10年で止めたまま、上乗せのみ全額換算24年で逆算。
assert.deepEqual(stopped.estimates?.internal,{kind:"uplift",required:366072,offered:366072,difference:0,bindingYear:45});
assert.equal(solve({incomeGrowthYenPerYear:-1000000}).continued?.[6].actualYen,0);
const nonFinal = solve({currentIncomeYen:5000000,incomeGrowthYenPerYear:-4000000,pensionMonthlyYen:300000});
assert.equal(nonFinal.estimates?.internal.kind,"uplift");
if(nonFinal.estimates?.internal.kind==="uplift") assert.ok(nonFinal.estimates.internal.bindingYear<=25);
// 1年目に必要な手取り170万円を全額の1/3で補う制約が、後年の制約より厳しくなる。
assert.deepEqual(nonFinal.estimates?.internal,
  {kind:"uplift",required:7285715,offered:7285715,bindingYear:1,difference:0});
for (const uplift of [1,1171428,1171429,1171430,1428571,1428572,1428573]) {
  const r=solve({},"internal",uplift);
  const figures=routeFigures(ordinary,base,r)!.figures;
  const raw=[...new Set([ordinary.actual!.requiredYen,...ordinary.actual!.target!.points.map(p=>p.actualYen),
    ...r.continued!.concat(r.chosen!).map(p=>p.actualYen)])].sort((a,b)=>a-b);
  const shown=raw.map(n=>parseNumberInput(figures.text(n).replace("約",""),NUMBER_SPECS.annualIncomeYen,()=>""));
  for(let i=1;i<shown.length;i++) {
    const left=shown[i-1],right=shown[i];
    assert.ok(left.ok && right.ok && left.value!<right.value!);
  }
}
const empty: Snapshot = { profile:null, profileVersion:null, plan:{id:"synthetic",version:1}, assumptions:{}, fieldStates:[] };
const row: FieldStateRow = {user_id:"synthetic",field_key:"income_growth",choice_codes:["declining"],own_words:null,
  state:"confirmed",origin:"range",confidence:null,approved_at:null,updated_at:"",version:1};
for(const field of [null,row,{...row,state:"unknown" as const,origin:null,choice_codes:[]},
  {...row,state:"unconfirmed" as const,origin:null,choice_codes:[]},{...row,choice_codes:["bad"]}]) {
  const plan=readPlan({...empty,fieldStates:field?[field]:[]});
  assert.equal(solve({incomeGrowthYenPerYear:lifePlanInputFrom(plan).incomeGrowthYenPerYear}).kind,"undetermined");
}
const down=readPlan({...empty,fieldStates:[row]}).fields.income_growth;
assert.equal(growthAnswer(down),"declining");
assert.equal(resolveUncertain(readPlan(empty).fields.income_growth,down,growthChange("declining")),"same");
for (const origin of ["range","direct","document_actual"] as const) {
  const f=readPlan({...empty,fieldStates:[{...row,origin,choice_codes:[]}],assumptions:{incomeGrowthYenPerYear:300000}}).fields.income_growth;
  assert.equal(growthAnswer(f),origin==="range"?300000:undefined);
  assert.equal(resolveUncertain(down,{...f,version:2},growthChange(200000)),"compare");
}
const prior=readPlan(empty).fields.route;
const c=conditions(prior);
assert.ok(verdict(early,"transfer",c).includes("差は消さずに"));
assert.ok(verdict(tiny,"transfer",c).includes("2年目までに要るお金との差が 約1円 残る計算です。"));
const unknownEnough = solve({currentIncomeYen:9000000,incomeGrowthYenPerYear:null});
assert.deepEqual(unknownEnough,{kind:"undetermined",enough:true,workingYears:25});
for (const path of ["baseline","internal","combo","transfer"] as const) assert.ok(allowed(path,c,unknownEnough));
assert.ok(!allowed("check",c,unknownEnough));
assert.ok(!allowed("independent",c,unknownEnough));
assert.ok(!allowed("combo",{...c,exclusion_codes:["no_more_hours"]},unknownEnough));
assert.ok(!allowed("combo",{...c,usable_time_code:"none"},unknownEnough));
assert.ok(allowed("independent",{...c,direction_codes:["independent"]},unknownEnough));
assert.ok(!allowed("independent",{...c,direction_codes:["independent"],exclusion_codes:["no_dip"]},unknownEnough));
const oldCheck = moneySummary({...empty,profile:{age:40,current_income_yen:9000000} as NonNullable<Snapshot["profile"]>,
  fieldStates:[{...row,field_key:"route",choice_codes:["check"],origin:"direct"}],
  assumptions:{monthlyLivingYen:200000,routePlan:{firstYearCode:"undecided"}}},"2026-04");
assert.equal(savedRoute(oldCheck).key,undefined);
assert.equal(flow(oldCheck).resume,"routes");
assert.deepEqual(oldCheck.f.route.codes,["check"]);
for (const [age,path,start] of [[63,"transfer",3],[61,"independent",5]] as const) {
  const why = start+"年目から効く置き方ですが、働く年数の外になるため、この道の数字は出せません。";
  const paid = {age,currentIncomeYen:50000000};
  const r = solve(paid,path);
  assert.deepEqual(r.option,{kind:"unavailable",reason:"outside",year:start});
  assert.deepEqual(solve({...paid,age:age-1},path).option,{kind:"reaches"});
  assert.equal(verdict(r,path,c),why+"これまでの伸びが続いた場合、今の仕事のままで生涯の合計に届く計算です。");
  const unknown = solve({...paid,incomeGrowthYenPerYear:null},path);
  assert.equal(verdict(unknown,path,c),why+verdict(unknown,"baseline",c));
  const falling = solve({...paid,incomeGrowthYenPerYear:-50000000},path);
  assert.ok(falling.enough && falling.kind==="uplift");
  for (const short of [falling,solve({age},path)])
    assert.equal(verdict(short,path,c),why+"差は消さずに置いています。");
}
const saved: Snapshot={...empty,plan:{id:"synthetic",version:2},
  fieldStates:[{...row,field_key:"route",choice_codes:["internal"],origin:"direct"}],
  assumptions:{routePlan:{firstYearCode:"confirmed",firstYearWords:"確認",upliftYen:1}}};
// 以前は上乗せなしで届いた道。前提が変わっても、必要額を本人の保存額にしない。
const changed = moneySummary({ ...saved, fieldStates:[...saved.fieldStates,{...row,choice_codes:[]}],
  profile: { age:40, current_income_yen:5000000 } as NonNullable<Snapshot["profile"]>,
  assumptions: { incomeGrowthYenPerYear:0, monthlyLivingYen:200000,
    routePlan:{ firstYearCode:"confirmed",firstYearWords:"確認" } } }, "2026-04");
const resumed = savedRoute(changed);
assert.equal(flow(changed).resume,"routes");
// 未設定は0円の指定ではない。試算は仮案を使い、保存値は未設定のまま。
assert.equal(changed.f.route.upliftYen,null);
assert.deepEqual(resumed.routes.chosen,planRoutes(changed.result,changed.input,"internal",null).chosen);
assert.ok(resumed.routes.option?.kind==="uplift" && resumed.routes.option.difference===0 &&
  resumed.routes.option.offered===resumed.routes.option.required);
// 仕様§6・裁定②：未設定の仮案が届くときも必要な成長線の確定文言で示す。
// A1：成長の説明語だけを変更。必要額・到達条件は不変。
assert.equal(verdict(resumed.routes,resumed.key,c),"『社内で役割を広げる』で届くために必要な成長の線です。伸び分は1年目から、3年かけて少しずつ効いていきます。");
// 保存形式は全額時の年額。保存要求の値を読み戻して仮案と全ての年が一致する。
const annual = resumed.routes.option?.kind === "uplift" ? resumed.routes.option.required : null;
if (annual === null) throw Error("missing annual amount");
const request = routeChange(changed.f.route,c,"internal",annual);
assert.equal(request.value?.uplift_yen,annual);
const reloaded = moneySummary({...saved,fieldStates:[...saved.fieldStates,{...row,choice_codes:[]}],
  profile:{age:40,current_income_yen:5000000} as NonNullable<Snapshot["profile"]>,
  assumptions:{incomeGrowthYenPerYear:0,monthlyLivingYen:200000,
    routePlan:{firstYearCode:"confirmed",firstYearWords:"確認",upliftYen:request.value?.uplift_yen ?? undefined}}},"2026-04");
assert.equal(reloaded.f.route.upliftYen,annual);
assert.deepEqual(savedRoute(reloaded).routes.chosen,resumed.routes.chosen);
for (const upliftYen of [0,1]) {
  const placed = savedRoute({...changed,f:{...changed.f,route:{...changed.f.route,upliftYen}}});
  const option = placed.routes.option;
  assert.ok(option?.kind==="uplift" && option.offered===upliftYen && option.difference===option.required-upliftYen);
  // A1：不足時も表示語だけを変更。保存額・不足額は不変。
  assert.ok(verdict(placed.routes,placed.key,c).startsWith("この伸びでは、届くのに要る伸びとの差が"));
}
for (const age of [null,40,55,56,63,64]) {
  const m = moneySummary({...empty,profile:{age} as NonNullable<Snapshot["profile"]>},"2026-04");
  const { workTitle } = flow(m);
  assert.equal(workTitle,age!==null && age>=56 ? "64歳の年の仕事" : "10年目の仕事");
  assert.equal(story(undefined,["undecided"],false,workTitle,undefined).destination[0],workTitle+"は、まだ決めていない");
}
const f=readPlan(saved).fields.route;
const change=routeChange(f,c,"internal",1);
assert.equal(change.value?.first_year_words,"確認");
assert.equal(routeChange(f,c,"transfer",1).value?.first_year_code,null);
assert.equal(routeChange(f,c,"transfer",1).value?.first_year_words,null);
assert.equal(resolveUncertain(prior,f,change),"same");
for(const diff of [{firstYearWords:"変更"},{firstYearWords:undefined,firstYearCode:"undecided" as const},
  {directionWords:"言葉"},{jobContentCode:"operations" as const},{usableTimeCode:"none" as const},
  {exclusionCodes:["no_dip" as const]},{directionCodes:["transfer" as const]},{upliftYen:2}]) {
  const latest={...saved,plan:{id:"synthetic",version:3},assumptions:{routePlan:{...saved.assumptions.routePlan,...diff}}};
  assert.equal(saveBasis(saved,latest,f),null);
  assert.equal(resolveUncertain(prior,readPlan(latest).fields.route,change),"compare");
}
assert.equal(requestFrom(saved,"route",change).p_expected_plan_version,2);
const nextStep={month:"2026-04",text:"一歩",reason:"理由"};
const next=readPlan({...empty,assumptions:{nextStep},fieldStates:[{...row,origin:"direct",field_key:"next_step",choice_codes:[]}]}).fields.next_step;
const def=moneyDefinitions(40,"2026-04").next_step;
for(const text of ["一歩","直した一歩"]) {
  const result=buildChange(next,def,{...startDraft(next,def),text,month:"2026-05"});
  assert.equal(result.change?.value?.reason,text==="一歩"?"理由":undefined);
}
assert.equal(resolveUncertain(readPlan(empty).fields.next_step,next,stepChange(nextStep.month,{text:nextStep.text})),"compare");
console.log("planRoutes tests passed");
