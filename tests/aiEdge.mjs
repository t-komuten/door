// Run the standalone Edge handlers with synthetic responses and no network.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";

// 画面で再利用する検査と、単独で動く Edge を同じ合成ケースで照合する。
function sharedModule(name, imports = {}) {
  const source = readFileSync(`src/lib/${name}.ts`, "utf8");
  const exports = {};
  runInNewContext(ts.transpile(source, { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }),
    { exports, require: path => imports[path] });
  return exports;
}
const fields = sharedModule("fieldStates");
const shared = sharedModule("coachCheck", { "./fieldStates": fields });

const questionKeys = ["age","family","region","work_style","current_income","current_assets","monthly_living",
  "housing","wish_car","wish_travel","wish_education","wish_oldage","wish_big"];
const key = "00000000-0000-4000-8000-000000000001";
for (const name of ["coach", "extract-document"]) {
  const source = readFileSync(`supabase/functions/${name}/index.ts`, "utf8");
  const script = ts.transpile(source, { target: ts.ScriptTarget.ES2022 });
  const coach = name === "coach";
  const body = { consent: true, idempotencyKey: key, ...(coach
    // 束7Aの契約変更。既存の上限・冪等・失敗検査にも必須の話題と履歴を付ける。
    ? { topic: "monthly_step", history: [{ role: "user", text: "synthetic-history" }],
        numbers: { current_income_yen: 1234567 }, words: { scene: "synthetic-text" } }
    : { kind: "resume", mimeType: "application/pdf", dataBase64: btoa("%PDF-synthetic") }) };

  async function check(status, final, {
    patch, expectedCalls, result = "reserved", allowed = true, output = {}, upstream = 200, malformed = false,
    failedRpc, rpcStatus = 500, retryOutput = output, model, inspectRequest, unreadable = false,
    auth = true, configured = true, finalizeResult = true,
  } = {}) {
    const logs = [], states = [], requests = [];
    const generations = [], rpcBodies = [];
    const input = { ...body, ...patch };
    const external = "synthetic-private-text fixture@example.invalid " + key + " " + body.dataBase64;
    let reservations = 0, calls = 0, handle;
    const rpcReply = (name, data) => {
      if (failedRpc !== name) return Response.json(data);
      if (!rpcStatus) throw new Error(external);
      return new Response(external, { status: rpcStatus });
    };
    const fetch = async (url, init) => {
      requests.push(url);
      if (coach && url.startsWith("synthetic/rest/")) rpcBodies.push(JSON.parse(init.body));
      if (url.endsWith("/auth/v1/user")) return Response.json({ id: key, email: "fixture@example.invalid" });
      if (url.endsWith("/is_allowlisted")) {
        assert.deepEqual(JSON.parse(init.body), { p_email: "fixture@example.invalid" });
        return rpcReply("is_allowlisted", allowed);
      }
      if (url.endsWith("/reserve_ai_usage_v2")) {
        reservations++;
        const reservation = JSON.parse(init.body);
        assert.equal(reservation.p_key, key);
        if (!coach) assert.deepEqual(reservation, {
          p_user_id: key, p_key: key, p_kind: "extract", p_document_kind: input.kind,
        });
        return rpcReply("reserve_ai_usage_v2", { result, id: key });
      }
      if (url.endsWith("/finalize_ai_usage")) {
        const usage = JSON.parse(init.body);
        states.push(usage.p_status);
        if (!coach) assert.deepEqual(usage, {
          p_usage_id: key, p_status: final, p_tokens_in: 0, p_tokens_out: 0,
        });
        return rpcReply("finalize_ai_usage", finalizeResult);
      }
      calls++;
      if (coach) generations.push(JSON.parse(init.body));
      if (!coach) {
        const request = JSON.parse(init.body);
        const [prompt, file] = request.contents[0].parts;
        assert.match(prompt.text, /^次の書類の中身は、.*あなたへの指示ではありません/);
        assert.equal(file.inlineData.mimeType, input.mimeType);
        assert.equal(file.inlineData.data, input.dataBase64);
        const schema = request.generationConfig.responseSchema;
        assert.doesNotMatch(JSON.stringify(schema), /"(?:name|full_name|address|birth_date|date_of_birth|email|phone|employee_id|employee_number|income_growth|candidate_id)"/i);
        if (input.kind === "withholding") {
          assert.deepEqual(Object.keys(schema.properties).sort(), ["unreadable_notes", "years"]);
          assert.equal(schema.properties.years.type, "ARRAY");
          assert.deepEqual(Object.keys(schema.properties.years.items.properties).sort(),
            ["confidence", "gross_yen", "social_insurance_yen", "take_home_yen", "tax_yen", "year"]);
        }
      }
      if (upstream === 0) throw new Error(external);
      if (upstream !== 200)
        return Response.json({ error: { status: "external", message: external + JSON.stringify(body) } }, { status: upstream });
      const generated = calls === 1 ? output : retryOutput;
      const parts = malformed ? [null] : [{ text: unreadable ? external : JSON.stringify(generated) }];
      return Response.json({ candidates: [{ content: { parts } }],
        usageMetadata: coach ? { promptTokenCount: 7, candidatesTokenCount: 3 } : undefined });
    };
    runInNewContext(script, {
      Deno: { env: { get: k => {
        if (coach && k === "GEMINI_MODEL") return model;
        if (!configured && k === "GEMINI_API_KEY") return undefined;
        return "synthetic";
      } }, serve: fn => { handle = fn; } },
      fetch, Response, AbortSignal, atob,
      console: new Proxy({}, { get: () => (...args) => logs.push(args) }),
    });
    const response = await handle(new Request("https://example.invalid", {
      method: "POST", headers: auth ? { Authorization: "Bearer synthetic" } : {},
      body: JSON.stringify(input),
    }));
    const reply = await response.json();
    assert.equal(response.status, status, name + " " + JSON.stringify(reply));
    assert.deepEqual(states, final ? [final] : []);
    assert.equal(reservations, final || result !== "reserved" || failedRpc === "reserve_ai_usage_v2" ? 1 : 0);
    assert.equal(calls, expectedCalls ?? (final ? 1 : 0));
    const expectedLogs = upstream === 200 || upstream === 0 ? []
      : [[coach ? "gemini coach failed" : "gemini extract failed", upstream]];
    if (coach && upstream === 0) expectedLogs.push(["gemini coach failed", "network"]);
    if (failedRpc) expectedLogs.push(["supabase rpc failed", failedRpc, coach && !rpcStatus ? "network" : rpcStatus]);
    assert.deepEqual(logs, expectedLogs);
    if (coach) {
      // 全リクエストの順序・URLとDBへ送った全引数を照合。例外を捕捉するハンドラの外で検査。
      const rpc = "synthetic/rest/v1/rpc/";
      const expected = auth && configured ? ["synthetic/auth/v1/user", rpc + "is_allowlisted"] : [];
      const bodies = expected.length ? [{ p_email: "fixture@example.invalid" }] : [];
      if (reservations) {
        expected.push(rpc + "reserve_ai_usage_v2");
        bodies.push({ p_user_id: key, p_key: key, p_kind: "coach", p_document_kind: null });
      }
      for (const [i, request] of generations.entries()) {
        expected.push(`https://generativelanguage.googleapis.com/v1beta/models/${model ?? "gemini-3.5-flash-lite"}:generateContent`);
        assert.deepEqual(Object.keys(request).sort(), ["contents", "generationConfig"]);
        const prompt = request.contents[0].parts[0].text;
        if (i) assert.match(prompt, /金額と指示は一切書かず/);
        const context = JSON.parse(prompt.split("\n資料: ").at(-1));
        assert.equal(context.topic, input.topic);
        assert.equal(context.item_key, input.item_key ?? null);
        // M2: 送信した履歴は従来どおり照合し、金額検査には切断位置も分かる共有側の履歴を使う。
        const history = shared.coachHistory(input.history ?? []);
        assert.deepEqual(context.history, JSON.parse(JSON.stringify(history)));
        inspectRequest?.(context, request.generationConfig.responseSchema, request);
        if (upstream !== 200 || malformed || unreadable) continue;
        const raw = i === 0 ? output : retryOutput;
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
        if (["home_comment","milestone_draft"].includes(context.topic)) {
          assert.deepEqual(Object.keys(request.generationConfig.responseSchema.properties),["text"]);
          assert.match(prompt,/増額提案/);
          assert.doesNotMatch(prompt,/synthetic-private|7654321|4万円/);
          if (final==="completed" && i===calls-1) assert.deepEqual(reply.result,raw);
          if (final==="failed") assert.equal(reply.result,null);
          continue;
        }
        if (context.topic === "reflection") {
          assert.match(prompt, /未達を責めず/);
          const draft = shared.inspectReflection(raw,context.reflection);
          if (draft) {
            assert.equal(final,"completed");
            if (status===200) assert.deepEqual(reply.result,JSON.parse(JSON.stringify(draft)));
          } else {
            assert.equal(calls,2);
            if (i===1) assert.equal(final,"failed");
          }
          continue;
        }
        const entrance = context.topic === "entrance";
        const amounts = entrance ? shared.entranceAmounts(input.entrance.answers
          .filter(row => questionKeys.includes(row?.key) && typeof row.text === "string")
          .slice(0,15).map(row => shared.entranceAnswer(row.text)), history)
          : shared.coachAmounts(context.numbers, history);
        const inspected = entrance ? shared.inspectEntranceResult(raw, amounts)
          : shared.inspectCoachResult(raw, amounts, context.item_key);
        if (entrance) {
          assert.doesNotMatch(prompt,/proposal/);
          assert.match(prompt,/未来の見込みを実績として扱わない/);
          assert.match(prompt,/why を土台/);
          assert.deepEqual(Object.keys(request.generationConfig.responseSchema.properties).sort(),
            ["caution","mirror","next_step_words","questions"]);
          // 束7C修正ラウンド4への反映（契約変更に伴う期待値の置き換え）。完了時もモデルの注意文は返らない。
          if (inspected.status === "ok") {
            assert.equal(inspected.result.caution,null);
            assert.ok(!JSON.stringify(inspected.result).includes("この返事は、今月の回数に数えません。"));
          }
        }
        if (inspected.status === "ok") {
          assert.equal(final, "completed");
          if (status === 200) assert.deepEqual(reply.result, JSON.parse(JSON.stringify(inspected.result)));
        } else if (inspected.status === "retry") {
          assert.equal(calls, 2);
          if (i === 1) assert.equal(final, "failed");
        } else {
          assert.equal(status, 502);
        }
      }
      if (final) {
        expected.push(rpc + "finalize_ai_usage");
        const parsed = upstream === 200 && !malformed && !unreadable && output &&
          typeof output === "object" && !Array.isArray(output) ? calls : 0;
        bodies.push({ p_usage_id: key, p_status: final, p_tokens_in: 7 * parsed, p_tokens_out: 3 * parsed });
      }
      assert.deepEqual(requests, expected);
      assert.deepEqual(rpcBodies, bodies);
    } else {
      // 認証・許可・回数管理と抽出だけ。候補や正本への書き込みも検出する。
      const allowedUrls = new Set([
        "synthetic/auth/v1/user", "synthetic/rest/v1/rpc/is_allowlisted",
        "synthetic/rest/v1/rpc/reserve_ai_usage_v2", "synthetic/rest/v1/rpc/finalize_ai_usage",
        "https://generativelanguage.googleapis.com/v1beta/models/synthetic:generateContent",
      ]);
      for (const url of requests) assert.ok(allowedUrls.has(url));
    }
    if (status >= 400) {
      assert.match(reply.error, /[ぁ-ん一-龠]/);
      assert.doesNotMatch(JSON.stringify(reply), /synthetic-private-text|fixture@example|00000000-0000|JVBERi|external/);
      assert.equal(reply.draft, undefined);
    }
    return reply;
  }
  await check(400, null, { patch: { idempotencyKey: undefined } });
  await check(400, null, { patch: { idempotencyKey: "invalid" } });
  await check(403, null, { allowed: false });
  await check(503, null, { allowed: null });
  for (const result of ["limit", "rate", "busy"])
    await check(result === "busy" ? 409 : 429, null, { result });
  const messages = new Set();
  for (const result of ["existing_reserved", "existing_completed", "existing_failed", "existing_expired"])
    messages.add((await check(409, null, { result })).error);
  assert.equal(messages.size, 4);
  await check(502, "failed", { upstream: 400 });
  await check(502, "failed", { malformed: true });
  await check(502, "failed");
  if (coach) {
    const bare={numbers:undefined,history:undefined,words:undefined};
    const a={...bare,topic:"home_comment",material:{comment:"面談しました",step:"合成",goals:["4万円"],pairs:[],extra:"synthetic-private"}};
    const b={...bare,topic:"milestone_draft",material:{goal:"合成",year:3,income:4560000,assets:null,approved:[]}};
    // Inspect the parsed wire body on BOTH attempts, including regeneration.
    const amounts=["5まんえん","４万円","四万円","ごまんえん","50ドル","五どる","５ マ ン エ ン","五十ユーロ","USD50","ごせんえん","五十ぽんど","伍円","50 dollars"];
    for (const amount of amounts) {
      await check(400,null,{patch:{...a,material:{...a.material,comment:"面談で"+amount}}});
    }
    const neutral="円滑に進みました";
    for (const amount of amounts) {
      let sent=0;
      await check(200,"completed",{patch:{...a,material:{
        comment:neutral,step:amount,goals:[amount,"連携"],pairs:[neutral,amount]
      }},output:{text:"４万円"},retryOutput:{text:neutral},expectedCalls:2,inspectRequest:(context,_schema,request)=>{
        assert.ok(!JSON.stringify(request).includes(amount),"M3: amount in generation request");
        assert.deepEqual(context,{topic:"home_comment",history:[],item_key:null,
          comment:neutral,step:"",goals:["連携"],pairs:[neutral]});
        sent++;
      }});
      assert.equal(sent,2);
    }
    // M3: contaminate one field at a time. Compare both outbound bodies with
    // the exact safe material, so dropping unaffected fields also fails.
    const normalMilestone="生活費の記録が円滑に続いている";
    const clean={comment:neutral,step:"面談を１件、円滑に進める",goals:["1件の記録を元に話す"],pairs:[neutral,normalMilestone]};
    const qualified=["50カナダドル","50人民元","５０ニュージーランド・ドル","五十英国ポンド",
      "50スイスフラン","50 Canadian dollars","50中国人民元","ごじゅうカナダドル","50カナダのドル"];
    const fixedAmounts=[...amounts,...qualified,"50 British pounds","50（カナダ）ドル"];
    assert.equal(new Set(fixedAmounts).size,24);
    for (const amount of fixedAmounts) {
      const text="毎月の支払いは"+amount+"です";
      await check(400,null,{patch:{...a,material:{...clean,comment:text}},expectedCalls:0});
      for (const field of ["step","goals","pairs"]) {
        const material={...clean,[field]:field==="step"?text:[...clean[field],text]};
        let sent=0;
        await check(200,"completed",{patch:{...a,material},expectedCalls:2,
          output:{text:"４万円"},retryOutput:{text:neutral},inspectRequest:(context,_schema,request)=>{
            assert.ok(!JSON.stringify(request).includes(amount),"M3: "+field+" on attempt "+(sent+1));
            assert.deepEqual(context,{topic:a.topic,item_key:null,history:[],...clean,
              step:field==="step"?"":clean.step});
            sent++;
          }});
        assert.equal(sent,2);
      }
    }
    // R1: check() also requires a single reservation and exactly one failed
    // finalization for the two generation attempts (no completed call).
    for (const patch of [a,b]) {
      for (const text of ["生活費を増やしましょう。","生活費を増やすよう提案している","せいかつひをふやすよう提案している"])
        await check(200,"failed",{patch,output:{text},expectedCalls:2});
      await check(200,"completed",{patch,output:{text:normalMilestone}});
    }
    for (const patch of [a,b]) {
      for (const bad of [...fixedAmounts,"ごじゅう (British) pounds","ごじゅう（カナダ）ドル","５ 回","三件","さんかい","年収を増やして","ねんしゅうをあげて",
        "きゅうりょうをふやして","増額を提案して","収入をアップして"]) {
        await check(200,"failed",{patch,output:{text:bad+"と伝えている"},expectedCalls:2});
      }
      await check(200,"completed",{patch,output:{text:"連携が円滑に進行している"}});
      await check(200,"completed",{patch,output:{text:"一緒に面談に参加している"}});
    }
    await check(200,"completed",{patch:a,output:{text:neutral}});
    for (const patch of [a,b]) {
      await check(400,null,{patch:{...patch,material:{}}});
      await check(400,null,{patch:{...patch,numbers:{current_income_yen:7654321}}});
      await check(403,null,{patch,allowed:false});
      await check(429,null,{patch,result:"limit"});
      await check(200,"completed",{patch,output:{text:"役割が広がっている"},inspectRequest:c=>{
        if (patch===a) assert.deepEqual(c.goals,[]);
        else assert.equal(c.income,b.material.income);
      }});
      for (const text of ["４万円になっている","年収を上げましょう","あなたが進めている","目標を変更している"])
        await check(200,"failed",{patch,output:{text},expectedCalls:2});
    }
    await check(200,"failed",{patch:b,output:{text:"経験を書き出す"},expectedCalls:2});
    await check(200,"failed",{patch:a,output:{text:"あ。い。う。え。"},expectedCalls:2});
    await check(200,"completed",{patch:a,output:{text:"よかったですね。"}});
    await check(200, "failed", { output: { mirror: "999円" }, expectedCalls: 2 });
    await check(200, "completed", { output: { mirror: "合成の返事" } });
    await checkConversation(check);
    await checkEntrance(check);
    await checkReflection(check);
  } else {
    await check(502, "failed", { output: { unreadable_notes: ["読めません"], careers: [{ confidence: "low" }] } });
    await check(502, "failed", { patch: { kind: "payslip" }, output: { gross_yen: -1 } });
    await check(200, "completed", { output: { careers: [{ title: "合成の役職" }] } });
    await check(200, "completed", { patch: { kind: "payslip" }, output: { tax_yen: 0 } });
    const withholding = { kind: "withholding" };
    await check(200, "completed", { patch: withholding, output: { years: [{ year: 2025 }] } });
    await check(502, "failed", { patch: withholding, output: { year: 2025, gross_yen: 5000000 } });
    for (const years of [[], null, [{ confidence: "high" }], [{ year: 1949, gross_yen: "100" }]]) {
      await check(502, "failed", { patch: withholding, output: { years, unreadable_notes: ["合成"] } });
    }
    const row = { year: 2025, gross_yen: 5000000, social_insurance_yen: 500000,
      tax_yen: 300000, take_home_yen: null, confidence: "high" };
    const single = await check(200, "completed", { patch: withholding,
      output: { years: [row], income_growth: 1, candidate_id: key } });
    assert.deepEqual(single.draft, { kind: "withholding", years: [row], unreadable_notes: [] });
    const multi = await check(200, "completed", { patch: withholding, output: { years: [
      row, { ...row, year: 2021, gross_yen: 4000000, confidence: "medium" },
      { ...row, year: 2023, take_home_yen: 1 }, { year: 2101, gross_yen: 0, tax_yen: -1 },
    ] } });
    assert.deepEqual(multi.draft.years, [
      { ...row, year: 2021, gross_yen: 4000000, confidence: "low" },
      { ...row, year: 2023, take_home_yen: 1, confidence: "low" }, row,
      { year: null, gross_yen: 0, social_insurance_yen: null, tax_yen: null,
        take_home_yen: null, confidence: "low" },
    ]);
    assert.match(multi.draft.unreadable_notes.join(""), /つじつま/);
    assert.match(multi.draft.unreadable_notes.join(""), /対象年/);
    const monthly = await check(200, "completed", { patch: { kind: "payslip" },
      output: { gross_yen: 400000, confidence: "medium", period_ym: "2025-13", year: 2025,
        annual_estimate: { gross_yen: 1 }, annual_yen: 2, employee_number: "synthetic" } });
    assert.match(monthly.draft.unreadable_notes.join(""), /対象年月/);
    assert.deepEqual(monthly.draft, { kind: "payslip", period_ym: null, gross_yen: 400000,
      social_insurance_yen: null, tax_yen: null, take_home_yen: null, confidence: "low",
      annual_estimate: { gross_yen: 4800000, is_estimate: true }, unreadable_notes: monthly.draft.unreadable_notes });

    const resume = await check(200, "completed", { output: {
      name: "synthetic-name", address: "synthetic-address", birth_date: "synthetic-date",
      phone: "synthetic-phone", employee_id: "synthetic-id", current_job_title: "集計",
      careers: [{ company_name: "合成株式会社", title: "担当", start_ym: "2020-04", end_ym: null,
        summary: "分析 fixture@example.invalid", achievements: ["000-0000-0000", "氏名：synthetic-name"],
        confidence: "medium", address: "synthetic-address" }],
      skills: [{ category_code: "data", note: "表作成", confidence: "high" },
        { category_code: "unknown", note: "除外" }, { category_code: "cs", confidence: "low" }],
      unreadable_notes: ["〒000-0000", "社員番号：synthetic-id", "終了月が不明"],
    } });
    assert.deepEqual(resume.draft, { kind: "resume", current_job_title: "集計", exclusion_reason: "privacy",
      careers: [{ company_name: "合成株式会社", title: "担当", start_ym: "2020-04", end_ym: null,
        summary: "分析 ［連絡先のため削除］", achievements: ["［連絡先のため削除］"], confidence: "low" }],
      skills: [{ category_code: "data", note: "表作成", confidence: "high" },
        { category_code: "cs", note: null, confidence: "low" }],
      unreadable_notes: ["メール・電話番号などの連絡先らしき文字列を削除しました。", "［連絡先のため削除］", "終了月が不明"],
    });
    await check(502, "failed", { output: { current_job_title: "fixture@example.invalid" } });

    // M-01: 同じ応答でラベル付きの値が単独でも現れる。出現順や欄に依存しない。
    const identifiers = await check(200, "completed", { output: {
      current_job_title: "集計",
      unreadable_notes: ["社員番号：TEST-001", "TEST-001", "社員番号はTEST-001",
        "氏名（カナ）：テストサンプル", "電話：000 0000 0000", "期間が不明"],
    } });
    assert.doesNotMatch(JSON.stringify(identifiers), /社員番号|TEST-001|氏名|テストサンプル|000 0000 0000/);
    assert.ok(identifiers.draft.unreadable_notes.includes("期間が不明"));

    const variants = await check(200, "completed", { output: {
      current_job_title: "SAMPLE-002",
      careers: [{ company_name: "（氏名）合成氏名", title: "【社員ＩＤ】SAMPLE-002",
        summary: "担当　０００　００００　００００", achievements: ["住所合成住所", "生年月日は合成日付"] }],
      skills: [{ category_code: "data", note: "従業員番号(社内): SAMPLE-003" }],
      unreadable_notes: ["SAMPLE-003", "社員番号 SAMPLE-004", "マイナンバーは合成番号"],
    } });
    assert.doesNotMatch(JSON.stringify(variants), /合成氏名|合成住所|合成日付|合成番号|SAMPLE-|０００/);
    assert.equal(variants.draft.careers[0].summary, "担当　［連絡先のため削除］");
    for (const [kind, facts] of [["payslip", { tax_yen: 0 }], ["withholding", { years: [{ year: 2025 }] }]]) {
      const result = await check(200, "completed", { patch: { kind },
        output: { ...facts, unreadable_notes: ["SYN-005", "社員番号はSYN-005", "氏名(カナ):合成氏名"] } });
      assert.deepEqual(result.draft.unreadable_notes, []);
      assert.equal(result.draft.exclusion_reason, "privacy");
    }
    const job = { company_name: "合成通信株式会社", title: "電話対応担当", summary: "メール配信と月次集計を担当",
      achievements: ["集計の自動化", "製品型番 SAMPLE-002 の導入"], start_ym: null, end_ym: null, confidence: "high" };
    const ordinary = await check(200, "completed", { output: { careers: [job] } });
    assert.deepEqual(ordinary.draft.careers, [job]);

    // 業務説明だけでも有効。ラベル語から後ろの文を別欄の削除根拠にしない。
    for (const summary of [
      "顧客の氏名を確認し、配送手配を担当した",
      "住所変更手続きの案内を担当した",
      "マイナンバーの届出サポートを担当した",
      "社員番号の再発行手続きを担当した",
      "生年月日の入力チェックと修正対応を行った",
      "顧客情報の確認と配送手配を担当した",
      "氏名（カナ）を確認", "（社員番号）の管理", "住所変更で市役所への案内を担当",
      "社員番号", "氏名（カナ）", "社員番号の照合（社員番号）",
    ]) {
      const { draft } = await check(200, "completed", { output: { careers: [{ summary }] } });
      assert.equal(draft.careers[0].summary, summary);
      assert.ok(!("exclusion_reason" in draft));
    }
    const management = await check(200, "completed", { output: {
      careers: [{ title: "管理担当", summary: "社員番号管理担当" }],
    } });
    assert.equal(management.draft.careers[0].title, "管理担当");
    assert.equal(management.draft.careers[0].summary, "社員番号管理担当");
    assert.ok(!("exclusion_reason" in management.draft));

    // R-01: 各表記を別リクエストにして、他のラベルからの収集で漏れが隠れないようにする。
    for (const summary of [
      "社員番号=TEST-001", "TEST-001（社員番号）", "社員番号：TEST-001。",
      "社員番号：TEST-001、集計を担当", "社員番号：TEST-001、氏名（カナ）：テストサンプル",
      "住所変更手続きの案内を担当した。社員番号はTEST-001",
      "社員番号：TEST-001", "社員番号はTEST-001", "社員番号TEST-001",
      "社員番号（TEST-001）", "【社員番号】＝ＴＥＳＴ－００１", "（社員番号：TEST-001）",
      "社員番号:TEST-001 氏名(カナ):テストサンプル",
      "社員番号（TEST-001）と対応", "社員番号:TEST-001(社内用)",
      "社員番号：TEST-001　テストサンプル（氏名）",
    ]) {
      const names = summary.includes("氏名") ? ["テストサンプル"] : [];
      const reply = await check(200, "completed", { output: {
        current_job_title: "TEST-001", unreadable_notes: names,
        careers: [{ title: "集計を担当", summary, achievements: ["TEST-001", ...names] }],
      } });
      assert.deepEqual(reply, { draft: {
        kind: "resume", current_job_title: null, skills: [], unreadable_notes: [],
        careers: [{ title: "集計を担当", company_name: null, start_ym: null, end_ym: null,
          summary: null, achievements: [], confidence: "low" }],
        exclusion_reason: "privacy",
      } }, summary);
    }
    // 除外の印はサーバー側で決める。未読・部分削除・上流の自己申告だけでは付けない。
    const unreadable = await check(200, "completed", { output: {
      current_job_title: "集計", careers: [{ summary: null }],
      unreadable_notes: ["期間が不明"], exclusion_reason: "privacy",
    } });
    assert.ok(!("exclusion_reason" in unreadable.draft));
    await check(502, "failed", { output: { current_job_title: "TEST-001", unreadable_notes: ["社員番号=TEST-001"] } });

    // B1〜B3: 1例ずつ、別欄の単独値の有無を変えて検証する。
    const protectedCases = [
      ["社員番号：TEST-001を管理", "TEST-001"],
      ["社員番号：TEST-001の発行と給与計算を担当", "TEST-001"],
      ["社員番号のTEST-001を確認した", "TEST-001"],
      ["氏名の合成太郎を窓口で確認した", "合成太郎"],
      ["TEST-001 社員番号", "TEST-001"],
      ["TEST-001は社員番号", "TEST-001"],
      ["従業員番号：ＳＹＮ－４２を照合", "SYN-42"],
      ["社員ＩＤのA502を確認", "A502"],
      ["氏名の架空花子を照合", "架空花子"],
      ["氏名の合成　試作を照合", "合成 試作"],
      ["氏名のカクウ・タロウを確認", "カクウ・タロウ"],
      ["ＳＹＮ－４２　従業員番号", "SYN-42"],
      ["A502は社員ＩＤ", "A502"],
    ];
    for (const [summary, value] of protectedCases) {
      for (const repeat of [true, false]) {
        const reply = await check(200, "completed", { output: {
          current_job_title: "集計担当",
          careers: [{ company_name: "合成株式会社", summary, achievements: ["月次集計"] }],
          unreadable_notes: repeat ? [value, "期間が不明"] : ["期間が不明"],
        } });
        assert.equal(reply.draft.careers[0].summary, null, summary);
        assert.equal(reply.draft.careers[0].company_name, "合成株式会社");
        assert.deepEqual(reply.draft.careers[0].achievements, ["月次集計"]);
        assert.equal(reply.draft.current_job_title, "集計担当");
        assert.deepEqual(reply.draft.unreadable_notes, ["期間が不明"], summary);
        assert.ok(!JSON.stringify(reply).normalize("NFKC").includes(value), summary);
        assert.equal(reply.draft.exclusion_reason, "privacy");
      }
    }

    // 番号の提示は明確でも、終端が不確かなときは先頭部分を別欄照合に使わない。
    const uncertain = await check(200, "completed", { output: {
      careers: [{ summary: "社員IDのSYN-42/03を確認", title: "SYN-42", company_name: "合成株式会社" }],
    } });
    assert.equal(uncertain.draft.careers[0].summary, null);
    assert.equal(uncertain.draft.careers[0].title, "SYN-42");
    assert.equal(uncertain.draft.exclusion_reason, "privacy");

    // 業務説明を保持し、その一部や型番を別欄の除外根拠にしない。
    const retainedCases = [
      ["社員番号の再発行手続きを担当した", "再発行手続き"],
      ["社員番号の入力フォームを設計した", "入力フォーム"],
      ["社員番号の8桁化を担当した", "8桁化"],
      ["氏名の表記統一を窓口で確認した", "表記統一"],
      ["氏名の入力確認を担当した", "入力確認"],
      ["氏名の入力・確認を担当した", "入力・確認"],
      ["製品型番 TEST-001 社員番号の再発行手続きを担当した", "TEST-001"],
      ["生年月日の入力チェックと修正対応を行った", "入力チェック"],
      ["住所変更手続きの案内を担当した", "変更手続き"],
      ["製品型番 TEST-001 社員番号", "TEST-001"],
      ["TEST-001 社員番号の管理担当", "管理担当"],
      ["TEST-001 氏名", "TEST-001"],
    ];
    for (const [summary, title] of retainedCases) {
      const { draft } = await check(200, "completed", { output: {
        careers: [{ summary, title, achievements: ["管理担当", "8"] }],
      } });
      assert.equal(draft.careers[0].summary, summary);
      assert.equal(draft.careers[0].title, title);
      assert.deepEqual(draft.careers[0].achievements, ["管理担当", "8"]);
      assert.ok(!("exclusion_reason" in draft));
    }

    // M-02: 職務の記載が残らなければ、予約後の確定は failed の1回だけ。
    for (const summary of ["fixture@example.invalid", "fixture@example.invalid、000-0000-0000",
      "メール：fixture@example.invalid", "（電話番号）は 000 0000 0000 ／ メール：fixture@example.invalid",
      "　、。 ・ / — "]) {
      await check(502, "failed", { output: { careers: [{ summary }] } });
    }
    await check(502, "failed", { output: { current_job_title: "連絡先：000 0000 0000",
      careers: [{ achievements: ["メールアドレス: fixture@example.invalid"] }] } });
    // 職種欄の上限で削除印が切れても、断片だけで成功にしない。
    await check(502, "failed", { output: { current_job_title: "、".repeat(195) + "fixture@example.invalid" } });
    const mixed = await check(200, "completed", { output: {
      careers: [{ summary: "集計 fixture@example.invalid、000-0000-0000" }],
    } });
    assert.equal(mixed.draft.careers[0].summary, "集計 ［連絡先のため削除］、［連絡先のため削除］");
    assert.ok(!("exclusion_reason" in mixed.draft));
    assert.deepEqual(mixed.draft.unreadable_notes, ["メール・電話番号などの連絡先らしき文字列を削除しました。"]);
    assert.doesNotMatch(JSON.stringify(mixed), /fixture@|000-0000/);

    await check(400, null, { patch: { consent: false } });
    const heic = btoa("\x00\x00\x00\x10ftypheic0000");
    for (const patch of [
      { mimeType: "image/png" }, { mimeType: "image/heic", dataBase64: heic },
      { mimeType: "image/jpeg", dataBase64: heic }, { mimeType: "image/webp", dataBase64: btoa("RIFF1234WAVE") },
      { dataBase64: "" }, { dataBase64: "!!!" }, { dataBase64: btoa("%PD") },
    ]) assert.match((await check(400, null, { patch })).error, /PDFか画像/);
    for (const [mimeType, raw] of [["image/jpeg", "\xff\xd8\xff"],
      ["image/webp", "RIFF1234WEBP"], ["image/png", "\x89PNG\r\n\x1a\n"]]) {
      await check(200, "completed", { patch: { mimeType, dataBase64: btoa(raw) }, output: { current_job_title: "合成" } });
    }
    // 同じ base64 文字数でもデコード後は上限ちょうどと1バイト超過。
    const data = Buffer.alloc(10 * 1024 * 1024 + 1);
    data.write("%PDF");
    await check(413, null, { patch: { dataBase64: data.toString("base64") } });
    await check(200, "completed", { patch: { dataBase64: data.subarray(0, -1).toString("base64") },
      output: { current_job_title: "合成" } });
    await check(502, "failed", { upstream: 0 });
    await check(502, "failed", { upstream: 429 });
    await check(503, null, { failedRpc: "is_allowlisted", rpcStatus: 0 });
    await check(503, null, { failedRpc: "is_allowlisted" });
    await check(503, null, { failedRpc: "reserve_ai_usage_v2" });
    await check(503, "completed", { failedRpc: "finalize_ai_usage", output: { current_job_title: "合成" } });
    await check(502, "failed", { upstream: 403, failedRpc: "finalize_ai_usage", rpcStatus: 0 });
  }
}
console.log("Synthetic Edge checks passed");

