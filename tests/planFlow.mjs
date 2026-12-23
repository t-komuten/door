// 依存を解決した後のAppに旧経路が混入していないことを検査する。
// CIのブラウザ操作検証では python tests/planFlow.py から同じビルドを使う。
import assert from "node:assert/strict";
import { build } from "esbuild";

const bundle = await build({
  charset: "utf8", entryPoints: ["tests/planFlow.jsx"], bundle: true, write: false,
  jsx: "automatic", minify: true, metafile: true,
  define: { "process.env.NODE_ENV": '"production"' },
  plugins: [{ name: "synthetic", setup(b) {
    b.onLoad({ filter: /\/lib\/supabase\.ts$/ }, () => ({ contents: "export const supabase = window.synthetic; export const coachEnabled = !window.testGoals;" }));
  }}],
});
const js = bundle.outputFiles[0].text;
const inputs = Object.keys(bundle.metafile.inputs);
assert.ok(inputs.includes("src/App.tsx") && inputs.includes("src/components/EntranceQuestions.tsx"));
assert.ok(inputs.includes("src/components/FieldEditSheet.tsx") && inputs.includes("src/lib/fieldSave.ts"));
assert.deepEqual(inputs.filter(path => /Onboarding|onboardingDraft|DocImport|milestones\.ts|supabase-js/.test(path)), []);
assert.equal(js.match(/save_own_plan|points-(round|road)-v1|summary-stairs|月の生活費は？|この10年後で決める|VITE_SUPABASE/)?.[0], undefined);
// 束7B。通常ビルドは送信を閉じ、ここでだけ合成クライアントを使う。
assert.ok(inputs.includes("src/components/CoachScreen.tsx") && inputs.includes("src/lib/coachPlan.ts"));
// 6Dで作り替えた出力だけ接続。旧出力の削除に伴い到達性の契約を更新。
assert.ok(inputs.includes("src/components/ExportDocs.tsx") && inputs.includes("src/lib/exportDocs.ts"));
assert.match(js, /save_export_profile/);
assert.doesNotMatch(js, /buildResumeHtml|includeIncome|収入の推移|匿名版/);
// 6Cで確認シートからだけ到達可能にする。旧DocImportは引き続き不許可。
assert.match(js, /import_ai_draft/);
assert.match(js, /register_document_candidates/);
assert.match(js, /apply_field_change/);
assert.doesNotMatch(js, /\.upsert\(|\.insert\(/);
if (process.argv.includes("--bundle")) process.stdout.write(js);
else console.log("planFlow bundle tests passed");
