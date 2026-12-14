# DOOR PROJECT

D.O.O.R.（Dream, Objective, Onward, Reality）は、実現したい暮らしから生涯に必要な額、必要な年収、10年後の到達点とマイルストーンを逆算する、招待制のキャリア設計アプリです。

本番: https://t-komuten.com/door/

AIコーディングエージェントは、作業前に [`AGENTS.md`](AGENTS.md) と [`docs/development-workflow.md`](docs/development-workflow.md) を読んでください。

## 現在の構成

- フロントエンド: React 19、TypeScript、Vite 6、カスタムCSS/SVG、PWA
- 配信: GitHub Pages。`main` への反映で `.github/workflows/deploy.yml` が動く
- バックエンド: Supabase Auth（メールリンク）、Postgres、RLS、Edge Functions
- AI: Gemini。書類の下書き読み取りと言葉の壁打ちに使い、金額の計算には使わない
- 計算: ブラウザ内の決定的なルール計算
- 書類: 原本を保存せず、履歴書・職務経歴書はブラウザで生成する

SupabaseのマイグレーションとEdge Functionsは、フロントエンドのGitHub Pages配信では更新されません。本番反映の有無は分けて確認してください。

## 開発

```sh
npm ci
npm run dev
```

ローカル接続先が必要な場合は `.env.example` を参照して `.env.local` を作ります。秘密情報、個人データ、本番エクスポートはリポジトリへ入れません。

レビュー前に次をすべて実行します。

```sh
npm test
npm run typecheck
npm run typecheck:functions
npm run build
git diff --check
```

## ドキュメント

- [`AGENTS.md`](AGENTS.md) — AIエージェントの入口、現在の不変条件、レビュー規則
- [`docs/development-workflow.md`](docs/development-workflow.md) — 正本、役割、リスク別の門番、反映手順
- [`docs/architecture.md`](docs/architecture.md) — 初期の全体設計。現在の決定と食い違う場合は `AGENTS.md` と作業指示を優先
- [`docs/prototype-parity.md`](docs/prototype-parity.md) — プロトタイプとの差異の履歴
- [`docs/ai-design.md`](docs/ai-design.md) — AI読み取りと壁打ちの設計
- [`docs/export-format.md`](docs/export-format.md) — 書類出力の形式
