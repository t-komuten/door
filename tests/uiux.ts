// IA2 裁定8・9：遷移先は計画、チャット表示名はAIと話す。検証する導線は維持。
import { lifePlan } from "../src/lib/calc";
import { activeMilestones, backcast, backcastValues, editMilestone } from "../src/lib/milestones";
import { editWishNote, selectStudyAbroad, studyAbroadChoices, wishNotes } from "../src/lib/wishNotes";
import assert from "node:assert";
import { existsSync, readFileSync } from "node:fs";
import { buildCoachMaterials } from "../src/lib/coachMaterials";
import { confirmOnboardingDraft } from "../src/lib/onboardingDraft";
import type { Profile } from "../src/lib/types";

const profile: Profile = {
  age: 40, family_type: null, region: null, current_job_title: "営業",
  current_income_yen: 5_000_000, current_assets_yen: null, monthly_saving_yen: null,
};

// M-02: 未入力は0で送らない。必要な年収と本人の目標は別項目で、
// チップは送信するキー・値と完全に同じ一覧から出る。
{
  const m = buildCoachMaterials({
    profile,
    assumptions: {
      targetIncomeYen: 8_000_000, targetAssetsYen: 30_000_000,
      scene: "  庭のある家  ", story: { origin: "   " },
      decisions: { earn: "役割を広げる" },
    },
    requiredIncomeYen: 9_000_000, projectedAssets10yYen: 0, assetGapYen: null,
  });
  assert.deepEqual(m.numbers, {
    current_income_yen: 5_000_000,
    required_income_yen: 9_000_000,
    target_income_yen: 8_000_000,
    income_gap_yen: 3_000_000,
    target_assets_yen: 30_000_000,
  }); // 資産・積立・見込み・資産の差は未入力なので項目自体がない
  assert.deepEqual(
    m.numberChips.map((c) => [c.key, c.value]),
    Object.entries(m.numbers),
  );
  // 束7B 実画面裁定 F5。表示名をまとめと揃え、年収目標とは引き続き区別する。
  assert.ok(m.numberChips.some((c) => c.key === "required_income_yen" && c.label === "必要な年収"));
  assert.ok(m.numberChips.some((c) => c.label === "10年後の年収目標"));
  assert.deepEqual(m.words, { scene: "庭のある家", decision_earn: "役割を広げる" });
  assert.deepEqual(m.wordChips.map((c) => c.key), Object.keys(m.words));
  assert.ok(m.wordChips.every((c) => !/^[a-z_]+$/.test(c.label))); // 内部キーを出さない
}
{
  // 入力済みの0は事実として送り、見込みと差もそろって出る。
  const m = buildCoachMaterials({
    profile: { ...profile, current_assets_yen: 0, monthly_saving_yen: 100_000 },
    assumptions: { targetAssetsYen: 30_000_000 },
    requiredIncomeYen: null, projectedAssets10yYen: 12_000_000, assetGapYen: 18_000_000,
  });
  assert.equal(m.numbers.current_assets_yen, 0);
  assert.equal(m.numbers.projected_assets_10y_yen, 12_000_000);
  assert.equal(m.numbers.asset_gap_yen, 18_000_000);
  assert.equal("required_income_yen" in m.numbers, false);
  assert.equal("income_gap_yen" in m.numbers, false);
}

// M-01（結果ジャンプ）: 年齢の確定、働き方スキップで旧職名を残さない、
// 否定した願いの予算0円化を、表示・計算・保存で共通の確定処理が行う。
{
  const jumped = confirmOnboardingDraft({
    profile: { ...profile, age: null }, age: 42,
    jobText: "", jobSkipped: true, monthlyLivingYen: 300_000,
    wishes: {
      house: { choice: "買わない", budgetYen: 40_000_000 },
      travel: { choice: "年1回", budgetYen: 500_000 },
    },
  });
  assert.equal(jumped.profile.age, 42); // 明示操作した年齢はadvance()を通らなくても入る
  assert.equal(jumped.profile.current_job_title, null); // 既存の「営業」を残さない
  assert.equal(jumped.patch.wantDetails?.house?.budgetYen, 0);
  assert.deepEqual(jumped.patch.wants, ["旅行"]);
  const skipped = confirmOnboardingDraft({
    profile, age: null, jobText: "  企画  ", jobSkipped: false,
    monthlyLivingYen: undefined, wishes: {},
  });
  assert.equal(skipped.profile.age, null); // スキップも未入力
  assert.equal(skipped.profile.current_job_title, "企画");
  const untouched = confirmOnboardingDraft({
    profile: { ...profile, age: null }, age: null, jobText: "", jobSkipped: true,
    monthlyLivingYen: 300_000, wishes: {},
  });
  assert.equal(untouched.profile.age, null); // 未操作の初期位置35を実年齢にしない
  const saved = confirmOnboardingDraft({
    profile, age: profile.age, jobText: "営業", jobSkipped: false,
    monthlyLivingYen: undefined, wishes: {},
  });
  assert.equal(saved.profile.age, 40); // 保存済み年齢は維持
}

