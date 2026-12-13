# DOOR PROJECT — 全体設計（2026-12-13）

## 原則（設計メモから継承）
- 相手に無理をさせない。選んでもらえる形にする。本人は入力者ではなく承認者
- 数字はルール計算、言葉だけAI。無料＝選択式＋計算、有料（限定テストでは回数制限つき無料）＝AI読み取り・壁打ち
- オススメは1つ、段階案ベース、時間軸 1/3/5/10年、強調は1つ、語りかけ、馴染みある言葉＋アイコン

## システム構成
```
ブラウザ(PWA/SPA)
 ├─ Supabase Auth（メールリンク / OTP）
 ├─ Postgres（RLS: user_id = auth.uid() の行のみ）
 ├─ Storage（非公開バケット documents。署名URLのみ、本人のみ）
 └─ Edge Functions
     ├─ extract-document … 書類→構造化JSON下書き（要同意・回数制限）
     └─ coach … 壁打ち（ルール計算値を入力、言葉だけ生成）
          └─ Gemini API（キーは secret）
```

## データモデル
全テーブル `user_id uuid references auth.users` + RLS 有効。金額は円の整数（bigint）で持つ（浮動小数回避）。

| テーブル | 主な列 | 備考 |
|---|---|---|
| profiles | age, family_type, region, current_job_title, current_income_yen, current_assets_yen, monthly_saving_yen | プロフィール＋現在地の当たり |
| wishes | category(house/travel/education/car/old_age/other), choice, note, estimated_cost_yen, timing_year | ライフプラン要望。choice に undecided / none_of_these を必ず含む |
| careers | company_name, title, start_ym, end_ym, summary, achievements(jsonb), sort_order | 経歴。会社名は任意（匿名可） |
| skill_categories | code, label | 汎用カテゴリのマスタ（営業/CS/人事・組織/プロダクト/開発/デザイン/マーケティング/経営企画/財務/法務/オペレーション/マネジメント等） |
| user_skills | category_code, level(1-5,任意), note, source(manual/ai_draft) | 本人固有の言葉ではなく汎用カテゴリに当てはめる |
| salary_history | year, gross_yen, social_insurance_yen, tax_yen, take_home_yen, source | 額面・社保・手取り推移。月次明細は年次に集約して持つ |
| plans | target_years(既定10), required_income_yen, target_assets_yen, assumptions(jsonb), computed_at | ルール計算の結果スナップショット。前提を必ず保存 |
| adopted_means | kind(main_job/side_job/invest/expense/timing), title, monthly_effect_yen, start_year, status | 採用した手段。結論・推移へ反映 |
| documents | kind(resume/payslip/other), storage_path, status(uploaded/extracted/confirmed/deleted), consent_at | 原本は非公開。確認後は原本削除を選べる |
| ai_usage | kind(extract/coach), tokens_in, tokens_out, cost_estimate_yen, created_at | 回数・原価上限の判定用 |

計算（生涯必要額・必要年収・ギャップ・段階案・等比逆算）は `src/lib/calc.ts` の純関数に集約し、試作と同じ入力で同じ数字になることをテストで担保する。

## 認証
- メールリンク（マジックリンク）方式。パスワードを持たない
- 限定テストは招待制：許可メールリスト（Edge Function / DB の allowlist テーブル）にあるアドレスだけ登録可
- セッションは Supabase Auth 標準。RLS で他人の行は読めない・書けない

## 個人情報の取り扱い
- 収集するのは本人が入れた／承認した情報のみ。書類原本は非公開バケット、本人のみアクセス
- AI送信は明示同意（consent_at 記録）後のみ。送信先（Google Gemini API）と目的を画面に明示
- 原本は抽出確認後に削除できる（既定は保持しない選択肢を提示）。アカウント削除で全データ削除（cascade）
- ログに書類内容・給与額を出さない。ai_usage はトークン数と推定原価のみ
- 限定テストでも「取り扱い」ページを置く（docs/export-format.md とは別に画面文案を用意）

## 回数・原価上限
- extract: 1人あたり月10回、coach: 月30回（限定テスト値。ai_usage で判定し超過は丁寧に止める）
- ファイル上限 10MB、PDF/画像のみ。1リクエスト1書類

## 移植時の数字合わせメモ
試作の表示（資産2,000万＋月20万・年5%・10年 → 6,363万円）と素の複利式（期末積立）では約6,400万円と数十万円ずれる。積立タイミング（期首/期末）等の前提差とみられるため、移植時に試作の計算式を正として calc.ts を合わせ、同じ入力で一致することを確認する。
