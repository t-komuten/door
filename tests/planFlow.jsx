// IA2 メニュー契約変更：旧「これから」→「計画」、旧「未来」→「これから」。遷移・保存・金額の条件は維持。
import { createRoot } from "react-dom/client";
import { order, questions } from "../src/lib/fieldDefinitions";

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
      if(table==="monthly_reflections" && key==="month") return this;
      if(key!=="user_id" || id!==owner.user_id) throw Error("owner");
      return this;
    },gte(){return this;},in(){return this;},range(){return this;},order(k){
      if(k==="sort_order") this.reverse=true;
      return this;
    },maybeSingle(){return this;},then(resolve){
      resolve(reloadError ? {data:null,error:{message:"synthetic failure"}} : ok(this.reverse && data[table]?[...data[table]].reverse():data[table]));
    }};
  },
  rpc(name,args) {
    if (name==="my_work_quotes") return Promise.resolve(ok(data.work_quotes??[]));
    if (name==="document_prompt_available" || name==="claim_document_prompt") return Promise.resolve(ok(false));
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
  return [...document.querySelectorAll(selector)].find(b=>(label==="AIと話す"?b.getAttribute("aria-label")===label:b.textContent.trim().startsWith(label)));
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
async function start(App,profile=null,fields=[],assumptions={},salary_history=[],rows={}) {
  data={income_age_bands:[],profiles:profile && {...owner,...profile},plans:{...owner,id:"plan",assumptions},field_states:fields,
    careers:[],user_skills:[],salary_history,period_goals:[],weekly_memos:[],monthly_reflections:[],step_instances:[],field_candidates:[],home_answers:[],shelf_cleared:[],monthly_insights:[],reflection_next_steps:[],...rows};
  reloadError=false;
  sent.length=0;
  // 再訪先の確認には、前のマウントのタブや入口が残っている間は使わない。
  const previous = $(".entrance, .tabs");
  root.render(<App key={++id} />);
  await wait(()=>!previous?.isConnected && $(".entrance, .tabs"),"mount");
}
// 凍結版の裁定4。閲覧画面から外した編集操作はホーム経由で同じシート・金額・RPCを検査する。
async function review(kind) {
  if(!$(".feed")) await click("ホーム",".tabs button");
  await wait(()=>$(".revisit"),"review menu");
  if(!$(".revisit").open) await click("回答を見直す",".revisit summary");
  await click(kind+"を見直す",".revisit button");
}
async function addGoal() {
  // 実機チェック裁定①：作成入口の改名。旧ボタンと同じ条件・操作・保存結果を検証する。
  await wait(()=>button("目標を新しく立てる",".revisit button"),"reload goals");
  if(!$(".revisit").open) await click("回答を見直す",".revisit summary");
  const groups=[...document.querySelectorAll(".revisit h3")].map(h=>[h.textContent,
    ...[...h.nextElementSibling.querySelectorAll("button")].map(b=>b.textContent)]);
  check(JSON.stringify(groups)===JSON.stringify([
    ["目標","目標を新しく立てる","立てた目標を見る"],
    ["計画","進み方を選び直す","人生計画を見直す","キャリアを見直す","必要な年収を見る"],
    ["入力","最初の質問に戻る"]
  ]),"revisit groups with active goals");
  await click("目標を新しく立てる",".revisit button");
}
async function startPlan(...args) {
  await start(...args);
  check(button("ホーム",'.tabs [aria-pressed="true"]') && $(".mp-next") && !$(".plan-scenes"),"revisit home");
  await review("人生計画");
}
const success=ok({field_version:2,profile_version:2,plan_version:null});
function locked(sheet) {
  check(!$(".tabs"),"tabs must be unreachable");
  if(sheet) {
    // 凍結版では編集シートの背面が .me-page。背面全体のロックを引き続き確認。
    check($("dialog[open]") && ($(".me-page") ?? $(".mp-flow"))?.inert && button("キャンセル").disabled,"dialog locked");
    const dialog = $("dialog");
    const cancel = new Event("cancel",{bubbles:true,cancelable:true});
    dialog.dispatchEvent(cancel);
    check(cancel.defaultPrevented && dialog.open && dialog.isConnected,"Esc blocked while locked");
  } else {
    check(button("計画へ").disabled,"entrance locked");
    button("計画へ").click();
  }
}
function checkPadding() {
  const cards = [...document.querySelectorAll(".card, .mp-card, .mp-hero, .mp-next")];
  // 仕様変更に伴う更新：左右は維持し、タブの縦余白のみ圧縮。
  const side=innerWidth<=380?"14px":"20px";
  check(cards.length && cards.every(card=>{
    const css=getComputedStyle(card);
    // H3 独立したパネルに変更。親の有無によらず四辺の余白と凍結値を固定する。
    if (card.matches(".goal-steps .mp-next"))
      return css.padding==="16px" && css.borderRadius==="14px" && css.boxShadow==="none";
    const compact=card.closest(".mp-flow")?.querySelector(".stats,.timeline,.income-gap");
    const vertical=compact && card.matches(".mp-card")?"10px":compact && card.matches(".mp-hero")?"12px":side;
    return css.paddingLeft===side && css.paddingRight===side && css.paddingTop===vertical && css.paddingBottom===vertical;
  }),"card padding");
}
async function milestones(App,profile,tab) {
  const key = "milestone_3_income";
  const initial = {monthlyLivingYen:200000,targetIncomeYen:8770000,
    milestones:{3:{incomeYen:9750000}},milestonesManual:{3:{income:false}}};
  await start(App,profile,[row("age"),row("monthly_living"),row("current_income"),row(key,[],"auto")],initial);
  await review("キャリア");
  const dots = [...document.querySelectorAll(".timeline > section")].map(el=>getComputedStyle(el,"::before"));
  check([22,9,12,15,30].every((n,i)=>dots[i].width===n+"px" && dots[i].height===n+"px"),"dot sizes");
  // 仕様変更に伴う更新：同じグラフの不変性を、移動先の詳細で検査する。
  const incomeCard = async () => {
    await openEvidence();
    const chart=$(".mp-card:has(.mp-chart)").innerHTML;
    await click("戻る");
    return chart;
  };
  const before = await incomeCard();
  for (const year of [1,3,5]) {
    const stage = '.timeline [data-year="'+year+'"]';
    // C1：閉じている間は見えず、当該の節目だけで操作できる。
    check(!$(stage+" details").open && !$(stage+" .stage-add").checkVisibility() && !$(stage).innerText.includes("年収を置く"),"closed stage");
    $(stage+" summary").click();
    await tick();
    const buttons = document.querySelectorAll(stage+" .stage-add");
    check(buttons.length===2 && buttons[0].checkVisibility() && buttons[0].offsetTop===buttons[1].offsetTop,"one row");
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
  // C1：詳細から戻ると初期状態は閉。開いたときの保存値を引き続き検査。
  check(await incomeCard()===before && !text().includes("877万円") && !text().includes("0円の目標"),"closed after detail");
  $('.timeline [data-year="3"] summary').click();
  $(".timeline section:last-child summary").click();
  await tick();
  check(text().includes("877万円"),"personal goal unchanged");
  await click("43歳の年の年収",".stage-rows .mp-row");
  check($("dialog input").value==="0円","reopen saved zero");
  await click("キャンセル");
  await click("自分で置いた10年後の年収");
  check($("dialog input").value==="877万円","other field intact");
  await click("キャンセル");
}
async function breakdownLock(App,tab) {
  await start(App,{age:40,current_income_yen:5000000},[],{monthlyLivingYen:200000});
  // IA再決定：旧形式の回答でもホームから同一ページの編集へ。
  check(button("ホーム",'.tabs [aria-pressed="true"]') && !$(".entrance"),"legacy home");
  await review("人生計画");
  check(button("ホーム",'.tabs [aria-pressed="true"]') && button("チャットのつづき") &&
    !$(".entrance"),"legacy values without field states open summary");
  await click("お金の内訳",".fold-head");
  await click("資産目標を決める");
  check($("dialog").innerText.includes("直すと、計画の表示も変わります。"),"asset goal note");
  const target=$("dialog input");
  check(!target.value && target.placeholder==="例：5000万円" && $("dialog").innerText.includes("3000000／500万円／1.2億円"),"amount help before input");
  for(const [raw,preview] of [["500万円","500万円"],["3000000","300万円"],["1.2億円","1億2,000万円"],["abc",undefined]]) {
    type(target,raw);
    await tick();
    check($(".fe-stepper + [role=status]")?.textContent===preview && !sent.length,"asset amount preview");
  }
  type($("dialog input"),"300万円");
  await tick();
  await click("変更を保存");
  await wait(()=>sent.length,"pending asset goal");
  locked(true);
  check(button("お金の内訳",".fold-head[aria-expanded=true]")?.closest(".mp-flow[inert]"),"breakdown return locked");
  const pending = $("dialog"), before = text(), request = sent[0];
  await browserBack();
  check($("dialog")===pending && sent.length===1,"back during pending save");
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
  check(sent.length===1 && button("お金の内訳",".fold-head[aria-expanded=true]") && text().includes("300万円"),"saved on breakdown");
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
    if (i===3) await wait(()=>button("飛ばす",".entrance section button"),"resume after gate");
    await click(i?"飛ばす":"入れずに進む",".entrance section button");
  }
  check(button("計画を見る"),"summary remains");
}
function at(stage) {
  check($(".proposal")?.dataset.stage===stage && !$(".tabs") &&
    !/準備中|必要なライン|10年後の目標|NaN|Infinity/.test(text()),"full screen "+stage);
  check(document.documentElement.scrollWidth<=innerWidth,"overflow "+stage);
}
// 仕様変更に伴う更新：年収画面の主ボタン改称。保存中のロックもそのまま検査。
function boundaries(entrance) {
  for(const title of entrance?[planLink,"計画を見る"]:["戻る","‹ 計画に戻る","道を選ぶ"]) {
    const b=button(title);
    check(b?.matches(":disabled") && !$(".tabs"),"locked "+title);
    b.click();
  }
}
// 仕様変更に伴う更新（裁定4・10）：年収画面だけ短縮。各シナリオで道のボタンは改称後の名称を使う。
const enoughTitle="今の年収で足りるので、無理に上げていません";
// 仕様変更に伴う更新：道のプレビューを廃止。質問は同一画面の行から選択。
async function condition(group,label) {
  const selector=".condition-rows button.mp-row";
  if(button(group,selector).getAttribute("aria-expanded")!=="true") await click(group,selector);
  await click(label,".condition-rows .mp-chip");
}
const shortfall="これまでの伸びが続いた場合、今の仕事のままでは、必要な年収にまだ届かない見込みです。";
const definition="不足と条件は数字で示します。";
const once=word=>text().split(word).length===2;
function onlyBaseline() {
  const card=$(".route-card[aria-pressed=true]");
  check(document.querySelectorAll(".route-card").length===1 && card?.textContent.includes("今の仕事を続ける") &&
    card.textContent.includes("仮案") && button("ほかの道も見る") && $(".proposal h1").textContent==="道を選ぶ" && !$(".road-track,.proposal input") &&
    [...document.querySelectorAll(".proposal h2")].some(h=>h.textContent===enoughTitle) &&
    !text().includes("差を埋める道を、並べました"),"enough first");
}
function noEstimate(declining) {
  // 仕様変更に伴う更新：未判定の理由は年収・道・詳細。選択時は条件だけを表示。
  const sentence=$('[data-stage="routes"]') ? enoughTitle : declining===undefined ?
    "これまでの年収の伸びが分かると、今のままで届くか判定できます。" :
    (declining ? "下がり幅をこちらで置くことはしないので、" : "これまでの伸びが分からないので、")+"届くかどうかは未判定です。";
  if(declining===undefined) check(text().includes("今の年収で足りています") && !text().includes(enoughTitle) && !text().includes("分からないので"),"unanswered growth");
  check(text().includes(sentence) && !/今のままで届くかは、未判定です|まず、これまでの伸びを確かめる|年収をあと年|0円|届く計算です|差は消さずに|これまでの伸びのまま進む姿です/.test(text()) &&
    !$('.proposal input,.mp-chart[aria-label*="続けた見込み"],.mp-legend[data-continued=true]'),"no invented outlook");
}
// 仕様変更に伴う更新：改称後も資金の問いには到達点を出さない。
function fundingOnly() {
  check(text().includes("必要な年収") && text().includes("約780万円") && !/必要な年収とライン|計算したラインの|計算上の目安の|年収をあと年|選んだ道/.test(text()) &&
    !$(".mp-chart,.route-card"),"funding X without Y or route");
}
function workCard(short=false) {
  const title=short?"64歳の年の仕事":"10年目の仕事";
  // 仕様変更に伴う更新（裁定12）：道では10年目の重複見出しだけを外す。短期や詳細では保持。
  if (!short && $(".road-stop .destination")) {
    const card=$(".road-stop .destination");
    check(!card.querySelector("h2") && card.querySelector(".mp-words") && !/10年後|73歳の年|50歳の年/.test(card.innerText),"work without repeated heading");
    return card.innerText;
  }
  const heading=[...document.querySelectorAll(".proposal h2")].find(h=>h.textContent===title);
  check(heading && !/10年後|73歳の年|50歳の年/.test(heading.closest("section").innerText),"work horizon "+title);
  return heading.closest("section").innerText;
}
function checkExplanation(declining) {
  const card=workCard();
  const why=declining?"下がり幅をこちらで置くことはしないので、":"これまでの伸びが分からないので、";
  // 仕様変更に伴う更新：未判定時の説明は裁定どおり理由に続ける。
  check(text().includes(why+"届くかどうかは未判定です。") && card.includes("計算上の目安だけを表示しています。") &&
    (!declining || !card.includes("分からないので")),"growth reason");
}
function amountLimit() {
  check($(".proposal [role=alert]")?.textContent==="0円から100億円までで入れてください。" &&
    !text().includes("保存できませんでした") && $(".proposal .primary").disabled,"range validation before save");
}
// 仕様変更に伴う更新：通常表示と比較表示の両方で、各年のラベルが1行でカード内に収まる。
function checkYearCards() {
  const years=[...document.querySelectorAll(".plan-details .year-table .mp-year")];
  check(years.map(el=>el.textContent).join("/")===
    "1年目・40歳の年/3年目・42歳の年/5年目・44歳の年/10年目・49歳の年","year labels");
  for (const el of years) {
    const box=el.getBoundingClientRect(), card=el.parentElement.getBoundingClientRect();
    check(box.height>0 && box.height<=parseFloat(getComputedStyle(el).lineHeight)+1 &&
      box.left>=card.left && box.right<=card.right,"single line year "+el.textContent);
  }
}
// A1・A3・A7：文言と非編集時の表示だけ変更。保存する実額を引き続き検査。
async function savedUplift(App,save) {
  const fields=[row("age"),row("monthly_living"),row("income_growth"),row("income_after_60",["keep"])];
  const a={monthlyLivingYen:200000,incomeGrowthYenPerYear:0};
  await startPlan(App,{age:64,current_income_yen:5000000},fields,{...a,monthlyLivingYen:100000000});
  await click("計画の仮案のつづき");
  await click("社内で役割を広げる");
  amountLimit();
  check(!sent.length,"no automatic save above limit");

  // 仕様変更に伴う更新：再開時に自動の仮案で上書きしない。明示した0円も保存額。
  for (const upliftYen of [0,1234567,12742858]) {
    await startPlan(App,{age:40,current_income_yen:5000000},[...fields,row("route",["transfer"])],{...a,routePlan:{upliftYen}});
    await click("計画の仮案のつづき");
    at("years");
    const input=$(".adjustment input");
    const preview=$(".uplift-editor span");
    check(preview.offsetWidth && preview.innerText.startsWith("約"),"saved amount estimate");
    input.focus();
    check(!preview.offsetWidth,"focus exact");
    input.blur();
    await openEvidence();
    check(text().includes("伸ばす分　年 "+preview.textContent),"same estimate");
    await click("戻る");
    check(!sent.length && $(".adjustment input").value.replaceAll(",","")===upliftYen+"円","retained amount");
    await click("これで進める");
    const confirmed=await save("何から始めるか決める","route","step");
    check(confirmed.value.uplift_yen===upliftYen && sent.length===1,"no silent uplift change");
  }
  const routePlan={firstYearCode:"undecided"};
  // 仕様§6・裁定②：保存額が未設定の到達時も、予測を避けて必要な成長線を全文検査。
  const proposed="『転職する』で届くために必要な成長の線です。伸び分は3年目から、3年かけて少しずつ効いていきます。";
  await startPlan(App,{age:40,current_income_yen:5000000},[...fields,row("route",["transfer"])],{...a,routePlan});
  // 仕様変更に伴う更新（裁定6）：まとめに道の名称だけを残し、10年目とグラフは詳細で検査。
  check(!$(".plan-details,.mp-chart") && !text().includes("計算上の目安の10年目") && !text().includes("選んだ道の10年目") && text().includes("選んだ道：転職する") && !text().includes("いまの年収"),"compact summary");
  await openEvidence();
  check($(".mp-chart") && $(".year-table") && !$(".mp-legend"),"chart and table");
  checkYearCards();
  // デザイン裁定7・8：これからの内訳のみ目安行を外す。グラフ・年表と結果・編集の順を固定。
  check(!/計算上の目安|ライン/.test(text()) &&
    /計算の流れ.*必要な年収.*前提.*内訳を直す.*今の資産/s.test($(".fold-body").innerText),"expanded summary");
  // 生涯額とグラフの間には見出しと道の説明がある。グラフ以降の連続するカード間の実寸を比較。
  const cards=[...document.querySelectorAll(".fold-body .plan-details > .mp-card, .fold-body .plan-details ~ .mp-card")];
  const gap=parseFloat(getComputedStyle($(".mp-flow")).rowGap);
  check(cards.length>=5 && cards.slice(1).every((card,k)=>Math.abs(
    card.getBoundingClientRect().top-cards[k].getBoundingClientRect().bottom-gap)<1),"equal breakdown gaps");
  check(text().includes(proposed) && !text().includes("この伸びでは") && !sent.length,"saved route without amount");
  // 上乗せなしで道を決め、最後の再取得で前提が変わっても、未設定を0円と読まない。
  await startPlan(App,{age:40,current_income_yen:9000000},[...fields,row("route",["transfer"])],{...a,routePlan});
  await click("計画の仮案のつづき");
  at("step");
  await click("まだ決めていない");
  data.profiles={...data.profiles,current_income_yen:5000000,version:2};
  // 仕様変更に伴う更新：確定CTAと下部の目安枠内の詳細で、従来の上乗せ検証を維持。
  await save("この一歩にする","next_step","done");
  await openEvidence();
  check(text().includes(proposed) && !text().includes("この伸びでは") &&
    data.plans.assumptions.routePlan.upliftYen===undefined,"unpriced route stays provisional");
}
// A1：生の金額ラベルを道ごとの一文に変更。出ない条件も維持。
async function boundaryRoutes(App,save) {
  const fields=[row("age"),row("monthly_living"),row("income_after_60",["keep"])];
  const enough={age:40,current_income_yen:9000000};
  const a={monthlyLivingYen:200000};
  // 以前のcheckは表示上だけ外し、本人が進めるまでは書き換えない。
  await startPlan(App,enough,[...fields,row("route",["check"])],{...a,routePlan:{firstYearCode:"undecided"}});
  await click("計画の仮案のつづき");
  at("routes");
  onlyBaseline();
  check(!sent.length && data.field_states.at(-1).choice_codes[0]==="check","no implicit save");
  const replacement=await save("道を見る","route","years");
  check(replacement.choice_codes[0]==="baseline" && !replacement.value.first_year_code,"check replaced on approval");

  await startPlan(App,enough,[...fields,row("income_growth")],{...a,incomeGrowthYenPerYear:-1000000});
  await click("計画の仮案のつづき");
  at("routes");
  onlyBaseline();
  check(once(shortfall) && !text().includes("不足の埋め方") && !$(".mp-chart,.mp-legend"),"falling baseline");
  await click("ほかの道も見る");
  // 仕様変更に伴う更新（裁定10）：不足は現職カードに明記し、説明の重複を除く。
  check(once(shortfall) && !text().includes(definition) && text().indexOf(shortfall)<text().indexOf("年収をあと年") &&
    $(".route-card").textContent.includes("必要な年収にまだ届かない見込みです") &&
    !$(".proposal input") && button("社内で役割を広げる").textContent.includes("年収をあと年") &&
    button("社内で役割を広げる").textContent.includes("根拠の強さ　弱め"),"conditional uplift once");
  const baseline=await save("道を見る","route","years");
  check(baseline.choice_codes[0]==="baseline" && baseline.value.uplift_yen===null && $(".road-lead")?.textContent.includes("まだ届かない見込みです。"),"keep baseline");

  for (const [age,title,year,unknown] of [[63,"転職する",3,false],[61,"起業・独立する",5,false],[63,"転職する",3,true]]) {
    const growth=unknown ? {...row("income_growth"),state:"unknown",origin:null} : row("income_growth");
    await startPlan(App,{age,current_income_yen:50000000},[...fields,growth],unknown?a:{...a,incomeGrowthYenPerYear:0});
    await click("計画の仮案のつづき");
    if(year===5) await condition("残しておきたい可能性","独立も考えたい");
    await click("ほかの道も見る");
    // 仕様変更に伴う更新（裁定10）：対象外の理由は残して「置き方」を削除。
    const why=year+"年目からですが、働く年数の外になるため、この道の数字は出せません。";
    const conclusion=why+(unknown?"これまでの伸びが分からないので、届くかどうかは未判定です。":"これまでの伸びが続いた場合、今の仕事のままで生涯の合計に届く計算です。");
    check(button(title).textContent.includes(why),"outside before choice");
    await click(title);
    check(button(title).textContent.includes(why) && !$(".proposal input") && button(title).getAttribute("aria-pressed")==="true" &&
      !/年収をあと年|差は消さずに|3年目ごろの切り替え|経験の届け方が形になっている姿/.test(text()),"outside after choice");
    await save("道を見る","route","years");
    check(text().includes(conclusion) && !text().includes("差は消さずに"),"outside standalone verdict");
  }
}
// A1・A2・A7：年額を文章化し、初回だけ一歩の呼び方を変更。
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
      await startPlan(App,{age:40,current_income_yen:5000000},[row("age")],{monthlyLivingYen:200000});
      // 仕様変更に伴う更新：道の呼称を統一。
      await click("道を選ぶ");
      // 仕様変更に伴う更新：新しいボタン名でも同じ保存処理を検査。
      await click("必要な年収を見る");
      await click("ほぼ横ばい");
      await click("道を選ぶ");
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
    check(!$(".tabs") && button("‹ 計画に戻る").matches(":disabled"),"guard "+key);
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
      await startPlan(App,{age:retired?65:mode==="outside"?63:40,current_assets_yen:0,
        current_income_yen:mode==="enough"||noOutlook?9000000:mode==="early"?3300000:5000000},fields,a);
      const banner=button("仮案から、計画を完成させる");
      check(funding || retired ? !banner.querySelector("small") :
        banner.querySelector("small")?.textContent==="暮らし・必要な年収・10年後の仕事を、違う所だけ直して進みます。","banner scope");
      // C2：回答チップは「これから」へ。まとめは絵から始まる。
      check(!$(".mp-hero") && $(".plan-scenes").compareDocumentPosition(banner) & Node.DOCUMENT_POSITION_FOLLOWING,
        "picture before banner");
      await click("仮案から、計画を完成させる");
    }
    at("life");
    // 仕様変更に伴う更新：下線付きの文章をカードに置き換え、金額・鉛筆を禁止。
    check(!/✎|下線|円|万円|倍/.test(text()) && $(".life-edit") &&
      [...document.querySelectorAll(".life-edit,.life-edit > span")].every(b=>getComputedStyle(b).textDecorationLine==="none"),"life editing");
    if(empty) check(!$(".scene-choice,.life-choices h2"),"no sample scenes or ratio");
    check($(".proposal .progress-count").textContent==="1 / "+(funding?4:retired?3:5),"actual count");
    const title="必要な年収";
    check($(".proposal .primary").textContent===title+"を見る","income action");
    await click(title+"を見る");
    at("income");
    check($(".proposal h1").textContent===title,"income stage");
    if(funding) {
      fundingOnly();
      check(!/計算したラインの|計算上の目安の/.test(text()) && !$(".mp-chart"),"funding no target");
      await click("この時期のお金");
      at("funding");
      fundingOnly();
      check(text().includes("借りる分はありますか") && !$(".route-card"),"funding");
      await click("何から始めるか決める");
    } else if(retired) {
      check(!$(".route-card") && text().includes("65歳からの年収"),"retired");
      await click("何から始めるか決める");
    } else {
      // 仕様変更に伴う更新：道を選ぶ前は副文と付記を出さない。
      check(!/途中の細かいこと|最初の一歩は、ここに/.test(text()) && !$(".road-track .road-flag"),"income before route");
      if(empty) await click("道を選ぶ");
      else {
        if(noOutlook) noEstimate();
        if(mode==="ordinary") {
          await click("毎年 +10万円");
          // 仕様変更に伴う更新（裁定4）：選択状態は保ち、毎年の上昇額の重複行を除く。
          check(!text().includes("今の仕事を続けた見込み　毎年+10万円") &&
            button("毎年 +10万円").getAttribute("aria-pressed")==="true" &&
            text().includes("ここからの道を、次に選びます。") && !$(".road-stop[data-next=true]"),"positive growth");
          await click("毎年 +30万円以上");
          check(text().includes("「+30万円以上」は、毎年+30万円として見込みに置きます。"),"growth cap");
        }
        const growth=declining?"下がってきている":mode==="unsure"||noOutlook?"分からない":mode==="reaches"?"毎年 +20万円":"ほぼ横ばい";
        await click(growth);
        if(growth==="ほぼ横ばい") check(!text().includes("今の仕事を続けた見込み　毎年") &&
          !text().includes("毎年0円"),"flat growth has no amount line");
        if(noOutlook) noEstimate(declining);
        const sentGrowth=await save("道を選ぶ","income_growth","routes");
        if(growth==="分からない") check(sentGrowth.state==="unknown" && !sentGrowth.value,"unknown");
        if(declining) check(sentGrowth.choice_codes[0]==="declining" && !sentGrowth.value,"declining");
      }
      at("routes");
      check(!button("起業・独立する"),"independent opt-in");
      if(mode==="unknown" || mode==="unsure") check(button("まず、これまでの伸びを確かめる") &&
        text().includes("今のままで届くかは、未判定です") && !button("ほかの道も見る"),"check when not enough");
      // 仕様変更に伴う更新：追加質問4群を同じ画面で開く。仕事と上乗せ調整は次画面。
      check(document.querySelectorAll(".condition-rows button.mp-row").length===4 &&
        !$(".proposal input,.destination,.road-track"),"compact conditions");
      if(empty) await condition("残しておきたい可能性","まだ決めていない");
      if(empty || mode==="unknown" || mode==="unsure") check(!$(".route-card") && !text().includes("年収をあと年"),"check only");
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
        // 仕様変更に伴う更新（裁定10・11）：カードを先にし、未達時の現職カードだけに不足を示す。
        check(!text().includes(definition) && !/基準線|置き方|道筋/.test(text()) &&
          $(".route-card").textContent.includes("必要な年収にまだ届かない見込みです") &&
          ($(".route-card").compareDocumentPosition($(".condition-rows")) & Node.DOCUMENT_POSITION_FOLLOWING),"routes before questions");
        check(button("道を見る").disabled && button("社内で役割＋").textContent.includes("仮案"),"mark only");
        await click("転職する");
        check(button("転職する").getAttribute("aria-pressed")==="true" && button("転職する").textContent.includes("年収をあと年"),"quoted transfer");
        await condition("残しておきたい可能性","独立も考えたい");
        // A1：4種類とも、動作・仮の年額・結果が一文になっている。
        const leads=[...document.querySelectorAll(".route-card .mp-lead")].map(el=>el.textContent);
        const actions=["社内で役割を広げて","社内で役割を広げつつ副業も始めて","働く場所を変えて","独立して"];
        check(leads.length===4 && actions.every((action,i)=>leads[i].startsWith(action+"、年収をあと年 約") &&
          leads[i].endsWith("円 伸ばす")) && !text().includes("上乗せ"),"four growth sentences");
        await click("起業・独立する");
        check(button("起業・独立する").getAttribute("aria-pressed")==="true" && button("起業・独立する").textContent.includes("年収をあと年"),"quoted independent");
        await condition("残しておきたい可能性","独立も考えたい");
        check(text().includes("残しておきたい可能性から「独立も考えたい」を外したので、選んでいた「起業・独立する」の選択を外しました。") &&
          !button("起業・独立する"),"opt out");
        await condition("残しておきたい可能性","独立も考えたい");
        await click("起業・独立する");
        await condition("避けたいこと","収入が下がる時期は避けたい");
        check(text().includes("選んでいた「起業・独立する」は、避けたいことに入れた条件に当たるので、選択を外しました。条件を外すと、また選べます。"),"exclusion reason");
        check(button("起業・独立する").disabled && text().includes("選択を外しました"),"unselect");
        await click("社内で役割＋");
        await condition("新しく使える時間","時間は増やせない");
        check(text().includes("時間を増やせない前提では、副業は置いていません。選んでいた「社内で役割＋副業・複業」の選択を外しました。"),"time reason");
        check(button("社内で役割＋").disabled && button("道を見る").disabled,"combo disabled");
        await click("社内で役割を広げる");
      }
      if(mode==="early"||mode==="outside") {
        await click("転職する");
        check(!$(".proposal input") && button("転職する").getAttribute("aria-pressed")==="true",mode);
        check(button("転職する").textContent.includes(mode==="early"?"その前のお金":"働く年数の外"),"selected card reason");
      }
      if(mode==="reaches"||mode==="enough") {
        check($(".route-card[aria-pressed=true]") && !button("転職する"),"baseline only");
        await click("ほかの道も見る");
        check(!text().includes("年収をあと年") && !button("転職する").textContent.includes("0円"),"words only");
        await click("転職する");
      }
      // 仕様変更に伴う更新：選択時は既存の仮案、調整額は1年目の確認時に保存する。
      const route=await save("道を見る","route","years");
      if(mode==="unknown" || mode==="unsure") checkExplanation(declining);
      if(empty) check(workCard().includes("10年目の仕事は、まだ決めていない"),"undecided without age");
      if(mode==="ordinary") {
        check(route.value.uplift_yen>1 && $(".proposal input").value.replaceAll(",","")===route.value.uplift_yen+"円","initial uplift");
        // 仕様変更に伴う更新（裁定8・12）：編集前だけ概算を示し、入力・保存は元の金額を維持。
        // 裁定③④：到達時の冒頭も確定文言。編集額は全額時の年額として案内する。
        check($(".road-lead")?.textContent==="『社内で役割を広げる』で届くために必要な成長の線です。伸び分は1年目から、3年かけて少しずつ効いていきます。" &&
          !$(".road-track").innerText.includes("見込み"),"growth line on road");
        const preview=$(".uplift-editor span");
        check(preview.innerText.startsWith("約") && preview.offsetWidth>0 && !text().includes("仮の見込みです。") &&
          text().includes("1年目は、これで進めますか？") && !text().includes("1年目は『"),"unfocused estimate");
        $(".proposal input").focus();
        check(!preview.offsetWidth && $(".proposal input").value.replaceAll(",","")===route.value.uplift_yen+"円","exact amount on focus");
        type($(".proposal input"),"101億円");
        await tick();
        amountLimit();
        type($(".proposal input"),"");
        await tick();
        check(button("何から始めるか決める").disabled && $(".proposal [role=alert]"),"blank is not approval of calculated amount");
        type($(".proposal input"),"1円");
        await tick();
        // 仕様変更に伴う更新（裁定2）：追加上乗せを明記し、決定年の表示を削る。
        check(!text().includes("年目が決めています") && text().includes("あと年 約"),"additional uplift");
      }
      if(mode==="early" || mode==="outside") {
        check(!!$(".proposal input")===(mode==="early") && route.value.uplift_yen===null,"no invented amount");
        if(mode==="outside") {
          check(!text().includes("10年目"),"short");
          workCard(true);
        }
        if(mode==="early") {
          check(!text().includes("置いた伸びでも") && !$(".proposal input").value,"no automatic amount");
          // 仕様§3：3年の段階適用で手取り累計が7万円減り、残額の概算も変わる。
          for(const [value,year,gap] of [["10万円",45,"約4,880万円"],["1億円",2,"約20万円"]]) {
            type($(".proposal input"),value);
            await tick();
            check(text().includes(year+"年目までに要るお金との差　"+gap) &&
              !text().includes("届く計算です") && !text().includes("必要な成長の線です"),"cumulative gap "+value);
          }
        }
      }
      check(document.querySelectorAll(".road-track").length===1 &&
        document.querySelectorAll(".road-stop[data-next=true]").length===1 && $(".road-flag"),"one road");
      check(button("これで進める") && text().includes("これで進めますか？") && !text().includes("数字は変わりません") &&
        text().includes("最初の一歩は、ここに向かう一歩です。") && !$(".proposal").textContent.includes("ライン"),"year prompt");
      if(mode==="outside") check(!$(".road-lead") && text().includes("2年目・64歳の年") && !text().includes("10年目"),"short endpoint");
      if(noOutlook || empty) check(!$(".road-lead"),"no opening when undetermined");
      check(text().includes("効き始めの年から3年かけて、この額まで効いていきます")===!!$(".uplift-editor"),"editor hint only when editable");
      // 裁定③：上乗せのある道の未達文を計算として表示。現職の見込みは別途維持。
      if(mode==="ordinary") check(/あと年 約.+ 伸ばす分が足りず、10年目の目安にまだ届かない計算です。/.test($(".road-lead")?.textContent) &&
        !$(".mp-chart") && text().includes("あと年 約"),"gap before chart");
      if(mode==="ordinary") {
        await openEvidence();
        // 修正ラウンド2：仕様書2-10の差はオレンジ #e4572e。裁定14は範囲の限定のみで、
        // 修正ラウンド1で青に固定したのは読み違い。必要年収の下側と選んだ道の上側の交差だけを塗る。
        const chart=$(".mp-chart");
        const clip=chart.querySelector("clipPath");
        const gap=chart.querySelector("path[clip-path][fill='#e4572e']");
        const curve=name=>[...chart.querySelectorAll("g")].find(g=>g.textContent===name).querySelector("path").getAttribute("d");
        check(clip && gap && gap.getAttribute("clip-path")==="url(#"+clip.id+")" &&
          clip.querySelector("path").getAttribute("d")===curve("必要な年収")+" L252,210 H56 Z" &&
          gap.getAttribute("d")===curve("選んだ道")+" L252,0 H56 Z" &&
          !chart.querySelector("path[fill='#5b7bc7']") && !$(".mp-chart").textContent.includes("1年目") &&
          $(".year-table").textContent.includes("1年目") && text().includes("あと年 約"),"gap on chart");
        await click("戻る");
        check($(".proposal input").value==="1円","adjustment retained");
      }
      if(noOutlook) {
        noEstimate(declining);
        check(route.choice_codes[0]===(declining?"transfer":"baseline") && route.value.uplift_yen===null,"words saved");
      }
      if(mode==="unsure" || mode==="unknown") check(route.choice_codes[0]==="check","check saved");
      if(mode==="reaches"||mode==="enough") check(route.value.uplift_yen===null,"no zero");
      if(mode==="ordinary") check(route.value.uplift_yen>1 && route.value.usable_time_code==="none","all leaves");
      await click("もう少し小さく");
      if(mode==="ordinary") {
        await click("言葉を少し直す");
        check(button("何から始めるか決める").disabled,"cannot bypass first year edit");
        await click("キャンセル");
      }
      const year=await save("何から始めるか決める","route","step");
      check(year.value.first_year_code==="confirmed" && year.value.first_year_words.startsWith("できる範囲で、") &&
        year.value.uplift_yen===(mode==="ordinary"?1:mode==="early"?100000000:route.value.uplift_yen),"adjusted or unchanged");
    }
    at("step");
    const options=document.querySelectorAll(".proposal .mp-row");
    // 仕様変更に伴う更新：つながる先は1回。3候補の理由は常時表示し、完了条件だけを開閉。
    check(text().includes("何から始める？") && !text().includes("上乗せ") && options.length===3 && once("この一歩がつながる先") && [...options].every(b=>
      b.textContent.includes("終わると見えるもの") && b.parentElement.querySelector("details:not([open]) .step-item") &&
      b.parentElement.querySelector("summary").textContent==="ここまでできたら完了" && !b.querySelector("ol")) &&
      !text().includes("クエスト") && text().includes("今月は、できるところまでで大丈夫です。"),"three steps");
    await click("ここまでできたら完了",".step-option summary");
    check(document.querySelectorAll(".step-option details[open]").length===1 && !$(".step-option [aria-pressed=true]"),"only toggle");
    options[0].click();
    await tick();
    if(empty) { type($(".proposal textarea"),"合成の一歩"); await tick(); }
    if(retired) await click("まだ決めていない");
    // 仕様変更に伴う更新：CTAの改称と詳細の折りたたみ。開いて以前の金額・保存・遷移の検査を続ける。
    const out=await save("この一歩にする","next_step","done");
    check($(".mp-next h2").textContent==="何から始める？","first flow heading");
    // 仕様変更に伴う更新：祝いの弧の色だけを戻す。
    check(getComputedStyle($(".celebration circle")).fill==="rgb(228, 87, 46)","celebration accent");
    check($(".done-scenes + .mp-next + .life-estimate") && !/あなたの道が見えました|あなたの道を見る/.test(text()) &&
      ![...document.querySelectorAll(".proposal fieldset > :not(.life-estimate)")].some(el=>/円/.test(el.innerText)),"picture before amount");
    if(funding) check($(".scene-grid").innerText.includes("今の車と付き合う"),"chosen picture");
    if(empty) check(!$(".scene-grid") && !text().includes("万円"),"no invented picture or amount");
    await openEvidence();
    if(noOutlook) noEstimate(declining);
    const doneHeading=$(".plan-details > h2").textContent;
    check(doneHeading===title+(funding||retired?"":"と選んだ道"),"income completion");
    if(funding) fundingOnly();
    if(!funding && !retired) workCard(mode==="outside");
    if(mode==="unknown" || mode==="unsure") checkExplanation(declining);
    if(mode==="ordinary") check(text().includes("あと年 約") && text().includes("伸ばす分　年 約1円"),"saved uplift gap");
    if(mode==="early") check(text().includes("2年目までに要るお金との差　約20万円") && !text().includes("届く計算です") &&
      !text().includes("必要な成長の線です"),"saved gap");
    if(retired) check(out.state==="undecided","undecided");
    else check(!!out.value.reason===!empty,"reason");
    // 仕様変更に伴う更新：変更一覧の見出しの表示・非表示。
    if(funding || retired) check(sent.length===1 && !$(".mp-chart") && !text().includes("今回、変えたところ"),"step only");
    if(mode==="ordinary") check(text().includes("今回、変えたところ"),"session changes");
    await click("戻る");
    await click("計画で見る");
    // P8 完了内容を再度開く操作もホームに集約。
    if(empty) await review("人生計画");
    check($(".tabs") && button("完成した計画を見る"),"return");
    await click("完成した計画を見る");
    at("done");
    // 仕様変更に伴う更新：再表示時の変更一覧の見出し。
    await openEvidence();
    check(!text().includes("今回、変えたところ"),"no persisted changes");
    await click("戻る");
    await click("計画で見る");
    // IA再決定：完了先はこれから。一歩・編集・完了条件はホームだけ。
    check($(".life .scene-grid,.plan-scenes") && !$(".mp-next,.review-link") && !text().includes("ここまでできたら完了"),"plan only");
    await click("ホーム",".tabs button");
    await wait(()=>$(".goal-steps"),"step loaded");
    check(button("ホーム",'.tabs [aria-pressed="true"]') && document.querySelectorAll(".mp-next").length===1 && $(".mp-next h2").textContent.startsWith(!retired?"今月の一歩の確認":"今月、何から始めよう"),"single step");
    check(!/考え方の方向|合成の方向/.test(text()),"no old directions");
    if(!empty && !retired) {
      const { stepReason }=await import("../src/lib/planWords");
      // H3/H14。進み具合とチェックをパネル内に置き、根拠は開いて確認する。
      const step=$(".underway h2");
      check(/^0 \/ [1-9]/.test(step.querySelector("span").textContent) && $(".underway .choice") &&
        parseFloat(getComputedStyle(step).fontSize)<parseFloat(getComputedStyle($(".mp-next .mp-lead")).fontSize),"step subheading");
      await click("終わると見えるもの",".underway summary");
      check(text().includes(stepReason(out.value.reason)) && !text().includes("ここまでできたら完了") && !text().includes("上乗せ"),"saved reason");
    }
    if(mode==="ordinary") {
      await review("キャリア");
      const first=$('.timeline [data-year="1"]');
      // 仕様変更に伴う更新（裁定1）：道と同じ年齢・名前・終点。個人目標は開いたときだけ翌年の年齢。
      check(first.querySelector(".stage-time").textContent==="1年目・40歳の年" &&
        !first.innerText.includes("41歳") && first.querySelector("h2").textContent===$(".next-stop h2").textContent &&
        $(".timeline .road-flag").getBoundingClientRect().right <= $(".timeline section:last-child .stage-time").getBoundingClientRect().left &&
        $(".timeline section:last-child .stage-income") &&
        $(".timeline section:last-child").innerText.includes("10年目・49歳の年"),"route year and goal");
      first.querySelector("summary").click();
      await click("年収を置く",'.timeline [data-year="1"] .stage-add');
      check($("dialog h2").textContent==="41歳の年の年収","personal goal age unchanged");
      await click("キャンセル");
    }
  }
}

