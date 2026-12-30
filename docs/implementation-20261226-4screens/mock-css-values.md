# 統合モックのCSS実物値（2026-12-26 検収で抽出）

Codex追加確認①への回答用。統合モック（Space `d-o-o-r-tong-he-motuku-quan-5hua-mian`）のスタイル定義から直接読み取った値。トークン確定の決定（モック実物の値を正とする、2026-12-26 がく）に基づく受け入れ基準。

- 本文: font-size 15px / line-height 1.6 / font-weight 500 / Zen Kaku Gothic New
- 白いカード（.card）: border-radius 14px、box-shadow なし（border 1px のみ）
- 今月の一歩パネル（.card.step-card）: 角丸は .card 継承で 14px、影なし
- 吹き出し: DOOR側 4px 16px 16px 16px ／ ユーザー側 16px 16px 4px 16px
- 振り返りの白い紙（.reflect-paper）: border-radius 16px、box-shadow 0 2px 10px rgba(23,26,38,.05)
- 入力欄の角丸は用途別: ホーム自由入力 999px ／ 気づき textarea 10px ／ 週メモ 14px ／ AIシート入力 999px
- 要素ごとの上書き例: 吹き出し・挨拶 14.5px/1.65、先週のメモ 14.5px/1.8、気づき本文 14px/1.7

注: 候補とされていた「行間1.7」は実物の body にはなく、正しくは 1.6（1.7 は一部要素のみ）。
