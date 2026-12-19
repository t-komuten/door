import assert from "node:assert";
import { loadedOutput, reloadSnapshot } from "../src/lib/userData";
import { assetSeries, lifePlan, precisionLevel, projectAssets, requiredTotalMonthlySavingYen } from "../src/lib/calc";
import { unknownAmounts } from "../src/lib/coachCheck";
import { buildCareerHtml, buildRecordHtml, exportText, outputFacts } from "../src/lib/exportDocs";

// 資産見込み: 2,000万 + 月20万・年5%・10年 ≈ 6,345万円（表示年利どおり・月末積立。詳細は tests/numbers.ts）
const input = { currentIncomeYen: 0, currentAssetsYen: 20_000_000, monthlySavingYen: 200_000,
  targetAssetsYen: 100_000_000, years: 10, annualReturnRate: 0.05 };
const projected = projectAssets(input);
assert.ok(projected > 63_000_000 && projected < 65_000_000, `projected=${projected}`);
const req = requiredTotalMonthlySavingYen(input);
assert.ok(req > 420_000 && req < 450_000, `required=${req}`);
assert.equal(projectAssets({ ...input, annualReturnRate: 0, monthlySavingYen: 0 }), 20_000_000);

// 金額チェック: 入力にある金額は通し、無い金額は弾く
assert.deepEqual(unknownAmounts("差は3,600万円です", [36_000_000]), []);
assert.deepEqual(unknownAmounts("月50万円に上げましょう", [200_000]), [500_000]);
assert.deepEqual(unknownAmounts("金額の話はしません", [200_000]), []);

// 6D A16・案B。履歴書・匿名版の削除に伴い、現行2出力の正本限定を検査する。
// 第二レビュー修正 m1。給与履歴とは別に、明細から推定した合成年収を実際の入力に置く。
const estimate = {label:"明細の推定",annualYen:432167*12};
const forbidden = ["99551122","88774433","77663311","道の合成名","合成の一歩","仮案専用",
  "会話専用","未承認の会社","不採用の職種",estimate.label,"素の識別子","document_actual",String(estimate.annualYen)];
const plan = {estimate,targetAssetsYen:99551122, requiredIncomeYen:88774433, route:forbidden[3],
  nextStep:forbidden[4], draft:forbidden[5], chat:forbidden[6], salary:[{gross_yen:77663311}]};
const pending = {state:"pending",company_name:forbidden[7]};
const notChosen = {state:"not_chosen",title:forbidden[8]};
const work = {company_name:"合成会社<&",title:"部長",start_ym:"2020-04",end_ym:"2022-03",
  summary:"事業を伸ばした",achievements:["■実績","単価を123,456円に改善"], sort_order:0};
const stored = {summary:"要約<script>",education:"合成校",qualifications:"合成資格",selfPr:"継続\n改善",
  ...plan,pending,notChosen,name:forbidden[10]};

// 初回と保存後で共通の読込経路を、合成のDB応答だけで通す。
async function readSnapshot(title:string|null, exportProfile:unknown, origin:string|null) {
  const owner={user_id:"synthetic",version:1};
  const rows:Record<string,unknown>={
    profiles:title===null ? null : {...owner,current_job_title:title},
    plans:exportProfile===null ? null : {...owner,id:"plan",assumptions:{exportProfile}},
    field_states:origin===null ? [] : [{...owner,field_key:"current_job_title",state:"confirmed",origin,
      choice_codes:[],confidence:null,own_words:null,approved_at:null,updated_at:""}],
  };
  const db={from(table:string) {
    const reply={data:rows[table],error:null};
    return {select(){return this;},eq(){return {...reply,maybeSingle:()=>reply};}};
  }};
  const result=await reloadSnapshot(db as unknown as Parameters<typeof reloadSnapshot>[0],owner.user_id);
  if (!result.ok) throw new Error(result.message);
  return result.data;
}

