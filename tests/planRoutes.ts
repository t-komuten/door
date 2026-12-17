import assert from "node:assert";
import { calculateLifePlan, type LifePlanInput } from "../src/lib/lifePlanMapping";
import { planRoutes, routeFigures, type Route } from "../src/lib/planRoutes";
import { moneySummary } from "../src/lib/moneySummary";
import { flow, savedRoute, growthAnswer, growthChange, routeChange, conditions, stepChange, verdict } from "../src/lib/provisionalPlan";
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
assert.deepEqual([internal.required,transfer.required,independent.required],[1171429,1273292,1394558]);
for (const difference of [0,1,12345]) {
  const offered = transfer.required-difference;
  assert.deepEqual(solve({},"transfer",offered).option,
    { kind:"uplift",required:1273292,offered,difference,bindingYear:45 });
}
// 1年目に不足。後からいくら上乗せしても埋まらない。
const early = solve({currentIncomeYen:3300000},"transfer",10000000000);
assert.deepEqual(early.option,{kind:"unavailable",reason:"early",year:1});
assert.deepEqual(early.estimates?.independent,early.option);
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
  assert.equal(r.chosen[h].actualYen,Math.ceil((5000000+r.option.required)*(age<60?7:10)/10));
  if (age < 60) assert.equal(r.continued[60-age].actualYen,5000000);
  if (age >= 63) assert.deepEqual(r.estimates.transfer,{kind:"unavailable",reason:"outside",year:3});
  if (age >= 61) assert.deepEqual(r.estimates.independent,{kind:"unavailable",reason:"outside",year:5});
  if (age >= 60) assert.deepEqual(r,solve({age,incomeAfter60:0.5},"internal"));
}
const huge = solve({age:64,livingMonthlyYen:100000000},"internal");
assert.ok(huge.option?.kind === "uplift" && huge.option.required > NUMBER_SPECS.annualIncomeYen.max);
const enough = solve({currentIncomeYen:9000000});
assert.ok(enough.enough && enough.kind==="reaches");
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
assert.deepEqual(stopped.estimates?.internal,{kind:"uplift",required:351429,offered:351429,difference:0,bindingYear:45});
assert.equal(solve({incomeGrowthYenPerYear:-1000000}).continued?.[6].actualYen,0);
const nonFinal = solve({currentIncomeYen:5000000,incomeGrowthYenPerYear:-4000000,pensionMonthlyYen:300000});
assert.equal(nonFinal.estimates?.internal.kind,"uplift");
if(nonFinal.estimates?.internal.kind==="uplift") assert.ok(nonFinal.estimates.internal.bindingYear<=25);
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
assert.deepEqual(resumed.routes.chosen,[]);
assert.ok(resumed.routes.option?.kind==="uplift" && resumed.routes.option.difference>0);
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