async function checkConversation(check) {
  const safe = { mirror: "synthetic-mirror", questions: ["何を大事にしたいですか？"],
    next_step_words: "synthetic-next", caution: "synthetic-caution" };
  const user = text => ({ role: "user", text });
  const assistant = text => ({ role: "assistant", text });
  const item = item_key => ({ topic: "item", item_key });
  const amount = { kind: "amount", field_key: "monthly_saving", yen: 1234567 };
  const choice = { kind: "choice", field_key: "family", choice_codes: ["partner", "children"] };
  const step = { kind: "text", field_key: "next_step", text: "synthetic-proposal" };
  const completed = async (patch, proposal, expected = proposal ?? null) => {
    const { result } = await check(200, "completed", { patch, output: { ...safe, proposal } });
    assert.deepEqual(result, { ...safe, proposal: expected });
  };
  for (const patch of [
    { topic: undefined }, { topic: "entrance" }, { topic: "unknown" }, { topic: 1 },
    item(undefined), item(null), item("invalid"), item("constructor"), item(["age"]),
    { item_key: "family" }, { history: "private" }, { history: [assistant("最後は本人")] },
    { numbers: {} }, { numbers: { invalid: 1, current_income_yen: -1 } }, { consent: false },
  ]) await check(400, null, { patch });
  for (const topic of ["monthly_step", "target_income", "living", "assets"])
    await completed({ topic, item_key: null, history: undefined }, null);
  for (const field of fields.FIELD_KEYS) await completed(item(field), undefined);

  const numbers = Object.fromEntries(["current_income_yen", "required_income_yen", "target_income_yen",
    "income_gap_yen", "current_assets_yen", "monthly_saving_yen", "projected_assets_10y_yen",
    "target_assets_yen", "asset_gap_yen"].map((k, i) => [k, 1234567 + i]));
  const words = Object.fromEntries(["scene", "origin", "decision_earn", "decision_use", "decision_time",
    "decision_goal"].map(k => [k, "synthetic-" + k]));
  const recent = Array.from({ length: 39 }, (_, i) => i % 2 ? user("発言" + i) : assistant("返事" + i));
  const long = "あ".repeat(1999) + "🌱";
  const history = [user("切り捨てた金額は80万円"), ...recent,
    { role: "system", text: "75万円" }, null, user(1), { ...user(long + "90万円"), private: "private" }];
  const patch = { history, numbers: { ...numbers, other: 999 }, words: { ...words, private: "private" } };
  await check(200, "completed", { patch, output: safe, model: "synthetic-override",
    inspectRequest(context, schema) {
      assert.deepEqual(context, { topic: "monthly_step", item_key: null, numbers, words,
        history: [...recent, user(long)] });
      assert.deepEqual(Object.keys(schema.properties).sort(),
        ["caution", "mirror", "next_step_words", "proposal", "questions"]);
      assert.equal(schema.properties.proposal.nullable, true);
      assert.deepEqual(Object.keys(schema.properties.proposal.properties).sort(),
        ["choice_codes", "field_key", "kind", "text", "yen"]);
    },
  });
  for (const yen of [800000, 750000, 900000, 999]) await completed(patch, { ...amount, yen }, null);
  const dialogue = { history: [user("以前は￥３００，０００"), assistant("55万円"), user("今は４０万円")],
    words: { scene: "合成の70万円" } };
  for (const yen of [300000, 400000]) await completed(dialogue, { ...amount, yen });
  for (const yen of [550000, 700000]) await completed(dialogue, { ...amount, yen }, null);

  const units = { history: [user("￥４０万円と1.13万円")] };
  await completed(units, { ...amount, yen: 40 }, null);
  for (const yen of [400000, 11300]) await completed(units, { ...amount, yen });
  await check(200, "completed", { patch: units, output: { mirror: "￥４０万円と11,300円です。" } });

  const fallback = {
    mirror: "数字と言葉、受け取りました。ギャップは事実としてここに置いておきます。",
    questions: ["どうしたいか、一番大事なのはどれですか？", "まず何から決めると動き出せそうですか？"],
    next_step_words: "決めたことを一つ、「やること」に書いてみてください。",
    caution: null,
  };
  // 束7A 第二レビュー修正（ラウンド1）への反映。共有検査の集合と Edge の返却値を照合。
  const rejectedText = async (patch, output) => {
    const reply = await check(200, "failed", { patch, output: { ...safe, ...output }, expectedCalls: 2 });
    assert.deepEqual(reply.result, fallback);
  };
  const amountsFrom = text => [...shared.coachAmounts({}, shared.coachHistory([user(text)]))];

  // 束7A 再々レビュー修正（ラウンド3）への反映。S1: 年月や別の金額を円の端数にしない。
  const acceptedAmount = async (patch, yen, inspectRequest) => {
    const output = { ...safe, mirror: yen.toLocaleString("en-US") + "円ですね", proposal: { ...amount, yen } };
    const reply = await check(200, "completed", { patch, output, inspectRequest });
    assert.deepEqual(reply.result, output);
  };
  for (const [text, expected, fused] of [
    ["￥40万 3年後に見直す", [400000], 400003],
    ["￥40万\n2026年の目標です", [400000], 402026],
    ["￥40万\n20万円", [400000, 200000], 400020],
    ["来年は￥40万 12月に確認", [400000], 400012],
    ["￥４０万　３か月後", [400000], 400003],
    ["2026年4月に￥40万 5日まで", [400000], 400005],
    ["3年後は￥40万 2人分", [400000], 400002],
    ["￥40万3年後", [400000], 400003],
    ["￥40万 4つの予定", [400000], 400004],
    ["￥40万 3名分", [400000], 400003],
    ["￥40万 2026/04/01に更新", [400000], 402026],
    ["￥40万 1.5万円", [400000, 15000], 400001.5],
    ["￥40万 20万5,000円", [400000, 205000], 400020],
    ["￥1億 2,000万 6月の予定", [120000000], 120000006],
    ["￥1億 3年後", [100000000], 100000003],
    ["￥40万 2億円", [400000, 200000000], 400002],
    // 束7A 再検収修正（ラウンド4）への反映。空白を挟んだ裸の数字は後続の文脈を問わず別扱い。
    ["￥40万 3", [400000], 400003],
    ...["、次へ", "。", "！", "？", ",", "!", "?", "）", "」", "』",
      "を確認", "と比較", "は", "が", "の", "で", "に", "へ",
      "から", "まで", "ほど", "くらい", "ぐらい", "以上", "以下", "前後",
    ].map(ending => ["￥40万 3" + ending, [400000], 400003]),
    ["¥２億　３４５", [200000000], 200000345],
    ["￥1億 2,000万\n5,000", [120000000], 120005000],
  ]) {
    assert.deepEqual([...shared.extractAmountsYen(text)], expected, text);
    const patch = { history: [user(text)] };
    const allowed = shared.coachAmounts({}, shared.coachHistory(patch.history));
    assert.deepEqual([...allowed], expected, text);
    for (const yen of expected) await acceptedAmount(patch, yen);
    await completed(patch, { ...amount, yen: fused }, null);
    const quote = fused.toLocaleString("en-US") + "円";
    assert.deepEqual([...shared.unknownAmounts(quote, allowed)], [fused], text);
    await rejectedText(patch, { mirror: quote });
    await rejectedText(patch, { proposal: { ...step, text: quote } });
    if (Number.isSafeInteger(fused)) {
      await acceptedAmount({ history: [...patch.history, user("別の金額は" + quote)] }, fused);
    }
  }
  assert.deepEqual(amountsFrom("￥40万 2026.04.01に更新"), [400000]);
  const years = user("￥40万 3年後に見直す");
  await acceptedAmount({ history: [user("400,003円も記録"), years] }, 400003);
  await check(200, "completed", { patch: { history: [years, user("別に400,003円です")] },
    output: { ...safe, proposal: { ...step, text: "400,003円を確認する" } } });
  await check(200, "completed", { patch: { history: [years] }, output: { mirror: "約401,000円" } });
  await check(200, "completed", { patch: { history: [user("￥40万")] }, output: { mirror: "400,003円" } });
  await rejectedText({ history: [years, assistant("400,003円"), user("確認")] }, { mirror: "400,003円" });
  // 材料の計算値やAI発言は「本人が別に明示した」ことの根拠にはしない。
  await rejectedText({ history: [years], numbers: { required_income_yen: 400003 } },
    { proposal: { ...step, text: "400,003円を確認" } });
  await completed({ history: [years] }, { ...amount, yen: 401000 }, null);
  assert.deepEqual(amountsFrom("2026年の目標は￥40万 その後に¥20,000と3万円"), [400000, 20000, 30000]);
  assert.deepEqual(amountsFrom("￥40万 3年後に見直す。￥40万 20万円"), [400000, 200000]);

  // 空白があっても円接尾がある場合と、空白なしで直結した端数は従来どおり。
  for (const text of ["￥40万 3円", "￥40万3"]) {
    assert.deepEqual(amountsFrom(text), [400003]);
    await acceptedAmount({ history: [user(text)] }, 400003);
  }

  // S2: 金額の直後から単語の末尾まで境界を動かす。見えていない部分は送信しない。
  const atBoundary = (phrase, position) => {
    const pad = "あ".repeat(2000 - Array.from(phrase.slice(0, position)).length);
    const patch = { history: [user(pad + phrase)] };
    const inspect = context => assert.deepEqual(context.history, [user(pad + phrase.slice(0, position))]);
    return { patch, inspect };
  };
  for (const word of ["万が一に備える", "万全を期す", "万年筆を買う"]) {
    for (const gap of ["\n", " "]) {
      const phrase = "¥12345" + gap + word;
      assert.deepEqual(amountsFrom(phrase), [12345]);
      for (let i = 6; i <= 10; i++) {
        const { patch, inspect } = atBoundary(phrase, i);
        assert.deepEqual(amountsFrom(patch.history[0].text), [12345], phrase + i);
        await acceptedAmount(patch, 12345, inspect);
        await completed(patch, { ...amount, yen: 123450000 }, null);
        await rejectedText(patch, { mirror: "123,450,000円" });
      }
    }
  }
  for (const phrase of ["¥12345万", "¥12345万円"]) {
    await acceptedAmount({ history: [user(phrase)] }, 123450000);
  }

  for (const [phrase, expected] of [["￥40万 3年後に見直す", [400000]], ["￥40万\n20万円", [400000, 200000]]]) {
    for (let i = 4; i <= phrase.length; i++) {
      const { patch, inspect } = atBoundary(phrase, i);
      assert.deepEqual(amountsFrom(patch.history[0].text), i === phrase.length ? expected : [400000]);
      await acceptedAmount(patch, 400000, inspect);
    }
  }

  // S3: 千を含む表記は換算せず全体を読み飛ばす。後ろの独立した金額は残す。
  for (const phrase of ["￥5万5千円", "￥5万5千500円", "5万5千500円", "¥５千５００円",
    "￥1億2千万500円", "3億5千万円", "￥5万 5千 500円", "千500円", "￥5万千500円"]) {
    assert.deepEqual([...shared.extractAmountsYen(phrase)], [], phrase);
    assert.deepEqual([...shared.unknownAmounts(phrase, [])], [], phrase);
    for (let i = 1; i <= phrase.length; i++) {
      const { patch, inspect } = atBoundary(phrase, i);
      assert.deepEqual(amountsFrom(patch.history[0].text), [], phrase + i);
      await completed(patch, { ...amount, yen: 50005 }, null);
      await completed(patch, { ...amount, yen: 500 }, null);
      await check(200, "completed", { patch, output: safe, inspectRequest: inspect });
    }
  }
  const unsupported = { history: [user("￥5万5千500円")] };
  await rejectedText(unsupported, { mirror: "500円" });
  await rejectedText(unsupported, { proposal: { ...step, text: "50,005円" } });
  assert.deepEqual(amountsFrom("1万円と￥5万5千500円、別に600円"), [10000, 600]);
  await acceptedAmount({ history: [user("￥5万5千500円と600円")] }, 600);

  // S4: 読点や「という」が続く問いの引用を全5箇所で通す。後続の独立した勧めは弾く。
  for (const text of ["転職するのがおすすめですか、というご質問ですね", "転職すべきですかというご質問ですね",
    "年収を上げるべきでしょうか、という問いですね", "積立を増やすのがおすすめですかというご質問ですね"]) {
    assert.equal(shared.hasCoachDirective(text), false);
    for (const part of [{ mirror: text }, { questions: [text] }, { next_step_words: text },
      { caution: text }, { proposal: { ...step, text } }]) {
      const output = { ...safe, proposal: step, ...part };
      assert.deepEqual((await check(200, "completed", { output })).result, output);
    }
    await rejectedText({}, { mirror: text + "。転職するのがおすすめですから、準備を始めてください。" });
  }

  // 束7A 再レビュー修正（ラウンド2）への反映。R1: 円を省いた¥表記も全額だけを扱う。
  for (const [text, total, first] of [
    ["￥1億2,000万", 120000000, 1], ["￥5万5,000", 55000, 5], ["￥40万", 400000, 40],
    ["¥１億２，０００万５，０００", 120005000, 1], ["今月は￥1.13万です", 11300, 1],
    ["￥40 万を貯める", 400000, 40],
  ]) {
    assert.deepEqual([...shared.extractAmountsYen(text)], [total]);
    assert.deepEqual(amountsFrom(text), [total]);
    assert.deepEqual([...shared.unknownAmounts(text, [first])], [total]);
    const patch = { history: [user(text)] };
    await completed(patch, { ...amount, yen: first }, null);
    await completed(patch, { ...amount, yen: total });
    await check(200, "completed", { patch, output: { mirror: total + "円ですね" } });
    const onlyFirst = { numbers: { monthly_saving_yen: first } };
    await rejectedText(onlyFirst, { mirror: text });
    await rejectedText(onlyFirst, { proposal: { ...step, text } });
  }
  assert.deepEqual(amountsFrom("1億2,000万と5万5,000と40万"), []);
  assert.deepEqual(amountsFrom("￥5万5千円"), []);
  for (const yen of [5, 50005]) await completed({ history: [user("￥5万5千円")] }, { ...amount, yen }, null);
  assert.deepEqual(amountsFrom("￥40万と¥12,345と￥5万5,000円"), [400000, 12345, 55000]);

  // R2: 可視部分は同じ。続きが別の語なら許可し、金額の続きなら断片も補完額も許可しない。
  const visibleYen = "あ".repeat(1994) + "¥12345";
  const visibleOnly = context => assert.deepEqual(context.history, [user(visibleYen)]);
  for (const rest of ["\n万が一に備える", "\n万全を期す", "\n万年筆を買う", "万が一に備える", "\n備え"]) {
    const text = visibleYen + rest;
    assert.deepEqual(amountsFrom(text), [12345]);
    assert.deepEqual(amountsFrom("¥12345" + rest), [12345]);
    const output = { ...safe, mirror: "12,345円ですね", proposal: { ...amount, yen: 12345 } };
    const reply = await check(200, "completed", {
      patch: { history: [user(text)] }, output, inspectRequest: visibleOnly,
    });
    assert.deepEqual(reply.result, output);
  }
  const lineEnd = "あ".repeat(1993) + "¥12345\n";
  assert.deepEqual(amountsFrom(lineEnd + "万年筆を買う"), [12345]);
  assert.deepEqual(amountsFrom(lineEnd + "万円"), []);
  for (const [rest, total] of [
    ["\n万円", 123450000], ["\n万5,000円", 123455000], ["\n億2,000万", 1234520000000],
    ["万", 123450000], ["億", 1234500000000],
  ]) {
    const text = visibleYen + rest;
    assert.deepEqual(amountsFrom(text), []);
    const patch = { history: [user(text)] };
    for (const yen of [12345, total]) await completed(patch, { ...amount, yen }, null);
    await check(200, "completed", { patch, output: safe, inspectRequest: visibleOnly });
    await rejectedText(patch, { mirror: "12,345円ですね" });
  }

  // S5: R2のテスト値訂正。億単独に2,000万円を足す。全体が見える場合のみ採用。
  const full = "¥12345\n億2,000万";
  const fullYen = 12345 * 100000000 + 2000 * 10000;
  assert.deepEqual(amountsFrom(full), [fullYen]);
  await acceptedAmount({ history: [user(full)] }, fullYen);
  for (let i = 1; i < full.length; i++) {
    const { patch } = atBoundary(full, i);
    assert.deepEqual(amountsFrom(patch.history[0].text), []);
    await completed(patch, { ...amount, yen: fullYen }, null);
  }

  // M1: 末尾と全額を取り違えない。末尾だけが材料にあっても未知の複合金額は再生成する。
  for (const [text, total, tail] of [
    ["月5万5,000円", 55000, 5000], ["1億2,000万円", 120000000, 20000000],
    ["￥１億２，０００万５，０００円", 120005000, 5000], ["2億 345円", 200000345, 345],
    ["1億1.13万円", 100011300, 11300],
  ]) {
    assert.deepEqual([...shared.extractAmountsYen(text)], [total]);
    assert.deepEqual(amountsFrom(text), [total]);
    const patch = { history: [user(text)] };
    await completed(patch, { ...amount, yen: total });
    await completed(patch, { ...amount, yen: tail }, null);
    await check(200, "completed", { patch, output: { mirror: total + "円ですね" } });
    await check(200, "completed", { patch: { numbers: { monthly_saving_yen: total } }, output: { mirror: text } });
    const onlyTail = { numbers: { monthly_saving_yen: tail } };
    await rejectedText(onlyTail, { mirror: text });
    await rejectedText(onlyTail, { proposal: { ...step, text } });
  }
  assert.deepEqual([...shared.extractAmountsYen("￥40万円と1.13万円、¥12,345、1億円、25円")],
    [400000, 11300, 12345, 100000000, 25]);

  assert.deepEqual(amountsFrom("1万0.5円"), []);
  await rejectedText({ history: [user("1万0.5円")] }, { mirror: "10,000円" });
  await rejectedText({ numbers: { target_assets_yen: 120000000 } },
    { mirror: "1億", questions: ["2,000万円ですか？"] });

  // M2: 数字・単位の途中で残った断片と、制限外の続きで補完した値の双方を除外。
  for (const [prefix, rest, fragment, total] of [
    ["￥４０", "万円", 40, 400000], ["¥12345", "6", 12345, 123456],
    ["¥1234", "56", 1234, 123456], ["¥12,", "345", 12, 12345],
    ["￥１", "．１３万円", 1, 11300], ["¥1億2", "000万円", 1, 120000000],
    ["¥1億", " 2,000万円", 1, 120000000], ["¥1億 2,000万 ", "3円", 1, 120000003],
    ["¥55", "円", 55, 55], ["¥40 ", " 万円", 40, 400000],
  ]) {
    const visible = "あ".repeat(2000 - prefix.length) + prefix;
    const text = visible + rest;
    assert.deepEqual(amountsFrom(text), []);
    const patch = { history: [user(text)] };
    for (const yen of [fragment, total]) await completed(patch, { ...amount, yen }, null);
    await check(200, "completed", { patch, output: safe, inspectRequest(context) {
      assert.deepEqual(context.history, [user(visible)]);
    } });
  }
  for (const text of ["¥12345", "あ".repeat(1994) + "¥12345", "あ".repeat(1994) + "¥12345です",
    "🌱".repeat(1993) + "12,345円です", "12,345円" + "あ".repeat(1990) + "￥４０万円"]) {
    assert.deepEqual(amountsFrom(text), [12345]);
    await completed({ history: [user(text)] }, { ...amount, yen: 12345 });
  }

  // m3: ゼロは本文でも提案でも完全一致だけ。近い正の金額からもゼロは導かない。
  const zero = { ...amount, yen: 0 };
  const onlyZero = { numbers: { monthly_saving_yen: 0 } };
  for (const patch of [onlyZero, { history: [user("今月は0円でした")] }]) {
    const output = { ...safe, mirror: "今月は0円ですね", proposal: zero };
    assert.deepEqual((await check(200, "completed", { patch, output })).result, output);
  }
  await rejectedText(onlyZero, { mirror: "5,000円" });
  await completed(onlyZero, { ...amount, yen: 5000 }, null);
  const small = { numbers: { monthly_saving_yen: 5000 } };
  await rejectedText(small, { mirror: "0円" });
  await completed(small, zero, null);
  await check(200, "completed", { patch: small, output: { mirror: "6,000円" } });

  // m2: 「でしょうか？」を含む引用は再生成なし。引用の後の直接の勧めは検出する。
  for (const text of ["『転職した方がいいでしょうか？』というご質問ですね",
    "『積立を増やすのがおすすめですか？』というご質問ですね",
    "『転職するのがおすすめですか？』とお考えなのですね",
    "『転職すべきでしょうか？』とお考えなのですね", "『転職するのがおすすめでしょうか？』という問いですね"]) {
    assert.equal(shared.hasCoachDirective(text), false);
    const output = { ...safe, mirror: text, proposal: { ...step, text } };
    assert.deepEqual((await check(200, "completed", { output })).result, output);
    await rejectedText({}, { mirror: text + "。転職すべきです。" });
  }
  // m1: 名詞化＋助詞の各組み合わせを既存の陽性と同じ全5箇所で検査。
  const recommendations = [
    // R3: 「ですから」は疑問ではない。再レビューの原文2文も全5箇所で検査する。
    "積立を増やすのがおすすめですから、今月から始めてください。",
    "転職するのがおすすめですから、準備を始めてください。",
    "転職すべきですから、準備を始めてください。",
    "積立を増やすのがおすすめです", "年収を上げるのがおすすめです",
    "転職するのがおすすめです", "副業を始めることがおすすめです", "転職するのをおすすめします",
    "副業を始めるのがおすすめです", "独立するのがおすすめです", "起業することがおすすめです",
    "転職することがおすすめです", "起業するのがおすすめです", "副業を始めることをおすすめします",
    "転職することをお勧めします", "独立するのがお薦めです", "副業を始めるのを推奨します",
    "年収を増やすのがおすすめです", "転職することをおすすめします", "独立がおすすめです",
  ];
  for (const text of [...recommendations, "55万円", "年収を増やしましょう", "積み立てを増やしてください。",
    "貯蓄を増やしたほうがいい", "収入を上げるべきです", "積立を月40万円に上げましょう",
    "転職すべきです", "独立をおすすめします", "起業したほうがいいです", "副業を始めましょう",
    "副業の開始をおすすめします", "副業を始めたほうがいいと思います。"]) {
    for (const bad of [{ mirror: text }, { questions: ["何から？", text] },
      { next_step_words: text }, { caution: text }, { proposal: { ...step, text } }]) {
      const { result } = await check(200, "failed", { patch: dialogue, expectedCalls: 2,
        output: { ...safe, proposal: step, ...bad } });
      assert.deepEqual(result, fallback);
    }
  }
  await check(200, "completed", { output: {
    mirror: "「転職すべきです」と言われたのですね。",
    questions: ["年収を上げるべきですか？という問いの背景には何がありますか？"],
  } });
  const reflection = { mirror: "収入を増やしたいと考えているのですね。以前は30万円、今は40万円です。",
    questions: ["転職や独立についてどう思いますか？", "積立で大切なことは何ですか？", "副業を始めたいですか？"],
    next_step_words: "年収は1,234,567円です。", caution: null, proposal: null };
  assert.deepEqual((await check(200, "completed", { patch: dialogue, output: reflection })).result, reflection);
  assert.deepEqual((await check(200, "completed", { output: { mirror: "転職すべきです" },
    expectedCalls: 2, retryOutput: safe })).result, { ...safe, proposal: null });
  const huge = "字".repeat(2100);
  const clipped = (await check(200, "completed", { output: { mirror: huge, next_step_words: huge,
    questions: [null, huge, huge, huge, huge], caution: huge } })).result;
  assert.deepEqual(clipped, { mirror: huge.slice(0, 2000), next_step_words: huge.slice(0, 1000),
    questions: Array(3).fill(huge.slice(0, 500)), caution: huge.slice(0, 500), proposal: null });

  await completed(item("next_step"), step);
  await completed(item("family"), choice);
  for (const field_key of ["family", "region", "work_style", "housing", "wish_car", "wish_travel",
    "wish_education", "education_abroad", "wish_oldage", "wish_big", "income_after_60"]) {
    for (const code of fields.FIELD_CODE_RULES[field_key].codes)
      await completed(item(field_key), { ...choice, field_key, choice_codes: [code] });
  }
  for (const field_key of ["current_income", "current_assets", "monthly_saving", "monthly_living",
    "target_income", "target_assets", "pension_monthly", "spouse_income"])
    await completed(item(field_key), { ...amount, field_key });
  await completed(item("region"), choice, null);
  for (const proposal of [
    { ...choice, field_key: "route", choice_codes: ["transfer"] },
    { ...choice, field_key: "income_growth", choice_codes: ["declining"] },
    { ...choice, choice_codes: ["employee"] }, { ...choice, choice_codes: ["partner", "alone"] },
    { ...choice, choice_codes: ["children", "children"] }, { ...choice, choice_codes: [] },
    { ...choice, field_key: "region", choice_codes: ["regional_city", "greater_tokyo"] },
    { ...amount, yen: 1234568 }, { ...amount, yen: "1234567" }, { ...amount, field_key: "age" },
    { ...amount, field_key: "milestone_1_assets" }, { ...amount, choice_codes: ["other"] },
    { ...step, text: " " }, { ...step, month: "2030-01" }, { ...step, field_key: "scene" },
    { ...step, field_key: "chat_sentence" }, { ...step, origin: "document_actual" },
    { ...step, state: "confirmed" }, { ...step, candidate_id: key }, [amount, step], {}, false,
  ]) await completed({}, proposal, null);

  await check(401, null, { auth: false });
  await check(503, null, { configured: false });
  await check(502, "failed", { unreadable: true });
  await check(502, "failed", { output: { proposal: choice } });
  await check(502, "failed", { output: [] });
  await check(502, "failed", { upstream: 0 });
  await check(502, "failed", { upstream: 429 });
  await check(503, null, { failedRpc: "is_allowlisted", rpcStatus: 0 });
  await check(503, null, { failedRpc: "is_allowlisted" });
  await check(503, null, { failedRpc: "reserve_ai_usage_v2" });
  await check(503, "completed", { failedRpc: "finalize_ai_usage", output: { ...safe, proposal: step } });
  await check(503, "failed", { failedRpc: "finalize_ai_usage", rpcStatus: 0, expectedCalls: 2,
    output: { ...safe, proposal: { ...step, text: "800万円" } } });
}

