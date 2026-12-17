import { futureDefinitions } from "../src/lib/fieldDefinitions";
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { unknownAmounts } from "../src/lib/coachCheck";
import { buildCoachMaterials } from "../src/lib/coachMaterials";

// 2026-12-14 統合レビューで直した束間の回帰。実画面・SQL実行の代わりではない。

// 金額検査は全角・¥表記でも、入力に無い金額を弾く。
assert.deepEqual(unknownAmounts("月５０万円にしましょう", [200_000]), [500_000]);
assert.deepEqual(unknownAmounts("¥500,000 を目指しましょう", [200_000]), [500_000]);
assert.deepEqual(unknownAmounts("差は３，６００万円です", [36_000_000]), []);

const app = readFileSync("src/App.tsx", "utf8");
const coach = readFileSync("supabase/functions/coach/index.ts", "utf8");
const extract = readFileSync("supabase/functions/extract-document/index.ts", "utf8");
const sql4 = readFileSync("supabase/migrations/0004_invite_test_numbers.sql", "utf8");
const sql5 = readFileSync("supabase/migrations/0005_invite_test_ai_import.sql", "utf8");

// 正本の更新で利用者の世代を変えず、見比べ中のシートを破棄しない。
const publish = app.slice(app.indexOf("publish: snapshot"), app.indexOf("setLoaded({ snapshot:"));
assert.ok(publish.includes("if (current())") && publish.includes("{ ...previous, snapshot }"));
assert.equal(/generationRef|beginLoad|resetUserState|setTab/.test(publish), false);
assert.equal(/onboarded|saveProfile|saveAssump|save_own_plan|assumpRef/.test(app), false);
const sheet = readFileSync("src/components/FieldEditSheet.tsx", "utf8");
assert.ok(sheet.includes("if (result.close) onClose(result.message)") && sheet.includes("else setPhase(next)"));
assert.ok(sheet.includes('role="status">{ui.message}') && sheet.includes("key={props.definition.key}"));
const pages = readFileSync("src/components/PlanSummary.tsx", "utf8");
assert.ok(pages.includes("inert={!!sheet}") && pages.includes("{!sheet && props.tabs}"));
assert.ok(pages.includes("client.latest ?? snapshot"));
assert.ok(sheet.includes("if (!ui.cancel || ui.reload || busy.current) return;"));
const entrance = readFileSync("src/components/EntranceQuestions.tsx", "utf8");
assert.ok(entrance.includes("!controlsForStep.reload && !controlsForStep.compare && !sheet"));
assert.equal(/<nav|setTab/.test(entrance), false);
const tabs = readFileSync("src/components/PlanTabs.tsx", "utf8");
const breakdown = readFileSync("src/components/MoneyBreakdown.tsx", "utf8");
assert.equal(/\.rpc\(|\.from\(/.test(entrance + pages + sheet + tabs + breakdown), false);
for (const k of ["scene", "story_origin", "story_now", "story_next", "story_ten_years"] as const)
  assert.equal(futureDefinitions[k].key, k);

// coach のホワイトリストは、画面が実際に送り得るキーと一致する。
const full = buildCoachMaterials({
  profile: {
    age: 40, family_type: null, region: null, current_job_title: null,
    current_income_yen: 5_000_000, current_assets_yen: 1_000_000, monthly_saving_yen: 100_000,
  },
  assumptions: {
    targetIncomeYen: 8_000_000, targetAssetsYen: 30_000_000, scene: "場面",
    story: { origin: "原点" },
    decisions: { earn: "a", use: "b", time: "c", goal: "d" },
  },
  requiredIncomeYen: 9_000_000, projectedAssets10yYen: 12_000_000, assetGapYen: 18_000_000,
});
for (const k of [...Object.keys(full.numbers), ...Object.keys(full.words)])
  assert.ok(coach.includes(`"${k}"`), k);
assert.equal(Object.keys(full.numbers).length, 9);
assert.equal(Object.keys(full.words).length, 6);
assert.ok(coach.includes("AbortSignal.timeout(60_000)"));
assert.ok(coach.includes("壁打ちの数字がありません"));
assert.ok(coach.includes("空の結果を成功として返さない"));

// 終了した gemini-2.5-flash を既定に戻さない。生成設定は構造化JSONだけにし、
// モデル置換で壊れやすい temperature / thinking 系パラメータを足していない。
for (const src of [coach, extract]) {
  assert.ok(src.includes('?? "gemini-3.5-flash-lite"'));
  assert.equal(src.includes('?? "gemini-2.5-flash"'), false);
  assert.ok(src.includes('generationConfig: { responseMimeType: "application/json", responseSchema:'));
  assert.equal(/temperature|thinking_?[Bb]udget|thinkingConfig|topP|topK|maxOutputTokens/.test(src), false);
}

// extract の種類は継承プロパティ（constructor 等）で通らない。
assert.ok(extract.includes('["resume", "payslip", "withholding"].includes(kind)'));

// 0004: 数値でない利回りを cast しない。0005: メール正規表現のドットは
// Postgres の文字列で単一バックスラッシュ（\\\. だとバックスラッシュ自体の一致になる）。
assert.ok(sql4.includes("when jsonb_typeof(rate) <> 'number' then true"));
// PL/pgSQL の if 条件に括弧なし case を置くと、case 側の then で条件が
// 終わったと解釈され syntax error at end of input になる（2026-12-14本番0004）。
for (const sql of [sql4, sql5])
  assert.equal(/^\s*if\s+(?:[^\n]*\band\s+)?case\b/m.test(sql), false);
assert.ok(sql4.includes("and (case"));
assert.equal((sql5.match(/^\s*if \(case\b/gm) ?? []).length, 2);
assert.ok(sql5.includes(String.raw`[A-Za-z0-9.-]+\.[A-Za-z]{2,}`));
assert.equal(sql5.includes(String.raw`[A-Za-z0-9.-]+\\.[A-Za-z]{2,}`), false);

import { aiResponse, exportStatus, publicMessage, sessionGuard } from "../src/lib/submission";
import { LatestSerialSaver } from "../src/lib/userData";

async function expectMessage(request: Promise<unknown>, expected: string) {
  try { await request; }
  catch (error) {
    assert.equal((error as Error).message, expected);
    return;
  }
  throw new Error("予期した失敗がありません");
}

async function submissionTests() {
  const network = "通信で止まりました。少し待って、もう一度試してください。";
  const expired = "ログインが切れました。もう一度ログインリンクを開いてください。";
  const server = "書類を確認してください。";
  const fail = (context: unknown) => aiResponse(async () => ({ data: null, error: { context } }));
  await expectMessage(fail(new TypeError("fetch failed")), network);
  await expectMessage(fail(new Response("invalid")), network);
  await expectMessage(fail(Response.json({ error: server })), server);
  await expectMessage(aiResponse(async () => { throw new TypeError(); }), network);
  const data = { draft: {} };
  assert.equal(await aiResponse(async () => ({ data, error: null })), data);
  assert.equal(publicMessage("permission denied for function", "保存できませんでした。"), "保存できませんでした。");

  // 削除のクエリも、照合後に実行されるコールバックの中で作る。
  const deletion = app.slice(app.indexOf("async function deleteRow"), app.indexOf("const calc = useMemo"));
  assert.ok(/saveRequest\(userId, generation, \(supabase\) =>\s*supabase\.from\(table\)\.delete\(\)/.test(deletion));
  let expiredCount = 0;
  const sent: string[] = [];
  const actions = ["extract-document", "coach", "save_own_plan", "deleteRow"];
  for (const action of actions) {
    const submit = sessionGuard("a", async () => null, () => true, () => expiredCount++);
    await expectMessage(submit(async () => sent.push(action)), expired);
  }
  assert.deepEqual(sent, []);
  assert.equal(expiredCount, actions.length);
  const stale = sessionGuard("a", async () => "b", () => false, () => expiredCount++);
  await expectMessage(stale(async () => sent.push("stale")), expired);
  assert.equal(expiredCount, actions.length);
  const valid = sessionGuard("a", async () => "a", () => true, () => expiredCount++);
  await valid(async () => sent.push("save"));
  assert.deepEqual(sent, ["save"]);

  const local = { summary: "合成文章" };
  let confirmed = { summary: "" };
  let attempts = 0;
  const saver = new LatestSerialSaver<typeof local>(
    async () => ++attempts === 1 ? { ok: false, conflict: false, message: network } : { ok: true },
    (saved) => { confirmed = saved; }, () => {},
  );
  assert.deepEqual(exportStatus(local, local, true), { dirty: true, disabled: true });
  await saver.enqueue(local);
  assert.deepEqual(exportStatus(local, confirmed, false), { dirty: true, disabled: false });
  await saver.retry();
  assert.deepEqual(exportStatus(local, confirmed, false), { dirty: false, disabled: true });
  assert.deepEqual(exportStatus({ ...local, selfPr: "編集" }, confirmed, false), { dirty: true, disabled: false });
}

submissionTests().then(() => console.log("all integration tests passed"))
  .catch((error) => { console.error(error); process.exitCode = 1; });
