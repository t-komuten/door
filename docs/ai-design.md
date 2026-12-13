# DOOR PROJECT — AI設計（読み取り・壁打ち）

## API比較と推奨（2026-12-13時点の公開情報ベース。価格は変動するため契約前に公式で再確認）

| 観点 | Gemini | Claude | GPT (OpenAI) |
|---|---|---|---|
| 画像・PDF入力 | PDFをそのまま渡せる。文書ページは低トークン換算で安い | 画像・PDF対応。表の読み取りは堅い | 画像・ファイル入力対応。構造化出力が強い |
| 構造化JSON | responseSchema で型指定可 | tool use で型指定可 | Structured Outputs が最も厳密 |
| コスト感 | Flash系が最安クラス（入力 $0.1〜1.5/1M 目安） | Sonnet系 $2〜3/$10〜15、Haiku系は安い | mini/nano系は安い、上位は高い |
| 日本語の壁打ち文 | 良い。やや説明的 | 語りかけ・文体は最も自然 | 良い。指示追従が強い |
| 実装 | REST 1本、Files APIでPDF可 | REST、PDFはbase64/document | Responses API、ファイルID可 |

**推奨：Gemini（Flash系を読み取り、壁打ちも同系で開始）**
理由：給与明細・職務経歴書のPDFをそのまま安く読めるのが核の体験（撮影/アップロード→下書き）に直結する。限定テストの原価上限にも収まりやすい。壁打ちの文体で物足りなければ、coach だけ Claude Sonnet 系に差し替えられるよう Edge Function 内でプロバイダを分離しておく（数字はルール計算値、AIは言葉だけ、の原則は共通）。

## 読み取り（extract-document）
入力：書類ファイル（PDF/画像）＋種別（resume / payslip）＋同意済みフラグ
出力：構造化JSON「下書き」。保存はせず、画面で承認・修正してから通常の保存APIで入れる。

プロンプト方針：
- 「書類に書かれていないことは推測しない。読めない項目は null」
- 経歴は汎用カテゴリ（skill_categories の code 一覧をプロンプトに渡す）に当てはめる。本人固有の造語カテゴリを作らない
- 金額は円の整数。給与明細は対象年月・額面・社会保険料合計・税・手取りを分ける
- 各項目に confidence（high/medium/low）を付け、低信頼は画面で「確認してね」と出す
- 個人名・住所・電話等の識別情報は抽出対象に含めない（プロフィールに入れない）

出力スキーマ（resume）：
```json
{
  "careers": [{"company_name": "string|null", "title": "string|null",
    "start_ym": "YYYY-MM|null", "end_ym": "YYYY-MM|null",
    "summary": "string", "achievements": ["string"], "confidence": "high|medium|low"}],
  "skills": [{"category_code": "sales|cs|hr_org|product|engineering|design|marketing|bizdev|finance|legal|operations|management|other",
    "note": "string", "confidence": "high|medium|low"}],
  "current_job_title": "string|null",
  "unreadable_notes": ["string"]
}
```
出力スキーマ（payslip）：
```json
{
  "period_ym": "YYYY-MM|null",
  "gross_yen": 0, "social_insurance_yen": 0, "tax_yen": 0, "take_home_yen": 0,
  "confidence": "high|medium|low", "unreadable_notes": ["string"]
}
```
検証：Edge Function でスキーマ検証＋金額の整合チェック（額面 − 社保 − 税 ≒ 手取り、±2%）。外れたら confidence を下げて画面で確認を促す。数字をAIに「直させ」ない。

## 壁打ち（coach）
入力（サーバー側で組み立て）：
- ルール計算値：必要年収、ギャップ、資産見込み、不足額、段階案（今月の一手、1/3/5/10年）、採用中の手段
- 現在地の要約：汎用カテゴリ、給与推移の伸び率、経歴の要約（会社名は任意で伏せる）
- ユーザーの一言（任意）

出力：オススメ1つの理由文＋次の一手＋時間軸の見通し（短文）。数字は入力値をそのまま引用させ、新しい金額を生成させない（プロンプトで明示し、出力中の金額が入力に無い場合は弾いて再生成 or 定型文に落とす）。

トーン：語りかけ。「〇〇しません」式の言い訳文は禁止。無理な一気案を勧めない。段階案と時間軸を必ず含める。
