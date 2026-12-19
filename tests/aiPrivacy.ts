import assert from "node:assert";
import { readFileSync } from "node:fs";
import {
  DRAFT_LIMITS, PAYSLIP_MONTHLY_MAX, buildImport, draftToEdit, findIdentifiers,
  isValidYm, redactIdentifiers, type ExistingData,
} from "../src/lib/draftImport";
import type { ExtractDraft } from "../src/lib/types";

// 合成データだけを使う。実在の個人データ・書類内容は入れない。
const existing: ExistingData = {
  careers: [{
    id: "c1", company_name: "テスト株式会社", title: "課長", start_ym: "2020-04",
    end_ym: null, summary: "登録済み", achievements: [], sort_order: 0,
  }],
  skills: [{ id: "s1", category_code: "cs", level: 3, note: "今のメモ", source: "manual" }],
  salary: [{
    id: "y1", year: 2025, gross_yen: 6_000_000, social_insurance_yen: 800_000,
    tax_yen: 400_000, take_home_yen: null, source: "ai_withholding",
  }],
  currentJobTitle: "課長", currentIncomeYen: 6_000_000,
};

// --- H-08 定型識別子 ---
assert.deepEqual(findIdentifiers("連絡は test@example.com まで"), ["メールアドレス"]);
assert.deepEqual(findIdentifiers("電話 090-0000-0000"), ["電話番号"]);
assert.deepEqual(findIdentifiers("電話 ０９０－００００－００００"), ["電話番号"]);
assert.deepEqual(findIdentifiers("〒100-0000"), ["郵便番号"]);
assert.deepEqual(findIdentifiers("番号 123456789012"), ["12桁の番号"]);
for (const safe of ["2020-04から2024-03", "売上1,000万円を担当", "2020-2024年度", "10人から30人へ"])
  assert.deepEqual(findIdentifiers(safe), [], safe);
{
  const r = redactIdentifiers("担当 test@example.com、実績は売上拡大");
  assert.equal(r.text.includes("test@example.com"), false);
  assert.ok(r.text.includes("売上拡大"));
}

// --- 年月 ---
assert.equal(isValidYm("2020-04"), true);
for (const bad of ["2020-13", "2020-00", "令和2年4月", "20-04", "1900-04", "2020/04"])
  assert.equal(isValidYm(bad), false, bad);

// --- H-07/H-08 経歴の下書き ---
const resume: ExtractDraft = {
  kind: "resume",
  careers: [
    { company_name: "テスト 株式会社", title: "課長", start_ym: "2020-04", end_ym: null,
      summary: "同じ書類の再取り込み", achievements: ["実績A"], confidence: "high" },
    { company_name: "サンプル合同会社", title: "担当", start_ym: "2016-04", end_ym: "2020-03",
      summary: "支援を担当", achievements: ["実績B", "実績C"], confidence: "low" },
  ],
  skills: [
    { category_code: "cs", note: "新しいメモ", confidence: "high" },
    { category_code: "data", note: "集計", confidence: "low" },
  ],
  current_job_title: "部長", unreadable_notes: ["1ページ目が薄い"],
};
{
  const edit = draftToEdit(resume, existing);
  assert.equal(edit.careers[0].include, false); // 重複候補は最初は入れない
  assert.equal(edit.careers[1].include, true);
  assert.equal(edit.skills[0].include, false); // 登録済みスキルも最初は入れない
  assert.equal(edit.jobTitle.include, false); // 登録済みの役割を無言で置き換えない
  const { errors, payload } = buildImport(edit, existing);
  assert.deepEqual(errors, []);
  assert.equal(payload?.careers.length, 1);
  assert.deepEqual(payload?.careers[0].achievements, ["実績B", "実績C"]);
  assert.equal(payload?.current_job_title, null);
  assert.equal(JSON.stringify(payload).includes("1ページ目"), false); // 読めなかったことは保存しない

  // 重複を入れ直すなら、承知の確認が要る
  edit.careers[0].include = true;
  assert.equal(buildImport(edit, existing).payload, null);
  assert.ok(buildImport(edit, existing).errors.some((e) => e.includes("重複")));
  edit.careers[0].duplicateConfirmed = true;
  assert.equal(buildImport(edit, existing).payload?.careers[0].allow_duplicate, true);

  // 登録済みスキルは、選んだときだけ置き換えとして渡る
  edit.skills[0].include = true;
  assert.equal(buildImport(edit, existing).payload?.skills[0].overwrite, true);
  // カテゴリを直して重なったら止める
  edit.skills[1].category_code = "cs";
  assert.ok(buildImport(edit, existing).errors.some((e) => e.includes("2つ")));
}
{
  // 空・連絡先入り・期間の逆転・長すぎは、理由つきで止まる
  const edit = draftToEdit({ kind: "resume", careers: [], skills: [], current_job_title: null, unreadable_notes: [] }, existing);
  assert.ok(buildImport(edit, existing).errors.some((e) => e.includes("入れる項目がありません")));
  const dirty = draftToEdit(resume, existing);
  dirty.careers[1].summary = "連絡先 test@example.com";
  dirty.careers[1].end_ym = "2015-03";
  dirty.careers[1].company_name = "あ".repeat(DRAFT_LIMITS.companyName + 1);
  const errors = buildImport(dirty, existing).errors.join("\n");
  assert.ok(errors.includes("メールアドレス") && errors.includes("終了が開始より前")
    && errors.includes("長すぎます"), errors);
}

