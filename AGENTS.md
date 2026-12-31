# DRIFTWOOD — AI へのルール

> 嵐が迫る無人島から脱出するため、水・食料・木材を集め、不足すれば投票やアイテムで出し抜く、**完全オリジナルデザインのニセ協力型サバイバル・オンラインボードゲーム**（3〜12人・CPU／パス＆プレイ／スマホ各自オンライン対戦対応）。

## コマンド
- `npm run dev` — 開発サーバー
- `npm run typecheck` — 型チェックのみ
- `npm run build` — 型チェック + 本番ビルド（作業の区切りごとに必ず通す）
- `npm run preview` — 本番ビルドプレビュー

## 構成（どこに何があるか）
- `docs/PLAN.md` — 開発計画・段階表・決まったこと・早送り計測数値
- `docs/CHECKLIST_FOR_HUMAN.md` — 人間が現物と照合して確認する項目チェックリスト
- `index.html` — スマホ縦画面最優先（390×844）／PC 2カラム対応のシェル
- `src/style.css` — 南国サバイバル＆木製ボード調レスポンシブ UI（文字切れ・はみ出し防止）
- `src/data/constants.ts` — 資源上限・袋玉構成・人数別初期値・天候配分・アバター・定型文などの定数集
- `src/data/cards.ts` — 基本54枚＋拡張20枚のオリジナル漂着品カード定義＆枚数検証
- `src/data/characters.ts` — 拡張オリジナルキャラクター20種の能力定義
- `src/data/events.ts` — 拡張「島の先客イベント」18種（Lv I / II / III 各6枚、12枚山札構成）
- `src/game/types.ts` — ゲーム状態・アクション・サニタイズ済みビュー型定義
- `src/game/engine.ts` — 決定論対応（シード乱数可）コアゲームエンジン・割り込み・投票・手札秘匿サニタイズ
- `src/game/cpu.ts` — 6性格CPU思考・信頼/ヘイト計算・拡張能力/イベント判断・日本語吹き出し発話
- `src/net/transport.ts` — `RoomTransport` 抽象インターフェース＆メッセージ検証
- `src/net/peerTransport.ts` — PeerJS による WebRTC P2P ルーム通信
- `src/net/localChannelTransport.ts` — `BroadcastChannel` による同一ブラウザ内マルチタブ同期通信（テスト／デモ用）
- `src/net/hostSession.ts` — ホスト権威セッション（意図検証・個別秘匿ビュー配信・CPU自動進行）
- `src/ui/islandCanvas.ts` — 天候・フェイズ・いかだ進捗・嵐に連動する 2D Canvas ライブ島ジオラマ（画質 高/低 切替）
- `src/ui/avatars.ts` — 状態に応じて表情が変わるオリジナル SVG アバター12種
- `src/ui/sound.ts` — Web Audio API シンセ効果音＆ミュート切替
- `src/ui/app.ts` — タイトル／ロビー（QR生成＆招待URL）／スマホ1画面完結プレイUI／図鑑・ログモーダル
- `src/main.ts` — エントリポイント・URLパラメータ自動参加・デバッグ入口 `window.__driftwood`
- `tools/test/verify.py` — Playwright 自動検証（エラー検査・スマホ/PC撮影・2タブ同期＆秘匿検証）

## ルール
- **デザインはすべてオリジナル**。実在のゲーム名・ロゴ・カード名・イラスト・商標は一切使用しない
- **スマホ縦画面（390×844）で1画面完結・視認性最優先**。テーブル中央の共有画面は不要とし、各自のスマホに島全体と手札が収まるようにする
- **セキュリティ（XSS 禁止）**：プレイヤー名・チャット・吹き出し・カードテキストなどすべて DOM 生成＋`textContent` を使い、`innerHTML` に外部文字列を絶対に入れない
- **手札秘匿の厳守**：オンライン対戦時はホストが必ず `getViewForPlayer(playerId)` でサニタイズした状態のみを送信し、他プレイヤーの非公開手札配列や山札順を送らない
- **数値は定数にまとめる**：バランス・色・タイマーなどは `constants.ts` 等に集約する
- **重い演出の切替**：Canvas の雨・波・稲妻パーティクルなどは画質「高 / 低」で切り替えられるようにする
- **確認手順**：変更後は必ず `npm run build`、早送りシミュレーション、および `tools/test/verify.py` でスマホ／PCスクリーンショットを目視確認する
- **報告の型**：「変えたこと → 確かめたこと → 確かめていないこと → 次」

