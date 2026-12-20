import { createRoot } from "react-dom/client";
import { order } from "../src/lib/fieldDefinitions";

const owner = {user_id:"synthetic",version:1};
const row = (field_key,choice_codes=[]) => ({...owner,field_key,choice_codes,state:"confirmed",origin:"direct",
  confidence:null,approved_at:null,own_words:null,updated_at:""});
let data, reloadError, reply, authChange;
const sent = [];
const ok = data => ({data,error:null});
const session = {user:{id:owner.user_id}};
window.synthetic = {
  auth:{
    getSession:async()=>ok({session}),
    onAuthStateChange:fn=>{authChange=fn; return {data:{subscription:{unsubscribe(){}}}};},
  },
  from(table) {
    return {select(){return this;},eq(key,id){
      if(key!=="user_id" || id!==owner.user_id) throw Error("owner");
      return this;
    },order(){return this;},maybeSingle(){return this;},then(resolve){
      resolve(reloadError ? {data:null,error:{message:"synthetic failure"}} : ok(data[table]));
    }};
  },
  rpc(name,args) {
    sent.push({name,...args});
    return new Promise(resolve=>{reply=resolve;});
  },
};
const $ = selector => document.querySelector(selector);
const text = () => document.body.innerText;
const check = (test,label) => {if(!test) throw Error(label+" "+text().slice(0,230));};
const tick = () => new Promise(resolve=>setTimeout(resolve,10));
async function wait(fn,label) {
  for(let i=0;i<100;i++) { if(fn()) return; await tick(); }
  check(false,label);
}
function button(label,selector="button") {
  return [...document.querySelectorAll(selector)].find(b=>b.textContent.trim().startsWith(label));
}
async function click(label,selector) {
  const b=button(label,selector);
  check(b && !b.matches(":disabled") && !b.closest("[inert]"),label);
  b.click();
  await tick();
}
function type(el,value) {
  const setter=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value").set;
  setter.call(el,value);
  el.dispatchEvent(new Event("input",{bubbles:true}));
}
const root = createRoot($("#root"));
let id=0;
async function start(App,profile=null,fields=[],assumptions={}) {
  data={profiles:profile && {...owner,...profile},plans:{...owner,id:"plan",assumptions},field_states:fields,
    careers:[],user_skills:[],salary_history:[]};
  reloadError=false;
  sent.length=0;
  root.render(<App key={++id} />);
  await tick();
  await wait(()=>$(".entrance, .tabs"),"mount");
}
const success=ok({field_version:2,profile_version:2,plan_version:null});
function locked(sheet) {
  check(!$(".tabs"),"tabs must be unreachable");
  if(sheet) {
    check($("dialog[open]") && $(".mp-flow[inert]") && button("キャンセル").disabled,"dialog locked");
    const dialog = $("dialog");
    const cancel = new Event("cancel",{bubbles:true,cancelable:true});
    dialog.dispatchEvent(cancel);
    check(cancel.defaultPrevented && dialog.open && dialog.isConnected,"Esc blocked while locked");
  } else {
    check(button("まとめへ").disabled,"entrance locked");
    button("まとめへ").click();
  }
}
function checkPadding() {
  const cards = [...document.querySelectorAll(".card, .mp-card, .mp-hero, .mp-next")];
  check(cards.length && cards.every(card=>getComputedStyle(card).padding===(innerWidth<=380?"14px":"20px")),"card padding");
}
async function milestones(App,profile,tab) {
  const key = "milestone_3_income";
  const initial = {monthlyLivingYen:200000,targetIncomeYen:8770000,
    milestones:{3:{incomeYen:9750000}},milestonesManual:{3:{income:false}}};
  await start(App,profile,[row("age"),row("monthly_living"),row("current_income"),row(key,[],"auto")],initial);
  await tab("これから");
  const dots = [...document.querySelectorAll(".timeline > section")].map(el=>getComputedStyle(el,"::before"));
  check([22,9,12,15,30].every((n,i)=>dots[i].width===n+"px" && dots[i].height===n+"px"),"dot sizes");
  const incomeCard = () => $(".mp-card:has(.mp-chart)").innerHTML;
  const before = incomeCard();
  for (const year of [1,3,5]) {
    const stage = '.timeline [data-year="'+year+'"]';
    const buttons = document.querySelectorAll(stage+" .stage-add");
    check(buttons.length===2 && buttons[0].offsetTop===buttons[1].offsetTop,"one row");
    for (const item of ["年収","資産"]) {
      await click(item+"を置く",stage+" .stage-add");
      const dialog = $("dialog");
      check(dialog.querySelector("h2").textContent===(profile.age+year)+"歳の年の"+item && dialog.querySelectorAll("input").length===1,
        "open only selected milestone");
      check(!$(".tabs, .fe-impact") && !$("dialog input").value &&
        !/975|外す|分からない|自動の目安|このままで決める/.test(dialog.innerText),"empty milestone sheet");
      const save = button("変更を保存","dialog button");
      check(save.disabled,"no silent confirmation");
      save.click();
      await click("キャンセル");
      check(!sent.length && !text().includes("975万円"),"no auto commit");
    }
  }
  await click("年収を置く",'.timeline [data-year="3"] .stage-add');
  type($("dialog input"),"0");
  await tick();
  await click("変更を保存");
  await wait(()=>sent.length,"milestone save");
  const [request] = sent;
  check(sent.length===1 && request.name==="apply_field_change" && request.p_field_key===key &&
    request.p_expected_field_version===1 && request.p_expected_plan_version===1 &&
    request.p_change.state==="confirmed" && JSON.stringify(request.p_change.value)==='{"yen":0}',"single milestone RPC");
  locked(true);
  data.plans={...data.plans,version:2,assumptions:{...initial,milestones:{3:{incomeYen:0}},milestonesManual:{3:{income:true}}}};
  data.field_states=data.field_states.map(r=>r.field_key===key?{...row(key),version:2}:r);
  reply(ok({field_version:2,plan_version:2,profile_version:null}));
  await wait(()=>!$("dialog"),"saved milestone");
  const three = $('.timeline [data-year="3"]');
  check(three.querySelector(".stage-rows").innerText.includes("0円") &&
    three.querySelectorAll(".stage-add").length===1 && three.querySelector(".stage-add").innerText==="資産を置く","zero saved");
  check(incomeCard()===before && text().includes("877万円"),"calculation and personal goal unchanged");
  await click("43歳の年の年収",".stage-rows .mp-row");
  check($("dialog input").value==="0円","reopen saved zero");
  await click("キャンセル");
  await click("自分で置いた10年後の年収");
  check($("dialog input").value==="877万円","other field intact");
  await click("キャンセル");
}
async function breakdownLock(App,tab) {
  await start(App,{age:40,current_income_yen:5000000},[],{monthlyLivingYen:200000});
  check(button("まとめ",'.tabs [aria-pressed="true"]') && button("チャットのつづき") &&
    !$(".entrance"),"legacy values without field states open summary");
  await tab("お金の内訳");
  await click("資産目標を決める");
  check($("dialog").innerText.includes("直すと、まとめの表示も変わります。"),"asset goal note");
  type($("dialog input"),"300万円");
  await tick();
  await click("変更を保存");
  await wait(()=>sent.length,"pending asset goal");
  locked(true);
  check(button("‹ まとめ")?.closest(".mp-flow[inert]"),"breakdown return locked");
  const pending = $("dialog"), before = text(), request = sent[0];
  check(sent.length===1 && request.p_field_key==="target_assets","asset goal sent once");
  authChange("SIGNED_IN",{user:{id:owner.user_id}});
  await tick();
  locked(true);
  check($("dialog")===pending && text()===before && sent.length===1 && sent[0]===request,
    "same user keeps pending save");
  data.plans={...data.plans,version:2,assumptions:{...data.plans.assumptions,targetAssetsYen:3000000}};
  data.field_states=[row("target_assets")];
  reply(ok({field_version:1,plan_version:2,profile_version:null}));
  await wait(()=>!$("dialog"),"original asset goal save completed");
  check(sent.length===1 && button("‹ まとめ") && text().includes("300万円"),"saved on breakdown");
}
// Confirmed writes become visible only after the synthetic RPC and a fresh read.
function commit(key) {
  const request=sent.at(-1);
  check(request.p_field_key===key && request.name==="apply_field_change","save "+key);
  const {p_change:change}=request;
  const old=data.field_states.find(r=>r.field_key===key);
  check(request.p_expected_field_version===(old?.version??null) &&
    request.p_expected_plan_version===data.plans.version && change.state!=="auto","versions "+key);
  const version=(old?.version??0)+1;
  data.field_states=[...data.field_states.filter(r=>r!==old),
    {...row(key,change.choice_codes??[]),version,state:change.state,origin:change.origin??null}];
  const v=change.value, a={...data.plans.assumptions};
  if(key==="values") a.importantValues=v.items;
  if(key==="income_growth") a.incomeGrowthYenPerYear=v?.yen_per_year;
  if(key==="route") a.routePlan=Object.fromEntries(Object.entries(v).filter(([,val])=>val!==null)
    .map(([k,val])=>[k.replace(/_([a-z])/g,(_,c)=>c.toUpperCase()),val]));
  if(key==="next_step") a.nextStep=v;
  data.plans={...data.plans,assumptions:a,version:data.plans.version+1};
  reply(ok({field_version:version,profile_version:null,plan_version:data.plans.version}));
}
const planLink="計画の仮案を見る";
async function emptyEntrance() {
  for(let i=0;i<order.length;i++) {
    check(!button(planLink),"no plan mid-entrance");
    await click(i?"飛ばす":"入れずに進む",".entrance section button");
  }
  check(button("まとめを見る"),"summary remains");
}
function at(stage) {
  check($(".proposal")?.dataset.stage===stage && !$(".tabs") &&
    !/準備中|必要なライン|10年後の目標|NaN|Infinity/.test(text()),"full screen "+stage);
  check(document.documentElement.scrollWidth<=innerWidth,"overflow "+stage);
}
function boundaries(entrance) {
  for(const title of entrance?[planLink,"まとめを見る"]:["戻る","‹ まとめに戻る","届き方を選ぶ"]) {
    const b=button(title);
    check(b?.matches(":disabled") && !$(".tabs"),"locked "+title);
    b.click();
  }
}
const enoughTitle="今の年収で足りるので、無理に上げていません";
const baselineLead="今の仕事を基準に、ほかの道も比べられます。選ぶのはあなたです。";
const shortfall="これまでの伸びが続いた場合、今の仕事のままでは足りない計算です。";
const definition="各道の数字は、その道が効き始める時期から、生涯の合計に届くのに要る年収の上乗せを、仮に置いたものです。効き始めが遅い道ほど、大きくなります。この道で実際にいくらになるかの見込みではありません。数字は直せます。";
const once=word=>text().split(word).length===2;
function onlyBaseline() {
  const card=$(".route-card[aria-pressed=true]");
  check(document.querySelectorAll(".route-card").length===1 && card?.textContent.includes("今の仕事を続ける") &&
    card.textContent.includes("仮案") && button("ほかの道も見る") && text().includes(baselineLead) &&
    [...document.querySelectorAll(".proposal h2")].some(h=>h.textContent===enoughTitle) &&
    !text().includes("差を埋める道を、並べました"),"enough first");
}
function noEstimate(declining) {
  const sentence=declining===undefined ? "これまでの年収の伸びが分かると、今のままで届くか判定できます。" : enoughTitle+"。"+(declining ?
    "下がり幅をこちらで置くことはしないので、今の仕事の見込みと道の数字は置いていません。" :
    "これまでの伸びが分からないので、今の仕事の見込みと道の数字は置いていません。仮の伸びでは判定しません。");
  if(declining===undefined) check(text().includes(enoughTitle) && !text().includes("分からないので"),"unanswered growth");
  check(text().includes(sentence) && !/今のままで届くかは、未判定です|まず、これまでの伸びを確かめる|要る上乗せ|0円|届く計算です|差は消さずに|これまでの伸びのまま進む姿です/.test(text()) &&
    !$('.proposal input,.mp-chart[aria-label*="続けた見込み"],.mp-legend[data-continued=true]'),"no invented outlook");
}
function fundingOnly() {
  check(text().includes("必要な年収は約780万円です。") && !/必要な年収とライン|計算したラインの|要る上乗せ|選んだ道/.test(text()) &&
    !$(".mp-chart,.route-card"),"funding X without Y or route");
}
function workCard(short=false) {
  const title=short?"64歳の年の仕事":"10年目の仕事";
  const heading=[...document.querySelectorAll(".proposal h2")].find(h=>h.textContent===title);
  check(heading && !/10年後|73歳の年|50歳の年/.test(heading.closest("section").innerText),"work horizon "+title);
  return heading.closest("section").innerText;
}
function checkExplanation(declining) {
  const card=workCard();
  const why=declining?"下がり幅をこちらで置くことはしないので、":"これまでの伸びが分からないので、";
  check(card.includes(why+"届くかどうかは未判定です。計算したラインだけ置いています。") &&
    (!declining || !card.includes("分からないので")),"growth reason");
}
function amountLimit() {
  check($(".proposal [role=alert]")?.textContent==="0円から100億円までで入れてください。" &&
    !text().includes("保存できませんでした") && button("道筋を見る").disabled,"range validation before save");
}
async function savedUplift(App,save) {
  const fields=[row("age"),row("monthly_living"),row("income_growth"),row("income_after_60",["keep"])];
  const a={monthlyLivingYen:200000,incomeGrowthYenPerYear:0};
  await start(App,{age:64,current_income_yen:5000000},fields,{...a,monthlyLivingYen:100000000});
  await click("計画の仮案のつづき");
  await click("社内で役割を広げる");
  amountLimit();
  check(!sent.length,"no automatic save above limit");

  const routePlan={firstYearCode:"undecided"};
  const proposed="「転職する」の上乗せの仮案で、生涯の合計に届く計算です。";
  await start(App,{age:40,current_income_yen:5000000},[...fields,row("route",["transfer"])],{...a,routePlan});
  check(text().includes(proposed) && !text().includes("この上乗せでは") && !sent.length,"saved route without amount");
  // 上乗せなしで道を決め、最後の再取得で前提が変わっても、未設定を0円と読まない。
  await start(App,{age:40,current_income_yen:9000000},[...fields,row("route",["transfer"])],{...a,routePlan});
  await click("計画の仮案のつづき");
  at("step");
  await click("まだ決めていない");
  data.profiles={...data.profiles,current_income_yen:5000000,version:2};
  await save("計画を完成させる","next_step","done");
  check(text().includes(proposed) && !text().includes("この上乗せでは") &&
    data.plans.assumptions.routePlan.upliftYen===undefined,"unpriced route stays provisional");
}
async function boundaryRoutes(App,save) {
  const fields=[row("age"),row("monthly_living"),row("income_after_60",["keep"])];
  const enough={age:40,current_income_yen:9000000};
  const a={monthlyLivingYen:200000};
  // 以前のcheckは表示上だけ外し、本人が進めるまでは書き換えない。
  await start(App,enough,[...fields,row("route",["check"])],{...a,routePlan:{firstYearCode:"undecided"}});
  await click("計画の仮案のつづき");
  at("routes");
  onlyBaseline();
  check(!sent.length && data.field_states.at(-1).choice_codes[0]==="check","no implicit save");
  const replacement=await save("道筋を見る","route","years");
  check(replacement.choice_codes[0]==="baseline" && !replacement.value.first_year_code,"check replaced on approval");

  await start(App,enough,[...fields,row("income_growth")],{...a,incomeGrowthYenPerYear:-1000000});
  await click("計画の仮案のつづき");
  at("routes");
  onlyBaseline();
  check(once(shortfall) && !text().includes("不足の埋め方") && $(".mp-legend[data-continued=true]"),"falling baseline");
  await click("ほかの道も見る");
  check(once(shortfall) && once(definition) && text().indexOf(shortfall)<text().indexOf(definition) &&
    text().indexOf(definition)<text().indexOf("要る上乗せ") &&
    !text().includes("不足と条件は数字で示します") && button("社内で役割を広げる").textContent.includes("要る上乗せ") &&
    text().includes("弱め（これまでの伸びだけでは足りない分、条件の確認が要る）"),"conditional uplift once");
  const baseline=await save("道筋を見る","route","years");
  check(baseline.choice_codes[0]==="baseline" && baseline.value.uplift_yen===null && once(shortfall),"keep baseline");

  for (const [age,title,year,unknown] of [[63,"転職する",3,false],[61,"起業・独立する",5,false],[63,"転職する",3,true]]) {
    const growth=unknown ? {...row("income_growth"),state:"unknown",origin:null} : row("income_growth");
    await start(App,{age,current_income_yen:50000000},[...fields,growth],unknown?a:{...a,incomeGrowthYenPerYear:0});
    await click("計画の仮案のつづき");
    if(year===5) await click("独立も考えたい");
    await click("ほかの道も見る");
    const why=year+"年目から効く置き方ですが、働く年数の外になるため、この道の数字は出せません。";
    const conclusion=why+(unknown?enoughTitle:"これまでの伸びが続いた場合、今の仕事のままで生涯の合計に届く計算です。");
    check(button(title).textContent.includes(why),"outside before choice");
    await click(title);
    check(button(title).textContent.includes(why) && !$(".proposal input") && text().includes(conclusion) &&
      !/要る上乗せ|差は消さずに|3年目ごろの切り替え|経験の届け方が形になっている姿/.test(text()),"outside after choice");
    await save("道筋を見る","route","years");
    check(text().includes(conclusion) && !text().includes("差は消さずに"),"outside standalone verdict");
  }
}
async function planTests(App) {
  const {EntranceQuestions}=await import("../src/components/EntranceQuestions");
  root.render(<EntranceQuestions key={++id} initial={{profile:null,fieldStates:[],assumptions:{}}}
    client={{}} mode="resume" onComplete={()=>{}} onSummary={()=>{}} />);
  await tick();
  await emptyEntrance();
  check(!button(planLink),"no dedicated callback");
  await start(App);
  await emptyEntrance();
  type($(".entrance section input"),"合成の言葉");
  await tick();
  await click(planLink);
  await wait(()=>sent.length===1,"pending entrance");
  boundaries(true);
  commit("values");
  await wait(()=>$(".proposal"),"confirmed entrance");
  at("life");
  for(const entrance of [true,false]) for(const result of ["conflict","uncertain","saved"]) {
    if(entrance) {
      await start(App);
      await emptyEntrance();
      type($(".entrance section input"),"合成の言葉");
      await tick();
      await click(planLink);
    } else {
      await start(App,{age:40,current_income_yen:5000000},[row("age")],{monthlyLivingYen:200000});
      await click("届き方を考える");
      await click("必要な年収とラインを見る");
      await click("ほぼ横ばい");
      await click("届き方を選ぶ");
    }
    await wait(()=>sent.length===1,"submit");
    boundaries(entrance);
    reloadError=true;
    if(result==="saved") commit(entrance?"values":"income_growth");
    else {
      reply({data:null,error:{message:result==="conflict"?"項目の更新が競合しました":"unknown"}});
      await wait(()=>button("最新の内容を読み込む"),result);
      boundaries(entrance);
      await click("最新の内容を読み込む");
    }
    await wait(()=>button("もう一度読み込む"),"read failure");
    boundaries(entrance);
    reloadError=false;
    await click("もう一度読み込む");
    check(sent.length===1,"no second save");
    if(result==="conflict") {
      boundaries(entrance);
      await click("保存されている方にする");
    }
    if(result==="saved") {
      if(entrance && $(".entrance")) await click(planLink);
      at(entrance?"life":"routes");
    }
  }
  const save=async (action,key,stage)=>{
    const count=sent.length;
    await click(action,".proposal button");
    await wait(()=>sent.length===count+1,"RPC "+key);
    check(!$(".tabs") && button("‹ まとめに戻る").matches(":disabled"),"guard "+key);
    commit(key);
    await wait(()=>$(".proposal")?.dataset.stage===stage,"saved "+stage);
    at(stage);
    return sent.at(-1).p_change;
  };
  await savedUplift(App,save);
  await boundaryRoutes(App,save);
  for(const mode of ["empty","ordinary","funding","unknown","unsure","enoughUnsure","enoughDeclining",
    "enough","reaches","early","outside","retired"]) {
    const noOutlook=mode==="enoughUnsure" || mode==="enoughDeclining";
    const declining=mode==="unknown" || mode==="enoughDeclining";
    const funding=mode==="funding",empty=mode==="empty",retired=mode==="retired";
    const fields=[row("age"),row("monthly_living"),row("income_after_60",["keep"])];
    const a={monthlyLivingYen:200000,decisions:{earn:"合成の方向"}};
    if(funding) {
      fields.push(row("wish_car",["maintain"]));
      Object.assign(a,{carPaymentCode:"cash",wishTiming:{car:"within_1y"},wantDetails:{car:{budgetYen:3000000}}});
    }
    if(empty) {
      await start(App);
      await emptyEntrance();
      await click(planLink);
    } else {
      await start(App,{age:retired?65:mode==="outside"?63:40,current_assets_yen:0,
        current_income_yen:mode==="enough"||noOutlook?9000000:mode==="early"?3300000:5000000},fields,a);
      const banner=button("仮案から、計画を完成させる");
      check(funding || retired ? !banner.querySelector("small") :
        banner.querySelector("small")?.textContent==="暮らし・必要な年収・10年後の仕事を、違う所だけ直して進みます。","banner scope");
      check(button("仮案から、計画を完成させる").compareDocumentPosition($(".mp-hero")) & Node.DOCUMENT_POSITION_FOLLOWING,
        "banner before hero");
      await click("仮案から、計画を完成させる");
    }
    at("life");
    check($(".proposal .progress-count").textContent==="1 / "+(funding?4:retired?3:5),"actual count");
    const title=funding?"必要な年収":"必要な年収とライン";
    check($(".proposal .primary").textContent===title+"を見る","income action");
    await click(title+"を見る");
    at("income");
    check($(".proposal h1").textContent===title,"income stage");
    if(funding) {
      fundingOnly();
      check(!text().includes("計算したラインの") && !$(".mp-chart"),"funding no target");
      await click("この時期のお金");
      at("funding");
      fundingOnly();
      check(text().includes("借りる分はありますか") && !$(".route-card"),"funding");
      await click("今月の一歩へ");
    } else if(retired) {
      check(!$(".route-card") && text().includes("65歳からの年収"),"retired");
      await click("今月の一歩");
    } else {
      if(empty) await click("届き方を選ぶ");
      else {
        if(noOutlook) noEstimate();
        if(mode==="ordinary") {
          await click("毎年 +10万円");
          check(text().includes("今の仕事を続けた見込み　毎年+10万円"),"positive growth");
          await click("毎年 +30万円以上");
          check(text().includes("「+30万円以上」は、毎年+30万円として見込みに置きます。"),"growth cap");
        }
        const growth=declining?"下がってきている":mode==="unsure"||noOutlook?"分からない":mode==="reaches"?"毎年 +20万円":"ほぼ横ばい";
        await click(growth);
        if(growth==="ほぼ横ばい") check(!text().includes("今の仕事を続けた見込み　毎年") &&
          !text().includes("毎年0円"),"flat growth has no amount line");
        if(noOutlook) noEstimate(declining);
        const sentGrowth=await save("届き方を選ぶ","income_growth","routes");
        if(growth==="分からない") check(sentGrowth.state==="unknown" && !sentGrowth.value,"unknown");
        if(declining) check(sentGrowth.choice_codes[0]==="declining" && !sentGrowth.value,"declining");
      }
      at("routes");
      check(!button("起業・独立する"),"independent opt-in");
      if(mode==="unknown" || mode==="unsure") check(button("まず、これまでの伸びを確かめる") &&
        text().includes("今のままで届くかは、未判定です") && !button("ほかの道も見る"),"check when not enough");
      if(mode==="unknown" || mode==="unsure") checkExplanation(declining);
      if(empty) {
        await click("まだ決めていない",".proposal .mp-chip");
        check(workCard().includes("10年目の仕事は、まだ決めていない"),"undecided without age");
      }
      if(empty || mode==="unknown" || mode==="unsure") check(!$(".route-card") && !text().includes("要る上乗せ"),"check only");
      if(noOutlook) {
        onlyBaseline();
        noEstimate(declining);
        const card=$(".route-card").textContent;
        check(card.includes("効く時期　今の年収のまま") && card.includes("手放すもの　大きくは変えない") &&
          !card.includes("根拠の強さ"),"baseline facts only");
        await click("ほかの道も見る");
        noEstimate(declining);
        check(!button("社内で役割を広げる").textContent.includes("根拠の強さ") &&
          button("転職する").textContent.includes("根拠の強さ"),"no growth based claims");
        if(declining) { await click("転職する"); noEstimate(true); }
      }
      if(mode==="ordinary") {
        check(once(definition),"definition once");
        check(button("道筋を見る").disabled && button("社内で役割＋").textContent.includes("仮案"),"mark only");
        await click("転職する");
        check(text().includes("「転職する」の上乗せの仮案で、生涯の合計に届く計算です。"),"quoted transfer");
        await click("独立も考えたい");
        await click("起業・独立する");
        check(text().includes("「起業・独立する」の上乗せの仮案で、生涯の合計に届く計算です。"),"quoted independent");
        await click("独立も考えたい");
        check(text().includes("残しておきたい可能性から「独立も考えたい」を外したので、選んでいた「起業・独立する」の選択を外しました。") &&
          !button("起業・独立する"),"opt out");
        await click("独立も考えたい");
        await click("起業・独立する");
        await click("収入が下がる時期は避けたい");
        check(text().includes("選んでいた「起業・独立する」は、避けたいことに入れた条件に当たるので、選択を外しました。条件を外すと、また選べます。"),"exclusion reason");
        check(button("起業・独立する").disabled && text().includes("選択を外しました"),"unselect");
        await click("社内で役割＋");
        await click("時間は増やせない");
        check(text().includes("時間を増やせない前提では、副業は置いていません。選んでいた「社内で役割＋副業・複業」の選択を外しました。"),"time reason");
        check(button("社内で役割＋").disabled && button("道筋を見る").disabled,"combo disabled");
        await click("社内で役割を広げる");
        type($(".proposal input"),"101億円");
        await tick();
        amountLimit();
        type($(".proposal input"),"");
        await tick();
        check(button("道筋を見る").disabled,"blank is not approval of calculated amount");
        type($(".proposal input"),"1円");
        await tick();
        check(text().includes("年目が決めています"),"binding year");
      }
      if(mode==="early"||mode==="outside") {
        await click("転職する");
        check(text().includes("差は消さずに") && text().includes(mode==="early"?"その前のお金":"働く年数の外") &&
          !!$(".proposal input")===(mode==="early"),mode);
        check(button("転職する").textContent.includes(mode==="early"?"その前のお金":"働く年数の外"),"selected card reason");
        if(mode==="outside") {
          check(!text().includes("10年目"),"short");
          workCard(true);
        }
        if(mode==="early") {
          check(!text().includes("置いた上乗せでも") && !$(".proposal input").value,"no automatic amount");
          for(const [value,year,gap] of [["10万円",45,"約4,870万円"],["1億円",2,"約20万円"]]) {
            type($(".proposal input"),value);
            await tick();
            check(text().includes("置いた上乗せでも、"+year+"年目までに要るお金との差が "+gap+" 残る計算です。差は消さずに置いています。") &&
              !text().includes("届く計算です"),"cumulative gap "+value);
          }
        }
      }
      if(mode==="reaches"||mode==="enough") {
        check($(".route-card[aria-pressed=true]") && !button("転職する"),"baseline only");
        await click("ほかの道も見る");
        check(!text().includes("要る上乗せ") && !button("転職する").textContent.includes("0円"),"words only");
        await click("転職する");
      }
      const route=await save("道筋を見る","route","years");
      if(noOutlook) {
        noEstimate(declining);
        check(route.choice_codes[0]===(declining?"transfer":"baseline") && route.value.uplift_yen===null,"words saved");
      }
      if(mode==="unsure" || mode==="unknown") check(route.choice_codes[0]==="check","check saved");
      if(mode==="reaches"||mode==="enough") check(route.value.uplift_yen===null,"no zero");
      if(mode==="ordinary") check(route.value.uplift_yen===1 && route.value.usable_time_code==="none","all leaves");
      await click("もう少し小さく");
      if(mode==="ordinary") {
        await click("言葉を少し直す");
        check(button("今月の一歩へ").disabled,"cannot bypass first year edit");
        await click("キャンセル");
      }
      const year=await save("今月の一歩へ","route","step");
      check(year.value.first_year_code==="confirmed" && year.value.first_year_words.startsWith("できる範囲で、") &&
        year.value.uplift_yen===route.value.uplift_yen,"words only");
    }
    at("step");
    const options=document.querySelectorAll(".proposal .mp-row");
    check(options.length===3 && [...options].every(b=>b.textContent.includes("これで分かること")),"three steps");
    options[0].click();
    await tick();
    if(empty) { type($(".proposal textarea"),"合成の一歩"); await tick(); }
    if(retired) await click("まだ決めていない");
    const out=await save("計画を完成させる","next_step","done");
    if(noOutlook) noEstimate(declining);
    const doneHeading=$(".proposal fieldset > h2").textContent;
    check(doneHeading===title+(funding||retired?"":"と選んだ道"),"income completion");
    if(funding) fundingOnly();
    if(!funding && !retired) workCard(mode==="outside");
    if(mode==="unknown" || mode==="unsure") checkExplanation(declining);
    if(mode==="ordinary") check(text().includes("この上乗せでは、届くのに要る上乗せとの差が"),"saved uplift gap");
    if(mode==="early") check(text().includes("2年目までに要るお金との差が 約20万円") && !text().includes("届く計算です"),"saved gap");
    if(retired) check(out.state==="undecided","undecided");
    else check(!!out.value.reason===!empty,"reason");
    if(funding || retired) check(sent.length===1 && !$(".mp-chart") && !text().includes("今回、あなたが変えたところ"),"step only");
    if(mode==="ordinary") check(text().includes("今回、あなたが変えたところ"),"session changes");
    await click("まとめで見る");
    check($(".tabs") && button("完成した計画を見る"),"return");
    await click("完成した計画を見る");
    at("done");
    check(!text().includes("今回、あなたが変えたところ"),"no persisted changes");
    await click("まとめで見る");
    await click("やること",".tabs button");
    check(!/考え方の方向|合成の方向/.test(text()),"no old directions");
    if(!empty && !retired) check(text().includes(out.value.reason),"saved reason");
  }
}