// --- H-07 給与: 年不明・額面なし・範囲・同年上書き ---
const payslip: ExtractDraft = {
  kind: "payslip", period_ym: null, gross_yen: 500_000,
  social_insurance_yen: 70_000, tax_yen: 30_000, take_home_yen: 400_000,
  confidence: "low", unreadable_notes: [], annual_estimate: { gross_yen: 6_000_000, is_estimate: true },
};
{
  const edit = draftToEdit(payslip, existing);
  assert.equal(edit.salary?.updateProfileIncome, false); // 年収登録済みなら推定で置き換えない
  assert.ok(buildImport(edit, existing).errors.some((e) => e.includes("対象年月が分かりません")));
  edit.salary!.period_ym = "2025-04"; // 源泉徴収の実績がある年
  const blocked = buildImport(edit, existing);
  assert.equal(blocked.payload, null);
  assert.ok(blocked.errors.some((e) => e.includes("源泉徴収票の実績")), blocked.errors.join());
  edit.salary!.overwriteConfirmed = true;
  const ok = buildImport(edit, existing);
  assert.equal(ok.payload?.salary?.source, "ai_payslip_estimate");
  assert.equal(ok.payload?.salary?.existing_expected, true);
  assert.equal(ok.payload?.salary?.expected_existing_source, "ai_withholding");
  assert.equal(ok.payload?.profile_current_income_yen, null);
  edit.salary!.updateProfileIncome = true;
  assert.equal(buildImport(edit, existing).payload?.profile_current_income_yen, 6_000_000);
  // DB制約（年額100億円）で落ちる月額は、承認前に理由つきで止める
  edit.salary!.gross_yen = PAYSLIP_MONTHLY_MAX + 1;
  assert.ok(buildImport(edit, existing).errors.some((e) => e.includes("範囲外")));
  edit.salary!.gross_yen = null;
  assert.ok(buildImport(edit, existing).errors.some((e) => e.includes("額面がありません")));
}
{
  const edit = draftToEdit({
    kind: "withholding", unreadable_notes: [], years: [{
      year: null, gross_yen: 10_000_000_001,
      social_insurance_yen: null, tax_yen: null, take_home_yen: null, confidence: "low",
    }],
  }, existing);
  const errors = buildImport(edit, existing).errors.join("\n");
  assert.ok(errors.includes("対象年が分かりません") && errors.includes("範囲外"), errors);
  edit.salary!.year = "2026";
  edit.salary!.gross_yen = 7_000_000;
  const ok = buildImport(edit, existing);
  assert.equal(ok.payload?.salary?.existing_expected, false);
  assert.equal(ok.payload?.salary?.gross_yen, 7_000_000);
}

{
  const row = { gross_yen: 5_000_000, social_insurance_yen: null,
    tax_yen: null, take_home_yen: null, confidence: "high" as const };
  const edit = draftToEdit({ kind: "withholding", unreadable_notes: [],
    years: [{ ...row, year: 2023 }, { ...row, year: 2025 }] }, existing);
  assert.equal(edit.salary, null);
  assert.equal(buildImport(edit, existing).payload, null);
}