// 静的確認（実画面の代わりではない）。約束文言・金額提案・二重表示・保存の置き場所。
const app = readFileSync("src/App.tsx", "utf8");
const ui = readFileSync("src/components/ui.tsx", "utf8");
const css = readFileSync("src/styles.css", "utf8");
const onboarding = readFileSync("src/components/Onboarding.tsx", "utf8");
const exportDocs = readFileSync("src/components/ExportDocs.tsx", "utf8");
const coach = readFileSync("supabase/functions/coach/index.ts", "utf8");
const serviceWorker = readFileSync("public/sw.js", "utf8");

// 読込失敗は空扱いにせず、再試行できる（第1束の再確認）。
assert.ok(app.includes("保存内容を読み込めませんでした"));
assert.ok(app.includes("空のデータとしては扱っていません"));
assert.ok(app.includes("もう一度読み込む"));

const planTabs = readFileSync("src/components/PlanTabs.tsx", "utf8");
const summary = readFileSync("src/components/PlanSummary.tsx", "utf8");
// 仕様変更に伴う更新：詳細に集約したグラフも表示と重複の検査対象。
const evidence = readFileSync("src/components/PlanEvidence.tsx","utf8");
const screens = app + planTabs + summary + evidence + readFileSync("src/components/EntranceQuestions.tsx","utf8") +
  readFileSync("src/components/MoneyBreakdown.tsx","utf8");
assert.ok(planTabs.includes("tenYears.primary") && planTabs.includes("tenYears.secondary"));
assert.equal(screens.includes("「まとめ」の冒頭と壁打ちに出ます"), false);

// 金額アップ提案に見える常時表示・線を出さない。目標ラインと差の事実は残す。
for (const gone of ["targetPace", "staged=", "目標に届く積立は", "月+1万円", "3.5))}"]) {
  assert.equal(app.includes(gone), false, gone);
}
assert.equal(ui.includes("青線＝参考・段階案"), false);
assert.equal(ui.includes("破線＝目標ペース"), false);
assert.ok(ui.includes("実線＝今のペース"));
assert.ok(summary.includes("forecast.comparison") && summary.includes("forecast.diff"));
assert.equal(((summary + evidence).match(/<IncomeChart /g) ?? []).length, 1);
assert.ok(planTabs.includes("f.target_income") && planTabs.includes("f.target_assets"));
assert.equal(/CompareBars|TryNumbers|試す|精度|プロフィールを保存|月の生活費|未保存の変更が含まれています|chooseWish|toggleWish|withWishChoice|editWishNote/.test(screens), false);
assert.ok(app.includes("status-toast") && summary.includes("<FieldNotice"));
assert.ok(onboarding.includes("答えはまだ保存されていません"));
assert.ok(exportDocs.includes("保存していない変更があります。職務経歴書のプレビュー・印刷・ダウンロードには、保存した文章だけが出ます。"));
// 保存ボタンをタブバーへ戻していない。
const tabs = app.match(/<nav className="tabs">[\s\S]*?<\/nav>/)?.[0];
assert.ok(tabs && tabs.includes("TABS.map") && !tabs.includes("保存"));
// 2026-12-14決定: グラフ内の差はオレンジ。本文（App）にオレンジの直接指定はない。
assert.ok(css.includes(".gap-seg { background: #e4572e;"));
assert.equal(app.includes("#e4572e"), false);

// 壁打ち: クライアント再検査は caution も含み、サーバーは未入力を0と推測しない。
assert.ok(app.includes('result.caution ?? ""'));
assert.ok(coach.includes("数字に無い項目は未入力"));
assert.ok(coach.includes("unknownAmounts(allText, allowed)")); // 金額検査を弱めていない