// 仕様変更に伴う更新：根拠・詳細は画面遷移、閉じた状態にグラフの重複を残さない。
async function openEvidence() {
  // IA統合：これからは同一ページで展開。未来と初回フローは従来の詳細遷移。
  if ($(".plan-scenes")) {
    check(!$(".plan-details,.mp-chart") && $(".fold-head[aria-expanded=false]"),"closed breakdown");
    await click("お金の内訳",".fold-head");
    check($(".fold-body .plan-details") && $(".plan-scenes") && $(".tabs"),"inline evidence");
    return;
  }
  check(!$(".plan-details,.mp-chart") && $(".basis-link"),"before evidence");
  await click("根拠とグラフを見る");
  check($(".plan-details") && button("戻る"),"open evidence");
}

async function redesignTests(App) {
  const auth=window.synthetic.auth, original=auth.getSession, calls=[];
  auth.getSession=async()=>ok({session:null});
  auth.signInWithOtp=async input=>{calls.push(input); return ok({});};
  root.render(<App key={++id} />);
  await wait(()=>$("#email"),"mail input");
  type($("#email"),"first@example.invalid");
  await tick();
  await click("ログインリンクを送る");
  check(!$("#email") && text().includes("メールを送りました") && text().includes("first@example.invalid にログインリンクを送りました。") &&
    text().includes("迷惑メールフォルダ") && !text().includes("もう一度送りました。"),"mail confirmation");
  check(!text().includes("メールアドレスを間違えたときは") && $(".link-sent .resend:not(.primary)") &&
    getComputedStyle($(".link-sent .mp-link")).backgroundColor==="rgba(0, 0, 0, 0)","mail actions");
  await click("もう一度送る");
  check(text().includes("もう一度送りました。") && button("もう一度送る") && calls[1].email===calls[0].email,"resend");
  await click("メールアドレスを入れ直す");
  type($("#email"),"second@example.invalid");
  await tick();
  await click("ログインリンクを送る");
  check(calls.length===3 && calls[2].email==="second@example.invalid" && calls.every(c=>!c.options.shouldCreateUser) &&
    !text().includes("もう一度送りました。"),"correct mail");
  auth.getSession=original;
  delete auth.signInWithOtp;
  await startPlan(App,{age:40,current_income_yen:5000000},
    [row("age"),row("monthly_living"),row("wish_travel",["yearly_1"]),row("wish_oldage",["rural_slow"])],
    {monthlyLivingYen:200000});
  // 仕様変更に伴う更新：詳細と内訳の行き先を区別。
  await openEvidence();
  checkYearCards();
  await click("お金の内訳",".fold-head");
  // IA統合：内訳は差の下。除外注記とグラフは展開時だけ。
  check(!button("お金の内訳を見る ›") && !button("計画 ›") && !text().includes("この目安には"),"no duplicate links");
  await click("お金の内訳",".fold-head");
  check($(".income-gap").compareDocumentPosition($(".fold-body")) & Node.DOCUMENT_POSITION_FOLLOWING &&
    $(".fold-body").innerText.includes("生涯に必要なお金") && $(".fold-body .mp-row") && $(".fold-body .mp-chart"),"open breakdown");
  await click("お金の内訳",".fold-head");
  await click("仮案から、計画を完成させる");
  // 仕様変更に伴う更新：選んだ絵の文言、金額の非表示とカードからの編集を確認。
  const lines=[...document.querySelectorAll(".scene-choice")];
  // 仕様変更に伴う更新（裁定9）：本人の選択は残し、重複バッジを外す。
  check(!text().includes("自分で決めた"),"no repeated mark");
  check(lines.length===2 && lines[0].textContent.startsWith("年に1回、旅に出る") &&
    lines[1].textContent.startsWith("老後は地方でゆっくり") && !/円|下線|✎/.test(text()) &&
    button("これから続けたい暮らし",".life-edit"),"chosen cards only");
  for(const line of lines) {
    check(line.querySelector(".scene-art") && line.getBoundingClientRect().width>0,"illustrated button");
    line.click();
    await tick();
    check($("dialog[open]"),"edit card");
    await click("キャンセル");
  }
  const areas=["東京都心","東京郊外（多摩など23区外）","首都圏（神奈川・埼玉・千葉など）","地方都市","地方・郊外","どれも違う"];
  for(const i of [1,2]) {
    await start(App);
    await click("入れずに進む",".entrance section button");
    await click("飛ばす",".entrance section button");
    check(!text().includes("暮らしの費用の目安を出すときに使います。"),"region without cost claim");
    check([...document.querySelectorAll(".entrance .fe-chip[aria-pressed]")].map(b=>b.textContent).join("|")===areas.join("|"),"six areas");
    await click(areas[3-i]);
    await click(areas[i]);
    check(button(areas[i]).getAttribute("aria-pressed")==="true" && button(areas[3-i]).getAttribute("aria-pressed")==="false","switch areas");
    await click("選んだ内容で次へ");
    await wait(()=>sent.length,"area save");
    const request=sent[0];
    check(request.p_field_key==="region" && request.p_change.choice_codes.join()==="greater_tokyo" && !request.p_change.own_words,"shared code only");
    data.field_states=[row("region",["greater_tokyo"])];
    reply(success);
    await tick();
    // 仕様変更に伴う更新（裁定6）：先頭からの見直しは全回答済みで同じ地域コードを検査する。
    const codes=["","alone","greater_tokyo","employee","","","","not_buy","maintain","no_travel","public","current_level","nothing"];
    await startPlan(App,{age:40,current_income_yen:5000000,current_assets_yen:1000000},
      order.map((key,i)=>key==="region"?data.field_states[0]:row(key,codes[i]?[codes[i]]:[])),{monthlyLivingYen:200000});
    await click("チャットを見直す");
    await click("次へ",".entrance section button");
    await click("次へ",".entrance section button");
    check($(".entrance section").textContent.includes("いまの地域: 首都圏（東京郊外・神奈川・埼玉・千葉など）") &&
      !$(".entrance section [aria-pressed=true]"),"common area on review");
    await click("計画へ");
    await click("いまの私",".tabs button");
    await openCorrections();
    check(text().includes("首都圏（東京郊外・神奈川・埼玉・千葉など）"),"common area after reload");
  }
}