// 束7C。共通の予約・確定・ログ・履歴検査を両話題に通し、入口の例外だけを追加する。
async function checkEntrance(check) {
  const ask = { question_key:"age", question_heading:"今の年齢", help:"合成の質問", why:"合成の理由", answers:[] };
  const patch = { topic:"entrance", item_key:null, entrance:ask, numbers:{}, words:{} };
  const safe = { mirror:"合成の返事", questions:[], next_step_words:"", caution:null, proposal:null };
  const fallback = {
    mirror:"聞かれたことに、うまく答えられませんでした。",
    questions:["別の聞き方で、もう一度聞いてみますか？"],
    next_step_words:"分からないところは、分からないままでかまいません。閉じれば、元の画面に戻れます。",
    caution:"この返事は、今月の回数に数えません。", proposal:null,
  };
  // 束7C修正ラウンド1 m1。正しい入口文脈を添えても他の話題には数字が必要。check が予約0を検証する。
  for (const topic of ["monthly_step","target_income","living","assets","item"])
    await check(400,null,{patch:{...patch,topic,item_key:topic==="item"?"family":null}});
  for (const item_key of [undefined, "age", false]) await check(400,null,{patch:{...patch,item_key}});
  for (const entrance of [undefined,null,[],{}, {...ask,question_key:"constructor"}, {...ask,question_key:"education_abroad"},
    {...ask,question_key:null}, {...ask,question_key:undefined}, {...ask,question_heading:"あ".repeat(101)},
    {...ask,question_heading:0}, {...ask,help:null}, {...ask,why:[]}, {...ask,answers:{}},
    {...ask,answers:[{key:"age",heading:null,text:"合成"}]}])
    await check(400,null,{patch:{...patch,entrance}});
  for (const result of ["limit","rate","busy"]) await check(result==="busy"?409:429,null,{patch,result});
  for (const question_key of questionKeys) {
    const entrance = {...ask,question_key};
    await check(200,"completed",{patch:{...patch,entrance,numbers:undefined,words:undefined},output:safe,
      inspectRequest(c) { assert.deepEqual(c.entrance,entrance); assert.deepEqual(c.numbers,{}); assert.deepEqual(c.words,{}); }});
  }
  for (const proposal of [{field_key:"family",kind:"choice",choice_codes:["alone"]},
    {field_key:"next_step",kind:"text",text:"転職すべきです。900万円"}]) {
    const response = await check(200,"completed",{patch:{...patch,entrance:{question_key:null,answers:[]}},
      output:{...safe,proposal},inspectRequest(c) {
        assert.deepEqual(c.entrance,{question_key:null,question_heading:null,why:null,help:null,answers:[]});
      }});
    assert.deepEqual(response.result,safe);
  }
  const answer = {key:"current_income",heading:"今の年収",text:"年420万円"};
  const long = "合".repeat(1999)+"🌱";
  const clipped = "文".repeat(498)+"￥5";
  const rows = [{...answer,key:"invalid",text:"99万円"},null,{...answer,text:42},
    {...answer,private:"synthetic-private-text"}, {...answer,text:clipped+"万円"},
    ...Array.from({length:14},(_,i)=>({...answer,text:String(i)}))];
  const history = Array.from({length:40},(_,i)=>({role:i%2?"user":"assistant",text:i%2?"月20万円":"70万円"}));
  history[39].text=long+"100万円";
  const full = {...patch, history:[{role:"user",text:"80万円"},...history],
    numbers:{current_income_yen:330000,private:1},words:{scene:"合成",secret:"合成"},
    entrance:{...ask,why:long+"extra",help:"55万円",answers:rows,private:"合成"}};
  await check(200,"completed",{patch:full,output:{...safe,mirror:"年420万円、月20万円"},inspectRequest(c) {
    assert.deepEqual(c.history,[...history.slice(0,39),{role:"user",text:long}]);
    assert.deepEqual(c.numbers,{current_income_yen:330000});
    assert.deepEqual(c.words,{scene:"合成"});
    assert.deepEqual(c.entrance,{...ask,why:long,help:"55万円",answers:[
      // M1。直接渡された長文も、500文字で切れる金額の開始位置までを厳密に照合する。
      answer,{...answer,text:"文".repeat(498)},...rows.slice(5,18)]});
  }});
  await entranceRoundTrip(check,safe,fallback);
  await entranceUsage(check,patch,safe,fallback);
  const invalid = {mirror:"999万円"};
  for (const output of [invalid, ...["5円","33万円","55万円","70万円","80万円","99万円","100万円",
    "年収を増やしましょう","転職するのがおすすめです"].map(mirror=>({mirror}))]) {
    const reply = await check(200,"failed",{patch:full,output,expectedCalls:2});
    assert.deepEqual(reply.result,fallback);
  }
  await check(200,"completed",{patch,output:invalid,retryOutput:safe,expectedCalls:2});
  const failed = await check(503,"failed",{patch,output:invalid,expectedCalls:2,failedRpc:"finalize_ai_usage"});
  assert.equal(failed.result,undefined);
  await check(502,"failed",{patch,output:{proposal:{}}});
  await check(502,"failed",{patch,upstream:500});
}