async function exercise(App) {
  await planTests(App);
  await start(App,null,[],{onboarded:true});
  check(!$(".tabs") && text().includes("今の年齢は？"),"empty");
  checkPadding();
  const shellHeader = $(".shell > header");
  const scroller = $(".plan-main");
  const entranceHeader = $(".entrance header");
  for (const height of [94,131]) {
    shellHeader.style.height=height+"px";
    scroller.style.height="270px";
    scroller.style.flex="none";
    scroller.scrollTop=50;
    check(scroller.scrollTop>0 && entranceHeader.getBoundingClientRect().top===shellHeader.getBoundingClientRect().bottom,
      "sticky entrance below resized header");
  }
  shellHeader.style.height=scroller.style.height=scroller.style.flex="";
  await click("まとめへ");
  check(document.querySelectorAll(".tabs button").length===5 && button("最初から、チャットで答えてみる") &&
    !button("チャットを見直す"),"empty summary");
  const tab = label=>click(label,".tabs button");
  for(const name of ["これから","いまの私","やること","お金の内訳","まとめ"]) {
    await tab(name);
    checkPadding();
    check(!/精度|入力に戻る|プロフィールを保存|試す|準備中/.test(text()),"legacy");
    check(document.documentElement.scrollWidth<=innerWidth,"overflow "+name);
    check(!document.querySelector('img:not([src="./logo-points-road.png"])'),"logo");
  }
  await breakdownLock(App,tab);
  await start(App,{age:40},[row("age")]);
  check(button("チャットのつづき") && button("チャットを見直す"),"partial");
  await click("チャットのつづき");
  check($(".entrance section h2").textContent.includes("一緒に"),"resume");
  await click("まとめへ");
  await click("チャットを見直す");
  check($(".entrance section h2").textContent==="今の年齢は？","review");
  await click("まとめへ");
  await click("足りないもの");
  check(!$(".tabs,.progress-count,.eq-reply") && text().includes("月にいくら"),"single");
  await click("飛ばす");
  check(!button(planLink) && !$(".entrance input") && !text().includes("家はどうしたい"),"single skip");
  await click("まとめを見る");
  await click("足りないもの");
  await click("25〜35万円");
  check(sent.length===1 && sent[0].p_field_key==="monthly_living" && sent[0].p_change.value.yen===300000,"single RPC");
  data.plans={...data.plans,version:2,assumptions:{monthlyLivingYen:300000}};
  data.field_states.push({...row("monthly_living"),origin:"range"});
  reply(ok({field_version:1,plan_version:2,profile_version:null}));
  await wait(()=>button("まとめを見る"),"single saved");
  check(!button(planLink) && !$(".tabs,.eq-reply,.entrance input") && !text().includes("家はどうしたい"),"single only");
  await click("まとめを見る");
  check(text().includes("月30万円"),"saved single on summary");
  await tab("これから");
  await click("自分で置いた10年後の年収");
  check(!$("dialog .fe-impact") && !text().includes("直すと、まとめ"),"own goal");
  type($("dialog input"),"877万円");
  await tick();
  await click("変更を保存");
  check(sent.length===2 && sent[1].p_expected_plan_version===2 && sent[1].p_field_key==="target_income" &&
    sent[1].p_change.value.yen===8770000,"target RPC");
  data.plans={...data.plans,version:3,assumptions:{monthlyLivingYen:300000,targetIncomeYen:8770000}};
  data.field_states.push(row("target_income"));
  reply(ok({field_version:1,plan_version:3,profile_version:null}));
  await wait(()=>!$("dialog"),"target saved");
  await tab("まとめ");
  check(!text().includes("877万円"),"personal goal not required income");
  await tab("これから");
  check(text().includes("877万円"),"target remount");
  const codes=["","alone","greater_tokyo","employee","","","","not_buy","maintain","no_travel","public","current_level","nothing"];
  const all=order.map((key,i)=>row(key,codes[i]?[codes[i]]:[]));
  const profile={age:40,current_income_yen:5000000,current_assets_yen:1000000};
  await milestones(App,profile,tab);
  await start(App,profile,all,{monthlyLivingYen:200000});
  check($(".tabs") && !button("チャットのつづき") && button("チャットを見直す"),"all answered");
  await tab("これから");
  await click("車",".mp-row");
  const chips=()=>["現金","3年ローン","5年ローン","7年ローン"].every(t=>button(t,".fe-chip"));
  check(chips(),"sheet payment");
  await click("キャンセル");
  await start(App,profile,all.filter(r=>r.field_key!=="wish_car"),{monthlyLivingYen:200000});
  await click("足りないもの");
  await click("今の車を維持");
  await click("選んだ内容で次へ");
  await click("1年以内");
  await click("予算はあとで");
  check(chips() && !$(".tabs"),"entrance payment");
  await click("現金");
  check(sent[0].p_change.value.car_payment_code==="cash","payment payload");
  reply(ok({field_version:1,plan_version:2,profile_version:null}));
  await tick();
  check(text().includes("保存はできました"),"stale snapshot");
  locked(false);

  for(const sheet of [false,true]) for(const outcome of ["conflict","unknown","saved"]) {
    await start(App,{age:40},[row("age")]);
    if(sheet) {
      await tab("いまの私");
      await click("今の年齢",".mp-row");
    } else {
      await click("チャットを見直す");
      await click("次へ");
      await click("ひとりで暮らしている");
    }
    if(sheet) type($("dialog input"),"42");
    await tick();
    await click(sheet?"変更を保存":"選んだ内容で次へ");
    await wait(()=>sent.length,"request");
    const key=sheet?"age":"family";
    check(sent.length===1 && sent[0].name==="apply_field_change" && sent[0].p_field_key===key &&
      sent[0].p_expected_field_version===(sheet?1:null) && sent[0].p_expected_profile_version===1 &&
      sent[0].p_expected_plan_version===1,"versioned single change");
    locked(sheet);
    reloadError=true;
    reply(outcome==="saved"?success:{data:null,error:{message:outcome==="conflict"?"項目の更新が競合しました":"unknown"}});
    await tick();
    if(outcome!=="saved") {
      check(text().includes(outcome==="conflict"?"別の画面で先に":"保存できたか"),outcome);
      locked(sheet);
      await click("最新の内容を読み込む");
    }
    await wait(()=>button("もう一度読み込む"),"retry read");
    locked(sheet);
    check(sent.length===1,"no replay");
    reloadError=false;
    data.profiles={...owner,age:42,version:2};
    data.field_states=[{...row("age"),version:2},{...row("family",["alone"]),version:2}];
    await click("もう一度読み込む");
    if(outcome==="conflict" || (!sheet && outcome==="unknown" && button("保存されている方"))) {
      check(button("保存されている方") && !$(".tabs"),"compare");
      await click("保存されている方");
    }
    if(!sheet) {
      check($(".entrance section h2").textContent.includes("地域"),"advance after read");
      await click("まとめへ");
    }
    await tab("これから");
    check(text().includes("42歳") && sent.length===1,"latest snapshot");
  }
  await tab("いまの私");
  await click("今の年齢",".mp-row");
  type($("dialog input"),"44");
  await tick();
  await click("変更を保存");
  await wait(()=>sent.length===2,"pending before switch");
  const lateReply=reply;
  owner.user_id="synthetic-other";
  data={profiles:null,plans:null,field_states:[],careers:[],user_skills:[],salary_history:[]};
  authChange("SIGNED_IN",{user:{id:owner.user_id}});
  await wait(()=>$(".entrance"),"switch");
  lateReply(success);
  await tick();
  check(!text().includes("42歳") && !text().includes("44歳") && !$(".tabs,dialog"),"stale reply");
  authChange("SIGNED_OUT",null);
  await tick();
  check(!$(".tabs,dialog,.entrance") && !text().includes("42歳"),"logout");
}
import("../src/App").then(({default:App})=>exercise(App)).then(()=>{
  document.body.dataset.result="passed";
}).catch(error=>{document.body.textContent=error.message;document.body.dataset.result="failed";});
