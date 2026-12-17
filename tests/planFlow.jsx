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
      check(dialog.querySelector("h2").textContent===year+"年後の"+item && dialog.querySelectorAll("input").length===1,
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
  await click("3年後の年収",".stage-rows .mp-row");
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
async function exercise(App) {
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
  check(!$(".entrance input") && !text().includes("家はどうしたい"),"single skip");
  await click("まとめを見る");
  await click("足りないもの");
  await click("25〜35万円");
  check(sent.length===1 && sent[0].p_field_key==="monthly_living" && sent[0].p_change.value.yen===300000,"single RPC");
  data.plans={...data.plans,version:2,assumptions:{monthlyLivingYen:300000}};
  data.field_states.push({...row("monthly_living"),origin:"range"});
  reply(ok({field_version:1,plan_version:2,profile_version:null}));
  await wait(()=>button("まとめを見る"),"single saved");
  check(!$(".tabs,.eq-reply,.entrance input") && !text().includes("家はどうしたい"),"single only");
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