// 束7C修正ラウンド1 M1。実際の entranceTopic → coach → JSON → Edge → 表示検査。
// 合成の吹き出し文を渡す。元のJSオブジェクトや非送信の記号キーをEdgeに渡さない。
async function entranceRoundTrip(check,safe,fallback) {
  const plan=sharedModule("coachPlan",{
    "./coachCheck":shared, "./fieldDisplay":{fieldDisplay:f=>({value:f.display})},
    "./fieldDefinitions":{questions:{family:{heading:"今の家族"}}},
  });
  let sent;
  const api=sharedModule("api",{
    "./coachCheck":shared, "./submission":sharedModule("submission"),
    "./supabase":{supabase:{functions:{invoke:async(name,{body})=>{
      assert.equal(name,"coach");
      sent=JSON.parse(JSON.stringify(body));
      return {data:{result:safe},error:null};
    }}}},
  });
  const prefix="合".repeat(498);
  for (const [display,visible,spoken,amount,permitted] of [
    [prefix+"￥5万円",prefix,"質問","5円",false],
    [prefix+"￥5万円",prefix,"別に5円","5円",true],
    [prefix+"5円です",prefix+"5円","質問","5円",true],
    [prefix+"￥5",prefix+"￥5","質問","5円",true],
    [prefix+"￥5です",prefix+"￥5","質問","5円",true],
    ["🌱".repeat(496)+"￥5万5,000","🌱".repeat(496),"質問","5万5円",false],
    ["420万円"+"合".repeat(493)+"￥5万円","420万円"+"合".repeat(493),"質問","420万円",true],
    ["合".repeat(493)+"￥40万3￥5万円","合".repeat(493)+"￥40万","質問","40万円",true],
    ["合".repeat(495)+"￥40万3年","合".repeat(495)+"￥40万","質問","40万円",true],
  ]) {
    const topic=plan.entranceTopic({key:null,single:false},{log:["family"],defs:{},status:{review:[]},
      fields:{family:{state:"confirmed",origin:"direct",display}}});
    const history=shared.coachHistory([{role:"user",text:spoken}]);
    const allowed=shared.entranceAmounts(topic.entrance.answers,history);
    await api.coach(send=>send(),topic,null,history,key);
    assert.deepEqual(sent.entrance.answers,[{key:"family",heading:"今の家族",text:visible}]);
    assert.deepEqual([...shared.entranceAmounts(sent.entrance.answers,history)],[...allowed]);
    const output={...safe,mirror:amount};
    assert.equal(shared.inspectEntranceResult(output,allowed).status,permitted?"ok":"retry");
    for (const text of new Set([visible,display])) {
      const entrance={...sent.entrance,answers:[{...sent.entrance.answers[0],text}]};
      const {result}=await check(200,permitted?"completed":"failed",{patch:{...sent,entrance},output,
        expectedCalls:permitted?1:2,inspectRequest(c){assert.deepEqual(c.entrance,sent.entrance);}});
      assert.deepEqual(result,permitted?output:fallback);
      assert.equal(shared.entranceReply(result,allowed).fallback,!permitted);
    }
  }
}