// D1：ブラウザの実際の履歴を使い、戻ったときに書き込まないことを確認。
// 凍結版の移設裁定。元の金額・保存・本人照合・戻るの検査を維持し、実際の入口から開く。
async function openCorrections() {
  if (!$(".me-correct[aria-expanded=true]")) await click("いまの私と違うところを伝える");
  check($(".position-card")?.offsetWidth>0,"editing available");
}
async function openCareers() {
  if (!$(".me-details[aria-expanded=true]")) await click("経歴を詳しく");
  check($(".doc-entry")?.offsetWidth>0,"documents available");
}
async function browserBack() {
  const url=location.href;
  const popped=new Promise(resolve=>window.addEventListener("popstate",resolve,{once:true}));
  history.back();
  await popped;
  await tick();
  check(location.href===url,"same URL including hash");
}
async function batchHistory(App) {
  const profile={age:40,current_income_yen:5000000,current_assets_yen:20000000};
  const range=key=>({...row(key),origin:"range"});
  await start(App,profile,[row("age"),range("current_income"),range("current_assets"),range("monthly_living")],{monthlyLivingYen:300000});
  const tab=label=>click(label,".tabs button");
  // IA：再訪後の小さいリンクは金額を載せずに年収の位置へ。履歴は1段だけ増える。
  check(!$(".mp-bars,.income-gap") && !text().includes("万円") && $(".mp-next"),"home without numbers");
  // X1/P8/C7 閲覧専用の2画面。従来の棒の値・色は見直し先で検査する。
  await wait(()=>$(".revisit"),"home ready");
  await click("回答を見直す",".revisit summary");
  await click("必要な年収を見る");
  check(document.activeElement===$("#income") && text().includes("およそ500万円") && !$(".life .mp-row"),"plan approximate");
  // The fixed AI button must leave the breakdown amounts readable at any scroll position.
  const aiLeft=$(".coach-open").getBoundingClientRect().left;
  const costs=[...document.querySelectorAll(".life .cost b.trial")];
  check(costs.length>0 && costs.every(el=>el.getBoundingClientRect().right<aiLeft),"plan amounts clear AI button");
  await tab("キャリア");
  await tab("いまの私");
  await openCorrections();
  check(!$(".mp-hero") && $(".position-card") && $(".stats").innerText.includes("およそ2,000万円") &&
    !$(".stats").innerText.includes("毎月の積立") && $(".missing-stats").textContent.includes("まだ答えていない：毎月の積立"),"answered numbers only");
  const amount=$(".stats > :nth-child(2) strong");
  check(amount.offsetHeight<=parseFloat(getComputedStyle(amount).lineHeight)+1,"range amount fits");
  await click("今の年収",".stat");
  check($("dialog .field-status").textContent.includes("いまの表示：およそ500万円") &&
    $("dialog .field-status").textContent.includes("回答（範囲から）") && !$("dialog .field-status").textContent.includes("〜"),"range sheet");
  check($(".fe-stepper input").compareDocumentPosition($(".fe-number .fe-chip")) & Node.DOCUMENT_POSITION_FOLLOWING &&
    $(".fe-stepper + .fe-label").textContent==="おおよその場合は、下から選んでください","number before ranges");
  check($(".fe-stepper input").placeholder==="例：500万円","income example");
  type($(".fe-stepper input"),"456万円");
  await tick();
  check($(".fe-stepper + [role=status]")?.textContent==="456万円","income preview");
  await browserBack();
  check($("dialog[open]") && text().includes("直した内容は、まだ保存されていません。"),"dirty sheet warning");
  await browserBack();
  check(!$("dialog") && $(".position-card") && $(".stats").innerText.includes("およそ500万円"),"cancel edit");
  await click("今の家族",".position-card button");
  check(!text().includes("子どもの人数"),"no count without children");
  await click("子ども","dialog button");
  check([...document.querySelectorAll("dialog .fe-label")].some(el=>el.textContent==="子どもの人数" &&
    el.nextElementSibling.textContent.includes("3人以上")),"count label");
  await click("キャンセル");
  await click("キャンセル");
  await wait(()=>history.state.doorDepth===3,"sheet consumed");
  await openCareers();
  await click("実績の1枚・職務経歴書");
  await browserBack();
  check(!$(".output") && $(".position-card"),"back from output");
  await browserBack();
  check($(".career"),"previous tab");
  await openEvidence();
  await browserBack();
  check($(".career") && !$(".plan-details"),"close details");
  await browserBack();
  check($(".life"),"summary tab");
  await review("人生計画");
  check(text().includes("およそ月30万円"),"summary approximate");
  const bars=$(".income-gap .mp-bars");
  check(bars && $("#income").contains(bars) && !$(".life-estimate").innerText.includes("必要な年収") &&
    bars.querySelector(".mp-row").innerText.includes("必要な年収") &&
    [...bars.querySelectorAll("div[aria-hidden] span")].map(el=>getComputedStyle(el).backgroundColor).join("/")===
    "rgb(91, 123, 199)/rgb(138, 147, 168)/rgb(30, 42, 90)","label and bar colors");

  await click("チャットのつづき");
  await browserBack();
  check(!$(".entrance") && $(".plan-scenes"),"exit questions");
  await click("仮案から、計画を完成させる");
  await click("必要な年収を見る");
  at("income");
  await openEvidence();
  await browserBack();
  at("income");
  check(!$(".plan-details"),"wizard details closed");
  await browserBack();
  at("life");
  await browserBack();
  check($(".plan-scenes") && !sent.length,"back without writing");
  await tab("いまの私");
  await openCareers();
  await click("書類を選ぶ");
  check($(".doc-flow"),"document flow opened");
  await browserBack();
  // 凍結版の書類導線からの復帰。既存の現在地カードも訂正先で確認する。
  check($(".me-details")?.ariaExpanded==="true","career detail retained");
  await openCorrections();
  check($(".position-card") && !$(".doc-flow") && !sent.some(r=>r.name!=="my_ai_usage"),"document closed without saving");

  // C2：積立も回答済みの3列でも、資産の範囲ラベルを重ねず1行に収める。
  await start(App,{...profile,monthly_saving_yen:50000},[row("age"),range("current_income"),range("current_assets"),row("monthly_saving")]);
  await tab("いまの私");
  await openCorrections();
  const asset=$(".stats > :nth-child(2) strong");
  // フォントによる折り返しを切り分けるため、失敗時にカード内の実測値を残す。
  const style=getComputedStyle(asset);
  const rangeText=document.createRange();
  rangeText.selectNodeContents(asset);
  const widths=[...rangeText.getClientRects()].map(rect=>rect.width.toFixed(2));
  check(document.querySelectorAll(".stat").length===3 && !$(".missing-stats") && asset.textContent==="およそ2,000万円" &&
    asset.offsetHeight<=parseFloat(style.lineHeight)+1 && asset.scrollWidth<=asset.clientWidth,
    "three amounts fit: font="+style.fontSize+" line="+style.lineHeight+" box="+asset.clientWidth+"x"+asset.offsetHeight+
    " text widths="+widths.join("+"));
}