async function testOutput() {
  const snapshot=await readSnapshot("現在の職種",stored,"direct");
  const source=loadedOutput(snapshot);
  const blank=loadedOutput(await readSnapshot(null,null,null));
  const facts = outputFacts([{...work, ...plan}, {...work,company_name:"手入力会社",sort_order:1}],
    [{category_code:"management",level:4,note:"組織づくり",source:"document_actual"}],
    source.job,source.saved);
  const record = buildRecordHtml(facts.record,"合成氏名");
  const career = buildCareerHtml(facts.career,"合成氏名");
  for (const doc of [record,career]) {
    for (const token of forbidden) assert.ok(!doc.includes(token),token);
    for (const token of ["合成氏名","合成会社&lt;&amp;","手入力会社","部長","2020-04 〜 2022-03",
      "事業を伸ばした","<li>■実績</li>","単価を123,456円に改善","マネジメント","<td>4</td>","組織づくり"])
      assert.ok(doc.includes(token),token);
    assert.ok(!/<script|年収|給与|収入の推移/.test(doc));
  }
  assert.ok(record.includes("現在の職種") && !career.includes("現在の職種"));
  for (const token of ["要約&lt;script&gt;","合成校","合成資格","<ol><li>継続</li><li>改善</li></ol>"])
    assert.ok(career.includes(token) && !record.includes(token));
  assert.deepEqual(exportText({summary:12,education:null}),{summary:"",education:"",qualifications:"",selfPr:""});
  const empty=outputFacts([],[],blank.job,blank.saved);
  // 6D文言修正 I1: 経歴0件は紙面に見出しごと出さない。文書名のヘッダーは残る。
  const emptyRecord=buildRecordHtml(empty.record,""), emptyCareer=buildCareerHtml(empty.career,"");
  assert.ok(emptyRecord.includes("<h1>実績の1枚</h1>") && !emptyRecord.includes("<h2>経歴</h2>") && !emptyRecord.includes("まだありません"));
  assert.ok(emptyCareer.includes("<h1>職務経歴書</h1>") && !emptyCareer.includes("<h2>職務経歴</h2>") && !emptyCareer.includes("まだありません"));

  // 6D 第二レビュー修正 M1。型の負例をそのまま実行し、生成側での拒否も確認する。
  function mustReject(build:()=>unknown) {
    try { build(); }
    catch (error) {
      assert.ok(error instanceof TypeError && error.message==="出力する正本を確認できません。");
      return;
    }
    assert.ok(false,"正本以外から生成できてしまった");
  }
  // 再レビュー修正（ラウンド2）R1。片方は必ず正規の値にして、引数ごとに検査する。
  const draft=exportText({summary:"本人の新しい要約"});
  // @ts-expect-error 不採用候補から取り出した職種文字列を直接登録できない
  mustReject(()=>outputFacts([],[],notChosen.title,source.saved));
  // @ts-expect-error 4項目が揃っていても、未保存の文章を直接登録できない
  mustReject(()=>outputFacts([],[],source.job,draft));
  // @ts-expect-error 正本の職種をコピーして値を差し替えても登録できない
  mustReject(()=>outputFacts([],[],{...source.job,title:notChosen.title},source.saved));
  // @ts-expect-error 保存済みの文章をコピーして下書きを混ぜても登録できない
  mustReject(()=>outputFacts([],[],source.job,{...source.saved,...draft}));
  mustReject(()=>outputFacts([],[],source.job,blank.saved));
  mustReject(()=>loadedOutput({...snapshot}));
  assert.ok(Object.isFrozen(source.job) && Object.isFrozen(source.saved));

  // 元の読込結果を後から編集しても、出力には読込時に確定していた値だけが残る。
  snapshot.profile!.current_job_title=notChosen.title;
  snapshot.assumptions.exportProfile=draft;
  assert.deepEqual(loadedOutput(snapshot),source);
  assert.equal(source.job.title,"現在の職種");
  assert.equal(source.saved.summary,stored.summary);
  const confirmed=loadedOutput(await readSnapshot(notChosen.title,draft,"document_actual"));
  const after=outputFacts([],[],confirmed.job,confirmed.saved);
  assert.ok(buildRecordHtml(after.record,"").includes(notChosen.title));
  assert.ok(buildCareerHtml(after.career,"").includes(draft.summary));
  const estimated=loadedOutput(await readSnapshot(notChosen.title,null,"document_estimate"));
  assert.equal(estimated.job.title,null);
  const legacy=loadedOutput(await readSnapshot("旧職種",null,null));
  assert.equal(legacy.job.title,"旧職種");

  const careers = [{...work,company_name:"未承認の会社"}];
  const skills = [{category_code:"management",level:2,note:"会話専用"}];
  const profile = {...facts.career.profile,summary:"仮案専用"};
  const currentJobTitle = "不採用の職種";
  // 中身の型は正規と同じ。変数を経由し、余分なキーの検査に依存しない。
  for (const replacement of [{careers},{skills},{profile},{currentJobTitle}]) {
    const copiedRecord = {...facts.record,...replacement};
    const copiedCareer = {...facts.career,...replacement};
    // @ts-expect-error 展開コピーでは実績の1枚の正本の印を引き継げない
    mustReject(()=>buildRecordHtml(copiedRecord,""));
    // @ts-expect-error 展開コピーでは職務経歴書の正本の印を引き継げない
    mustReject(()=>buildCareerHtml(copiedCareer,""));
  }
  // @ts-expect-error 正本を経由しない手組みの入力
  mustReject(()=>buildRecordHtml({careers,skills,currentJobTitle},""));
  // @ts-expect-error 正本を経由しない手組みの入力
  mustReject(()=>buildCareerHtml({careers,skills,profile},""));
  // @ts-expect-error 正規の入力でも文書の種類が異なる
  mustReject(()=>buildRecordHtml(facts.career,""));
  // @ts-expect-error 正規の入力でも文書の種類が異なる
  mustReject(()=>buildCareerHtml(facts.record,""));
  for (const nested of [facts.record,facts.career,facts.record.careers,facts.record.careers[0],
    facts.record.careers[0].achievements,facts.record.skills,facts.record.skills[0],facts.career.profile])
    assert.ok(Object.isFrozen(nested));

  // 6D 第二レビュー修正 m3。期間の欠損から在籍状況を推測しない。
  for (const [start_ym,end_ym,expected] of [
    ["2020-04","2022-03","2020-04 〜 2022-03"],
    ["2020-04",null,"2020-04〜"],
    [null,"2022-03","〜2022-03"],
    [null,null,null],
  ] as const) {
    const dated=outputFacts([{...work,start_ym,end_ym}],[],blank.job,blank.saved);
    for (const doc of [buildRecordHtml(dated.record,""),buildCareerHtml(dated.career,"")]) {
      assert.ok(doc.includes("合成会社&lt;&amp;"));
      assert.deepEqual(doc.match(/<div class="dates">.*?<\/div>/g) ?? [],
        expected===null ? [] : [`<div class="dates">${expected}</div>`]);
      assert.ok(!/在職中|現在/.test(doc));
    }
  }

  // コンパイル時の負例。候補・会話・計画をそのまま受け取れるようにすると失敗する。
  function invalidInputs() {
    // @ts-expect-error 正本の経歴行に未承認候補は渡せない
    outputFacts([pending],[],blank.job,blank.saved);
    // @ts-expect-error 不採用の候補は正本の職種ではない
    outputFacts([],[],notChosen,blank.saved);
    // @ts-expect-error 計画・会話のスナップショットは生成入力ではない
    buildCareerHtml(plan,"");
    // @ts-expect-error 未確定の行を束ねただけでは生成できない
    buildRecordHtml({careers:[work],skills:[],currentJobTitle:null},"");
    // @ts-expect-error 収入を渡すオプションはない
    buildCareerHtml({...facts.career,salary:plan.salary},"");
  }
}

// 生涯逆算: 生活費月30万×12×50年=1.8億、家4,000万 → 生涯2.2億、必要年収=2.2億÷35÷0.7
const lp = lifePlan({ age: 35, monthlyLivingYen: 300_000,
  wishes: { house: { budgetYen: 40_000_000 } } });
assert.equal(lp.lifetimeYen, 220_000_000);
assert.equal(lp.onceYen, 40_000_000);
assert.equal(lp.yearlyYen, 180_000_000);
assert.equal(lp.requiredIncomeYen, Math.round(220_000_000 / 30 / 0.7));
assert.equal(lifePlan({ age: 35 }).requiredIncomeYen, null);
assert.equal(precisionLevel([true, false, false, false]).label, "ざっくり");
assert.equal(precisionLevel([true, true, true, true]).label, "精密");
const series = assetSeries({ currentAssetsYen: 0, monthlySavingYen: 100_000, annualReturnRate: 0 },
  () => 100_000);
assert.equal(series[10].value, 12_000_000);

testOutput().then(() => console.log("all logic tests passed", { projected, req }),
  error => { console.error(error); process.exitCode=1; });