// 束7B。会話画面は画面内で完結し、承認・一文だけ既存クライアントを経由する。
const chatScreen = readFileSync("src/components/CoachScreen.tsx", "utf8");
const chatPlan = readFileSync("src/lib/coachPlan.ts", "utf8");
const chatApi = readFileSync("src/lib/api.ts", "utf8");
const chatCode = chatScreen + chatPlan + chatApi;
assert.equal(/localStorage|sessionStorage|indexedDB|console\.|navigator\.|fetch\(|\.rpc\(|document\.cookie|history\.(push|replace)State|field_candidates?|postMessage/.test(chatCode), false);
assert.ok(chatScreen.includes('client.save(snapshot, "chat_sentence"') && chatScreen.includes('client.save(snapshot, card'));
assert.ok(app.includes("inspectCoachResult(raw, allowed, itemKey)") && app.includes("coachAmounts(materials.numbers, history)"));
assert.ok(app.includes("send: coachEnabled ?") && readFileSync("src/lib/supabase.ts","utf8").includes("coachEnabled = false"));
// 束7Bの文言裁定。会話本文と未承認の提案の扱いを、それぞれの確定文言で固定する。
const handling = readFileSync("src/components/DataHandling.tsx","utf8");
assert.ok(chatScreen.includes("D.O.O.R.の側では、会話の本文をデータベースに保存しません。"));
// 2026-12-23 IA裁定：4タブへの移設で旧まとめは「これから」、一歩は「ホーム」。表示先のみ更新。
assert.ok(chatScreen.includes("今は、ここで話すことができません。計画の項目は、「計画」から自分で変えることもできます。"));
for (const message of ["今月の壁打ち上限に達しました。", "壁打ちで止まりました。少し待って、もう一度試してください。"])
  assert.ok(chatScreen.includes(message) && coach.includes(message),message);
for (const phrase of [
  "承認していないAI下書きは画面の中だけにあり、再読み込みで消えます",
  "「AIと話す」の会話について",
  // 仕様変更に伴う更新：送信内容と保存内容の説明。
  "話すたびに、書いた言葉、それまでのやりとり、画面に出ている材料（計画の数字と言葉）をGoogleに送ります。",
  "D.O.O.R.の側では、会話の本文と、承認していない提案を、データベースに保存しません。",
  "残るのは、承認カードで承認した変更と、選んだ一文（1つだけ）です。新しく一文を選ぶと、前の一文と入れ替わります。",
]) assert.ok(handling.includes(phrase),phrase);
assert.ok(!handling.includes("壁打ちの結果") && !/数えていません|月30回/.test(chatScreen));
for (const phrase of ["画面を閉じる・再読み込みする・ログアウトする・別の利用者でログインし直す", "送った内容が55日間残ります。この分は、D.O.O.R.では消せません。"]) {
  assert.ok(chatScreen.includes(phrase) && handling.includes(phrase));
}

// ロゴのみ。旧入口が再接続されても人物入り画像を到達可能にしない。
assert.ok(app.includes("<Logo size={32}") && readFileSync("src/components/Logo.tsx","utf8").includes("logo-points-road.png"));
assert.equal(/illustrations\/|points-(round|road)-v1|summary-stairs|scene-img|Onboarding/.test(screens), false);
assert.equal(/points-(round|road)-v1|summary-stairs/.test(css), false);
assert.equal((app + onboarding).includes("dialogue-route-v1.png"), false);
assert.equal((app + onboarding).includes("summary-stairs-v2.png"), false);
assert.ok(existsSync("public/illustrations/points-round-v1.png"));
assert.ok(existsSync("public/illustrations/points-road-v1.png"));
assert.equal(existsSync("public/illustrations/dialogue-route-v1.png"), false);
assert.equal(existsSync("public/illustrations/summary-stairs-v2.png"), false);
assert.ok(serviceWorker.includes('const CACHE = "door-v6"'));

// PWAアイコンは同名差し替えにせず版付きURLを使い、manifestは古い控えを先に返さない。
{
  const manifest = readFileSync("public/manifest.webmanifest", "utf8");
  const indexHtml = readFileSync("index.html", "utf8");
  for (const icon of ["icon-192-v2.png", "icon-512-v2.png", "icon-maskable-512-v2.png"]) {
    assert.ok(manifest.includes(`icons/${icon}`));
    assert.ok(existsSync(`public/icons/${icon}`));
  }
  for (const icon of ["favicon-32-v2.png", "apple-touch-icon-v2.png"]) {
    assert.ok(indexHtml.includes(`./icons/${icon}`));
    assert.ok(existsSync(`public/icons/${icon}`));
  }
  assert.ok(serviceWorker.includes('url.pathname.endsWith("/manifest.webmanifest")'));
}

// 2026-12-14決定: 年齢未入力では仮置きの結論を出さず、短い案内と既存導線だけ。
assert.ok(onboarding.includes("useState<number | null>(initial.age)"));
assert.ok(onboarding.includes('{age ?? "—"}'));
assert.ok(onboarding.includes("chooseAge(Number(e.target.value))"));
assert.equal((app + onboarding).includes("35歳と仮置き"), false);
assert.ok(summary.includes("m.reason") && readFileSync("src/lib/moneySummary.ts", "utf8").includes("今の年齢が入ると、必要な年収が出ます。"));
assert.ok(onboarding.includes("年齢を入れると、必要な年収が出ます。"));

// 旧形式は完全一致だけを読み替え、読み取りだけでは変更しない。
for (const note of ["留学させたい", "本人が望めば応援", "考えていない", "決めていない"]) {
  const old = Object.freeze({ note });
  assert.deepEqual(wishNotes("education", old), { studyAbroadChoice: note, note: "" });
  assert.equal(wishNotes("car", old).note, note);
  assert.equal(wishNotes("education", { note: note + " " }).note, note + " ");
  assert.equal(editWishNote("education", old, "").note, note);
  assert.equal(editWishNote("education", old, "自由文").studyAbroadChoice, note);
  assert.equal(wishNotes("education", editWishNote("education", {}, note)).note, note);
  for (const choice of studyAbroadChoices) {
    const saved = JSON.parse(JSON.stringify(selectStudyAbroad(old, choice)));
    assert.deepEqual(wishNotes("education", saved), { studyAbroadChoice: choice, note: "" });
    assert.deepEqual(old, { note });
  }
  const sameText = editWishNote("education", {}, note);
  assert.equal(selectStudyAbroad(sameText, "本人が望めば応援").note, note);
}

for (const studyAbroadChoice of studyAbroadChoices) {
  assert.deepEqual(selectStudyAbroad(undefined, studyAbroadChoice), { studyAbroadChoice, note: "" });
  const detail = { note: "短期なら相談", timing: "大学" };
  assert.deepEqual(selectStudyAbroad(detail, studyAbroadChoice), { ...detail, studyAbroadChoice });
  const answered = { studyAbroadChoice: "考えていない", note: "留学させたい" };
  assert.deepEqual(selectStudyAbroad(answered, studyAbroadChoice), { ...answered, studyAbroadChoice });
}

{
  const empty = { ...profile, age: null, current_job_title: null, current_income_yen: null };
  const draft = { profile: empty, age: null, jobText: "", monthlyLivingYen: undefined, wishes: {} };
  for (const jobSkipped of [false, true]) {
    const result = confirmOnboardingDraft({ ...draft, jobSkipped });
    assert.deepEqual(result.patch.wants, []);
    assert.equal(result.profile.age, null);
    assert.equal(lifePlan({ age: result.profile.age, monthlyLivingYen: 200000 }).requiredIncomeYen, null);
    assert.deepEqual(activeMilestones(backcast(result.patch, empty), empty), {});
  }
  const education = editWishNote("education", { studyAbroadChoice: "本人が望めば応援" }, "自由文");
  const { patch } = confirmOnboardingDraft({ ...draft, jobSkipped: true, wishes: { education } });
  const saved = JSON.parse(JSON.stringify(patch)).wantDetails.education;
  assert.deepEqual(wishNotes("education", saved), education);
  assert.equal(wishNotes("education", { note: "自由文" }).note, "自由文");
  assert.equal(wishNotes("education", { ...saved, note: "決めていない" }).note, "決めていない");
}

{
  const targets = { targetIncomeYen: 10000000, targetAssetsYen: 20000000 };
  for (const current of [undefined, null, 0, -1]) {
    assert.equal(backcastValues(targets.targetIncomeYen, current), null);
    assert.deepEqual(backcast(targets, { ...profile, current_income_yen: current ?? null }).milestones, {});
  }
  const both = { ...profile, current_assets_yen: 1000000 };
  const filled = backcast(targets, both);
  for (const y of [1, 3, 5]) {
    assert.equal(filled.milestones?.[y].incomeYen, Math.round(5000000 * 2 ** (y / 10)));
    assert.equal(filled.milestones?.[y].assetsYen, Math.round(1000000 * 20 ** (y / 10)));
  }
  assert.deepEqual(activeMilestones(filled, { ...profile, current_income_yen: null }), {});
  const manual = editMilestone(filled, 3, "assets", 1234567);
  const removed = backcast({ ...manual, targetIncomeYen: undefined, targetAssetsYen: undefined }, both);
  assert.deepEqual(removed.milestones, manual.milestones);
  assert.deepEqual(activeMilestones(removed, both), { 3: { assetsYen: 1234567, incomeYen: undefined } });
  assert.equal(backcast(manual, both).milestones?.[3].assetsYen, 1234567);
  const cleared = editMilestone(editMilestone(manual, 3, "income", 1), 3, "assets", null);
  assert.equal(cleared.milestonesManual?.[3].assets, undefined);
  assert.equal(cleared.milestonesManual?.[3].income, true);
  assert.equal(backcast(cleared, both).milestones?.[3].assetsYen, filled.milestones?.[3].assetsYen);
}

assert.ok(onboarding.includes("useEffect(() => window.scrollTo(0, 0), [step])"));
// IA裁定④：通常のタブは先頭へ。ホームの年収リンクだけは年収の位置へ移動する。
assert.ok(/useLayoutEffect\(\(\) => \{\s+const target = incomeLink.current && tab === "summary"[\s\S]*?target.scrollIntoView\(\);\s+\} else window.scrollTo\(0, 0\);\s+\}, \[tab\]\)/.test(app));
console.log("uiux tests passed");