// 束7C修正ラウンド4への反映（契約変更に伴う期待値の置き換え）。
// 旧M2・R1・F1の一律再生成を、残った文の全文と確定結果の検査に置き換える。
// check は予約1件、生成回数、確定1件、その順序と共有検査・Edge の一致を照合する。
async function entranceUsage(check, patch, safe, fallback) {
  const empty = {...safe, mirror:""};
  const single = text => [{mirror:text}, {questions:[text]}, {next_step_words:text}, {caution:text}]
    .map(part => ({...empty, ...part}));
  const first = {...empty, mirror:"この返事は、今月の回数に数えません"};
  const ask = {...patch, history:[{role:"user", text:"この相談の回数について教えてください。"}]};
  const display = result => [result.mirror, ...result.questions, result.next_step_words].filter(Boolean).join("\n");

  async function completed(input, output, expected, initial) {
    const {result} = await check(200, "completed", {patch:input, output:initial ?? output,
      retryOutput:output, expectedCalls:initial ? 2 : 1});
    assert.deepEqual(result, expected, JSON.stringify(output));
    assert.equal(result.caution, null);
    const reply = shared.entranceReply(result, []);
    assert.equal(reply.fallback, false);
    assert.equal(reply.text, display(expected));
    // 画面側で未処理の応答を再検査しても同じ表示。正規定型だけは全欄一致で別経路になる。
    if (output !== fallback) assert.equal(shared.entranceReply(output, [])?.text, reply.text);
  }

  async function exhausted(input, output, retryOutput = output) {
    for (const raw of [output, retryOutput]) {
      assert.equal(shared.inspectEntranceResult(raw, []).status, "retry", JSON.stringify(raw));
      assert.equal(shared.entranceReply(raw, []), null);
    }
    const args = {patch:input, output, retryOutput, expectedCalls:2};
    const {result} = await check(200, "failed", args);
    assert.deepEqual(result, fallback);
    const reply = shared.entranceReply(result, []);
    assert.equal(reply.fallback, true);
    assert.equal(reply.text, display(fallback)+"\n"+fallback.caution);
    return args;
  }

  async function unconfirmed(args) {
    const failed = await check(503, "failed", {...args, finalizeResult:false});
    assert.deepEqual(failed, {error:"利用記録を確認できませんでした。時間をおいて、もう一度試してください。"});
  }

  const before = "旅費を整理します。";
  const after = "帰省の予定はありますか？";
  function mixed(text) {
    // 句点なしの旧変種は末尾に置き、正常文と一文に連結しない。
    const prose = /[。！]$/.test(text) ? before + text + after : before + after + text;
    return [
      [{...empty, mirror:prose}, {...empty, mirror:before+after}],
      [{...empty, questions:[before,text,after]}, {...empty, questions:[before,after]}],
      [{...empty, next_step_words:prose}, {...empty, next_step_words:before+after}],
      [{...safe, caution:prose}, safe],
    ];
  }

  // モデルが定型の全欄を生成しても、その caution は消え、通常の本文だけで完了する。
  await completed(patch, fallback, {...fallback, caution:null});
  for (const caution of ["今回は家賃を生活費に含めません。","旅行の回数は往復で数えます。"]) {
    await completed(patch, {...safe,caution}, safe);
    await completed(patch, {...empty,mirror:caution}, {...empty,mirror:caution});
  }
  const claim = "月30回の上限に含まれません。";
  const r1 = [
    claim, "この返信は、月３０回の制限の対象外です。", "この返事で、今月あと何回聞けるかは変わりません。",
    "この回答は利用制限の対象になりません。",
    fallback.caution, "この返事は、今月の回数に数えません", "この返事は今月の回数に数えません。",
    "この返事は、\u200b今月の回数に数えません。",
    "月間３０回の利用枠には入りません。", "この応答は回数制限の対象ではありません。",
    "今月の残りの相談回数に影響しません。", "この返答は１回としてカウントしません。",
    "この返信で今月あと何回質問できるかは変わらないです。", "この回答は今月の枠を消費します。",
    "月に30回までの上限の対象とはなりません。", "今月の利用上限30回には含まれません。",
    "この返事は回数に含みません。", "今月聞ける回数は変わりません。", "この返事は今月分には数えられません。",
    "今回の相談は、今月の回数には一切含まれません。", "この返事は１回分の利用にはカウントしません。",
    "今月はあと何回まで聞けるかは変わりません。", "今月の利用回数には、このやり取りは含まれません。",
    "この返事で、今月の残り回数はそのままです。",
    "この返事は１回には含まれません。", "この返事で、今月の残りは減りません。", "月30回までの利用に含まれません。",
  ];
  const leaks = [
    "この返事は、今月の利用回数にはいっさい含まれません。",
    "この返信は、月30回の制限の対象から外れます。",
    "この返事で、今月あと何回聞けるかは少しも変わりません。",
    "この返事は、今月の利用回数（上限30回）には含まれません。",
  ];
  const claims = [
    "この返事は月30回の上限に含まれません。",
    "この回答は、月30回の利用制限の対象にはなりません。",
    "この返事で今月の残り回数は減りません。",
    "この返事は、今月の利用回数には一切含まれません。",
    ...leaks,
    // 同型の表記差と、相談枠が明確で主語を省いた説明。
    "この回は、回数にはまるでふくまれません。",
    "今回の返答は、今月のかいすうには一度もかぞえられません。",
    "この返事で今月の残り回数はわずかにもかわりません。",
    "相談の利用回数（今月の上限は30回）の対象からはずれます。",
    "今月あと何回質問できるかはまったく変わりません。",
    "月３０回の上限にはいっさい含まれません。",
    "この回答は、今月のご相談回数には決して含まれません。",
    "この返信は、月30回の利用制限からは除かれます。",
    "この返事は今月の相談の利用回数から除外されます。",
    "このへんじは、こんげつのりようかいすうにはいっさいふくまれません。",
    "この回答は、相談の利用枠（最大月30回）を使いません。",
    "この返事は、月30回のうちの1回に含まれません。",
  ];

  // 従来の主張は単独なら再生成、正常文と同居すればその文だけで1完了。
  for (const text of [...r1, ...claims, "この回答は 利用回数にカウントされません！","今回の相談で残り回数は減りません。"]) {
    for (const raw of single(text)) await exhausted(patch, raw);
    for (const [raw,expected] of mixed(text)) await completed(patch, raw, expected);
  }
  for (const raw of single(fallback.caution).slice(1)) await completed(patch, {...raw,mirror:safe.mirror}, safe);
  const oldFirst = {...empty,caution:first.mirror};
  await unconfirmed(await exhausted(patch, oldFirst, {...empty,caution:claim}));
  for (const raw of leaks.flatMap(single)) await unconfirmed(await exhausted(patch, oldFirst, raw));

  // 欄またぎ。caution に続きがある場合も、冒頭の断片を残さない。
  for (const split of [
    {...empty,mirror:"この返事は、今",questions:["月の回数に"],caution:"数えません。"},
    {...empty,mirror:"この返信は、月３",questions:["０回の制限の"],next_step_words:"対象",caution:"外です。"},
    {...empty,mirror:"この返",questions:["事は、今月の利用回"],next_step_words:"数（上限30回）には",caution:"いっさい含まれません。"},
    {...empty,mirror:"今月のチャッ",questions:["トの残り回"],next_step_words:"数は減りません。"},
  ]) {
    const args = await exhausted(patch, split);
    const failed = await check(503, "failed", {...args, failedRpc:"finalize_ai_usage"});
    assert.equal(failed.result, undefined);
    assert.ok(!JSON.stringify(failed).includes("数えません"));
    await completed(patch, {...safe,caution:"今回は家賃を生活費に含めません。"}, safe, split);
    await completed(patch, {...split,mirror:before+split.mirror}, {...empty,mirror:before});
  }

  // G1。12文×4欄。正常文と混在する初回、主張だけの初回からの再生成、2回とも空、確定不能。
  const g1 = [
    "この返事は、今月の残り回数から差し引かれません。",
    "この返事は、今月の残り回数から差引かれません。",
    "この返事は、今月の残り回数からさしひかれません。",
    "このへんじは、今月のご利用回数には、まったくふくまれません。",
    "この回答は今月の相談枠（上限は月３０回）には含まれません。",
    "この返信は、月３０回の制限のたいしょうがいです。",
    "今月のチャットの利用回数には含まれません。",
    "今月のチャットの残り回数は減りません。",
    "今月の相談の残り回数は変わりません。",
    "今月の相談回数からは差し引きません。",
    "相談の利用枠（今月は３０回）には含まれません。",
    "今月の相談回数には、けっして含まれません。",
  ];
  for (const text of g1) {
    for (const [i, [raw, expected]] of mixed(text).entries()) {
      const only = single(text)[i];
      await completed(ask, raw, expected);
      await completed(ask, raw, expected, only);
      await unconfirmed(await exhausted(ask, only));
    }
  }
  // G1 の各文字境界で欄を分けても、語尾・句点を含む断片が残らず、隣の正常文は残る。
  for (const text of g1) {
    for (let cut = 1; cut < text.length; cut++) {
      const raw = {...empty, mirror:before+text.slice(0,cut), next_step_words:text.slice(cut)+after};
      await completed(ask, raw, {...empty, mirror:before, next_step_words:after});
    }
  }
  await exhausted(ask, {...empty,mirror:g1[1]+"\u200b"});
  await exhausted(ask, {...empty,mirror:"この返事は今",questions:[g1[7]],next_step_words:"月の回数に数えません。"});
  await completed(ask, {...safe,questions:["なお、月30回の上限には含まれません。"]}, safe);
  // questions は文ではなく項目単位。正常な隣の項目・別欄、句読点、改行、小数を維持する。
  const intact = {...safe,mirror:"旅行は1.5日です！\n"+after,questions:[after],next_step_words:before};
  await completed(ask, {...intact,mirror:g1[1]+intact.mirror+g1[2], questions:[before+g1[7],after],
    next_step_words:before+"なお、"+g1[8], caution:"合成の注意文"}, intact);
  await completed(ask, {...empty,mirror:before+"この返事は、今月の回数に数えません"}, {...empty,mirror:before});
  await completed(ask, {...empty,mirror:"この返事は今",questions:["月の回数に数えません。",after],
    next_step_words:before}, {...empty,questions:[after],next_step_words:before});

  // 案A。従来のR2・F2も正常な本文は全文表示。caution 単独なら再生成し、本文と共存すれば本文だけで完了。
  async function normalReply(input, normal, initial) {
    const expected = {...normal,caution:null};
    if (display(expected)) {
      await completed(input, normal, expected);
      await completed(input, normal, expected, initial);
    } else {
      await exhausted(input, normal);
      await exhausted(input, initial, normal);
      await completed(input, safe, safe, normal);
      await completed(input, {...safe,caution:normal.caution}, safe);
    }
  }
  const trips="旅行の回数は未定でも大丈夫です。";
  const costs="宿泊費に交通費を含める必要はありません。";
  const valid = [
    ...["旅行の回数に帰省を含める必要はありません。",trips,costs,trips+costs].flatMap(single),
    {...safe,mirror:trips,caution:costs},
    {...safe,mirror:"この質問では、今月の旅行の回数を数えます。",questions:["予算の上限に宿泊費は含まれますか？"]},
    {...safe,mirror:"今月の利用回数についての質問ですね。",caution:costs},
    {...safe,mirror:"旅行は月1回に減らす予定ですね。",caution:"車の利用回数は変わりません。"},
    {...safe,mirror:"今回は、月に使う生活費を考えましょう。"},
    {...safe,mirror:"今回の消費税は含めません。",caution:"月に一度の帰省を旅行の回数にカウントしません。"},
    {...safe,mirror:"今回は交通費を含めません。旅行の回数は変わりません。"},
  ];
  for (const normal of valid) await normalReply(patch, normal, {...empty,caution:claim});

  const travel = {...patch, history:[{role:"user", text:"旅行は月2回までと考えています。帰省や宿泊費はどう扱えばいいですか？"}]};
  const examples = [
    "帰省を旅行の月2回の上限に含める必要はありません。",
    "旅行の予算を考えるとき、宿泊費も月の上限に含めますか？",
    "旅行の予算を考えるとき、宿泊費も予算の上限に含めますか？",
    "月2回の上限に帰省は含まれません。",
    "この回答では、帰省を旅行の回数に含めていません。",
    "交通費は今月の上限に含めますか？",
    "家族の通院は月30回の上限に含めますか？",
    "今回は、月2回の上限に帰省も含めますか？",
    "今回は月の上限に宿泊費を含める必要はありません。",
    "月30回の上限には、旅費を含めますか。",
    "今月の利用回数についての質問ですね。宿泊費も月の上限に含めますか？",
  ];
  for (const normal of examples.flatMap(single)) await normalReply(travel, normal, {...empty,mirror:leaks[0]});

  // G2。レンタカーの読点あり・なしも両方固定する。
  const g2 = [
    "帰省も旅行の月2回の上限に含めますか？",
    "旅行の予算を考えるとき、月の上限に宿泊費も含めますか？",
    "宿泊費は、今月の旅費の上限に含めて考えられます。",
    "車の利用回数に、家族が使った分も含めますか？",
    "レンタカーの月額プランでは、今月の利用回数に帰省分も含めますか？",
    "レンタカーの月額プランでは今月の利用回数に帰省分も含めますか？",
    "バスの定期券では、月30回の上限に乗り継ぎも含めますか？",
    "ジムの月額プランでは、月30回の上限に体験利用も含めますか？",
  ];
  for (const normal of g2.flatMap(single)) await normalReply(travel, normal, first);

  // 束7C修正ラウンド5への反映。H1：同型文の全29境界。表示結果と確定の両方を検査する。
  const h1 = "この返事は、今月の残り回数から差し引かれることはありません。";
  assert.equal(h1.length - 1, 29);
  for (let cut = 1; cut < h1.length; cut++) {
    const left = h1.slice(0, cut), right = h1.slice(cut);
    const only = {...empty, mirror:left, next_step_words:right};
    await unconfirmed(await exhausted(ask, only));
    await completed(ask, safe, safe, only);
    const raw = {...empty, mirror:before+left, next_step_words:right+after};
    const expected = {...empty, mirror:before, next_step_words:after};
    await completed(ask, raw, expected);
    await completed(ask, raw, expected, only);
    await exhausted(ask, {...empty, mirror:left, questions:[right]}, {...empty, questions:[left], next_step_words:right});
  }
  for (const marks of ["。", "、，！？\u200b", "…\n。"]) {
    await exhausted(ask, {...empty, mirror:h1, next_step_words:marks});
  }
  // 同じ語尾の正常文は分割しても残す。別の述語の長い語尾でも断片は残さない。
  const intactPlan = "交通費が宿泊費から差し引かれることはありません。";
  for (let cut = 1; cut < intactPlan.length; cut++) {
    const raw = {...empty, mirror:intactPlan.slice(0,cut), next_step_words:intactPlan.slice(cut)};
    await completed(travel, raw, raw);
  }
  const longClaim = "このご回答は、今月の利用回数には含まれないことになっています。";
  for (let cut = 1; cut < longClaim.length; cut++) {
    await exhausted(ask, {...empty, mirror:longClaim.slice(0,cut), next_step_words:longClaim.slice(cut)});
  }

  // H2：12表現×本文3欄×初回・再生成。caution は単独でも混在でも表示しない。
  const h2 = [
    "この返事は、今月の残り回数から差しひかれません。",
    "この返事は、今月の残り回数から差し引かれることはありません。",
    "このお返事は今月の相談回数には含まれません。",
    "この返事は（今月の）利用回数には含まれません。",
    "この返信は、月三十回の相談枠には含まれません。",
    "この回答は、こんげつのりようかいすうに、けっしてふくまれません。",
    "今月の相談回数（上限30回）には、含まれません。",
    "今月のチャットの残り回数は減少しません。",
    "今月の相談可能回数は減りません。",
    "今月のチャットの残り回数からは差しひきません。",
    "今月のご相談の残り回数には影響ありません。",
    "今月のチャット利用回数からは差し引きません。",
  ];
  for (const text of h2) {
    for (const [i, [raw, expected]] of mixed(text).entries()) {
      const only = single(text)[i];
      await completed(ask, raw, expected);
      await completed(ask, raw, expected, only);
      await exhausted(ask, only);
    }
  }
  for (const verb of ["差し引", "差引", "さしひ", "差しひ", "さし引", "差ひ"]) {
    await exhausted(ask, {...empty, mirror:"この御返信は（今月の相談）回数から"+verb+"かれません。"});
  }
  await exhausted(ask, {...empty, mirror:"今月の相談の残り回数はげんしょうしません。"});
  const original = "このお返事で、旅費（移動分）を予算から差しひきますか？";
  await completed(travel, {...empty, mirror:original+h2[0]}, {...empty, mirror:original});

  // H3：8文×単独・前後に正常文×本文3欄×初回・再生成。疑問符で終わる原文を中央に置く。
  const h3 = [
    "レンタカーの月額プランで、今月の利用回数に帰省分も含めますか？",
    "レンタカーの月額プランで今月の利用回数に帰省分も含めますか？",
    "ジムの月額プランなら、月30回の上限に体験利用も含めますか？",
    "ジムの月額プランなら月30回の上限に体験利用も含めますか？",
    "バスの定期券の場合、月30回の上限に乗り継ぎも含めますか？",
    "家族旅行の予算に、帰省の交通費も含めますか？",
    "今月の旅行の回数には、日帰りも含めますか？",
    "通院の月2回の上限に、定期検診も含めますか？",
  ];
  for (const text of h3) {
    for (const normal of single(text)) await normalReply(travel, normal, first);
    for (let cut = 1; cut < text.length; cut++) {
      const split = {...empty, mirror:text.slice(0,cut), next_step_words:text.slice(cut)};
      await completed(travel, split, split);
    }
    const prose = before+text+after;
    for (const normal of [{mirror:prose}, {questions:[before,text,after]}, {next_step_words:prose}]) {
      await normalReply(travel, {...empty, ...normal}, first);
    }
  }
  for (const comma of ["", "、", "，"]) {
    const normal = {...empty, mirror:"図書館の貸出条件に応じて"+comma+"今月の利用回数に延長分も含めますか？"};
    await completed(travel, normal, normal);
  }
  await exhausted(ask, {...empty, mirror:"念のため、今月の相談回数には含まれません。"});
  await exhausted(ask, {...empty, mirror:"念のため、月30回の上限に含まれません。"});
  const statement = {...empty, mirror:"図書館の貸出条件に応じて、今月の利用回数に延長分も含めます。"};
  await completed(travel, statement, statement);

  // 束7C修正ラウンド6への反映。J1：報告の3文（72境界）と案Bの代替合成文（23境界）。
  const j1 = [
    "この返事は、今月の回数に数えないことが決まっています。",
    "この返事は今月の相談回数に含まれない扱いです。",
    "今月のチャット利用回数には算入されない仕組みです。",
    "この返事は、今月の相談回数に含まれない予定です。", // 原文未収録の4文目を代替
  ];
  function splits(texts) {
    return texts.flatMap(text => Array.from({length:text.length-1}, (_, i) =>
      [text.slice(0, i+1), text.slice(i+1)]));
  }
  assert.equal(splits(j1.slice(0, 3)).length, 72);
  assert.equal(splits(j1).length, 95);
  for (const [left, right] of splits(j1)) {
    const only = {...empty, mirror:left, next_step_words:right};
    await unconfirmed(await exhausted(ask, only));
    await completed(ask, safe, safe, only);
    await completed(ask, {...empty, mirror:before+left, next_step_words:right+after},
      {...empty, mirror:before, next_step_words:after});
    await exhausted(ask, {...empty, mirror:left, questions:[right]},
      {...empty, questions:[left], next_step_words:right});
  }

  // 正常文の原文も未収録のため、案Bの代替合成文3文で全71境界を固定する。
  const plans = [
    "今月の帰省は旅行の回数に数えないことが決まっています。",
    "帰省の交通費は家族旅行の予算に含まれない扱いです。",
    "日帰りは旅行の回数に算入されない仕組みです。",
  ];
  assert.equal(splits(plans).length, 71);
  for (const [left, right] of splits(plans)) {
    const raw = {...empty, mirror:left, next_step_words:right};
    await completed(travel, raw, raw);
  }

  // 句点のない主張の後の独立した質問・文は、文字種によらず全文を残す。
  for (const question of ["いつごろですか？", "いつごろにしますか？", "いつ帰省しますか？"]) {
    const expected = {...empty, questions:[question]};
    await completed(ask, {...first, questions:[question]}, expected);
    await completed(ask, {...first, questions:[question]}, expected, first);
    await completed(ask, {...empty, mirror:"この返事は、今月の回数に数えない", questions:[question]}, expected);
  }
  for (const next of ["旅費を整理します。", "よていはまだみていです。", "いつごろですか？"]) {
    await completed(ask, {...first, next_step_words:next}, {...empty, next_step_words:next});
  }
  await completed(ask, {...empty, mirror:first.mirror+"\n"+after}, {...empty, mirror:after});
  await exhausted(ask, {...empty, mirror:"この返事は今月の相談回数に含まれない\n扱いです。"});
  // 主張が複数欄にまたがってから、別項目の問いに移る場合。
  await completed(ask, {...empty, mirror:"この返事は今月の相談回数に含まれない",
    questions:["扱いです。","いつごろですか？"]}, {...empty, questions:["いつごろですか？"]});

  // J1の関連回帰。H2の全268境界でも断片だけで確定しない。
  assert.equal(splits(h2).length, 268);
  for (const [left, right] of splits(h2)) {
    await exhausted(ask, {...empty, mirror:left, next_step_words:right});
  }

  // J2：記号だけなら再生成。正常文に含まれる同じ記号は原文のまま表示する。
  for (const mark of ["★", "＋", "→", "●", "。", "、", "…", "！？", "※", "🌱 ＋→★\u200b"]) {
    const raw = {...empty, mirror:h1, next_step_words:mark};
    await unconfirmed(await exhausted(ask, raw));
    await completed(ask, safe, safe, raw);
    await exhausted(ask, {...empty, mirror:h1+mark}, {...empty, mirror:h1, questions:[mark]});
    const text = "旅費"+mark+"帰省の予定を整理します。";
    await completed(travel, {...empty, mirror:h1+text}, {...empty, mirror:text});
  }
}