## デバッグの入口
- `window.__driftwood`：`.engine` / `.state()` / `.startQuickSolo(players, opts)` / `.stepCpu(n)` / `.forcePhase(...)` / `.forceShortage(...)` / `.setWeather(...)` / `.setQuality('high'|'low')` / `.runSimulation(games, players, useExpansion)`

## 共通のノウハウ（hub から・2026-12-27）
- ゲーム作りの共通のやり方は hub（a-ayumi/hub）の `resources/gamedev/kit/`（正本。README の 13 か条から）。クラウドで読むときは hub をつなぐ
  - iPhone アプリにする: `08_iPhoneアプリにする.md`／素材・効果音・紹介動画・宣伝: `09_素材と音と宣伝.md`／つまずいたら: `07_失敗と学び.md`／手戻り・セキュリティ・課金・iOS の注意: `10_手戻り・セキュリティ・課金・iOSの学び.md`／App Store・Google Play の決まり: `11_ストアの決まりとベストプラクティス（Apple・Google）.md`
- **1 PR = 1 テーマ**。出した PR にあとからコミットを足さない（追加は新しい PR）。作業の最初に前の PR がマージされたか調べる
- 同じミスを 2 回したら `docs/lessons.md`（失敗図鑑）に 1 行足す。作業の最初に読む。ほかのゲームでも効くことは hub の kit `07_失敗と学び.md` にも書き戻す
- 同じやり方の再試行は 3 回まで。だめなら原因を調べ直すか別の方法へ。それでもだめなら、試したことと結果を書いて人に聞く
- 大きめの変更は、作った会話とは別の会話（か `/code-review`）で見てもらう
- 直してもらうときは技法の名前で頼む（「長すぎる関数を関数の抽出で分けて」など）。直す前に今の動きをテストで固定する
- ブラウザ・アプリ・Mac の操作など、Claude Code でできることは全部 Claude Code でやる（やり方は hub の `resources/ai-tools/20261227_ClaudeCodeでできる操作は全部任せる（ブラウザ・アプリ・Mac）.md`）。**マージは自動**（確かめが通ったら AI が main に取り込む）
- Apple・Google のベストプラクティスで取り入れられること（2026-12-27 調べ）: まず PWA に（`manifest.webmanifest`・Service Worker）→ Google Play へ・`prefers-reduced-motion`
- 見た目を上げたいときは hub の `resources/gamedev/kit/templates/仕上げのお願い文.md` を頼みごとの下に貼る（自分の画面を撮って直し続ける・続けたコマでちらつきを見る・新しいサブエージェントに批評させる）
- 外の部品・道具は、お金がかかる・登録が要る・外のサーバーに送る物は基本 NG（例外で OK: Gemini API・Google Flow・画像の生成・公式のもの）。中身を読んで確かめた物だけ（ダウンロードして手元で使うのは良い）。NG でも良さそうな物は、決まりに合う代わりと比較の表で見せて利用者が選ぶ。確かめ方は hub の `.claude/skills/repo-scout/`
- 入れてあるスキル（2026-12-29・hub の kit/skills が正本）: `.claude/skills/`（Claude Code）と `.agents/skills/`（Antigravity）に同じ物。仕様→計画→少しずつ作る→直す→見直し→速さ→安全→出す（addyosmani/agent-skills）と gemini-api-dev（Gemini API を使うとき）と ui-ux-pro-max（メニュー・設定・結果画面の見た目と使いやすさ）と 会話・シナリオ用の reader-sim（初見の読者）・character-sim（キャラが何を知っているか）・story-memory・style-creator（口調の癖）・humanizer-ja（AI くささを削る）。直すときは hub を直して配り直す