// 未回答の編集先とタブ配置。
async function exercise(App) {
  await batchHistory(App);
  await redesignTests(App);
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
  await click("計画へ");
  // X1/X4 空の初回は人生計画へ。初回の操作はホームから見直せる。
  check([...document.querySelectorAll(".tabs button")].map(b=>b.textContent).join("/")===
    "人生計画/キャリア/ホーム/日々の記録/いまの私" && $(".life") && !$(".life .costs,#income"),"empty plan");
  const tab = label=>click(label,".tabs button");
  for(const name of ["キャリア","いまの私","日々の記録","ホーム","人生計画"]) {
    await tab(name);
    if(name==="ホーム") checkPadding();
    check(!$(".header-logout").offsetWidth && !/精度|入力に戻る|プロフィールを保存|試す|準備中/.test(text()),"legacy");
    check(document.documentElement.scrollWidth<=innerWidth,"overflow "+name);
    check(!document.querySelector('img:not([src="./logo-points-road.png"])'),"logo");
  }
  await review("人生計画");
  check(button("最初から、チャットで答えてみる") && !button("チャットを見直す"),"empty review");
  checkPadding();
  await breakdownLock(App,tab);
  await startPlan(App,{age:40},[row("age")]);
  // 仕様変更に伴う更新（裁定6）：途中では再開だけ。先頭からの見直しは全回答時に検査。
  check(button("チャットのつづき") && !button("チャットを見直す") && $(".chat-links").querySelectorAll(".mp-link").length===1,"partial");
  await click("チャットのつづき");
  check($(".entrance section h2").textContent.includes("一緒に"),"resume");
  await click("計画へ");
  // 仕様変更に伴う更新：まとめから1問だけ答える導線の改称。
  await click("1つだけ答える");
  check(!$(".tabs,.progress-count,.eq-reply") && text().includes("月にいくら"),"single");
  await click("飛ばす");
  check(!button(planLink) && !$(".entrance input") && !text().includes("家はどうしたい"),"single skip");
  await click("計画を見る");
  // 仕様変更に伴う更新：まとめから1問だけ答える導線の改称。
  await click("1つだけ答える");
  await click("25〜35万円");
  check(sent.length===1 && sent[0].p_field_key==="monthly_living" && sent[0].p_change.value.yen===300000,"single RPC");
  data.plans={...data.plans,version:2,assumptions:{monthlyLivingYen:300000}};
  data.field_states.push({...row("monthly_living"),origin:"range"});
  reply(ok({field_version:1,plan_version:2,profile_version:null}));
  await wait(()=>button("計画を見る"),"single saved");
  check(!button(planLink) && !$(".tabs,.eq-reply,.entrance input") && !text().includes("家はどうしたい"),"single only");
  await click("計画を見る");
  // A4：代表値の表示だけを概数に変更。
  check(text().includes("およそ月30万円"),"saved single on summary");
  await review("キャリア");
  $(".timeline section:last-child summary").click();
  await click("自分で置いた10年後の年収");
  check(!$("dialog .fe-impact") && !text().includes("直すと、計画"),"own goal");
  type($("dialog input"),"877万円");
  await tick();
  await click("変更を保存");
  check(sent.length===2 && sent[1].p_expected_plan_version===2 && sent[1].p_field_key==="target_income" &&
    sent[1].p_change.value.yen===8770000,"target RPC");
  data.plans={...data.plans,version:3,assumptions:{monthlyLivingYen:300000,targetIncomeYen:8770000}};
  data.field_states.push(row("target_income"));
  reply(ok({field_version:1,plan_version:3,profile_version:null}));
  await wait(()=>!$("dialog"),"target saved");
  await review("人生計画");
  check(!text().includes("877万円"),"personal goal not required income");
  await review("キャリア");
  // C1：10年後も閉じている間は編集行を出さない。
  check(!text().includes("877万円"),"target collapsed");
  $(".timeline section:last-child summary").click();
  await tick();
  check(text().includes("877万円"),"target remount");
  const codes=["","alone","greater_tokyo","employee","","","","not_buy","maintain","no_travel","public","current_level","nothing"];
  const all=order.map((key,i)=>row(key,codes[i]?[codes[i]]:[]));
  const profile={age:40,current_income_yen:5000000,current_assets_yen:1000000};
  await milestones(App,profile,tab);
  await startPlan(App,profile,all,{monthlyLivingYen:200000});
  check($(".tabs") && !button("チャットのつづき") && button("チャットを見直す"),"all answered");
  await click("チャットを見直す");
  check($(".entrance section h2").textContent==="今の年齢は？","review");
  await click("計画へ");
  await review("キャリア");
  // 仕様変更に伴う更新：暮らしの編集入口はチップ。
  await click("車",".future-life .mp-chip");
  const chips=()=>["現金","3年ローン","5年ローン","7年ローン"].every(t=>button(t,".fe-chip"));
  // 5タブへの移動直後はダイアログの描画を待ち、支払方法4件の検証は維持する。
  await wait(chips,"sheet payment");
  await click("キャンセル");
  await startPlan(App,profile,all.filter(r=>r.field_key!=="wish_car"),{monthlyLivingYen:200000});
  // 仕様変更に伴う更新：まとめから1問だけ答える導線の改称。
  await click("1つだけ答える");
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
    await startPlan(App,{age:40},[row("age")]);
    if(sheet) {
      await tab("いまの私");
      await openCorrections();
      // 仕様変更に伴う更新（裁定5）：重複行を除き、見出しから同じ年齢編集を開く。
      check(!button("今の年齢",".mp-row") && !$(".stats").innerText.includes("未確認") && !$(".stats .stat") && $(".missing-stats").innerText.includes("毎月の積立"),"compact facts");
      await click("今の年齢",".edit-age");
    } else {
      // 仕様変更に伴う更新（裁定6）：年齢回答済みの再開で同じ家族の保存・競合を検査。
      await click("チャットのつづき");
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
      await click("計画へ");
    }
    await review("キャリア");
    check(text().includes("42歳") && sent.length===1,"latest snapshot");
  }
  await tab("いまの私");
  await openCorrections();
  await click("今の年齢",".edit-age");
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
async function documentTests(App) {
  const {moneySummary}=await import("../src/lib/moneySummary");
  const {growthEvidence}=await import("../src/lib/documentCandidates");
  const tab = label=>click(label,".tabs button");
  let claims=new Set(),reads=[],saves=[],draft,failTable="",outcome="";
  let delayPrompt=false,releasePrompt;
  let delayedSave, splitRead;
  let usage=()=>ok([{kind:"coach",remaining:17},{kind:"extract",used:2,remaining:5}]);
  const presented=[];
  const queried = new Set();
  const urls = new Set();
  const create=URL.createObjectURL.bind(URL), revoke=URL.revokeObjectURL.bind(URL);
  URL.createObjectURL=file=>{const url=create(file); urls.add(url); return url;};
  URL.revokeObjectURL=url=>{urls.delete(url);revoke(url);};
  const amount=(year,gross_yen)=>({year,gross_yen,confidence:"low",social_insurance_yen:null,tax_yen:null,take_home_yen:null});
  const year=amount(2023,4000000), duplicates=[amount(2024,5000000),amount(2024,5000000)];
  const last=amount(2025,6000000);
  for (const list of [[year],[year,...duplicates],[year,amount(2025,100)],[year,amount(null,100)],[year,amount(2026,null)]])
    check(!growthEvidence(list),"ambiguous, missing or declining");
  const flat=growthEvidence([year,{...year,year:2025,estimated:true}]);
  check(flat.origin==="document_estimate" && flat.value.estimated_years[0]===2025 &&
    flat.value.from_yen===flat.value.to_yen,"flat and weak evidence");
  if (!crypto.randomUUID) crypto.randomUUID=()=>"synthetic-"+reads.length;
  window.synthetic.functions={invoke:async(name,{body})=>{
    check(name==="extract-document" && body.consent && body.kind===draft.kind,"consent");
    reads.push(body.idempotencyKey);
    if (draft.limit) return {data:null,error:{context:Response.json({error:"今月の読み取り上限に達しました。"},{status:429})}};
    if (draft.unreadable) return {data:null,error:{context:Response.json({error:"読み取れませんでした。"})}};
    return ok({draft});
  }};
  const from=window.synthetic.from;
  window.synthetic.from=table=>{
    queried.add(table);
    const q=from(table);
    q.in=()=>q;
    if(splitRead) {
      // R1-B 候補の応答を固定してから確定し、正本の各応答を新しい版で返す。
      if(table==="field_candidates") q.then=resolve=>{
        resolve(ok(structuredClone(data.field_candidates)));
        delayedSave();
        splitRead.release();
      };
      if(["profiles","plans","field_states"].includes(table))
        q.then=resolve=>splitRead.ready.then(()=>resolve(ok(data[table])));
    }
    if (table===failTable) q.then=resolve=>resolve({data:null,error:{message:"failed"}});
    return q;
  };
  function applyApproval(p) {
    for(const d of p.decisions) {
      const c=data.field_candidates.find(c=>c.id===d.id);
      if(d.decision==="not_chosen") { c.status="not_chosen"; continue; }
      const v=d.edit??c.candidate.value;
      // M1 実DB同様、編集元を残し、編集後の別候補だけを承認する。
      if(d.edit) {
        c.status="not_chosen";
        data.field_candidates.push({...c,id:"edited-"+saves.length+"-"+c.id,status:"accepted",
          expires_at:null,candidate:{...c.candidate,value:v}});
      } else {
        c.status="accepted";
        c.expires_at=null;
      }
      data.field_states=[...data.field_states.filter(f=>f.field_key!==c.field_key),
        {...row(c.field_key),version:(d.version??0)+1,origin:c.origin,confidence:c.confidence}];
      if(c.field_key==="current_job_title") data.profiles={...owner,...data.profiles,
        current_job_title:v.title,version:(data.profiles?.version??0)+1};
      if(c.field_key==="current_income") data.profiles={...owner,...data.profiles,
        current_income_yen:v.yen,version:(data.profiles?.version??0)+1};
    }
    data.careers.push(...p.careers.map(c=>({...owner,...c})));
    data.user_skills.push(...p.skills.map(s=>({...owner,...s})));
    for(const salary of p.salaries)
      data.salary_history=[...data.salary_history.filter(s=>s.year!==salary.year),{...owner,...salary}];
  }
  const rpc=window.synthetic.rpc;
  window.synthetic.rpc=async(name,args)=>{
    if(name==="my_ai_usage") return usage();
    if(name==="document_prompt_available") {
      if(delayPrompt) return new Promise(resolve=>{releasePrompt=()=>resolve(ok(true));});
      return ok(!claims.has(args.p_prompt));
    }
    if(name==="claim_document_prompt") {
      presented.push(!!button(args.p_prompt==="gate"?"書類で答える":"今はしない"));
      const first=!claims.has(args.p_prompt);
      claims.add(args.p_prompt);
      return ok(first);
    }
    if(name==="register_document_candidates") {
      check(args.p_key===reads.at(-1),"consent linked to read");
      const items=args.p_items.map((item,i)=>({...owner,id:reads.length+"-"+i,field_key:item.key,document_year:item.year,status:"pending",
        expires_at:"2099-01-01",candidate:{state:"confirmed",value:item.value},saved_snapshot:false,
        origin:item.origin,confidence:item.confidence}));
      data.field_candidates=[...items,...data.field_candidates??[]];
      return ok(structuredClone(items));
    }
    if(name==="import_ai_draft") {
      queried.clear();
      const p=args.p_payload;
      saves.push(p);
      if(outcome==="conflict") return {data:null,error:{message:"項目の更新が競合しました"}};
      if(outcome==="unknown") return ok({kind:"bad"});
      if(outcome==="delayed") {
        delayedSave=()=>applyApproval(p);
        return ok({kind:"bad"});
      }
      if(outcome==="checkVersion" && p.profile_version!==data.profiles.version)
        return {data:null,error:{message:"プロフィールの更新が競合しました"}};
      applyApproval(p);
      return ok({kind:p.kind,profile_version:data.profiles?.version??null,plan_version:data.plans.version});
    }
    return rpc(name,args);
  };
  // 第二レビュー裁定（bundle6c-second-review-adjudication.md）第7節 m4。承認前不変の検査を拡張。
  function fingerprint(){
    const s={profile:data.profiles,assumptions:data.plans.assumptions,fieldStates:data.field_states};
    return JSON.stringify([s,data.plans.version,data.careers,data.user_skills,data.salary_history,moneySummary(s,"2026-01").result]);
  }
  async function selectFile() {
    const previous=reads.length;
    const input=$('input[type="file"]');
    const dt=new DataTransfer();
    dt.items.add(new File(["%PDF"],"synthetic.pdf",{type:"application/pdf"}));
    input.files=dt.files;
    input.dispatchEvent(new Event("change",{bubbles:true}));
    await wait(()=>button("同意して読み取る"),"consent screen");
    check(!text().includes("月10回"),"quota removed from consent");
    check(reads.length===previous && text().includes("55日間") && !text().includes("学習には"),"no implicit send");
  }
  async function send(){
    await selectFile();
    await click("同意して読み取る");
    await wait(()=>button("確定する"),"sheet");
    check(document.documentElement.scrollWidth<=innerWidth,"document width");
  }
  async function reachGate(salary=[]){
    await start(App,null,[],{},salary);
    check(!button("書類で答える"),"first question");
    await click("入れずに進む"); await click("飛ばす"); await click("飛ばす");
  }
  async function gate(salary=[]){
    await reachGate(salary);
    await wait(()=>button("書類で答える"),"after region");
    await click("書類で答える");
  }
  // m3 照会中に離脱した場合だけ、次の入口で再提示する。表示後は未選択でも消費する。
  for (const prompt of ["gate","invite"]) {
    const gatePrompt=prompt==="gate";
    const enter=()=>gatePrompt ? reachGate() : startPlan(App,{age:40,current_income_yen:3000000},
      [row("age"),{...row("current_income"),origin:"document_estimate"}]);
    const visible=()=>button(gatePrompt?"書類で答える":"今はしない");
    delayPrompt=true;
    releasePrompt=undefined;
    await enter();
    await wait(()=>releasePrompt,"waiting for "+prompt);
    check(!visible() && !claims.has(prompt),"not displayed "+prompt);
    if(gatePrompt) await click("質問に答える");
    else await tab("いまの私");
    delayPrompt=false;
    releasePrompt(); await tick();
    check(!visible() && !claims.has(prompt),"left before "+prompt);
    await enter();
    await wait(()=>visible() && claims.has(prompt),"shown "+prompt);
    await start(App);
    await enter();
    await tick();
    check(!visible() && claims.has(prompt),"left after "+prompt);
  }
  check(presented.length===2 && presented.every(Boolean),"record after DOM commit");
  claims.clear();
  const field='[data-field="current_income"]';
  const allRead=()=>["profiles","field_states","plans","careers","user_skills","salary_history","field_candidates"].every(k=>queried.has(k));
  // 文言裁定（bundle6c-wording-adjudication.md）第3・4節。確定文の全文と通常の表示を照合。
  const privacy="書類の一部は、個人情報を守るため、読み取る項目から外しています。下の候補は、それ以外の部分から読み取ったものです。";
  const multiple="同じ年の源泉徴収票が複数あります。同じ書類が重なっているかもしれないため、足し合わせずに並べています。その年に使うものを1つ選んでください。勤め先が変わった年で合計を使いたいときは、『直して使う』で合計の金額を入れてください。";
  const restoreLabel="残っている候補・元の値を見る";
  const fallback="読み取りは月10回までです。同じ書類を読み直すときも、1回に数えます。";
  const quota=n=>`読み取りは月10回までです（今月はあと${n}回）。同じ書類を読み直すときも、1回に数えます。`;
  function plain(copy) {
    const el=[...document.querySelectorAll("h2,h3,p,small,summary,button")].find(e=>e.textContent===copy);
    check(el && getComputedStyle(el).fontWeight==="400" && !el.closest('[role="alert"]'),"plain "+copy);
  }
  await start(App,{age:40},[row("age")]);
  await tab("いまの私");
  await openCareers();
  plain("書類で確かめる"); plain(restoreLabel);
  data.field_candidates=[];
  await click(restoreLabel);
  await wait(()=>text().includes("いま選び直せるものはありません。"),"empty restore");
  plain("残っている候補と元の値");
  plain("いま選び直せるものはありません。");
  plain("使いたいものを選んで『確定する』を押すと、選んだ分だけ計画に入り、いまの値と入れ替わります。押すまで、計画は変わりません。");
  plain("経歴の候補は、確認シートを閉じると残らないため、ここには出てきません。");
  await click("閉じる");
  let releaseUsage;
  const normalUsage=usage;
  usage=()=>new Promise(resolve=>{releaseUsage=resolve;});
  await click("書類を選ぶ");
  await wait(()=>releaseUsage,"usage query");
  plain(fallback);
  releaseUsage(normalUsage());
  await wait(()=>text().includes(quota(5)),"server remaining");
  plain(quota(5));
  check($('input[type=file]').closest("label").previousElementSibling.textContent===quota(5),"quota before file");
  draft={kind:"withholding",unreadable_notes:[],exclusion_reason:"privacy",years:duplicates};
  await send();
  plain(privacy); plain(multiple);
  check($(".doc-preview").previousElementSibling.textContent==="読み取りに自信がない項目です。書類と見比べて、使うかどうか選んでください。","low confidence");
  plain("書類そのものを表示する");
  await click("書類そのものを表示する","summary");
  plain("表示しているのは、この端末で選んだファイルです。確認シートを閉じると、この表示は消えます。");
  await click("閉じる");
  data.field_candidates[0].expires_at="2099-01-01T17:00:00Z";
  data.field_candidates.unshift({...data.field_candidates[0],id:"saved",status:"not_chosen",
    origin:"direct",saved_snapshot:true,expires_at:null,candidate:{state:"confirmed",value:{yen:123}}});
  await click(restoreLabel);
  await wait(()=>button("使う"),"restore groups");
  plain("使わなかった候補"); plain("書類の値を使う前の、元の値");
  const groups=document.querySelectorAll("fieldset > section");
  check(groups.length===2 && groups[0].querySelectorAll("article time").length===2 &&
    groups[0].querySelector("time").textContent==="期限：2099年1月2日" &&
    groups[1].querySelector("article").innerText.includes("期限なし") && !groups[1].querySelector("time"),"restore expiry");
  await click("閉じる");
  for(const result of [{data:null,error:{}},ok([]),ok([{kind:"extract",remaining:0}])]) {
    usage=()=>result;
    await click("書類を選ぶ");
    plain(result.data?.length ? quota(0) : fallback);
    await click("やめておく");
  }
  // R3 正常値は全数維持し、範囲外の整数だけを表示時に上下限に寄せる。
  for(let n=-1;n<=11;n++) {
    usage=()=>ok([{kind:"extract",remaining:n}]);
    await click("書類を選ぶ");
    const expected=quota(n<0 ? 0 : n>10 ? 10 : n);
    await wait(()=>text().includes(expected),"remaining "+n);
    plain(expected);
    if(n===0) {
      draft={kind:"withholding",limit:true};
      await selectFile(); await click("同意して読み取る");
      await wait(()=>$('[role="alert"]')?.textContent==="今月の読み取り上限に達しました。","limit reached");
      await wait(()=>text().includes(quota(0)),"remaining after limit response");
      plain(quota(0));
    }
    await click("やめておく");
  }
  usage=normalUsage;
  await gate([{...owner,year:2024,gross_yen:3000000,source:"manual"}]);
  draft={kind:"withholding",unreadable_notes:["表示しない原文"],exclusion_reason:"privacy",years:[year,...duplicates,last]};
  const prior=fingerprint();
  data.plans.version++;
  check(prior!==fingerprint(),"plan version alone changes fingerprint");
  data.plans.version--;
  data.user_skills.push({...owner,category_code:"sales"});
  check(prior!==fingerprint(),"skill alone changes fingerprint");
  data.user_skills.pop();
  check(prior===fingerprint(),"fingerprint restored");
  await selectFile(); await click("やめておく");
  await send();
  // 文言裁定①②（bundle6c-wording-adjudication.md 第3節）。表示条件を保ち、確定文の全文を照合する。
  check(prior===fingerprint() && !saves.length && document.querySelectorAll(field).length===4 &&
    text().includes(multiple) && text().includes(privacy) && !text().includes("表示しない原文"),"before decision");
  check($('[data-field="income_growth"]').innerText.includes("2023年分と2025年分") &&
    !JSON.stringify(data.field_candidates).includes("yen_per_year"),"unique endpoints");
  await click("使う",field+" button");
  document.querySelectorAll(field)[3].querySelector("button").click();
  await tick();
  await click("使う",'[data-year="2024"] button');
  document.querySelectorAll('[data-year="2024"]')[1].querySelector("button").click();
  await tick();
  check(text().includes("3,000,000円") && text().includes("5,000,000円"),"salary conflict");
  check(urls.size===1 && prior===fingerprint() && !saves.length && $('details.doc-preview'),"selected but unchanged");
  await click("確定する");
  await wait(()=>text().includes("今の働き方は？"),"S1 approval");
  await wait(()=>!urls.size,"release preview");
  check(saves[0].salaries[0].overwrite_confirmed && saves[0].salaries[0].before.gross_yen===3000000,"explicit replacement");
  check(fingerprint()!==prior && allRead() && saves.length===1 && saves[0].salaries.length===1 &&
    saves[0].decisions.filter(d=>d.decision==="accept").length===1 && data.profiles.current_income_yen===6000000,"S1 same-year");
  await click("飛ばす",".entrance section button");
  check($(".entrance section h2").textContent.includes("資産"),"S2 skip confirmed income");
  await click("計画へ");
  await tab("いまの私");
  await openCorrections();
  await click("今の年収",".stat");
  type($("dialog input"),"620万円"); await tick();
  await click("変更を保存");
  await wait(()=>sent.length===1,"S3 same field edit");
  check(sent[0].p_expected_profile_version===1 && sent[0].p_expected_field_version===1,"S3 latest version");
  data.profiles={...data.profiles,version:2,current_income_yen:6200000};
  data.field_states=[{...row("current_income"),version:2}];
  reply(success);
  await wait(()=>$(".tabs"),"S3 save");
  check(text().includes("620万円"),"S3 latest edit");
  // 文言裁定③に基づき、同じ常設入口を確定ラベルで操作する。
  await openCareers();
  await click(restoreLabel);
  await wait(()=>button("使う"),"restore");
  check(text().includes("6,200,000円") && text().includes("4,000,000円") && !$(".doc-preview"),"both values, no file");
  await click("使う",field+" button"); await click("確定する");
  await wait(()=>$(".tabs"),"S1 local");
  check(text().includes("400万円") && allRead(),"S1 local snapshot");
  await start(App,{age:40,current_income_yen:3000000},[row("age"),row("monthly_living"),row("current_income")],{monthlyLivingYen:250000});
  await tab("いまの私");
  await openCareers();
  draft={kind:"payslip",gross_yen:450000,annual_estimate:{gross_yen:5400000,is_estimate:true},confidence:"high",unreadable_notes:[]};
  await click("書類を選ぶ"); await click("給与明細"); await send();
  // 文言裁定①。除外のない場合の非表示条件も維持する。
  check(!text().includes(privacy) && text().includes("推定"),"estimate");
  await click("使う"); await click("確定する"); await wait(()=>$(".tabs"),"S4 saved");
  for(const t of ["計画","これから","計画"]) {
    await review(t==="計画"?"人生計画":"キャリア");
    // IA：S4 の最新値をこれから・展開した内訳・未来の全箇所で照合。
    if(t==="計画") {
      check(!$(".mp-chart") && text().includes("約830万円"),"S4 summary total");
      await openEvidence();
      check(text().includes("540万円") && text().includes("推定"),"S4 summary snapshot");
      check($(".income-gap").innerText.includes("540万円"),"S4 gap");
      await click("お金の内訳",".fold-head");
    } else check(text().includes("540万円"),"S4 "+t);
    if(button("今はしない")) {
      check(!button("今はしない").closest("details:not([open])"),"invite outside folded chart");
      await click("今はしない");
    }
  }
  check(claims.has("invite") && !button("今はしない"),"one invite");
  for(const rows of [false,true]) {
    for(const failure of ["conflict","unknown","list",""]) {
      await start(App,{age:40},[row("age")]);
      data.field_candidates=[];
      await tab("いまの私"); await openCareers(); await click("書類を選ぶ");
      if(rows) draft={kind:"resume",current_job_title:null,careers:[{title:"合成職種",summary:"合成経歴",confidence:"high"}],
        skills:[{category_code:"sales",note:"合成スキル",confidence:"high"}],unreadable_notes:[]};
      await click(rows ? "職務経歴書":"給与明細"); await send();
      await click("使う");
      if(rows) await click("使う","fieldset article:nth-of-type(2) button");
      outcome=failure;
      failTable=failure==="list"?"user_skills":"";
      await click("確定する");
      if(failure) {
        await wait(()=>button("最新の内容を読み込む"),"S5 reload");
        check(!$(".tabs") && !text().includes("保存しました") && text().includes(failure==="conflict"?"先に保存":"確かめられません"),"S5 phase");
        const count=saves.length;
        failTable="user_skills";
        await click("最新の内容を読み込む");
        await wait(()=>button("もう一度読み込む"),"S5 failed reload");
        check(text().includes("先に保存")===(failure==="conflict") && !text().includes("保存しました") &&
          !text().includes("保存できたか確かめられませんでした") && count===saves.length,"m2 reload reason");
        failTable="";
        await click("もう一度読み込む");
        await wait(()=>button("閉じる"),"S5 compare");
        check(!text().includes("先に保存") && count===saves.length && button("直した内容で保存"),"comparison without retry");
        if(rows) check(document.querySelectorAll('article [aria-pressed="true"]:first-child').length===
          (failure==="conflict"?2:0),"career and skill reset");
        await click("閉じる");
      } else {
        await wait(()=>$(".tabs"),"S1 complete");
        check(allRead() && text().includes(rows?"合成経歴":"540万円"),"S1 both paths");
        if(rows) {
          // 再訪のホームから「いまの私」へ1段。書類を閉じる非同期の履歴移動を待ってから出力を開く。
          await wait(()=>history.state?.doorDepth===1,"document history consumed");
          await click("実績の1枚・職務経歴書");
          await wait(()=>$(".output iframe")?.contentDocument?.body?.innerText.includes("合成スキル"),"approved rows");
          check($(".output iframe").contentDocument.body.innerText.includes("合成経歴"),"approved career");
          await click("いまの私に戻る");
        }
      }
    }
  }
  // R1 初回の応答は結果不明。確定時点だけを変え、給与だけの送信内容を検証する。
  for(const timing of ["afterReload","betweenReads","betweenReadsSameYear"]) {
    const sameYear=timing==="betweenReadsSameYear";
    await start(App,{age:40},[row("age")]);
    await tab("いまの私"); await openCareers(); await click("書類を選ぶ");
    draft={kind:"withholding",unreadable_notes:[],years:sameYear?[year,amount(2023,5100000)]:[year]};
    await send();
    const id=data.field_candidates[0].id;
    await click("直して使う",field+" button");
    type($(field+" input"),"6780000"); await tick();
    outcome="delayed";
    await click("確定する");
    await wait(()=>button("最新の内容を読み込む"),"R1 unknown");
    check(saves.at(-1).decisions[0].edit.yen===6780000 && data.field_candidates[0].status==="pending","R1 pending");
    const before=saves.length;
    // 再々レビュー minor 2。Xの編集と同年のYの不採用が一括で確定する。
    const y=sameYear && data.field_candidates[1];
    if(sameYear) check(y.status==="pending" && saves.at(-1).decisions.some(d=>
      d.id===y.id && d.decision==="not_chosen"),"Y initially declined");
    if(timing==="betweenReads" || sameYear) {
      splitRead={};
      splitRead.ready=new Promise(resolve=>{splitRead.release=resolve;});
    }
    outcome="checkVersion";
    await click("最新の内容を読み込む");
    await wait(()=>button("直した内容で保存"),"R1 first reload");
    splitRead=undefined;
    if(timing==="afterReload") {
      // R1-A 古い版を読み終えた後に確定。給与だけの送信を実際の版差で競合させる。
      check(data.profiles.version===1 && data.field_candidates[0].status==="pending","R1-A still pending");
      delayedSave();
    }
    check(data.profiles.version===2 && data.profiles.current_income_yen===6780000 &&
      data.field_candidates.some(c=>c.id===id && c.status==="not_chosen") &&
      data.field_candidates.some(c=>c.id!==id && c.status==="accepted"),"R1 delayed commit");
    check(button("直した内容で保存").disabled && $(field+" button").ariaPressed==="false","R1 requires reselection");
    if(sameYear) check(y.status==="not_chosen" && document.querySelectorAll(field).length===2 &&
      data.salary_history.length===0,"Y committed between candidate and snapshot reads");
    await click("使う",'[data-year="2023"] button');
    await click("直した内容で保存");
    if(timing==="afterReload") {
      await wait(()=>button("最新の内容を読み込む"),"R1-A version conflict");
      check(text().includes("先に保存") && saves.at(-1).profile_version===1,"R1-A stale profile");
      await click("最新の内容を読み込む");
      await wait(()=>button("直した内容で保存"),"R1-A conflict reload");
      check($(field+" button").ariaPressed==="false" && $('[data-year] button').ariaPressed==="true","R1-A salary retained");
      await click("直した内容で保存");
    }
    await wait(()=>$(".tabs"),"R1 salary saved "+timing);
    const later=saves.slice(before);
    check(later.length===(timing==="afterReload"?2:1) && later.at(-1).profile_version===2 &&
      later.every(p=>p.decisions.length===0 && p.salaries.length===1 && p.salaries[0].year===2023) &&
      data.profiles.version===2,"R1 zero decisions "+timing);
    if(sameYear) check(data.salary_history.length===1 && data.salary_history[0].gross_yen===year.gross_yen &&
      data.profiles.current_income_yen===6780000 && y.status==="not_chosen","same-year salary only");
    outcome="";
    delayedSave=undefined;
  }
  // 結果不明でも、本人が明示的に選び直せば保留した編集を使える。
  await start(App,{age:40},[row("age")]);
  await tab("いまの私"); await openCareers(); await click("書類を選ぶ"); await send();
  await click("直して使う",field+" button");
  type($(field+" input"),"6780000"); await tick();
  outcome="unknown";
  await click("確定する");
  await wait(()=>button("最新の内容を読み込む"),"R1 reselect reload");
  outcome="";
  await click("最新の内容を読み込む");
  await wait(()=>button("直した内容で保存"),"R1 reselect compare");
  check(button("直した内容で保存").disabled && $(field+" input").value==="6780000","R1 retained input only");
  await click("使う",field+" button"); await click("直した内容で保存");
  await wait(()=>$(".tabs"),"R1 reselected");
  check(saves.at(-1).decisions[0].edit.yen===6780000 && data.profiles.current_income_yen===6780000,"R1 explicit reselect");
  // M1 先にDBだけ成功し、その後の明細再取得が失敗するケース。既知の競合とも比較する。
  for(const failure of ["conflict","list"]) {
    await start(App,{age:40},[row("age")]);
    await tab("いまの私"); await openCareers(); await click("書類を選ぶ");
    draft={kind:"withholding",unreadable_notes:[],years:[year]};
    await send();
    const id=data.field_candidates[0].id;
    await click("直して使う",field+" button");
    type($(field+" input"),"6780000"); await tick();
    await click("使う",'[data-year="2023"] button');
    outcome=failure;
    failTable=failure==="list"?"user_skills":"";
    await click("確定する");
    await wait(()=>button("最新の内容を読み込む"),"edited reload");
    const count=saves.length;
    outcome=failTable="";
    await click("最新の内容を読み込む");
    await wait(()=>button("直した内容で保存"),"edited compare");
    check(count===saves.length && !text().includes("保存しました"),"no replay");
    if(failure==="conflict") {
      check($(field+" input").value==="6780000" && $(field+" button").ariaPressed==="true" &&
        $('[data-year] button').ariaPressed==="true","keep edits on known conflict");
      await click("閉じる");
    } else {
      check(data.field_candidates.some(c=>c.id===id && c.status==="not_chosen") &&
        data.field_candidates.some(c=>c.id!==id && c.status==="accepted" && c.candidate.value.yen===6780000) &&
        data.profiles.current_income_yen===6780000,"edited value committed separately");
      check($(field+" button").ariaPressed==="false" && $('[data-year] button').ariaPressed==="false" &&
        button("直した内容で保存").disabled,"edited decision and salary reset");
      await click("使う",'[data-year="2023"] button');
      await click("直した内容で保存");
      await wait(()=>$(".tabs"),"salary only");
      check(count+1===saves.length && saves.at(-1).decisions.length===0 && saves.at(-1).salaries.length===1 &&
        data.profiles.current_income_yen===6780000,"only reselected salary");
    }
  }
  await tab("いまの私");
  await openCareers();
  await click("書類を選ぶ"); await click("職務経歴書");
  draft={kind:"resume",current_job_title:"開発",careers:[{title:"合成の役割",confidence:"high"}],skills:[],unreadable_notes:[]};
  await send();
  await click("直して使う",'[data-field="current_job_title"] button');
  type($('[data-field="current_job_title"] input'),"a@example.com");
  await tick();
  const before=saves.length;
  await click("確定する");
  check(saves.length===before && text().includes("連絡先を含む文章"),"identifier blocked");
  await click("閉じる");
  // 文言裁定③に基づき、同じ常設入口を確定ラベルで操作する。
  await click(restoreLabel); await wait(()=>button("使う"),"pending");
  check(!text().includes("合成の役割") && !text().includes("a@example.com"),"discard draft");
  await click("閉じる");
  await click("実績の1枚・職務経歴書");
  await wait(()=>$(".output iframe")?.contentDocument?.body?.innerText.includes("実績の1枚"),"after discarded draft");
  check(!/合成の役割|開発|a@example/.test($(".output iframe").contentDocument.body.innerText),"no pending title or draft");
  await click("いまの私に戻る");
  // 再レビュー修正（ラウンド2）R1。直前に除外された同じ職種を本人が承認した後に出力する。
  await click(restoreLabel);
  const jobChoice='[data-field="current_job_title"] button';
  await wait(()=>button("使う",jobChoice),"pending job");
  await click("使う",jobChoice);
  await click("確定する");
  await wait(()=>$(".tabs"),"job approved");
  await click("実績の1枚・職務経歴書");
  await wait(()=>$(".output iframe")?.contentDocument?.body?.innerText.includes("開発"),"approved job in record");
  await click("いまの私に戻る");
  claims.clear();
  await gate();
  draft={kind:"withholding",unreadable:true};
  await selectFile(); await click("同意して読み取る");
  await wait(()=>$('[role="alert"]'),"failed read");
  await wait(()=>text().includes(quota(5)),"quota before reread");
  await click("やめておく");
  check(text().includes("今の働き方は？"),"question fallback");
  await start(App); await emptyEntrance();
  check(new Set(reads).size===reads.length,"fresh read keys");
  claims.clear();
  await gate();
  draft={kind:"resume",current_job_title:null,careers:[{title:"合成の役割",confidence:"high"}],skills:[],unreadable_notes:[]};
  await click("職務経歴書"); await send();
  await click("閉じる"); await click("飛ばす",".entrance section button");
  check($(".entrance section h2").textContent.includes("年収"),"S2 still ask");
}

// R2 同一ブラウザの2タブで、合成の表示記録だけをRPCモック間で共有する。
async function promptTab(App,{prompt,tab,delayRead}) {
  if(delayRead>=2) check(!navigator.locks,"Web Locks unavailable");
  const gate=prompt==="gate";
  const visible=()=>button(gate?"書類で答える":"今はしない");
  const key="test-prompt-"+prompt;
  let reads=0,claims=0,release;
  const released=new Promise(resolve=>{release=resolve;});
  window.synthetic.rpc=async(name,args)=>{
    check(args.p_prompt===prompt,"prompt type");
    if(name==="document_prompt_available") {
      const available=!localStorage.getItem(key);
      reads++;
      if(tab==="B" && reads===delayRead) {
        check(available,"B initially eligible");
        window.releaseOldResponse=release;
        await released;
      }
      return ok(available);
    }
    check(name==="claim_document_prompt" && visible(),"record after display");
    claims++;
    const first=!localStorage.getItem(key);
    if(first) localStorage.setItem(key,tab);
    return ok(first);
  };
  if(gate) {
    await start(App);
    await click("入れずに進む"); await click("飛ばす"); await click("飛ばす");
  } else {
    await startPlan(App,{age:40,current_income_yen:3000000},
      [row("age"),{...row("current_income"),origin:"document_estimate"}]);
  }
  if(tab==="A") {
    await wait(()=>visible() && localStorage.getItem(key)==="A","A shown "+prompt);
    check(claims===1,"A recorded once");
  } else {
    // 2回目を保留中のまま、未表示と誤判定しない。
    await released;
    await wait(()=>reads>=2 || claims>0,"B rechecked "+prompt);
    if(gate) await wait(()=>text().includes("今の働き方は？"),"B skipped gate");
    await tick();
    check(!visible() && claims===0 && localStorage.getItem(key)==="A","B skipped stale "+prompt);
  }
}