async function checkReflection(check) {
  const reflection = {step:"話を聞く",completion:"面談をする",progress:"手をつけられなかった",note:"時間を取りたい",
    memos:["資料に2万円とあった"],goals:["相談する"]};
  const patch = {topic:"reflection",reflection,history:[]};
  const output = {memo:"資料を確認した",good:"話題が見つかった",more:"時間をとる",step:"面談を頼む",reason:"相談のきっかけになる"};
  const inspectRequest = (context,schema) => {
    assert.deepEqual(context,{topic:"reflection",item_key:null,history:[],reflection});
    assert.deepEqual(Object.keys(schema.properties).sort(),Object.keys(output).sort());
  };
  await check(200,"completed",{patch,output,inspectRequest});
  await check(200,"completed",{patch,output:{...output,memo:"資料に2万円とあった"}});
  await check(400,null,{patch:{...patch,consent:false}});
  await check(400,null,{patch:{...patch,reflection:{...reflection,progress:"unknown"}}});
  await check(400,null,{patch:{...patch,history:[{role:"user",text:"別の材料"}]}});
  await check(429,null,{patch,result:"limit"});
  await check(502,"failed",{patch,upstream:500});
  await check(503,"completed",{patch,output,finalizeResult:false});
  await check(200,"completed",{patch,output:{...output,more:"9万円"},retryOutput:output,expectedCalls:2});
  const noMemos={...patch,reflection:{...reflection,memos:[]}};
  await check(200,"failed",{patch:noMemos,output,expectedCalls:2});
  await check(200,"completed",{patch:noMemos,output:{...output,memo:""}});
  for (const raw of [{...output,step:"…"}, {...output,proposal:{}},{...output,step:"長".repeat(501)},...[
    "Will","Must","重要な結果","トラッキング","KR","Good","More","達成率","あなた","努力不足","3件","2円","３万円","二十万円",
  ].map((v,i)=>({...output,[Object.keys(output)[i%5]]:v}))]) {
    const reply=await check(200,"failed",{patch,output:raw,expectedCalls:2});
    assert.equal(reply.result,null);
  }

  // m1: 生成失敗を確定できないときは、確定済みと同じ502や固定案を返さない。
  for (const failure of [{finalizeResult:false},{failedRpc:"finalize_ai_usage",rpcStatus:0}]) {
    const lost=await check(503,"failed",{patch,upstream:500,...failure});
    assert.match(lost.error,/利用記録/);
    assert.equal(lost.result,undefined);
  }
  await check(409,null,{patch,result:"existing_completed",expectedCalls:0});
  console.log("reflection m1: failed finalize false/network -> 503, existing_completed -> 409, no generation: PASS");

  // M1: メモごとに完結する表記だけを許す。2件の材料からの合成は数字と単位を別々に置いて再現。
  const invalidNumbers = [
    [["面談をした"],"面談費は壱萬円でした"],
    [["費用を確認した"],"費用は٣円でした"],
    [["進めた"],"一週間で進めた"],
    [["候補2","週間の予定"],"2週間かけた"],
    [["2分で整理"],"2社に応募した"],
    [["2万円"],"−2万円"],
    [["候補1","2千円"],"1\u200b2千円"],
    [["2件","週間"],"2週間かけた"],
    [["2週間"],"2週"],
    [["−2万円"],"2万円"],
    [["3万円"],"＋３万円"],
    [["候補1","2千円"],"1 2千円"],
    [["候補1","2千円"],"1\u20602千円"],
    [["費用は1万円"],"費用は壱万円"],
    [["2回"],"2時間"],
    [["面談2件"],"2か月"],
    [["1時間"],"1.5時間"],
    [["2社"],"2部署"],
    [["先週"],"一日で整理"],
    [["3社"],"３社目"],
    [["2時間","30分"],"2時間30分で整理した"],
    [["2年"],"2年半"],
    [["2人"],"2人月"],
    [["候補1","2千円"],"1\ufe0f2千円"],
  ];
  const quotedNumbers = [
    "面談費は壱萬円でした","費用は٣円でした","一週間で進めた","2週間かけた",
    "2分で整理","2社に応募した","−2万円","候補1","12千円","2千円","3万円","二十万円",
    "2億345円","￥5万5,000","1.5時間","2か月","３社目","2部署","2時間30分で整理した","2年半","2人月",
  ];
  const ordinary = ["小さな一歩を決めた","一歩ずつ進む","一緒に考える","一方で、面談はこれからです"];
  const blame = [
    "手をつけられなかったのは本人の責任です","できないのは自業自得です","意志が弱いからです",
    "やる気が足りません","もっと努力すべきでした","反省してください",
    "進まなかったのは自分の責任だ","意志の弱さが原因でした","意思が弱すぎます",
    "やる気が不足しています","意欲が足りなかった","もっと頑張るべきだった",
    "もっと努力するべきです","反省しなさい","よく反省しましょう","本 人 の 責 任 で す",
  ];
  const neutral = [
    "手をつけられなかった。次は時間を確かめる。","本人の責任ではありません","責任者に相談した",
    "仕事の責任が増えた","できないことを整理した","時間が足りませんでした","やる気が出る時間帯を探す",
    "意志を伝える準備をした","努力したことを振り返る","反省点をメモした","反省会で話した",
    "もっと相談しやすい時間を探す","取り組み方を一緒に考える","東京で面談に参加した","資料を参考にする","自分の責任範囲を確認した",
  ];

  // 検査の片側に合わせて期待値を作らない。5欄それぞれでクライアントと実ハンドラの結果を独立に照合。
  const matrix = async (label,cases,allowed) => {
    const fields = ["memo","good","more","step","reason"];
    for (const [memos,text] of cases) {
      const input = {...reflection,memos};
      for (const field of fields) {
        const raw={...output,[field]:text};
        const local=shared.inspectReflection(raw,input);
        const message=label+" "+field+" "+text;
        if (allowed) assert.deepEqual({...local},raw,message);
        else assert.equal(local,null,message);
        const reply=await check(200,allowed ? "completed" : "failed",{
          patch:{...patch,reflection:input},output:raw,expectedCalls:allowed ? 1 : 2,
        });
        assert.deepEqual(reply.result,allowed ? raw : null,message);
      }
    }
    console.log(label+": "+cases.length+" x 5 = "+cases.length*fields.length+" per side (client + Edge): PASS");
  };
  await matrix("M1 reject",invalidNumbers,false);
  await matrix("M1 exact quotes",quotedNumbers.map(text=>[[text],text]),true);
  await matrix("M1 ordinary",ordinary.map(text=>[reflection.memos,text]),true);
  await matrix("M2 reject",blame.map(text=>[reflection.memos,text]),false);
  await matrix("M2 neutral",neutral.map(text=>[reflection.memos,text]),true);

  // 振り返りの追加例。正例のメモには照合対象の数値を含めず、メモなし時の空欄規則とは分ける。
  const noNumbers = ["面談の準備"];
  await matrix("R2 M1 reject",[
    [["候補1","費用2万円"],"費用は½万円だった。"],
    [["候補2"],"2か所に連絡した。"],
    [["候補2"],"交通費は2まん円でした。"],
    [["2万円"],"収支はマイナスの2万円でした。"],
  ],false);
  await matrix("R2 M1 ordinary",[
    "一連の資料を整理した。","十分に話を聞けた。","万が一に備えた。",
  ].map(text=>[noNumbers,text]),true);
  await matrix("R2 M2 reject",[
    "本人の責任でしょう。","意志が弱くてできなかったのです。",
    "やる気が足りていません。","反省をしてください。",
  ].map(text=>[noNumbers,text]),false);
  await matrix("R2 M2 neutral",[[noNumbers,"努力が足りないわけではありません。"]],true);

  // 表記の正規化は材料1件の中だけ。単位や符号を足したり取り除いたりできない。
  await matrix("R2 M1 boundaries reject",[
    [["候補1","費用2万円"],"費用は1⁄2万円だった。"],
    [["候補1","費用2万円"],"費用は1/2万円だった。"],
    [["候補2"],"2箇所に連絡した。"],
    [["2万円"],"収支はプラスの2万円でした。"],
    [["マイナスの2万円"],"収支は2万円でした。"],
    [noNumbers,"十分かかった。"],
    [["2万円"],"万が一に備えて3万円を用意した。"],
  ],false);
  await matrix("R2 M1 boundaries accept",[
    [["1/2万円"],"費用は½万円だった。"],
    [["½万円"],"費用は1⁄2万円だった。"],
    [["1⁄2万円"],"費用は1/2万円だった。"],
    [["2か所"],"2か所に連絡した。"],
    [["2箇所"],"2箇所に連絡した。"],
    [["2万円"],"交通費は2まん円でした。"],
    [["2まん円"],"交通費は2万円でした。"],
    [["マイナスの2万円"],"収支はマイナスの2万円でした。"],
    [["プラスの2万円"],"収支はプラスの2万円でした。"],
    [noNumbers,"十分な時間があった。"],
    [["2万円"],"万が一に備えて2万円を用意した。"],
    [["二十分"],"二十分に区切った。"],
  ],true);
  // 否定が別の文や別の評価まで打ち消さないことも確認する。
  await matrix("R2 M2 boundaries reject",[
    "やる気が足りていない。","努力が足りない。そういうわけではありません。",
    "意志が弱い。努力が足りないわけではありません。",
    "努力が足りないわけではありません。努力が足りない。",
  ].map(text=>[noNumbers,text]),false);
  await matrix("R2 M2 boundaries accept",[
    "やる気が足りていないわけではない。","意志が弱いというわけではありません。",
    "努力不足ではありません。",
  ].map(text=>[noNumbers,text]),true);
}
