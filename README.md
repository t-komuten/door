# DOOR PROJECT — build

D.O.O.R.（Dream, Objective, Onward, Reality）。プロダクト表記は「D.O.O.R.」。名前は `src/lib/config.ts` の `APP_NAME` 1箇所で管理する。

## 構成
- フロント: Vite + React + TypeScript（PWA化は後段）。試作 Space `kiyariatoratuku` の5タブ（まとめ／これから／いまの私／やること／お金の内訳）を移植する土台
- バックエンド: Supabase（Auth: メールリンク、Postgres + RLS、Storage: 非公開バケット、Edge Functions: AI呼び出し）
- AI: Gemini API（読み取り・壁打ち）。キーは Edge Function の環境変数のみ。ブラウザに出さない
- ホスティング: Cloudflare Pages / Vercel 等の静的ホスティング（限定URL・noindex）

## なぜこの構成か
- 認証と行レベルセキュリティ（RLS）が最初からあり、給与・経歴という機微データを「本人の行だけ読める」形にできる
- 表形式（給与推移・経歴）が Postgres と素直に合う
- AI呼び出しを Edge Function に閉じ込め、APIキー秘匿・回数制限・同意チェックをサーバー側で強制できる
- 無料枠で限定テスト（5〜10人）が回り、一般公開時にそのまま伸ばせる

## ドキュメント
- docs/architecture.md … 全体設計・データモデル・認証・個人情報
- docs/ai-design.md … AI読み取り／壁打ちのプロンプトとスキーマ、API比較と推奨
- docs/export-format.md … 履歴書・職務経歴書出力フォーマット案
- docs/user-actions.md … ユーザー本人のアカウント作成手順（短い版）

## セットアップ（アカウント作成後）
1. `.env.example` を `.env.local` にコピーし Supabase URL / anon key を入れる
2. `supabase/migrations/0001_init.sql` を Supabase SQL Editor で実行
3. Edge Functions に `GEMINI_API_KEY` を secret 設定してデプロイ
4. `npm install && npm run dev`