async function outputTests(App) {
  const preview=()=>$(".output iframe")?.contentDocument?.body?.innerText ?? "";
  const headings=()=>Array.from($(".output iframe")?.contentDocument?.querySelectorAll("h2") ?? [],h=>h.textContent);
  async function openOutput() {
    await click("いまの私",".tabs button");
    // 実機チェック修正3：経歴の開閉を経ずに主画面から直接出力する。
    const outputLink=button("実績の1枚・職務経歴書",".me-work button");
    check(outputLink?.offsetWidth>0 && $(".me-details[aria-expanded=false]") &&
      !button("実績の1枚・職務経歴書",".me-work [hidden] button"),"visible output outside closed history");
    await click("実績の1枚・職務経歴書");
    await wait(()=>preview().includes("実績の1枚"),"preview");
    check(!$(".tabs") && $("#exp-name").value==="","output only, no restored name");
  }
  const profile={age:40,current_income_yen:9876543,current_job_title:"正本の職種"};
  await start(App,profile,[row("age"),{...row("current_job_title"),state:"unconfirmed"}]);
  await openOutput();
  check(!preview().includes("まだありません") && !headings().includes("経歴") && !preview().includes("正本の職種"),"empty record");
  if(window.testOutput==="reload") {
    // 再レビュー修正（ラウンド2）R2。直前に別の氏名を表示していた画面を再読込。
    const frame=$(".output iframe");
    check($("#exp-name").value==="" && frame.contentDocument.querySelector(".name")?.textContent==="" &&
      !frame.srcdoc.includes("SYNTHETIC-RELOAD-NAME") && !preview().includes("SYNTHETIC-RELOAD-NAME"),
      "reload clears name from input and preview");
    type($("#exp-name"),"SYNTHETIC-OUTPUT-NAME");
    await tick();
    await click("いまの私に戻る");
    await click("実績の1枚・職務経歴書");
    check($("#exp-name").value==="","name cleared on leaving");
    authChange("SIGNED_OUT",null);
    await wait(()=>!$(".output"),"logout clears output");
    return;
  }
  await click("職務経歴書");
  await wait(()=>preview().includes("職務経歴書") && !headings().includes("職務経歴") && !preview().includes("まだありません"),"empty career");
  await click("書類を選ぶ");
  check($("input[type=file]") && button("職務経歴書"),"existing import");
  const careers=Array.from({length:5},(_,i)=>({...owner,company_name:"合成会社"+i,
    title:"合成の役割"+i,start_ym:"201"+i+"-04",end_ym:"201"+(i+1)+"-03",sort_order:i,
    summary:"長い文章の折り返しと改ページの確認。".repeat(19)+"ABC".repeat(70),
    achievements:Array.from({length:18},(_,j)=>"達成項目"+i+"-"+j+" 業務の見直し")}));
  const user_skills=[{...owner,category_code:"management",level:4,note:"本人の言葉",source:"document_actual"}];
  const assumptions={targetAssetsYen:54321678,targetIncomeYen:65432178,route:"道専用",chat:"会話専用",
    nextStep:"一歩専用",storyNow:"仮案専用",exportProfile:{summary:"正本の要約",name:"旧識別子"}};
  await start(App,profile,[row("age"),{...row("current_job_title"),origin:"document_actual"}],
    assumptions,[{...owner,year:2025,gross_yen:7654321}],{careers,user_skills,
      field_candidates:[{state:"pending",title:"未承認専用"},{state:"not_chosen",title:"不採用専用"}]});
  await openOutput();
  const name="SYNTHETIC-OUTPUT-NAME";
  type($("#exp-name"),name);
  // 直接開いたプレビューの再描画中は、先頭の氏名だけで全件の読み込み完了としない。
  await wait(()=>preview().includes(name) && $(".output iframe").contentDocument.readyState==="complete","name");
  const checkPreview=()=>{
    const page=$(".output iframe").contentDocument.documentElement;
    check(page.scrollWidth<=page.clientWidth && page.scrollHeight>page.clientHeight,"scrollable preview");
    check(preview().includes("達成項目4-17") && preview().includes("本人の言葉"),"all rows");
    check(!/専用|正本外|9876543|54321678|65432178|7654321|旧識別子|document_actual/.test(preview()),"canonical");
  };
  checkPreview();
  check(preview().includes("正本の職種") && !preview().includes("正本の要約"),"record only");
  await click("職務経歴書");
  await wait(()=>preview().includes("正本の要約"),"career only");
  check(!preview().includes("正本の職種"),"current job record only");
  $(".output summary").click();
  type($("#exp-summary"),"新しい要約");
  await tick();
  check(sent.length===0 && text().includes("保存していない変更があります") && !preview().includes("新しい要約"),"no autosave");
  await click("文章を保存する");
  check(sent.length===1 && sent[0].name==="save_export_profile" && sent[0].p_expected_version===1 &&
    JSON.stringify(sent[0].p_text)===JSON.stringify({summary:"新しい要約",education:"",qualifications:"",selfPr:""}),
    "only four fields");
  reply({error:{message:"計画の更新が競合しました"}});
  await wait(()=>button("最新の内容を読み込む"),"conflict");
  data.plans.version=2;
  data.plans.assumptions.exportProfile.summary="先に保存した文章";
  reloadError=true;
  await click("最新の内容を読み込む");
  await wait(()=>button("もう一度読み込む"),"failed read");
  reloadError=false;
  await click("もう一度読み込む");
  await wait(()=>preview().includes("先に保存した文章"),"compare saved");
  check($("#exp-summary").value==="新しい要約" && sent.length===1,"keep draft, no retry");
  check(button("保存済みの文章に戻す")?.nextElementSibling?.textContent==="いま編集中の文章は消えます。","revert note");
  await click("文章を保存する");
  check(sent.length===2 && sent[1].p_expected_version===2,"use refreshed version");
  reply(ok(null));
  await wait(()=>button("最新の内容を読み込む"),"unknown outcome");
  check(!preview().includes("新しい要約"),"unknown is not saved");
  await click("最新の内容を読み込む");
  await wait(()=>button("文章を保存する"),"reload after unknown");
  check(sent.length===2,"no automatic resubmission");
  await click("文章を保存する");
  data.plans.version=3;
  data.plans.assumptions.exportProfile=sent[2].p_text;
  reply(ok(3));
  await wait(()=>preview().includes("新しい要約") && text().includes("文章を保存しました"),"saved");
  type($("#exp-summary"),"正本外の文章");
  await tick();
  $(".output summary").click();
  checkPreview();
  let printed;
  $(".output iframe").contentWindow.print=()=>{printed=preview();};
  await click("印刷／PDF");
  check(printed.includes("新しい要約") && !printed.includes("正本外"),"print saved only");
  check(!JSON.stringify([sent,data,location.href,localStorage,sessionStorage,history.state]).includes(name),"name private");
}

// 束7B。合成の応答と実際の画面操作で、書き込み先と送信本文を別々に検査する。
async function chatTests(App) {
  const requests = [], writes = [];
  // 文言裁定後の表示と、同意・再送・保存の各条件を実画面で固定する。
  let answer, remaining = 17, limit = 23, reads = 0, uncertain = false, lostReply = false;
  const safe = {mirror:"いまの考えを受け取りました。", questions:["どこが気になりますか？"],
    caution:null, next_step_words:"", proposal:null};
  const living = {kind:"amount", field_key:"monthly_living", yen:350000};
  const step = {kind:"text", field_key:"next_step", text:"合成の下書き"};
  const rpc = window.synthetic.rpc;
  window.synthetic.functions = {invoke: async (fn,{body})=>{
    check(fn==="coach","coach only");
    requests.push(body);
    return new Promise(resolve=>{answer=resolve;});
  }};
  window.synthetic.rpc = (name,args)=>{
    if(name==="document_prompt_available") return rpc(name,args);
    if(name==="my_ai_usage") {
      reads++;
      return Promise.resolve(ok([{kind:"extract",remaining:6,monthly_limit:10},{kind:"coach",remaining,monthly_limit:limit}]));
    }
    writes.push({name,...args});
    if(name!=="apply_field_change") return Promise.resolve(ok(null));
    if(uncertain) return Promise.resolve(ok(null));
    const {p_field_key:key,p_change:c}=args;
    const version=(args.p_expected_field_version??0)+1;
    const a=data.plans.assumptions;
    if(key==="monthly_living") a.monthlyLivingYen=c.value.yen;
    if(key==="chat_sentence") a.chatSentence=c.value.text;
    if(key==="next_step") a.nextStep=c.value;
    data.field_states=data.field_states.filter(r=>r.field_key!==key);
    data.field_states.push({...row(key,c.choice_codes),version,state:c.state,origin:c.origin});
    const saved={field_version:version,plan_version:++data.plans.version,profile_version:null};
    // F8。保存済みだが返信だけが届かず、読み直すと same になる場合。
    return Promise.resolve(ok(lostReply ? null : saved));
  };
  // IA：一歩の相談はホーム、金額はこれから、暮らしは未来。保存内容の表示先も移設。
  // IA2 裁定9：月の話題と送信条件を保ち、入口を吹き出しのアクセシブル名で検査。
  const open=async(label="AIと話す")=>{
    if(label==="AIと話す" && !$(".mp-next")) await tab("ホーム");
    await click(label);
    await wait(()=>$(".coach-screen") && text().includes("今月の残り　"+remaining+"回"),"server usage");
    const note=$(".coach-note");
    // 仕様変更に伴う更新：承認時の注意書き。
    check(note.querySelectorAll("p").length===3 && note.querySelectorAll("strong").length===1 &&
      note.querySelector("p:first-child strong").textContent==="変わるのは、承認カードで1項目ずつ承認したときだけです。" &&
      note.textContent.includes("別の利用者でログインし直すと消えます。") && !note.textContent.includes("30回"),"consent text");
    if(remaining && $(".coach-chips")) await wait(()=>!$(".coach-chips button").disabled,"notice presented");
    check(!$(".tabs") && !$(".coach-screen [aria-label*=閉じる]") && text().includes("55日間") &&
      text().includes("会話の本文をデータベースに保存しません") && !text().includes("monthly_"),"private chat");
    // 実画面裁定 F1・F10・F11。チップがある時だけ見出しを出し、下端の案内とフォームは排他。
    check(!!$(".coach-materials span")===!!$(".coach-material-title") &&
      (!$(".coach-materials") || $(".coach-materials").previousElementSibling.textContent==="話すたびに、一緒に送るもの"),"materials heading");
    check(!!$(".coach-input")!==!!$(".coach-guidance") &&
      $(".coach-input, .coach-guidance").getBoundingClientRect().bottom<=innerHeight+1 &&
      $(".coach-log").scrollWidth<=$(".coach-log").clientWidth,"chat viewport");
  };
  const back=()=>click(button("‹ ホームに戻る")?"‹ ホームに戻る":"‹ 計画に戻る");
  const send=async value=>{
    const count=requests.length;
    type($(".coach-input textarea"),value);
    await tick();
    await click("↑");
    await wait(()=>requests.length===count+1 && $(".coach-typing"),"one send");
    return requests.at(-1);
  };
  const finish=async(result=safe)=>{
    answer(ok({result}));
    await wait(()=>!$(".coach-typing") && !text().includes("確認しています…"),"answer");
  };
  const tab=label=>click(label,".tabs button");
  const populated=()=>start(App,{age:36,current_income_yen:7200000,current_assets_yen:6500000,monthly_saving_yen:80000},
    ["age","current_income","current_assets","monthly_saving","monthly_living","target_income","target_assets","scene","story_origin"].map(k=>row(k)),
    {monthlyLivingYen:380000,scene:"合成の場面",story:{origin:"合成の原点"},importantValues:["共有しない言葉"],
      targetIncomeYen:9000000,targetAssetsYen:26000000,decisions:{earn:"合成の決定"}});
  if(window.testChat==="initial") {
    await start(App);
    await click("計画へ");
    await open();
    check(!$(".coach-material-title, .coach-chips, .coach-reply, .coach-screen form") &&
      $(".coach-guidance").textContent==="話を始めるには、計画の数字が要ります。計画で計画を入れると、ここで話せるようになります。" && !requests.length,"empty");
    await back();
    // C3：空の会話カードはまとめでも出さない。
    check(!text().includes("話して残したこと"),"no empty card");
    await start(App,{},[row("monthly_living"),row("scene")],{monthlyLivingYen:200000,scene:"合成の場面"});
    await open();
    check($(".coach-materials span").textContent==="10年後の場面" && !$(".coach-screen form, .coach-chips, .coach-reply") &&
      $(".coach-guidance").textContent==="話を始めるには、年齢が要ります。「いまの私」タブの「今の年齢」で入れると、ここで話せるようになります。","words only");
    await back();
  }
  await populated();
  const baseline=JSON.stringify(data);
  if(window.testChat==="reload") {
    check(!$(".coach-screen") && !text().includes("合成の下書き"),"reload clears chat");
    await open();
    check(!$(".coach-turn") && !$(".coach-approval") && !$(".coach-input textarea").value,"fresh chat");
    return;
  }
  // 提供元側の段落がまだ見えていなければ、残数取得済みでもチップ・入力・送信を開けない。
  const clip=document.createElement("style");
  clip.textContent=".coach-note p:last-child { margin-top: 100vh; }";
  document.head.append(clip);
  await click("AIと話す");
  await wait(()=>text().includes("今月の残り　17回"),"loaded before notice");
  await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
  check($(".coach-note p:last-child").getBoundingClientRect().top>innerHeight &&
    $(".coach-chips button").disabled && $(".coach-input textarea").disabled && $(".coach-input button").disabled,"notice gate");
  check($(".coach-input textarea").placeholder==="上の説明を下までスクロールすると、書けるようになります","notice placeholder");
  $(".coach-chips button").click();
  type($(".coach-input textarea"),"同意前");
  await tick();
  $(".coach-input").requestSubmit();
  await tick();
  check(!requests.length,"no early send");
  clip.textContent=".coach-log { flex: 0 0 130px; } .coach-note p { font-size: 20px; max-width: 240px; }";
  const area=$(".coach-log");
  check($(".coach-note p:nth-child(2)").offsetHeight>area.clientHeight && $(".coach-chips button").disabled,
    "large text requires scrolling");
  for(let i=0;i<25 && $(".coach-chips button").disabled;i++) {
    area.scrollTop+=50;
    await new Promise(done=>requestAnimationFrame(done));
  }
  await wait(()=>!$(".coach-chips button").disabled,"all paragraphs shown");
  check($(".coach-input textarea").placeholder==="自由に書いてください","ready placeholder");
  clip.remove();
  await back();
  const links=[
    ["AIと話す","monthly_step","「合成の場面」——",3],
    ["この数字について話す","target_income","今の年収は720万円（回答）",3],
    // 仕様変更に伴う更新（裁定10）：名称だけを短縮し、会話の話題と内容は維持。
    ["資産について話す","assets","自分で決めた目標は2,600万円です。",2],
    ["続けたい暮らしについて話す","living","月38万円（回答）",2],
  ];
  for(const [label,topic,opening,n] of links) {
    // 仕様変更に伴う更新：金額は内訳、C2で暮らしの回答は「これから」から開く。
    if(topic!=="monthly_step") await review(topic==="living"?"キャリア":"人生計画");
    await open(label);
    check(text().includes(opening) && document.querySelectorAll(".coach-chips button").length===n,"start "+topic);
    const chip=$(".coach-chips button").textContent;
    await click(chip);
    await wait(()=>$(".coach-typing") && requests.at(-1)?.topic===topic,"topic "+topic);
    const body=requests.at(-1);
    check(body.consent===true && !("item_key" in body) && body.history.length===1 &&
      body.history[0].role==="user" && body.history[0].text===chip && !$(".coach-chips"),"only selected chip");
    check(Object.keys(body.numbers).length===9 && body.numbers.current_income_yen===7200000 &&
      body.numbers.target_income_yen===9000000 && body.numbers.target_assets_yen===26000000 &&
      JSON.stringify(body.words)===JSON.stringify({scene:"合成の場面",origin:"合成の原点",decision_earn:"合成の決定"}) &&
      !/380000|38万円|共有しない言葉|living_yen/.test(JSON.stringify(body)),"allowlist");
    check([...document.querySelectorAll(".coach-materials span")].map(e=>e.textContent).join("/")===
      "今の年収/必要な年収/10年後の年収目標/年収目標との差/今の資産/毎月の積立/10年後の資産見込み/資産の目標/資産の差/10年後の場面/設計の原点/決めたこと（稼ぎ方）","chip correspondence");
    await finish({...safe,proposal:{...living,yen:380000}});
    check(!$(".coach-approval") && text().includes(safe.mirror),"opening doesn't authorize amount");
    check(!$(".coach-keep"),"no sentence link on a starting chip");
    if(topic!=="living") await back();
  }
  const input=$(".coach-input textarea");
  type(input,"合成の会話は月35万円");
  await tick();
  const enter=opts=>input.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true,...opts}));
  const calls=requests.length;
  check(enter({isComposing:true}) && enter({shiftKey:true}),"IME and newline");
  await tick();
  check(requests.length===calls && !enter({}),"Enter");
  await wait(()=>requests.length===calls+1 && $(".coach-typing"),"keyboard send");
  remaining=9;
  await finish({...safe,proposal:living});
  check(text().includes("月38万円 → 月35万円") && /承認すると、必要な年収は 約[0-9,万億]+円 → 約[0-9,万億]+円 になります。ほかの項目は変わりません。承認するまで、計画は変わっていません。/.test(text()) &&
    text().includes("今月の残り　9回") && requests.at(-1).history[1].role==="assistant","card and usage");
  check(document.querySelectorAll(".coach-keep").length===1 && $(".coach-turn:last-of-type .coach-keep") &&
    !$(".coach-reply button"),"own sentences only");
  await click("変えない");
  check(!$(".coach-approval") && JSON.stringify(data)===baseline && writes.length===0 &&
    text().includes("変えていません。続けたい暮らしは、月38万円のままです。話の続きは、そのまま書いてください。"),"decline");
  await send("もう一度");
  await finish({...safe,proposal:living});
  await back();
  check(!text().includes("合成の会話") && JSON.stringify(data)===baseline && !writes.length,"close no save");
  // 仕様変更に伴う更新：月額チップの改称。
  // 仕様変更に伴う更新：移動したチップから同じシートへ。
  // C2：移動後も同じ項目の相談を開ける。
  await review("キャリア");
  await click("続けたい暮らし",".future-life button");
  const talkButton=()=>button("この項目について話す",".fe-body button");
  check(talkButton() && talkButton().previousElementSibling.matches("fieldset") &&
    talkButton().parentElement.lastElementChild===talkButton() && $(".fe-body + .fe-footer"),"talk link after fieldset");
  const amount=$(".fe-body input"), originalValue=amount.value;
  type(amount,"32万円");
  await wait(()=>!talkButton(),"hide when dirty");
  type(amount,originalValue);
  await wait(talkButton,"restore when clean");
  await open("この項目について話す");
  const item=await send("月35万円にする");
  check(item.topic==="item" && item.item_key==="monthly_living" && item.history.length===1,"item");
  await finish({...safe,proposal:step});
  check(!$(".coach-approval") && text().includes(safe.mirror),"wrong item");
  await send("あ".repeat(1996)+"￥40万円");
  await finish({...safe,proposal:{...living,yen:400000}});
  check(!$(".coach-approval"),"truncated amount rejected by client");
  await send("決めた");
  await finish({...safe,proposal:living});
  check(!writes.length && JSON.stringify(data)===baseline,"unchanged before approval");
  await click("承認して変える");
  // C3：保存と同値の両方で移動先をまとめに統一。
  await wait(()=>text().includes("続けたい暮らしを、月35万円に変えました。ほかの項目は変えていません。この変更は、計画の「話して残したこと」にも出ます。"),"approved");
  check(writes.length===1 && writes[0].p_field_key==="monthly_living" && writes[0].p_change.value.yen===350000 &&
    writes[0].p_expected_plan_version===1 && writes[0].p_expected_field_version===1,"single change");
  const kept=$(".coach-keep");
  await click("この一文を残す",".coach-turn .coach-keep button");
  await wait(()=>text().includes("この一文を残しました。計画に出ます。"),"toast");
  check(text().includes("残した一文です") && text().includes("この一文に入れ替える"),"replacement notice");
  const selected="あ".repeat(499)+"🌱";
  await send(selected);
  await finish();
  await click("この一文に入れ替える",".coach-turn:last-of-type .coach-keep button");
  await wait(()=>data.plans.assumptions.chatSentence===selected && text().includes("前の一文と入れ替えました。計画に出ます。"),"500 saved");
  check(writes.length===3 && writes[2].p_expected_field_version===1 && writes[2].p_expected_plan_version===3,"replace");
  // F6。入れ替える前の位置と新しい位置を両方検査する。
  check(kept.querySelector("button")?.textContent==="この一文に入れ替える" &&
    $(".coach-turn:last-of-type .coach-keep").textContent==="残した一文です" &&
    text().split("残した一文です").length===2,"previous link restored");
  await send(selected+"い");
  await finish();
  check(!$(".coach-turn:last-of-type .coach-keep button"),"501 not saved");
  await back();
  // C3：保存した一文を「話して残したこと」に一本化。
  check(!$(".mp-next") && !$(".mp-hero") && once(selected),"sentence location");
  // 仕様変更に伴う更新：保存した一文の注記。
  check(text().includes("話して残したこと") && text().includes("続けたい暮らしを、月35万円に変えた") &&
    text().includes("ここに残るのは、承認した変更と、選んだ一文だけです。会話の本文は、D.O.O.R.には残していません。") &&
    text().split(selected).length===2 && !text().includes("月35万円にする"),"only saved summary");
  await tab("ホーム");
  check(!text().includes(selected),"no sentence in step");
  await open();
  await send("合成の会話");
  check(!$(".coach-keep"),"not selectable before success");
  await finish({...safe,proposal:step});
  check(button("この一文に入れ替える") && !text().includes("承認すると、必要な年収は"),"previous sentence and no impact");
  await click("自分の言葉に直してから決める");
  type($(".coach-approval textarea"),"自分で直した一歩");
  await tick();
  uncertain=true;
  await click("承認して変える");
  await wait(()=>button("最新の内容を読み込む"),"uncertain");
  check(!text().includes("変えました。") && !data.plans.assumptions.nextStep && writes.length===4,"no false success");
  uncertain=false;
  await click("最新の内容を読み込む");
  await wait(()=>text().includes("保存されていませんでした"),"not committed");
  await click("承認して変える");
  await wait(()=>text().includes("自分で直した一歩に変えました。"),"step saved");
  const d=new Date();
  check(writes[4].p_field_key==="next_step" && writes[4].p_change.value.text==="自分で直した一歩" &&
    writes[4].p_change.value.month===d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0"),"step month");
  await send("家族について");
  await finish({...safe,proposal:{kind:"choice",field_key:"family",choice_codes:["partner"]}});
  await click("承認して変える");
  await wait(()=>writes.length===6 && !$(".coach-approval"),"choice saved");
  check(writes[5].p_field_key==="family" && writes[5].p_change.choice_codes[0]==="partner" &&
    writes.every(w=>w.name==="apply_field_change" && w.p_change.origin==="chat" && w.p_change.state==="confirmed"),"direct only");
  await send("￥40万 3");
  await finish({...safe,caution:"400,003円です"});
  check(!text().includes("400,003円") && text().includes("壁打ちで止まりました。少し待って、もう一度試してください。"),"caution rejected");
  await send("自分の発言");
  await finish({...safe,proposal:{...step,text:"転職すべきですから、準備しましょう"}});
  check(!text().includes("転職すべき") && !$(".coach-approval"),"directive");
  const fallback={mirror:"数字と言葉、受け取りました。ギャップは事実としてここに置いておきます。",
    next_step_words:"決めたことを一つ、「やること」に書いてみてください。",questions:[],caution:null};
  await send("定型の確認");
  await finish(fallback);
  // IA：サーバー定型の識別・履歴除外を保ち、表示するタブ名だけ更新。
  check(text().includes("「ホーム」に書いてみてください。") && !text().includes("「やること」") &&
    !text().includes("定型の文") && text().includes("ギャップは事実") &&
    $(".coach-turn:last-of-type .coach-keep button") && !$(".coach-turn:last-of-type [role=alert]"),"fallback and own sentence");
  const followup=await send("話の続き");
  check(JSON.stringify(followup.history.slice(-2))===JSON.stringify([{role:"user",text:"定型の確認"},{role:"user",text:"話の続き"}]) &&
    !JSON.stringify(followup.history).includes(fallback.mirror),"only user's words from fallback");
  await finish();
  for(const msg of ["壁打ちで止まりました。少し待って、もう一度試してください。",
      "利用記録を確認できませんでした。時間をおいて、もう一度試してください。",
      "別のAI処理が実行中です。完了までお待ちください。",
      "短時間に試した回数が多すぎます。時間をおいてください。",null]) {
    await send("失敗しても見える");
    answer({error:msg?{context:Response.json({error:msg})}:{}});
    await wait(()=>!$(".coach-typing") && text().includes(msg??"通信で止まりました"),"failure");
    check(text().includes("失敗しても見える") && text().includes("今月の残り　9回") &&
      $(".coach-turn:last-of-type [role=alert]").textContent===(msg??"通信で止まりました。少し待って、もう一度試してください。") &&
      !$(".coach-turn:last-of-type .coach-keep") && button("もう一度送る",".coach-turn:last-of-type button"),"failure and usage");
  }
  await back();
  await open();
  for(let i=0;i<20;i++) {
    await send("会話"+i);
    await finish();
  }
  const long=await send("あ".repeat(1999)+"🌱余分");
  check(long.history.length===40 && long.history.at(-1).text==="あ".repeat(1999)+"🌱" &&
    long.history.every(t=>[...t.text].length<=2000) && new Set(requests.map(r=>r.idempotencyKey)).size===requests.length &&
    requests.every(r=>/^[0-9a-f-]{36}$/.test(r.idempotencyKey)),"history and keys");
  remaining=0;
  answer(ok({error:"今月の壁打ち上限に達しました。"}));
  await wait(()=>!$(".coach-input") && !$(".coach-typing") && text().includes("上限に達しました"),"limit");
  check(!button("もう一度送る") && $(".coach-top [role=status]").textContent==="今月の残り　0回","no limit retry");
  check(!JSON.stringify([writes,data,localStorage,sessionStorage,location.href,history.state]).includes("合成の会話"),"no transcript");
  check($(".coach-guidance").textContent==="今月の返事は、上限の23回まで使いました。来月1日から、また話せます。計画の項目は、「計画」から自分で変えることもできます。" &&
    getComputedStyle($(".coach-guidance p")).color===getComputedStyle($(".coach-screen")).color,"server limit at bottom");
  await back();
  await open();
  check($(".coach-chips button").disabled && !$(".coach-input"),"zero remaining at open");
  remaining=8;
  await back();
  await open();
  // F4。上限応答の直後に回数の取得が失敗しても、その発言は再送できない。
  await send("上限エラー");
  remaining=null;
  answer({error:{context:Response.json({error:"今月の壁打ち上限に達しました。"},{status:429})}});
  await wait(()=>text().includes("残りの回数を確かめられませんでした"),"limit without usage");
  check(text().includes("今月の壁打ち上限に達しました。") && !button("もう一度送る"),"no retry without usage");
  await back();
  remaining=8;
  await open();
  const originalRequest=await send("再送する発言");
  remaining=null;
  answer({error:{}});
  const unknown="残りの回数を確かめられませんでした";
  await wait(()=>$(".coach-top [role=status]").textContent===unknown && button("もう一度送る"),"usage unknown");
  remaining=7;
  const newer=await send("後の発言");
  check(newer.history.length===1 && newer.idempotencyKey!==originalRequest.idempotencyKey,"new send");
  await finish();
  const beforeRetry=reads;
  type($(".coach-input textarea"),"送っていない入力");
  await tick();
  const retry=async()=>{
    const count=requests.length;
    const b=button("もう一度送る");
    b.click(); b.click();
    await wait(()=>requests.length===count+1 && $(".coach-typing"),"single retry");
    check(JSON.stringify(requests.at(-1))===JSON.stringify(originalRequest) &&
      $(".coach-input textarea").value==="送っていない入力" && document.querySelectorAll(".coach-turn").length===2 &&
      !$(".coach-typing").closest(".coach-turn").querySelector(".coach-keep"),"same payload/key, no duplicate");
  };
  await retry();
  answer({error:{context:Response.json({error:"この送信は処理中です。"},{status:409})}});
  await wait(()=>text().includes("この送信は処理中です。") && text().includes("今月の残り　7回"),"existing key");
  await retry();
  remaining=6;
  await finish();
  check(reads===beforeRetry+2 && text().includes("今月の残り　6回") && !button("もう一度送る") &&
    document.querySelectorAll(".coach-keep button").length===2,"retried in place");
  await back();
  await open();
  await send("利用者を切り替える");
  const original=window.synthetic.from;
  window.synthetic.from=table=>({
    select(){return this;},eq(key,id){check(id==="other" && key==="user_id","other owner");return this;},
    order(){return this;},maybeSingle(){return this;},
    then(resolve){resolve(ok(["plans","profiles"].includes(table)?null:[]));}
  });
  authChange("SIGNED_IN",{user:{id:"other"}});
  await wait(()=>!$(".coach-screen") && $(".entrance"),"owner removed");
  window.synthetic.from=original;
  answer(ok({result:{...safe,proposal:step}}));
  await tick();
  authChange("SIGNED_IN",session);
  await wait(()=>$(".tabs"),"owner back");
  await open();
  check(!$(".coach-turn") && !$(".coach-approval"),"late answer ignored");
  await send("ログアウト前の発言");
  await finish();
  authChange("SIGNED_OUT",null);
  await wait(()=>!$(".coach-screen") && !text().includes("ログアウト前の発言"),"logout");
  await populated();
  await open();
  await send("合成の会話");
  await finish({...safe,proposal:step});
  check($(".coach-approval") && !writes.slice(6).length,"no unexpected writes");
  await back();
  await open();
  // F7・B。再送でも開始チップ由来を保持。同文を本人が入力した場合とは区別する。
  const chip=$(".coach-chips button").textContent;
  await click(chip);
  await wait(()=>$(".coach-typing"),"chip sending");
  const firstKey=requests.at(-1).idempotencyKey;
  answer({error:{}});
  await wait(()=>button("もう一度送る") && !button("もう一度送る").disabled,"chip failure");
  await click("もう一度送る");
  await wait(()=>$(".coach-typing"),"chip retry");
  await finish(fallback);
  check(requests.at(-1).idempotencyKey===firstKey && !$(".coach-keep"),"retried chip cannot be saved");
  await send(chip);
  await finish(fallback);
  check(document.querySelectorAll(".coach-keep").length===1,"typed text may be saved");
  const verifySame=async (label, expected)=>{
    const n=writes.length;
    lostReply=true;
    await click(label);
    await wait(()=>button("最新の内容を読み込む"),"lost save response");
    check(!text().includes(expected),"no premature success");
    lostReply=false;
    await click("最新の内容を読み込む");
    await wait(()=>text().includes(expected),"confirmed same");
    check(writes.length===n+1 && !text().includes("直した内容と同じです"),"no duplicate save or generic message");
  };
  // C3：同値の返しにも廃止したタブ名を出さない。
  await verifySame("この一文を残す","この一文を残しました。計画に出ます。");
  check(data.plans.assumptions.chatSentence===chip,"typed fallback sentence saved");
  await send("月35万円にする");
  await finish({...safe,proposal:living});
  await verifySame("この一文に入れ替える","前の一文と入れ替えました。計画に出ます。");
  await verifySame("承認して変える","続けたい暮らしを、月35万円に変えました。ほかの項目は変えていません。この変更は、計画の「話して残したこと」にも出ます。");
  check(!$(".coach-approval"),"same dismisses card");
  await send("合成の会話");
  await finish({...safe,proposal:step});
  check($(".coach-approval") && writes.length===9,"before reload");
}