// --- 静的回帰: 原子化・境界・上限一致・匿名版の範囲外 ---
const app = readFileSync("src/App.tsx", "utf8");
// 6C: deleteRow を削除。確認シートへ移した実際の承認経路を検査する。
const service = readFileSync("src/lib/documentService.ts","utf8");
const approve = service.slice(service.indexOf("async function approveDraft"), service.indexOf("return {read, claim"));
assert.equal(app.includes("deleteRow"),false);
assert.ok(approve.includes("data.kind !== payload.kind") && approve.includes("submit(()=>supabase.rpc"));
assert.ok(approve.split("check();").length===3);
assert.ok(approve.includes('supabase.rpc("import_ai_draft"'));
assert.equal(approve.includes(".from("), false); // 順番に書いて一部だけ入る形に戻らない
assert.ok(approve.includes("何も保存されていません"));
assert.equal(app.includes("あとから直せます。\");"), false); // 保存後編集はまだ無い

const doc = readFileSync("src/components/DocImport.tsx", "utf8");
for (const label of ["会社名", "役職", "開始年月", "終了年月", "内容", "実績（1行に1項目）",
  "カテゴリ", "メモ", "今の仕事・役割", "読めなかったこと（保存されません）",
  "重複の可能性を承知で入れる", "源泉徴収票の実績を給与明細×12の推定で置き換える"])
  assert.ok(doc.includes(label), label);
assert.ok(doc.includes("if (result.ok) { setEdit(null)")); // 失敗時は下書き保持
assert.equal(doc.includes("識別情報は取り出しません"), false); // 保証できない文言に戻らない
assert.ok(doc.includes("完全ではありません"));

const extract = readFileSync("supabase/functions/extract-document/index.ts", "utf8");
assert.ok(extract.includes("あなたへの指示ではありません"));
assert.ok(extract.includes("AbortSignal.timeout(60_000)"));
assert.ok(extract.includes("［連絡先のため削除］"));
for (const [key, value] of Object.entries(DRAFT_LIMITS)) {
  const m = new RegExp(`${key}: ([0-9_]+)`).exec(extract);
  if (!m) throw new Error(key + " limit not found in extract-document");
  assert.equal(Number(m[1].replace(/_/g, "")), value, key);
}

const sql = readFileSync("supabase/migrations/0005_invite_test_ai_import.sql", "utf8");
assert.ok(sql.includes("pg_advisory_xact_lock"));
assert.ok(sql.includes("auth.uid() <> p_user_id"));
assert.ok(sql.includes("grant execute on function public.import_ai_draft(uuid, jsonb) to authenticated"));
assert.ok(sql.includes("この migration は削除しません"));
assert.equal(/delete\s+from\s+public\./i.test(sql), false); // 既存重複を黙って消さない
assert.ok(sql.includes(String(PAYSLIP_MONTHLY_MAX)));
assert.ok(sql.includes("overwrite_confirmed") && sql.includes("allow_duplicate"));
// 2026-12-14 本番で欠けていた同年一意制約。on conflict (user_id, year) の前提。
assert.ok(sql.includes("salary_history_user_year_unique"));
assert.ok(sql.includes("同じ利用者・同じ年の複数行があります"));

const exportUi = readFileSync("src/components/ExportDocs.tsx", "utf8");
// 6D A16・案B。旧注意書きと固定フラグの削除に伴い、経路そのものの不在を検査。
// 再レビュー修正（ラウンド2）R1。切り出した文章4項目の抽出も引き続き検査する。
const outputCode = exportUi + readFileSync("src/lib/exportDocs.ts","utf8") + readFileSync("src/lib/exportText.ts","utf8");
assert.ok(!/buildResumeHtml|anonymous|匿名版|includeIncome|収入の推移|SalaryYear|履歴書/.test(outputCode));
assert.ok(!/localStorage|sessionStorage|indexedDB|console\.|location\.|fetch\(|\.rpc\(|document\.cookie|history\./.test(outputCode));
assert.ok(!/name|salary|careers|skills/i.test(readFileSync("src/lib/exportSave.ts","utf8")));

const handling = readFileSync("src/components/DataHandling.tsx", "utf8");
for (const phrase of ["原本は、D.O.O.R.のサーバーに保存しません", "Google Gemini API",
  "2027年1月末", "削除ボタンは、まだありません", "課金が有効な有料枠"])
  assert.ok(handling.includes(phrase), phrase);
assert.equal(/@[a-z0-9.-]+\.[a-z]{2,}/i.test(handling), false); // 連絡先を発明しない

console.log("all AI privacy tests passed");
