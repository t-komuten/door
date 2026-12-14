# DOOR PROJECT — ユーザー本人の操作（短い版）

Tony側ではアカウント作成・支払い登録はできない。下記だけお願いしたい。所要合計15分程度。

## 1. Supabase（必須）
1. supabase.com でアカウント作成（GitHubログイン可）
2. New Project を作成（プロジェクト名は `door-project`、リージョンは Tokyo / Northeast Asia、DBパスワードは控えておく）
3. Project Settings → API から Project URL と anon key を Tony に共有（service_role key は共有しない）
4. Authentication → Providers で Email（マジックリンク）を有効化

## 2. Gemini APIキー（必須）
1. Google AI Studio（aistudio.google.com）で APIキーを発行
2. キーはチャットに貼らず、Supabase の Edge Function secret に入れる手順を Tony が案内する（画面共有で一緒に、が安全）
3. 課金有効化が必要な場合は Google Cloud 側で支払い方法を登録。限定テストの上限額（例：月3,000円）を予算アラートで設定

## 3. ドメイン（任意・後回し可）
- 限定テストはホスティングの標準URL＋招待制で開始できる。独自ドメインは後回しでよい
- プロダクト名は D.O.O.R.（ドキュメントタイトル DOOR PROJECT、2026-12-13決定）。一般公開前にドメイン取得と商標の軽い確認をする

## Tony側でやること
- スキーマ適用、Edge Function デプロイ、招待リスト設定、回数・原価上限、動作確認

## 4. スキーマ適用（SQL Editor、CLI不要）— 2026-12-13追記
プロジェクト作成済み（DOOR PROJECT / Tokyo）。接続情報は Tony 側で .env に設定済み。
1. Supabase ダッシュボード左メニュー「SQL Editor」→「New query」
2. `supabase/migrations/0001_init.sql` の全文を貼り付けて「Run」
3. 「Success. No rows returned」が出れば完了（テーブル10個＋RLSポリシー作成）
4. 左メニュー「Table Editor」で profiles 等が見えるか確認

## 5. 認証（メールリンク）設定
1. 左メニュー「Authentication」→「Providers」→ Email を有効化（マジックリンク）
2. 「Authentication」→「URL Configuration」で Site URL に本番URL（決まるまでは http://localhost:5173）、Redirect URLs に同じURLを追加
3. 招待制にする場合：Authentication → Settings で「Allow new users to sign up」を一旦オフにし、招待メールから追加（または allowlist テーブルで制御）

## 状態（2026-12-13 13:36 JST）
- Supabase プロジェクト作成済み（DOOR PROJECT / Tokyo）、0001 SQL 実行済み、Email 認証有効を確認
- Gemini APIキー発行済み、Tony 側で安全に保管（チャットには残していない）
- Tony 側: メールリンク認証＋「いまの私」保存/読み込みを実装し、ビルド成功を確認
- 残り1つ: `supabase/migrations/0002_grants.sql` を SQL Editor で実行（権限不足で保存が弾かれるため。次にPCを開いたときでよい）

## 6. Edge Functions デプロイ（2026-12-13 実装済み・貼るだけ）
AI読み取りと壁打ちは Supabase Edge Functions で動く。キーはサーバー側 secret のみ。
1. Supabase 左メニュー「Edge Functions」→「Deploy a new function」→「Via Editor」
2. 関数名 `extract-document`、`supabase/functions/extract-document/index.ts` の全文を貼って Deploy
3. 同じく関数名 `coach`、`supabase/functions/coach/index.ts` の全文を貼って Deploy
4. Edge Functions → Secrets に `GEMINI_API_KEY` を追加（発行済みのキー。チャットには貼らない）
   - モデルを変えたいときだけ `GEMINI_MODEL` も追加（既定 gemini-3.5-flash-lite。旧 gemini-2.5-flash は2026-12-01終了）
5. 招待リスト: `supabase/seed_allowlist.example.sql` のアドレスを書き換えて SQL Editor で実行
   （自分のアドレス必須。入れるまではログインした全員がAIを使えるので、URL共有前に必ず）

## 7. フロントのデプロイ（推奨: GitHub Pages）
家事🌸咲かせ・ホームページと同じ形。無料、操作は最小。
1. GitHub に新しいリポジトリを作る（例 `door`、Private可。PagesはPublicリポジトリか有料プランが必要な点に注意）
2. このフォルダの中身を push する（Tony側で準備済み: `.github/workflows/deploy.yml`、`.env.production` は公開可能なキーだけ）
3. リポジトリ Settings → Pages → Source を「GitHub Actions」にする
4. 公開URL（例 https://t-komuten.github.io/door/）を Supabase Authentication → URL Configuration の
   Site URL と Redirect URLs に追加する（メールリンクの戻り先）
- 代替: Vercel / Cloudflare Pages でも同じ dist がそのまま載る。アカウント追加が要る分、Pages推奨

## 状態（2026-12-13 夕・前倒し実装）
- 実装済み: 書類AI読み取り（職務経歴書・給与明細・源泉徴収票、同意→下書き→承認→保存、原本保存なし、識別子抽出なし、月10回上限）
- 実装済み: 履歴書・職務経歴書出力（匿名版・収入推移トグル・印刷PDF・HTMLダウンロード、氏名は保存しない）
- 実装済み: AI壁打ち（数字はルール計算、金額アップ提案なし、入力に無い金額はサーバーで弾く、月30回上限）
- 実装済み: 5タブ（まとめ／これから／いまの私／やること／お金の内訳）の本番保存
- 検証済み: ビルド成功、ロジックテスト（資産見込み・金額チェック・匿名出力）通過、クライアントに秘密鍵なし
- 未検証: Gemini実呼び出し（secret投入＋関数デプロイ後、実書類で1回確認する）
- ユーザー操作: 上記6（関数2本貼付＋secret＋招待リスト）と7（リポジトリ作成＋Pages有効化＋URL登録）