import("../src/App").then(({default:App})=>{
  if(window.testGoals) return goalsTests(App);
  if(window.testConsult) return consultTests(App);
  if(window.testChat) return chatTests(App);
  if(window.testOutput) return outputTests(App);
  if(window.testPrompt) return promptTab(App,window.testPrompt);
  return window.testDocuments?documentTests(App):exercise(App);
}).then(()=>{
  document.body.dataset.result="passed";
}).catch(error=>{document.body.textContent=error.message;document.body.dataset.result="failed";});

// 束7C。実際のAppを通し、入口の保存と相談の送信を別々に記録する。
async function consultTests(App) {
  const requests = [];
  const rpc = window.synthetic.rpc;
  let remaining = 18, resolve, gate = false;
  window.synthetic.rpc = (name,args) => {
    if (name==="my_ai_usage") return Promise.resolve(ok([{kind:"coach",remaining,monthly_limit:30}]));
    if (name==="document_prompt_available") return Promise.resolve(ok(gate && args.p_prompt==="gate"));
    return rpc(name,args);
  };
  window.synthetic.functions = {invoke:async(fn,{body})=>{
    check(fn==="coach" && body.topic==="entrance" && body.item_key===null && body.consent===true &&
      JSON.stringify(body.numbers)==="{}" && JSON.stringify(body.words)==="{}","entrance payload");
    requests.push(body);
    return new Promise(done=>{resolve=done;});
  }};
  const bar="分からないことを、D.O.O.R.に質問する", why="なぜ聞くの？";
  const input=()=>$(".consult input");
  const send=()=>$(".consult form button");
  const safe={mirror:"合成の返事",questions:[],next_step_words:"",caution:null,
    proposal:{kind:"choice",field_key:"family",choice_codes:["alone"]}};
  const note="「質問に戻る」で閉じれば、質問にはこのまま答えていけます。";
  async function open(label=bar) {
    const n=requests.length;
    await click(label);
    await wait(()=>input() && !text().includes("確認しています…"),"usage ready");
    check($("dialog[open] .consult") && $(".entrance[inert]") && !$(".tabs,.coach-screen") &&
      $(".consult .coach-note").children.length===3 && text().includes("55日間") &&
      text().includes("分からないことを、聞いてください。相談をしても、答えも計画も変わりません。") &&
      input().value===(label===bar?"":label) && !$(".coach-user") && requests.length===n,"prefill only");
    await Promise.all($(".consult").getAnimations().map(a=>a.finished));
    if (remaining) await wait(()=>!input().disabled,"notice visible");
    check($(".consult").scrollWidth<=$(".consult").clientWidth && send().getBoundingClientRect().bottom<=innerHeight+1,"sheet width");
  }
  async function ask(value, enter=false) {
    if(value!==undefined) { type(input(),value); await tick(); }
    const n=requests.length;
    if(enter) input().dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true}));
    else send().click();
    await wait(()=>requests.length===n+1 && $(".coach-typing"),"one request");
    check(send().disabled && input().disabled,"locked while sending");
    return requests.at(-1);
  }
  async function finish(result={result:safe}) {
    resolve(ok(result));
    await wait(()=>!$(".coach-typing") && !text().includes("確認しています…"),"received answer");
  }
  async function close() {
    await click("質問に戻る");
    check(!$(".entrance[inert],dialog,.coach-user") && !text().includes("合成の返事"),"discard sheet");
  }
  // 束7C修正ラウンド1 A。4Dの決定どおり、送信口が閉じていればどちらの導線も出さない。
  const {EntranceQuestions}=await import("../src/components/EntranceQuestions");
  for(const single of [false,true]) {
    root.render(<EntranceQuestions key={++id} initial={{profile:null,fieldStates:[],assumptions:{}}}
      client={{}} mode="resume" single={single} consultation={{send:null,usage:async()=>null}} />);
    await wait(()=>$(".entrance section input") && !!$(".progress-count")!==single,"closed question");
    check(!$(".consult-bar,.consult-chips,dialog") && !button(bar) && !button(why) && !button(questions.age.help),
      "no closed route");
  }
  await start(App);
  if(window.testConsult==="reload") {
    await open();
    check(!text().includes("合成の相談") && !requests.length && !input().value,"reload cleared");
    return;
  }
  const baseline=JSON.stringify(data);
  const clip=document.createElement("style");
  clip.textContent=".consult .fe-body {flex:0 0 120px} .consult .coach-note p {font-size:20px;max-width:240px}";
  document.head.appendChild(clip);
  // 束7C修正ラウンド1 A・D。直接とチップの両方で、提示前に送れない理由をフォームの直上に出す。
  const hint="上の説明を下までスクロールすると、書けるようになります";
  function keydown(props={}) {
    input().dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true,...props}));
  }
  async function readNotice(label) {
    const n=requests.length;
    await click(label);
    await wait(()=>text().includes("今月の残り　18回"),"count");
    await Promise.all($(".consult").getAnimations().map(a=>a.finished));
    const log=$(".consult .fe-body");
    check(input().value===(label===bar?"":label) && input().disabled && send().disabled &&
      $(".consult .coach-note p:last-child").getBoundingClientRect().bottom>log.getBoundingClientRect().bottom &&
      $(".consult form").previousElementSibling.textContent===hint && text().includes(hint),"blocked until notice");
    keydown();
    $(".consult form").requestSubmit();
    await tick();
    check(requests.length===n && !sent.length,"no consent yet");
    for(let i=0;i<35 && input().disabled;i++) {
      log.scrollTop+=45;
      await new Promise(done=>requestAnimationFrame(done));
    }
    await wait(()=>!input().disabled,"all three paragraphs shown");
    check(!text().includes(hint) && send().disabled===(label===bar),"hint cleared");
  }
  await readNotice(bar);
  await close();
  await readNotice(why);
  keydown({isComposing:true});
  await tick();
  check(!requests.length,"IME first send");
  keydown({keyCode:229});
  await tick();
  check(!requests.length,"229 first send");
  const byEnter=await ask(undefined,true);
  await finish();
  check(requests.length===1 && byEnter.history.length===1 && byEnter.history[0].role==="user" &&
    byEnter.history[0].text===why,"unmodified chip sent once by first Enter");
  await close();
  await readNotice(questions.age.help);
  clip.remove();
  keydown({isComposing:true});
  await tick();
  check(requests.length===1,"IME");
  const first=await ask();
  check(first.history.length===1 && first.history[0].text===questions.age.help && first.history[0].role==="user" &&
    first.entrance.question_heading===questions.age.heading && first.entrance.why===questions.age.why &&
    first.entrance.help===questions.age.help && !first.entrance.answers.length,"exact question without answers");
  remaining=12;
  await finish();
  check(text().includes("今月の残り　12回") && text().includes(safe.mirror) &&
    !$(".coach-keep,.coach-approval,.coach-materials") && !text().includes("family"),"reply only");
  const second=await ask("合成の相談 12万円",true);
  check(second.history.length===3 && second.history[1].text===safe.mirror && !second.entrance.answers.length,"history");
  await finish({result:{mirror:"12万円"}});
  check($(".consult [role=log] > div:last-child .consult-reply")?.textContent==="12万円","known amount");
  await close();
  check(!sent.length && JSON.stringify(data)===baseline && $(".progress-count").textContent==="1 / 13","unchanged");
  await open(why);
  await close();
  check(requests.length===3,"unsent chip");
  await open(why);
  const edited=await ask("合成の相談 書き換え");
  check(edited.history.length===1 && edited.history[0].text==="合成の相談 書き換え","only edited text");
  await finish({result:{mirror:"99万円"}});
  check(!text().includes("99万円") && text().includes(note),"screen rejects unknown");
  check(input().value==="合成の相談 書き換え","failed text restored");
  const retry=await ask();
  check(retry.history.length===1 && retry.history[0].text===edited.history[0].text,"retry once");
  // 束7C修正ラウンド4への反映。画面側でも、除去した文とモデルの注意文を表示・履歴に残さない。
  const usageClaim="今月のチャットの残り回数は減りません。";
  const modelCaution="合成の注意文です。";
  await finish({result:{...safe,mirror:usageClaim+safe.mirror,caution:modelCaution}});
  check($(".consult [role=log] > div:last-child .consult-reply")?.textContent===safe.mirror &&
    !text().includes(usageClaim) && !text().includes(modelCaution),"only retained text visible");
  const after=await ask("続き");
  check(after.history.length===3 && after.history[0].text===edited.history[0].text &&
    after.history[1].text===safe.mirror && after.history[2].text==="続き","one successful turn in history");
  // 通信中に新しい入力が入った場合も、遅れて戻った失敗で上書きしない。
  type(input(),"次に聞くこと");
  await tick();
  await finish({error:"壁打ちで止まりました。少し待って、もう一度試してください。"});
  check(input().value==="次に聞くこと" && text().includes(note),"new input preserved");
  for(const error of ["別のAI処理が実行中です。完了までお待ちください。","短時間に試した回数が多すぎます。時間をおいてください。",
    "壁打ちで止まりました。少し待って、もう一度試してください。"]) {
    await ask("合成の相談");
    await finish({error});
    check($(".consult [role=alert]").textContent===error+note && input().value==="合成の相談" &&
      $(".consult [role=log] > div:last-child .coach-user").textContent==="合成の相談","server message and notice");
    type(input(),"新しい質問");
    await tick();
    check(input().value==="新しい質問","new text after failure");
  }
  await ask("合成の相談");
  resolve({data:null,error:{}});
  await wait(()=>text().includes("通信で止まりました。") && !input().disabled,"network");
  check(input().value==="合成の相談" && !text().includes(note) &&
    $(".consult [role=alert]").textContent==="通信で止まりました。少し待って、もう一度試してください。","network only");
  await ask("合成の相談");
  remaining=0;
  await finish({error:"今月の壁打ち上限に達しました。"});
  check(input().disabled && text().includes("今月の残り　0回") && text().includes(note) &&
    !text().includes("計画の項目は、「計画」"),"limit");
  await close();
  await open();
  check(send().disabled && text().includes("今月の壁打ち上限に達しました。"),"already limited");
  await close();
  gate=true;
  const calls=requests.length;
  for (const [i,key] of order.entries()) {
    if(key==="work_style") {
      await wait(()=>button("書類で答える"),"gate");
      check(!$(".consult-bar,.consult-chips,dialog"),"gate exclusive");
      await click("質問に答える");
    }
    const chips=[...document.querySelectorAll(".consult-chips button")];
    check(chips.length===2 && chips[0].textContent===questions[key].help && chips[1].textContent===why &&
      button(bar),"both chips "+key);
    await click(i?"飛ばす":"入れずに進む",".entrance section button");
  }
  check(button(planLink) && !$(".consult-chips") && requests.length===calls && !sent.length,"all skipped without AI");
  remaining=10;
  await open();
  check(text().includes("閉じれば、元の画面に戻ります。") &&
    text().includes("聞くと、書いた言葉と、ここまでに答えた内容をGoogleに送ります。"),"completion notice");
  const completed=await ask("合成の相談");
  check(Object.entries(completed.entrance).every(([k,v])=>k==="answers"?!v.length:v===null),"no current question");
  await finish();
  await close();
  check(button(planLink) && !sent.length,"completion preserved");
  await click("計画を見る");
  // P8 初回の再開はホームの回答見直しから。
  await review("人生計画");
  check(button("最初から、チャットで答えてみる") && !button(bar),"not answered");
  await startPlan(App,{age:40},[row("age")]);
  // 仕様変更に伴う更新：まとめから1問だけ答える導線の改称。
  await click("1つだけ答える");
  check(!$(".consult-bar,.progress-count,.eq-reply") && button(why),"single");
  await open(why);
  await close();
  await click("飛ばす");
  await click("計画を見る");
  await click("チャットのつづき");
  await click("40歳",".eq-reply button");
  check(button(bar).disabled && !$(".consult") && $("dialog[open]"),"edit exclusive");
  await click("キャンセル");
  await click("＋言葉で足す");
  type($(".entrance textarea"),"未保存の言葉");
  await tick();
  await open();
  const saved=await ask("合成の相談");
  check(saved.entrance.answers.length===1 && saved.entrance.answers[0].text==="40歳" &&
    !JSON.stringify(saved).includes("未保存の言葉"),"bubble only");
  // 束7C修正ラウンド1 M2。サーバーの正規定型の全欄を使い、質問1件と不算入説明、履歴を固定する。
  await finish({result:{mirror:"聞かれたことに、うまく答えられませんでした。",
    questions:["別の聞き方で、もう一度聞いてみますか？"],
    next_step_words:"分からないところは、分からないままでかまいません。閉じれば、元の画面に戻れます。",
    caution:"この返事は、今月の回数に数えません。",proposal:null}});
  check(text().includes("別の聞き方で、もう一度聞いてみますか？") &&
    text().includes("この返事は、今月の回数に数えません。"),"server fallback visible");
  const next=await ask("再度");
  check(next.history.length===2 && next.history.every(m=>m.role==="user"),"omit fallback");
  const late=resolve;
  await close();
  late(ok({result:safe}));
  await tick();
  check($(".entrance textarea").value==="未保存の言葉" && !text().includes(safe.mirror),"draft unchanged");
  await click("選んだ内容で次へ");
  await wait(()=>sent.length===1,"save");
  check(button(bar).disabled && button("計画へ").disabled && !JSON.stringify([data,sent,localStorage,sessionStorage,history.state,location.href])
    .includes("合成の相談"),"separate save");
  reply({data:null,error:{code:"22023",message:"文章の形式・長さ・空白を確認してください"}});
  await wait(()=>!button(bar).disabled,"rejected");
  await open();
  await close();
  check($(".entrance textarea").value==="未保存の言葉" && sent.length===1,"stay after failure");
  await open();
  for(let i=0;i<20;i++) {
    await ask("合成の相談"+i);
    await finish();
  }
  const long="あ".repeat(1999)+"🌱";
  const clipped=await ask(long+"余分");
  check(clipped.history.length===40 && clipped.history.at(-1).text===long &&
    clipped.history.every(t=>[...t.text].length<=2000) &&
    new Set(requests.map(r=>r.idempotencyKey)).size===requests.length,"history limit");
  owner.user_id="synthetic-other";
  window.synthetic.auth.getSession=async()=>ok({session:{user:{id:owner.user_id}}});
  data={profiles:null,plans:null,field_states:[],careers:[],user_skills:[],salary_history:[]};
  authChange("SIGNED_IN",{user:{id:owner.user_id}});
  await wait(()=>!$("dialog") && $(".entrance"),"switch");
  resolve(ok({result:safe}));
  await tick();
  check(!text().includes("合成の相談") && !text().includes(safe.mirror),"old reply discarded");
  await open();
  type(input(),"合成の相談");
  authChange("SIGNED_OUT",null);
  await wait(()=>!$(".entrance,dialog"),"logout");
  await start(App);
  await open();
  await ask("合成の相談");
  await finish();
  type(input(),"合成の相談");
  await tick();
}

// 目標管理第1便。既存チャットを閉じたビルドで、同意、未保存、確定を実画面から検査する。
async function checklistTests(App) {
  const {localMonth}=await import("../src/lib/moneySummary");
  const month=localMonth(new Date());
  const step={month,text:"役割を広げる条件を、上司に1つ聞く"};
  const fields=[row("age"),row("current_income"),row("monthly_living"),row("next_step"),row("route",["transfer"]),row("income_growth")];
  const plan={monthlyLivingYen:320000,incomeGrowthYenPerYear:100000,nextStep:step,routePlan:{upliftYen:4000000}};
  const goals=["一つ目","二つ目"].map(text=>({...owner,id:text,text,status:"active",period_start:month+"-01",period_end:"2099-12-31"}));
  const instance={...owner,...step,id:"a",source_field_version:1,completion_items:["聞きたい条件を1つ決める","上司に聞く"],
    checked_item_ids:[],period_goal_id:null,completed_at:null};
  const steps=[instance],updates=[];
  const original=window.synthetic.rpc;
  window.synthetic.rpc=async(name,p)=>{
    if(name!=="update_step_instance") return ok(false);
    updates.push(p);
    const last=steps[0];
    check(p.p_version===last.version && p.p_id===last.id && p.p_field_version===1 && p.p_month===month,"instance version");
    const ids=last.checked_item_ids.filter(id=>id!==p.p_item);
    if(p.p_checked) ids.push(p.p_item);
    steps[0]={...last,checked_item_ids:ids,period_goal_id:p.p_goal_id??last.period_goal_id,
      version:last.version+1,completed_at:ids.length===2?"done":null};
    return ok(steps[0]);
  };
  const visit=async(fail=false)=>{
    await start(App,{age:40,current_income_yen:5000000},fields,plan,[],{period_goals:fail?null:goals,step_instances:steps});
    await wait(()=>$(".goal-steps,.goals .error"),"goal load");
  };
  // Edit the linked goal across a month boundary without creating a new goal or step.
  const now=new Date();
  const since=new Date(now.getFullYear(),now.getMonth()-1,1);
  const endAfter=n=>new Date(Date.UTC(since.getFullYear(),since.getMonth()+n,0)).toISOString().slice(0,10);
  const edits=[];
  const editGoal={...goals[0],text:"編集前",tag:"work",period_start:localMonth(since)+"-01",period_end:endAfter(3)};
  const previousRpc=window.synthetic.rpc;
  window.synthetic.rpc=async(name,p)=>{
    if(name!=="edit_period_goal") return previousRpc(name,p);
    edits.push(p);
    if(edits.length===1) return {error:{message:"offline"}};
    Object.assign(editGoal,{text:p.p_text,tag:p.p_tag,period_end:endAfter(p.p_months)});
    return ok(null);
  };
  await start(App,{age:40,current_income_yen:5000000},fields,plan,[],{
    period_goals:[editGoal],step_instances:[{...instance,period_goal_id:editGoal.id}]});
  await wait(()=>$(".goal-row .mp-next"),"linked goal before edit");
  check(!button("文を直す"),"edit only inside goal");
  await click("編集前",".goal-row strong");
  const edit=()=>click("文を直す",".period-card button");
  await edit();
  const input=()=>$(".period-card textarea");
  check(input().value==="編集前" && button("3か月",".period-card button").ariaPressed==="true" &&
    button("仕事で求められている",".period-card button").ariaPressed==="true" &&
    $(".period-card").innerText.includes(since.getFullYear()+"年"+(since.getMonth()+1)+"月から"),"original period and tag");
  type(input(),"取り消す変更");
  await click("キャンセル",".period-card button");
  await edit();
  check(input().value==="編集前" && !edits.length,"cancel without saving");
  type(input()," 編集後 ");
  await click("半年",".period-card button");
  await click("自分のため",".period-card button");
  await click("目標を残す",".period-card button");
  await wait(()=>$(".goals [role=alert]"),"edit failure");
  check(input().value.trim()==="編集後" && editGoal.text==="編集前","retain draft after failure");
  await click("目標を残す",".period-card button");
  await wait(()=>$(".period-card strong")?.textContent==="編集後","reloaded edited goal");
  check(edits.length===2 && edits[1].p_id===editGoal.id && edits[1].p_text==="編集後" &&
    edits[1].p_months===6 && edits[1].p_tag==="self" && !("p_start" in edits[1]) &&
    $(".goal-row .mp-next") && !updates.length && !input(),"saved goal and parent");
  // 案B：ホームのカードではタグを隠すため、保存済みの選択は編集フォームを再度開いて確認する。
  check(!$(".period-card .mp-pill"),"no tag pill on the home card");
  await edit();
  check(button("自分のため",".period-card button").ariaPressed==="true","saved tag selected on reopen");
  await click("キャンセル",".period-card button");
  window.synthetic.rpc=previousRpc;
  await visit(true);
  check($(".goals .error") && !$(".home-tasks,.review-link,.goal-steps"),"failure does not create tasks");
  await visit();
  const shelf=$(".home-tasks").innerText;
  check(["資産目標を決める","43歳の年の資産を入れる","45歳の年の年収を入れる"].every(label=>shelf.includes(label)),"shelf names the action");
  check(!$(".goal-row .mp-next") && !text().includes("終わると見えるもの") &&
    document.querySelectorAll(".mp-next .completion button").length===2,"reasonless and unlinked");
  await click("二つ目",".mp-next button");
  await wait(()=>$(".goal-row:nth-child(2) .mp-next"),"explicit second parent");
  checkPadding();
  $(".completion button").click();
  await wait(()=>$(".completion button[aria-pressed=true]"),"first check");
  await visit();
  check($(".completion button[aria-pressed=true]") && !$(".step-option"),"partial survives reload");
  $(".completion button[aria-pressed=false]").click();
  await wait(()=>$(".mp-next .step-option"),"next after all");
  check(steps[0].completed_at && goals[1].status==="active" && updates.length===3,"only step done");
  await click("閉じる",".mp-next button");
  await wait(()=>history.state?.doorDepth===0,"chooser closed");
  await visit();
  await click("次の一歩を設定する");
  check($(".step-option") && $(".mp-next textarea") && updates.length===3,"resume without writes");
  await click("閉じる",".mp-next button");
  await wait(()=>history.state?.doorDepth===0,"chooser closed");
  await click("日々の記録",".tabs button");
  await wait(()=>text().includes(step.text),"completed visible");
  check(!button("消す") && !button("完了にする") && !$(".completion button"),"history read only");
  await wait(()=>history.state?.doorDepth===1,"record tab history");
  await browserBack();
  await wait(()=>button("次の一歩を設定する"),"history home");

  // 道の候補から選んだ一歩を完了。直後と再訪後の両方で、同じ文だけを候補から外す。
  const completed="これまでの仕事を1つ、数字と一緒に書き出す";
  plan.nextStep={month,text:completed};
  steps[0]={...instance,text:completed,period_goal_id:goals[0].id,checked_item_ids:[1],
    completion_items:["仕事を1つ選ぶ","数字と一緒に、書き出す"]};
  const checkNext=()=>{
    const labels=[...document.querySelectorAll(".mp-next .step-guide strong")].map(el=>el.textContent);
    check($(".mp-next .mp-card h2")?.textContent==="次の一歩" && !$(".mp-next .step-goal") &&
      labels.length===2 && !labels.includes(completed),"only remaining options after completion");
    const style=getComputedStyle($(".mp-next .step-option button"));
    check(style.borderTopWidth==="0px" && parseFloat(style.paddingLeft)>0 && parseFloat(style.paddingRight)>0,"candidate inset and single border");
  };
  await visit();
  $(".completion button[aria-pressed=false]").click();
  await wait(()=>$(".mp-next .step-option"),"finish a suggested step");
  checkNext();
  await click("閉じる",".mp-next button");
  await wait(()=>history.state?.doorDepth===0,"leave next choices");
  await visit();
  await click("次の一歩を設定する");
  checkNext();
  await click("閉じる",".mp-next button");
  await wait(()=>history.state?.doorDepth===0,"leave resumed choices");
  await start(App,{age:40,current_income_yen:5000000},fields,plan,[],{
    step_instances:steps,period_goals:[{...goals[0],status:"done"}],
    // R6。承認済みでも紐づけのない過去分を同月の文から推測しない。
    reflection_next_steps:[{...owner,reflection_id:"2025-12",step_id:steps[0].id}],
    monthly_reflections:["2025-12","2025-11"].map(month=>({...owner,id:month,month,next_step_approved:true,memo:"面談",good:"相談できた",more:"準備する"}))
  });
  await click("日々の記録",".tabs button");
  await wait(()=>$(".daily .review-block"),"monthly records");
  // R6/R7 月ごとに白い紙、終了履歴は一段にまとめる。
  check($(".daily").textContent.includes("2025年11月の振り返り") && document.querySelectorAll(".reflect-paper").length===2,"both months");
  check(text().includes("2025年12月の振り返り") && !text().includes("先月のメモ") &&
    [...document.querySelectorAll(".reflect-paper summary")].filter(el=>el.textContent==="メモ").length===2,"month title identifies both memos");
  const papers=document.querySelectorAll(".reflect-paper");
  check(papers[0].innerText.includes("決めた一歩") && papers[0].innerText.includes(steps[0].text) &&
    !papers[1].innerText.includes("決めた一歩"),"R6 exact linked step only");
  const historyTitles=[...document.querySelectorAll(".daily .history-title")];
  check(historyTitles.length===1 && historyTitles[0].textContent==="終わった一歩・目標" && historyTitles.every(el=>parseFloat(getComputedStyle(el).fontSize)<
    parseFloat(getComputedStyle($(".daily section h2")).fontSize)),"history titles smaller than latest review");
  window.synthetic.rpc=original;
}

async function openFrozenMe(App,age=37,count=4,full=true) {
  const fields=[row("current_income"),row("current_assets"),row("family",["partner","children"])];
  if(age!==null) fields.push(row("age"));
  const careers=[
    ["合成制作室","contractor","2022-02",null],
    ["合成研究所","executive","2020-03",null],
    ["合成企画","employee","2018-01","2019-10"],
    ["合成企画","employee","2017-01","2017-05"],
    ["合成開発",null,"2013-01","2016-10"],
  ].map(([company_name,employment_type,start_ym,end_ym],sort_order)=>({...owner,company_name,employment_type,start_ym,end_ym,sort_order,title:"合成の制作責任者"}));
  const income_age_bands=[20,25,30,35].slice(0,count).map((age_from,i)=>({...owner,age_from,
    amount_yen:[2910000,3640000,5870000,7630000][i],source:"self_estimate"})).reverse();
  const user_skills=[{...owner,category_code:"cs",note:"合成の支援経験 3年"},{...owner,category_code:"design"}];
  const work_quotes=[{slot:"first",quote:"家族と過ごす時間を朝に作る"},{slot:"second",quote:"ものづくりを続ける"}];
  await start(App,{age,current_income_yen:7630000,current_assets_yen:9180000},fields,{familyChildCount:2},[],
    {income_age_bands,...(full?{careers,user_skills,work_quotes}:{careers:careers.slice(0,count===0?0:1)})});
  await click("いまの私",".tabs button");
  await wait(()=>$(".me-income,.me-income-line"),"income loaded");
}
async function frozenMeTests(App) {
  await openFrozenMe(App);
  await wait(()=>$(".me-quotes"),"registered quotes");
  check(!$(".header-logout").offsetWidth && $(".me-logout").offsetWidth && !$(".doc-entry").offsetWidth &&
    !$(".position-card"),"me actions behind links, logout at foot");
  const jobs=[...document.querySelectorAll(".me-timeline .me-job:not(.me-axis)")];
  check(jobs.length===4 && jobs.filter(j=>j.querySelector("small")).length===2 &&
    jobs[0].innerText.includes("業務委託") && jobs[1].innerText.includes("経営者・役員") &&
    jobs[2].innerText.includes("2年9ヶ月") && !text().includes("正社員"),"forms and merged period");
  check($(".me-role").innerText==="合成の制作責任者" && $(".me-skills").innerText.includes("合成の支援経験 3年") &&
    $(".me-skills").innerText.includes("デザイン") && text().includes("家族は、パートナーと子ども2人") &&
    text().includes("資産はおよそ918万円"),"registered facts");
  check(text().includes("『家族と過ごす時間を朝に作る』") && text().includes("『ものづくりを続ける』") &&
    $(".me-exits p"),"quotes and related facts");
  check([...document.querySelectorAll(".me-point strong")].map(e=>e.textContent).join()==="約291万円,約364万円,約587万円,約763万円" &&
    !$(".me-reference"),"ordered four registered bands");
  await click("同年代の年収を参考に見る");
  check($(".me-average") && $(".me-reference").innerText.includes("35〜39歳の平均は約540万円") &&
    text().includes("国税庁「民間給与実態統計調査」"),"comparison and source");
  await click("人生計画を確認する");
  // X4 出口は改名後の画面。両画面ともヘッダーを撤去。
  check($(".life") && !$(".header-logout").offsetWidth,"plan exit");
  await click("いまの私",".tabs button");
  await click("キャリアを確認する");
  check($(".career") && !$(".header-logout").offsetWidth,"future exit");
  for(const age of [null,34,35,39,40]) {
    await openFrozenMe(App,age,4,false);
    await wait(()=>$(".me-income"),"all bands with age "+age);
    check(!!$(".me-income button")===(age===35 || age===39),"reference ages "+age);
  }
  for(const n of [0,3]) {
    await openFrozenMe(App,36,n,false);
    check(!$(".me-income,.me-quotes,.me-exits p") && $(".me-income-line").innerText==="年収はおよそ763万円" &&
      document.querySelectorAll(".me-track").length===(n?1:0),"current only, no invented quotes "+n);
  }
  // 追加の読み取りで本人以外の年代行が混じった場合、パネルも引用も公開しない。
  await start(App,{age:36},[row("age")],{},[],{
    income_age_bands:[{user_id:"other",age_from:25,amount_yen:2910000,source:"self_estimate"}],
    work_quotes:[{slot:"first",quote:"合成の引用"}],
  });
  await click("いまの私",".tabs button");
  await wait(()=>$(".me-page .msg.error"),"owner check");
  check(!$(".me-income,.me-quotes") && !text().includes("合成の引用"),"no partial publication");
  let signedOut=false;
  window.synthetic.auth.signOut=async()=>{signedOut=true; return ok(null);};
  await click("ログアウト",".me-logout");
  check(signedOut && !$(".tabs,.me-page"),"sign out from me");
  delete window.synthetic.auth.signOut;
}

// 4画面凍結版。合成クライアントで、返答の対と計画の保存を別々に照合する。
async function frozenFlow(App) {
  const {localMonth}=await import("../src/lib/moneySummary");
  const {deferred}=await import("../src/components/Feed");
  const now=new Date(), month=localMonth(now), stamp=now.toISOString();
  const fields=["age","current_income","monthly_living","next_step","income_growth"].map(k=>row(k));
  fields.push(row("income_after_60",["keep"]),row("route",["transfer"]),{...row("target_assets"),state:"auto"});
  const step="話を聞いてみたい", goal="経験を言葉にする";
  const plan={nextStep:{month,text:step},monthlyLivingYen:320000,incomeGrowthYenPerYear:100000,
    routePlan:{upliftYen:3200000,firstYearCode:"confirmed",firstYearWords:goal},targetAssetsYen:12600000};
  const answers=[],cleared=[],insights=[],calls=[],writes=[];
  const lists={home_answers:answers,shelf_cleared:cleared,monthly_insights:insights,
    step_instances:[{...owner,id:"step",month,text:step,source_field_version:1,checked_item_ids:[],completion_items:[step]}]};
  const original=window.synthetic.rpc,functions=window.synthetic.functions;
  const words="これまでの経験が、外でも伝わる言葉になっている";
  // 案Aの編集・再生成・連続する節目の確認用に、合成の返答を切り替える。
  let draftReply=words;
  window.synthetic.functions={invoke:async(name,{body})=>{
    calls.push({name,body});
    if(draftReply===null) return ok({error:"今月の壁打ち上限に達しました。"});
    return ok({result:{text:body.topic==="home_comment"?"話してみたいことを聞かせてください。":draftReply}});
  }};
  window.synthetic.rpc=async(name,p)=>{
    if(name==="my_work_quotes" || name==="document_prompt_available" || name==="claim_document_prompt") return original(name,p);
    writes.push({name,p});
    if(name==="record_home_action"){
      const record={...owner,subject:p.p_subject,revision:p.p_revision,answer:p.p_answer,created_at:stamp};
      (p.p_answer==="clear"?cleared:answers).unshift(record);
    } else if(name==="record_insight") insights.unshift({...owner,created_at:stamp,text:p.p_text});
    else if(name==="apply_field_change"){
      data.field_states=fields.map(f=>f.field_key==="target_assets"?{...f,state:"confirmed",version:2}:f);
      data.plans={...data.plans,version:2};
      return ok({field_version:2,profile_version:null,plan_version:2});
    } else if(name==="approve_milestone"){
      const transfer={...data.plans.assumptions.approvedMilestones?.transfer,[p.p_year]:p.p_text};
      data.plans={...data.plans,version:data.plans.version+1,assumptions:{...plan,approvedMilestones:{transfer}}};
      return ok(data.plans.version);
    } else throw Error("unexpected write "+name);
    return ok(null);
  };
  const visit=async()=>{
    await start(App,{age:40,current_income_yen:5600000},fields,plan,[],lists);
    await wait(()=>$(".feed .underway"),"frozen step");
  };
  await visit();
  check($(".underway").innerText.split(step).length===2 && $(".step-title .choice") &&
    !button("目標を立てる") && $(".question .trial").textContent==="およそ1,260万円","inline free words and trial");
  check([...document.querySelectorAll(".question .answers button")].slice(0,3).map(b=>b.textContent).join("/")==="このまま確定する/直す/今はいい","trial actions");
  await click("今はいい");
  await wait(()=>$(".past") && !$(".question .trial"),"defer without changing plan");
  check(answers.length===1 && answers[0].revision==="1" && answers[0].subject==="target_assets" &&
    answers[0].answer==="later" && !calls.length && data.plans.version===1,"D2 only structured pair");
  const cutoff=now.getTime()+7*86400000;
  check(deferred({answers},"target_assets","1",cutoff) && !deferred({answers},"target_assets","1",cutoff+1) &&
    !deferred({answers},"target_assets","2",cutoff),"D2 exact boundary");
  await visit();
  check(!$(".question .trial"),"deferred across visits");
  answers[0].created_at=new Date(now.getTime()-8*86400000).toISOString();
  await visit();
  check($(".question .trial") && $(".past").innerText.includes("今はいい"),"reappears on visit");
  const taskCount=document.querySelectorAll(".shelf-item").length;
  $(".shelf-item button").click();
  await wait(()=>document.querySelectorAll(".shelf-item").length===taskCount-1,"clear one");
  check(cleared.length===1 && answers.length===1 && !data.step_instances[0].completed_at,"independent shelf state");
  await click("今月の気づき");
  check(!$(".comment-bar") && $(".insight-input textarea"),"one input only");
  type($(".insight-input textarea"),"新しい気づき");
  await tick();
  await click("残す",".insight-input button");
  await wait(()=>$(".feed-end .log"),"record notice");
  check(!calls.length && $(".feed-end .log").textContent==="記録しました" && insights[0].text==="新しい気づき","D1 no AI");
  for(const n of [2,3,4]) insights.push({...owner,text:"以前の気づき"+n,created_at:stamp});
  await click("日々の記録",".tabs button");
  await wait(()=>$(".insights details"),"insights collapse");
  check(document.querySelectorAll(".insights > p").length===3 && !text().includes("以前の気づき4") &&
    !$(".reflect-paper,.ended"),"S4 S8");
  await click("もっと見る",".insights summary");
  check(text().includes("以前の気づき4"),"older insight");
  await click("ホーム",".tabs button");
  await wait(()=>$(".comment-bar"),"comment input");
  type($(".comment-bar input"),"合成の話題");
  await tick();
  await click("↑",".comment-bar button");
  await wait(()=>$(".mine"),"free reply");
  const a=calls[0].body;
  check(a.topic==="home_comment" && a.consent && a.material.comment==="合成の話題" && a.material.step===step &&
    !a.numbers && !a.history && !JSON.stringify(a).includes("5600000") && !JSON.stringify(data).includes("合成の話題"),"A bounded materials");
  await click("AIで下書きを作る",".question button");
  // 案Aでは文をその場で編集できるので、表示内容は入力欄の値で照合する。
  await wait(()=>$(".milestone textarea")?.value===words,"B draft");
  const b=calls[1].body;
  check(b.topic==="milestone_draft" && b.consent && b.material.year===1 && b.material.goal===goal &&
    b.material.income>0 && !JSON.stringify([data,writes]).includes(words),"unapproved draft not saved");
  await click("キャリア",".tabs button");
  check(!text().includes(words) && !$(".career .mp-chip,.career .field-tag"),"no draft on career");
  await click("ホーム",".tabs button");
  await wait(()=>button("AIで下書きを作る",".question button"),"draft again");
  await click("AIで下書きを作る",".question button");
  await wait(()=>$(".milestone textarea")?.value===words,"new draft");
  await click("このまま確定する",".question:has(.bubble small) button");
  await wait(()=>answers.some(a=>a.subject==="milestone_transfer_1" && a.answer==="confirm"),"D5 approved");
  const approved=writes.filter(w=>w.name==="approve_milestone");
  check(approved.length===1 && approved[0].p.p_expected===1 && approved[0].p.p_route==="transfer" &&
    approved[0].p.p_year===1 && approved[0].p.p_text===words,"approved once with exact version");
  // 案A：確定で計画の版が変わっても同じホームでは次を出さず、再訪でだけ進める。
  check(!$(".milestone"),"one milestone per visit after approval");
  await click("キャリア",".tabs button");
  check($(".growth [data-year='1'] h3")?.textContent===words && calls.length===3,"read without generation");
  await openEvidence();
  check(text().includes("年金でまかなう分") && text().includes("ゆとり分のみ"),"two evidence additions");
  await click("戻る");
  const returnHome=async year=>{
    if ($(".feed")) await click("キャリア",".tabs button");
    await click("ホーム",".tabs button");
    await wait(()=>$(".milestone h2")?.textContent===year+"年目にどうなっていたいか、一文にしておこう","next milestone "+year);
    check(!text().includes("今は見送りました"),"no dismissal notice on revisit");
  };
  await returnHome(3);
  const milestoneButtons=".milestone button";
  const opening=$(".milestone");
  check(opening.querySelectorAll("ol li").length===2 && opening.innerText.includes(words) &&
    opening.querySelector("[aria-current] .milestone-slot") && !opening.querySelector("textarea,.mp-pill") &&
    !opening.innerText.includes("5年目") && !opening.innerText.includes("10年目"),"approved words and only the next slot");
  const disclosure=$(".milestone-disclosure");
  check(disclosure.innerText.includes("目標") && disclosure.innerText.includes("年収の試算") &&
    disclosure.innerText.includes("確定した節目の文") && disclosure.innerText.includes("55日間") &&
    !disclosure.innerText.includes("資産の予測合計") &&
    disclosure.nextElementSibling.firstElementChild===button("AIで下書きを作る",milestoneButtons),"milestone consent before send");
  check(Math.abs(opening.getBoundingClientRect().top-$(".home-tasks").getBoundingClientRect().bottom-52)<1,"52px after shelf");
  await window.captureGoal?.("milestone-empty");
  const proposal="新しい職場で、経験を活かしている";
  const edited="仲間と相談しながら、仕事の進め方を工夫している";
  draftReply=proposal;
  await click("AIで下書きを作る",milestoneButtons);
  await wait(()=>$(".milestone textarea")?.value===proposal,"draft in slot");
  const material=calls.at(-1).body.material;
  check(material.year===3 && material.assets===null && material.approved.join("")===words &&
    $(".milestone [aria-current] .mp-pill") && !$(".milestone-slot") &&
    text().includes("今の文が置きかわります"),"draft marked and replacement explained");
  await window.captureGoal?.("milestone-draft");
  type($(".milestone textarea"),edited);
  await tick();
  check(!$(".milestone .mp-pill") && !JSON.stringify([writes,data]).includes(edited),"edited words stay local without badge");
  await window.captureGoal?.("milestone-edited");
  // 回数切れなどで有効な下書きが得られなければ、再生成でも編集を保持する。
  draftReply=null;
  await click("AIで作り直す",milestoneButtons);
  await wait(()=>$(".milestone [role=alert]"),"regeneration failure");
  check($(".milestone [role=alert]").textContent==="通信で止まりました。少し待って、もう一度試してください。" &&
    $(".milestone textarea").value===edited && !$(".milestone .mp-pill") &&
    !JSON.stringify(calls.at(-1)).includes(edited),"preserve edit without sending it");
  draftReply=proposal;
  await click("AIで作り直す",milestoneButtons);
  await wait(()=>$(".milestone .mp-pill"),"new proposal marked");
  check($(".milestone textarea").value===proposal && !$(".milestone [role=alert]"),"new proposal replaces edit");
  type($(".milestone textarea"),edited);
  await tick();
  await click("このまま確定する",milestoneButtons);
  await wait(()=>answers.some(a=>a.subject==="milestone_transfer_3" && a.answer==="confirm"),"edited approval");
  const edit=writes.filter(w=>w.name==="approve_milestone").at(-1).p;
  check(edit.p_year===3 && edit.p_text===edited && edit.p_expected===2 && edit.p_route==="transfer" &&
    !$(".milestone") && !text().includes("今は見送りました"),"approved edit hides next question");
  await window.captureGoal?.("milestone-approved");
  await returnHome(5);
  check($(".milestone").innerText.includes(edited) &&
    $(".milestone").innerText.includes("7日後、またはキャリアの計画を変更したら、また聞きます"),"defer timing");
  await click("今はいい",milestoneButtons);
  await wait(()=>text().includes("今は見送りました"),"one-visit notice");
  check(!$(".milestone") && answers[0].subject==="milestone_transfer_5" && answers[0].answer==="later" &&
    deferred({answers},answers[0].subject,"1",cutoff) && !deferred({answers},answers[0].subject,"1",cutoff+1) &&
    !deferred({answers},answers[0].subject,"2",cutoff),"same expiry and route revision");
  await window.captureGoal?.("milestone-later");
  await returnHome(10);
  check(!$(".milestone").innerText.includes("5年目") && $(".milestone-disclosure").innerText.includes("資産の予測合計（なし）"),
    "omit deferred year and disclose missing assets for year ten");
  await click("AIで下書きを作る",milestoneButtons);
  check(calls.at(-1).body.material.assets===null,"no estimate remains null");
  // 資産の見込みがある10年目では、開示と実際の送信材料の両方に予測合計がある。
  await start(App,{age:40,current_income_yen:5600000,current_assets_yen:1800000},
    [...fields,row("current_assets")],data.plans.assumptions,[],lists);
  await wait(()=>$(".milestone h2")?.textContent.startsWith("10年目"),"ten-year slot");
  check($(".milestone-disclosure").innerText.includes("資産の予測合計") &&
    !$(".milestone-disclosure").innerText.includes("（なし）"),"forecast disclosed");
  await window.captureGoal?.("milestone-disclosure");
  await click("AIで下書きを作る",milestoneButtons);
  check(calls.at(-1).body.material.year===10 && calls.at(-1).body.material.assets>0,"ten-year forecast sent");
  await visit();
  await click("このまま確定する",".question button");
  await wait(()=>answers.some(a=>a.subject==="target_assets" && a.answer==="confirm"),"confirm structured answer");
  const confirmations=writes.filter(w=>w.name==="apply_field_change");
  check(confirmations.length===1 && confirmations[0].p.p_field_key==="target_assets" &&
    confirmations[0].p.p_change.value.yen===plan.targetAssetsYen && confirmations[0].p.p_expected_plan_version===1 &&
    confirmations[0].p.p_expected_field_version===1 && !$(".question .trial"),"H8 amount and version");
  window.synthetic.rpc=original;window.synthetic.functions=functions;
}

async function goalsTests(App) {
  if(window.testGoals!=="reload") { await frozenFlow(App); await frozenMeTests(App); await checklistTests(App); }
  const capture = async name => {
    if (document.documentElement.scrollWidth>innerWidth) throw Error("overflow "+name);
    await window.captureGoal?.(name);
  };
  const { localMonth } = await import("../src/lib/moneySummary");
  const today=new Date(), month=localMonth(today);
  const last=new Date(today.getFullYear(),today.getMonth()-1,15);
  const previous=localMonth(last);
  const profile={age:40,current_income_yen:5000000};
  const fields=[row("age"),row("current_income"),row("monthly_living")];
  const plan={monthlyLivingYen:200000};
  const memos=[],goals=[],reviews=[],calls=[],writes=[];
  const lists={period_goals:goals,weekly_memos:memos,monthly_reflections:reviews};
  const tab=label=>click(label,".tabs button");
  const candidate="面談で聞きたいことを整理する";
  let fail=false;
  // m1: サーバー確定後に応答を失う。既存キーでは再生成も再計上もされない。
  const completed = new Set();
  let loseReply=false;
  window.synthetic.functions={invoke:async(name,{body})=>{
    calls.push({name,body});
    if (loseReply) {
      if (completed.has(body.idempotencyKey)) return {data:null,error:{message:"existing_completed"}};
      completed.add(body.idempotencyKey);
      throw Error("synthetic response lost");
    }
    if(fail) return ok({result:null});
    // 週次メモがない月には現行のAI検査を通る空のmemoを返す。
    return ok({result:{memo:body.reflection.memos.length ? "面談の話が出た。" : "",good:"次の話題が見つかった。",more:"面談の時間をとる。",
      step:candidate,reason:"次の相談の準備になります。"}});
  }};
  window.synthetic.rpc=async(name,p)=>{
    if (name==="my_work_quotes") return ok(data.work_quotes??[]);
    if (name==="my_ai_usage") return ok([{kind:"coach",remaining:24,monthly_limit:30}]);
    if (name==="document_prompt_available" || name==="claim_document_prompt") return ok(false);
    writes.push({name,p});
    if (name==="add_period_goal") {
      goals.push({...owner,id:String(writes.length),text:p.p_text,tag:p.p_tag,status:"active",
        period_start:p.p_start,period_end:"2099-12-31"});
    } else if (name==="change_period_goal") {
      const i=goals.findIndex(g=>g.id===p.p_id);
      if (p.p_action==="delete") goals.splice(i,1);
      else goals[i].status="done";
    } else if(name==="save_weekly_draft"){
      if(fail) return {error:{message:"offline"}};
      const updated_at=new Date().toISOString();
      if(!memos.length) memos.push({...owner,text:p.p_text,created_at:today.toISOString(),updated_at});
      else {
        check(p.p_expected===memos[0].updated_at,"draft version");
        Object.assign(memos[0],{text:p.p_text,updated_at});
      }
      return ok(updated_at);
    }
    else if (name==="finish_reflection") {
      reviews.push({...owner,month:p.p_month});
      if(p.p_step) {
        data.plans={...data.plans,version:2,assumptions:{...plan,nextStep:{month,text:p.p_step}}};
        data.field_states=[...fields,{...row("next_step"),version:2}];
        return ok(2);
      }
    } else throw Error("unexpected write "+name);
    return ok(null);
  };
  const enter=async()=>{
    await wait(()=>$(".review-link"),"review link");
    await click("先月を振り返る");
    // 案Aでは最初の画面は記入専用。開示と残回数は送信直前に移す。
    await wait(()=>$("#reflection-note"),"monthly note");
    check(!text().includes("55日間") && !button("AIで下書きを作る") && !button("AIを使わずに進む") &&
      text().includes((last.getMonth()+1)+"月のこと（任意）") && text().includes("書いた文は、そのまま振り返りに残ります") &&
      $(".reflection [aria-current=step]").textContent==="先月のこと","monthly note before disclosure");
  };
  const ask=async()=>{
    const count=calls.length;
    await click("AIで下書きを作る");
    await wait(()=>text().includes("24回"),"usage");
    check(text().includes("55日間") && text().includes("Google") && text().includes("先月のメモ") &&
      text().includes("この期間の目標") && calls.length===count,"disclose before consent");
    await capture("reflection-disclosure");
    await click("送信して下書きを作る");
    await wait(()=>$("#block-memo"),"return to words");
    check(calls.length===count+1,"one consent, one request");
  };
  await start(App,profile,fields,plan,[],lists);
  await wait(()=>$(".review-link"),"open");
  // IA2 裁定4・6：目標→一歩の直下に振り返り。メモは記録に集約。
  check(!(await import("../src/lib/supabase")).coachEnabled && $(".goals .goal-steps .mp-next") &&
    document.querySelectorAll(".review-link").length===1 && $(".goal-steps + .review-link") && !$(".goals .fold"),"separate entry");
  if (window.testGoals==="reload") {
    check(!text().includes(candidate) && !$("textarea") && !reviews.length,"no draft on reload");
    return;
  }
  // X7/H13 ホームの入口は常設入力の上。5画面とも白縁と図柄を維持。入口を開いても実AI送信は閉じたまま。
  for (const label of ["人生計画","キャリア","ホーム","日々の記録","いまの私"]) {
    await tab(label);
    const entry=button("AIと話す");
    check(getComputedStyle(entry).border==="2px solid rgb(255, 255, 255)","white AI rim "+label);
    check(entry && document.querySelectorAll('button[aria-label="AIと話す"]').length===1,"single AI entry "+label);
    const rect=entry.getBoundingClientRect(), bar=$(".tabs").getBoundingClientRect();
    const icon=entry.querySelector("svg");
    check(rect.width===58 && rect.height===58 && rect.right===bar.right-16 && rect.bottom===bar.top-(label==="ホーム"?90:16) &&
      icon?.getAttribute("width")==="26" && icon.getAttribute("height")==="26" &&
      icon.querySelector("text")?.textContent==="AI" && !icon.querySelector("circle"),"AI bubble above tabs "+label);
    await click("AIと話す");
    check($(".coach-top p")?.textContent==="今月の一歩について" && !$(".tabs,.coach-open") &&
      $(".coach-input textarea:disabled") && !calls.length,"monthly step, no send "+label);
    await click("‹ ホームに戻る");
  }
  await wait(()=>$(".review-link"),"home after AI entry");
  await tab("ホーム");
  // IA：一歩が未設定でも、目標の自由記入と一歩の自由記入は混同しない。
  check(button("自分で書く",".mp-next button") && button("自分で書く",".goal-steps > .mp-chips button") &&
    !$(".fold textarea") && !$(".income-gap,.mp-bars"),"separate empty actions");
  check($(".mp-next") && $(".goals .mp-chip") && text().includes("自分で書く"),"choices with empty plan");
  check(document.querySelectorAll(".tabs button").length===5 && new Set([...document.querySelectorAll(".tabs button")].map(b=>b.offsetTop)).size===1,"five tabs on one row");
  check(getComputedStyle($(".tabs")).gridTemplateColumns.split(" ").length===5,"five equal columns");
  check(document.querySelectorAll('.tabs button svg[stroke-width="1.8"]').length===4 && $('.tabs button:nth-child(3) img[src="./logo-points-road.png"]'),"production tab strokes and real logo");
  await capture("01-actions-empty");
  await enter();
  // 案A：一歩なしでも進める。記入も週次メモもなければ空の確認画面を挟まない。
  check(!button("できた") && !button("次へ").disabled && !$(".reflection-memos"),"no previous step");
  await capture("02-reflection-empty");
  await click("次へ");
  check(!calls.length && !writes.length && !$("#block-memo") && button("これにする") &&
    $(".reflection [aria-current=step]").textContent==="今月の一歩","no AI or memo");
  await capture("03-empty-draft");
  await click("‹ 戻る");
  check($("#reflection-note") && !$("#block-memo"),"back skips empty words too");
  await click("次へ");
  await click("自分で書く");
  await capture("04-own-step");
  await click("今月は決めない");
  check(writes.length===1 && writes[0].p.p_step===null && writes[0].p.p_result===null &&
    data.plans.version===1,"optional blank and no step");
  check(["p_note","p_memo","p_good","p_more"].every(k=>writes[0].p[k]===""),"empty reflection stays empty");
  await click("閉じる");
  check(!$(".review-link") && $(".goal-steps .mp-next") && !$(".goals .fold"),"completed hidden");
  reviews.length=0;
  await start(App,profile,fields,plan,[],lists);
  await tab("ホーム");
  await wait(()=>button("これまでの仕事を1つ",".goals button"),"goal choices loaded before creation");
  await click("これまでの仕事を1つ");
  type($(".goals textarea"),"面談で来期の役割を相談する");
  await click("3か月");
  await click("仕事で求められている");
  await capture("05-goal");
  await click("目標を残す");
  check(goals.length===1 && goals[0].tag==="work" && writes.at(-1).p.p_months===3 &&
    writes.at(-1).p.p_start===month+"-01","period and tag");
  await addGoal();
  await click("今の仕事で");
  await click("半年");
  await click("目標を残す");
  await wait(()=>document.querySelectorAll(".goal-row").length===2,"second goal displayed");
  check(goals[1].tag===null && document.querySelectorAll(".goal-row")[0].textContent.includes(goals[0].text),"order");
  // デザイン裁定1：開いた目標にだけ操作を出す。開閉では保存せず、完了・削除対象も照合する。
  const beforeOpen=writes.length;
  check(!button("完了にする") && !button("消す"),"no goal actions at rest");
  await click(goals[0].text,".goal-row strong");
  await click(goals[1].text,".goal-row strong");
  check(writes.length===beforeOpen && document.querySelectorAll(".goal-row > .period-card > .mp-chips").length===1 &&
    button("消す",".goal-row:has(button[aria-expanded=true]) button"),"only opened goal");
  await click("完了にする",".goal-row:has(button[aria-expanded=true]) button");
  await wait(()=>document.querySelectorAll(".goal-row").length===1,"completed hidden");
  await capture("06-goals-done");
  check(goals[1].status==="done" && goals[0].status==="active" && !button("消す"),"done");
  // IA2 裁定6：完了は読み返し専用。削除は別の進行中の目標で本人の操作と対象を検証。
  const done=goals[1].text;
  check(!text().includes(done) && !button("完了にする"),"done removed from home");
  await tab("日々の記録");
  check(text().includes(done) && !button("消す") && !button("完了にする"),"done read only");
  await tab("ホーム");
  await addGoal();
  await click("今の仕事で");
  type($(".goals textarea"),"削除対象");
  await click("半年"); await click("目標を残す");
  await wait(()=>button("削除対象",".goal-row strong"),"third goal saved");
  await click("削除対象",".goal-row strong");
  await click("消す",".goal-row button");
  await click("目標を消す");
  await wait(()=>!text().includes("削除対象"),"delete refreshed");
  check(goals.length===2 && goals[0].text==="面談で来期の役割を相談する" && goals[1].text===done &&
    !text().includes("削除対象"),"delete only selected goal");
  await tab("日々の記録");
  // R3/S5 開いた欄で、停止後に同じメモだけを版照合して自動保存。失敗しても入力を残す。
  const input=$('textarea[aria-label="今週のメモ"]'), originalNote="面談で、来期の役割の話が出た";
  check(input.placeholder==="今週あったことを、短く" && !button("残す") && !$(".insights"),"memo always open");
  fail=true;
  type(input,"面談"); await tick();
  check(!memos.length && !$(".daily [role=alert]"),"debounce");
  await wait(()=>$(".daily [role=alert]"),"failed autosave");
  check(input.value==="面談" && !memos.length,"failure retained");
  fail=false;
  await click("もう一度試す");
  await wait(()=>memos.length===1,"retry");
  const firstMemo=writes.at(-1).p;
  type(input,originalNote);
  await capture("07-weekly-memo");
  await wait(()=>memos[0].text===originalNote,"memo saved");
  check(firstMemo.p_expected===null && writes.at(-1).p.p_session===firstMemo.p_session && !!writes.at(-1).p.p_expected &&
    memos.length===1 && input.value===originalNote && !$(".daily [role=alert]") && firstMemo.p_day.endsWith("-"+String(today.getDate()).padStart(2,"0")),"memo saved with date and version");
  await capture("08-actions");
  // 同じ本人の記録を前月の合成データとして再読込。月曜が前月でも投稿日で分ける。
  memos[0].created_at=last.toISOString();
  goals[0].period_start=previous+"-01";
  const old={month:previous,text:"役割を広げる条件を、上司に1つ聞く"};
  fields.push(row("income_growth"),row("income_after_60",["keep"]),row("route",["transfer"]));
  Object.assign(plan,{incomeGrowthYenPerYear:0,routePlan:{upliftYen:1234567,firstYearCode:"confirmed",firstYearWords:"経験を言葉にする"}});
  const resume=()=>start(App,profile,[...fields,row("next_step")],{...plan,nextStep:old},[],lists);
  await resume();
  await capture("09-summary");
  await tab("ホーム");
  // IA2 裁定6：ホームに再掲せず日々の記録に過去分も残る。
  check(!text().includes(old.text) && !text().includes(memos[0].text) && !button("今週のメモ"),"previous memo hidden on home");
  await tab("日々の記録");
  check(text().includes(old.text) && text().includes(memos[0].text),"previous memo retained");
  check($(".daily .weekly-memos textarea") && $(".weekly-memos .mp-words").textContent.includes(memos[0].text),"weekly notes grouped with entry");
  await tab("ホーム");
  await enter();
  // デザイン裁定1：選択だけでは次に進まないため、3択ともチップ直下で受け止める文だけを表示する。
  check(!text().includes("分かりました。") && $(".reflection textarea"),"optional note before selection");
  for(const label of ["できた","途中まで","手をつけられなかった"]){
    await click(label);
    const response=$('.reflection .mp-chips + [role="status"]');
    check(response?.innerText==="分かりました。" && text().includes("分かりました。") &&
      !text().includes("次に進みます。") && button(label).getAttribute("aria-pressed")==="true","same response");
  }
  check($(".reflection-memos").innerText.includes(originalNote),"weekly note visible before writing");
  await capture("10-progress");
  check(!calls.length,"consent before send");
  await click("次へ");
  await ask();
  check(!calls[0].body.reflection.note && calls[0].body.reflection.memos.length===1,"note optional");
  await click("今月の一歩へ");
  await click("閉じる");
  const saved=writes.length;
  loseReply=true;
  await enter();
  await click("途中まで");
  await click("次へ");
  await ask();
  await wait(()=>text().includes("メモから続けられます"),"lost reply fallback");
  const first=calls.at(-1).body.idempotencyKey;
  await click("‹ 戻る");
  await click("次へ");
  await ask();
  await wait(()=>text().includes("メモから続けられます"),"existing reservation fallback");
  check(first && calls.length===3 && calls.at(-1).body.idempotencyKey===first && completed.size===1 &&
    writes.length===saved && !reviews.length,"same key, one completed, no save");
  await click("閉じる");
  loseReply=false;
  await resume();
  await enter();
  await click("手をつけられなかった");
  type($(".reflection textarea"),"時間を取りたい");
  await tick();
  // 案A：転記不要の本文と2つの任意欄。開示を戻っても未送信。
  await capture("reflection-note-written");
  await click("次へ");
  check($("#block-memo").value===originalNote+"\n時間を取りたい" && !$("#block-good,#block-more,.reflection .mp-pill") &&
    button("＋ よかったことを足す") && button("＋ 次に活かすことを足す") &&
    $(".reflection [aria-current=step]").textContent==="残す言葉","manual words");
  await capture("reflection-manual");
  const beforeConsent=calls.length;
  await click("AIで下書きを作る");
  await click("‹ 戻る");
  check(calls.length===beforeConsent && $("#block-memo").value===originalNote+"\n時間を取りたい","cancel disclosure");
  await ask();
  const {body,name}=calls.at(-1);
  check(body.idempotencyKey && body.idempotencyKey!==first && !("idempotencyKey" in body.reflection),"new flow, new key");
  check(name==="coach" && body.topic==="reflection" && body.consent && body.reflection.step===old.text &&
    body.reflection.completion && body.reflection.progress==="手をつけられなかった" && body.reflection.note==="時間を取りたい" &&
    body.reflection.goals[0]===goals[0].text && !body.numbers && !body.history,"materials only");
  check(writes.length===saved && !reviews.length && document.querySelectorAll(".tentative").length===3,"not committed");
  await capture("11-draft");
  check(document.querySelectorAll(".reflection .mp-pill").length===3,"only drafted fields marked");
  type($("#block-good"),"話したいことが見つかった。");
  await tick();
  check(!$("section:has(#block-good) .mp-pill") && document.querySelectorAll(".reflection .mp-pill").length===2,"edited field only");
  await click("消す","section:has(#block-more) button");
  check(!$("#block-more") && button("＋ 次に活かすことを足す"),"clear restores add row");
  await click("‹ 戻る");
  await click("次へ");
  check($("#block-good").value==="話したいことが見つかった。" && $("section:has(#block-memo) .mp-pill") &&
    !$("#block-more") && calls.at(-1).body===body,"unchanged input keeps edits and draft");
  await click("今月の一歩へ");
  check(text().includes(candidate) && writes.length===saved && text().includes("1年目の『経験を言葉にする』につながります"),"candidate only");
  await capture("12-approve");
  await click("これにする");
  await wait(()=>text().includes("振り返りを残しました"),"complete");
  const end=writes.at(-1);
  check(writes.length===saved+1 && end.name==="finish_reflection" && end.p.p_step===candidate && end.p.p_goal_id===goals[0].id &&
    end.p.p_note==="時間を取りたい" && end.p.p_more==="" && end.p.p_good==="話したいことが見つかった。" &&
    end.p.p_month===previous && end.p.p_expected_plan_version===1 && end.p.p_expected_field_version===1,"atomic approval");
  await capture("13-complete");
  await click("閉じる");
  check(!$(".review-link") && $(".mp-next").innerText.includes(candidate) && !text().includes("話して残したこと"),"published");
  await capture("14-approved-summary");
  // IA：ホームの一歩から同じ編集シートを開く。戻るだけで上書きしない。
  const published=writes.length;
  await click(candidate,".mp-next button");
  check($("dialog[open]") && !$(".tabs"),"edit approved step");
  await browserBack();
  check(!$("dialog") && $(".mp-next").innerText.includes(candidate) && published===writes.length,"cancel approved step");
  await tab("人生計画");
  check(!$(".review-link,.mp-next"),"no duplicate entry");
  await tab("ホーム");
  check(!$(".review-link"),"both links gone");
  await addGoal();
  await click("働く場所の切り替えに向けた準備を進める");
  await click("1年");
  await capture("21-goal-from-route");
  await click("目標を残す");
  check(writes.at(-1).p.p_months===12 && writes.at(-1).p.p_year===3,"milestone goal");
  reviews.length=0;
  fail=true;
  await start(App,profile,[...fields,row("next_step")],{...plan,nextStep:{month,text:"今月の予定"}},[],lists);
  await enter();
  await click("次へ");
  await ask();
  check($("#block-memo").value===memos[0].text && text().includes("メモから続けられます"),"local fallback");
  await capture("15-fallback");
  await click("今月の一歩へ");
  check(text().includes("今月の予定") && text().includes("入れ替わります"),"replacement notice");
  await capture("16-replace");
  await click("自分で書く");
  type($(".reflection textarea"),"自分で決めた予定");
  // IA2 裁定2：複数の進行中目標。親を選ぶまでは承認できない。
  check(button("この一歩にする").disabled,"parent required");
  $(".reflection [aria-label=この一歩がつながる先] button").click();
  await tick();
  await click("この一歩にする");
  check(writes.at(-1).p.p_goal_id===goals[0].id && writes.at(-1).p.p_step==="自分で決めた予定","own words");
  reviews.length=0; fail=false;
  // 案Aの保存先を実際のRPC引数で確認。手入力・失敗時は原文をmemoにだけ残す。
  const words="前もって相談の時間をとれた。";
  let manualStep;
  for (const mode of ["manual","failed","original","edited"]) {
    fail=mode==="failed";
    const weekly=mode==="manual" || fail;
    await start(App,profile,fields,plan,[],{...lists,weekly_memos:weekly ? memos : []});
    await enter();
    type($("#reflection-note"),words);
    await tick();
    await click("次へ");
    const memo=weekly ? originalNote+"\n"+words : words;
    check($("#block-memo").value===memo,"note with or without weekly memo");
    const count=calls.length;
    if (weekly) {
      await click("＋ よかったことを足す");
      check(!$("section:has(#block-good) button"),"no clear for empty block");
      type($("#block-good"),"相談できた");
      await click("＋ 次に活かすことを足す");
      type($("#block-more"),"続ける");
      await tick();
      if (fail) await ask();
      check(calls.length===count+Number(fail) && !$(".reflection .mp-pill") &&
        $("#block-memo").value===memo && $("#block-good").value==="相談できた" && $("#block-more").value==="続ける","manual fields retained");
    } else {
      await ask();
      check($("#block-memo").value===words && !$("section:has(#block-memo) .mp-pill") &&
        document.querySelectorAll(".reflection .mp-pill").length===2,"no weekly memo keeps original without AI badge");
      if(mode==="edited") { type($("#block-memo"),"編集した文"); await tick(); }
    }
    await click("今月の一歩へ");
    const proposed=$(".tentative .mp-lead").innerText;
    if (mode==="manual") manualStep=proposed;
    check(manualStep && manualStep!==candidate && proposed===(weekly ? manualStep : candidate),"step source "+mode);
    await click("今月は決めない");
    await wait(()=>text().includes("振り返りを残しました"),"record words");
    const {p}=writes.at(-1);
    check(p.p_note===(weekly ? "" : words) && p.p_memo===(weekly ? memo : mode==="edited" ? "編集した文" : "") &&
      p.p_good===(weekly ? "相談できた" : "次の話題が見つかった。") &&
      p.p_more===(weekly ? "続ける" : "面談の時間をとる。"),"save "+mode);
    reviews.length=0;
  }
  await resume();
  await enter();
  await click("途中まで");
  // 進み具合または原文を変えたときだけ確認画面を作り直す。
  await click("次へ");
  await ask();
  await click("‹ 戻る");
  await click("できた");
  await click("次へ");
  check($("#block-memo").value===originalNote && !$("#block-good,.reflection .mp-pill"),"progress change discards AI draft");
  type($("#block-memo"),"手直し");
  await tick();
  await click("‹ 戻る");
  await click("次へ");
  check($("#block-memo").value==="手直し","manual edit kept");
  await click("‹ 戻る");
  type($("#reflection-note"),words);
  await tick();
  await click("次へ");
  check($("#block-memo").value===originalNote+"\n"+words,"note changed");
  await click("閉じる");
  await resume();
  await enter();
  await click("途中まで");
  const before=writes.length;
  await click("次へ");
  await ask();
  await click("今月の一歩へ");
  check(writes.length===before && !reviews.length && !JSON.stringify([data,localStorage,sessionStorage,history.state]).includes(candidate),
    "no draft storage before reload");
}
