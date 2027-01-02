# DeepDive デザインシステム

最終更新: 2027-01-03

matte-minimal（2026-12-26）の「暖かい黒 × 白の透明度階層 × 金」を正とする。
新しい見た目を足すための文書ではなく、既存の軸を明文化して
画面ごとの都度判断とコピペを減らすためのもの。
「現状」と「集約先」を分け、集約は見た目が変わるため画面単位で承認を取って進める。

## 1. トークン

定義場所: `app/globals.css` の `:root`（`--dd-*`）と `@theme inline`。

| トークン | 値 | 用途 |
|---|---|---|
| `--dd-bg` / `--background` | `#171310` | アプリ背景（暖かい黒） |
| `--dd-gold` | `#f5b942` | 金。星・スコア・All-Timeバッジ・focusリング |
| `--dd-text-strong` | white 95% | 主文字・active状態 |
| `--dd-text` | white 70% | 本文・補助 |
| `--dd-text-dim` | white 50% | 非active・注記 |
| `--dd-text-faint` | white 40% | 最弱の注記 |
| `--dd-surface` | white 4% | カード・チップの面 |
| `--dd-surface-strong` | white 10% | active面・強調 |
| `--dd-border` | white 10% | 通常の境界 |
| `--dd-border-strong` | white 25% | 強調の境界 |
| `--dd-border-active` | white 50% | activeチップの境界 |

- 現状は白透明度12段階＋`text-gray-*` の二重系統。集約先は上の4段階で、
  gray系は新規に使わない。既存箇所の置き換えは画面ごとに確認しながら行う。
- ジャケット連動アクセント（`--acc-a` / `--acc-b`、color-mix）は
  NowPlaying内の定義が正。他画面へ広げる場合はここへ移してから使う。
- 危険色・成功色は既存の red / emerald 系をそのまま使い、新色を増やさない。

## 2. タイポグラフィ

- 画面タイトル: text-base〜lg / 本文: text-sm / 補助: text-xs
- text-[11px] はバッジとチップのみ。text-[10px] 以下は原則新規禁止
  （既存79箇所は集約対象として残し、一括変更しない）
- 数字は `tabular-nums` 必須（スコア・再生数・年・統計）

## 3. 余白と半径

- 4pxグリッド（gap/px/py は 1/2/3/4 = 4/8/12/16px を基本）。
  1.5 / 2.5 の半端値は既存の例外として残し、新規では避ける
- 半径の集約先: pill（rounded-full、チップ/ボタン）/ card 16px（rounded-2xl）/
  sheet 上部24px / small 6px。lg/xl/3xl の分散は画面単位で寄せる

## 4. コンポーネント

共通化済み（新規画面はこれらを使う）:

- `Chip`（components/Chip.tsx）: フィルタ/選択チップ。
  size=fixed（h-7、タブ・期間セレクタ）/ auto（py-1、トグル）、
  tone=default / soft（非active文字 white/55）
- ローディングスライドバー: globals.css の `.dd-loading-track` /
  `.dd-loading-slide`（旧 np/aw/ar/st-slide の共通化）
- AlbumTankButton / ArtistTankButton / TrackTankButton / MuteAlbumButton /
  BestRankBadge / Brand / QueueSheet / SimilarDigButton

未共通化（今後の候補。作る時はこの文書へ追記）:

- IconButton（見た目28〜32pxのままタッチターゲット44px保証）
- TabBar（ホーム上部4等分・DIVE 6等分。role="tab" / aria-selected 付き）
- Sheet / Badge / ScoreRing / Toast / EmptyState

iPod画面（/ipod）は筐体再現として意図的に個別設計で、共通化対象外。

## 5. モーション

- duration 3段階: `--duration-fast` 120ms / `--duration-base` 200ms /
  `--duration-slow` 320ms。現状の大半はTailwind既定150msで、
  置き換えは画面単位（見た目が変わるため）
- easing: `--ease-out`（入場・開く）/ `--ease-in-out`（往復・スライド）
- 押下フィードバック（active:scale-90/95）は操作ボタンに付ける
- `prefers-reduced-motion` ではスライドバーとfade-in-upを止める（globals.css）
- シート/タブ遷移の標準化はMotion限定導入の検討時にここへ定める

## 6. レスポンシブ

対象デバイス: スマホ縦 / スマホ横（1画面完結）/ Xiaomi Pad Mini 8.8型 /
13型タブレット / PC。

- ブレークポイント: `md:` `xl:` と任意値 min-[560px] / min-[640px] /
  min-[901px]、globals.css の横画面メディアクエリ
  （orientation: landscape + max-height: 500px）
- 固定高さの画面は、要素を足す前に合計高さを予算計算し、
  中間サイズ（8.8型・13型）でもはみ出さないか確認する

## 7. アクセシビリティ

- focus-visible: 金2pxアウトライン＋2pxオフセット（globals.css標準）。
  個別に消さない
- アイコンのみのボタンは aria-label 必須
- タブは role="tab" / aria-selected（TabBar共通化時に実施）

## Matte Deck（2027-01-03、フェーズ1）

無彩色・マットな音楽機材風へ全面統一する新トーン。Android HubScreen と揃える。
フェーズ1は共通トークン＋BLK/WHT切替＋NowPlaying＋Queue/Branchシート。
DIVE/AOTY/GOAT/STATS はフェーズ2で乗せ替える（それまでは `--dd-*` 旧トークンを
Matte Deck へマッピングしてテーマ追随させる）。iPod画面は対象外。

- トークン: `app/globals.css` の `--md-*`、`data-theme="dark"|"light"`（`<html>`）。
  localStorage `dd-theme` に永続化し、`app/layout.tsx` のインラインスクリプトで
  描画前に適用（FOUC対策）。切替UIはヘッダーの `BLK / WHT`（components/ThemeToggle.tsx）。
- BLK（dark、デフォルト）: bg `#0E0E10` / surface `#17171A` / surface-strong `#202024` /
  border `#2B2B30` / text `#F2F2F5` / text-sub `#9C9CA5` / LED緑 `#4ADE80` / アンバー `#F59E0B`
- WHT（light、ウォームストーン）: bg `#E5E5E0` / surface `#F1F1EC` / surface-strong `#DCDCD6` /
  border `#C5C5BD` / text `#18181B` / text-sub `#626269` / LED緑 `#15803D` / アンバー `#B45309`
- 質感: 強い影・派手なグラデーション・ネオン発光なし。角丸8〜12px＋1pxボーダー。
  ジャケット連動アクセント（旧 `--acc-a/b`）は廃止し、緑LED単色＋アンバー補助のみ。
- 共通パーツ: `.md-key`（角丸スクエアのハードウェアキー）/ `.md-key-on`（緑LED点灯）/
  `.md-key-amber` / `.md-led`（極小LEDドット）/ `.md-label` / `.md-panel`。
  数字は `tabular-nums`。
- NowPlaying: 評価は星でなく `[1]〜[5]` キー（5再タップで TIMELESS=`5★`、アンバー）。
  アクションは `[LIKE][TANK][INT][MUTE]` 4キー均等幅。TANKは単押し=Album Tank（緑/ALB）、
  長押し450ms・右クリック=Artist Tank（アンバー/ART、追加専用・今回追加済みLED）。
  トラック行は数字バッジ（`1〜5`/`5★`/`INT`/`-`）、バッジタップでインライン評価
  アコーディオン（`[1]〜[5][INT][CLR]`、任意曲採点は `POST /api/player/rate-track`）。
  Rate & Next と左右手切替は廃止。

フェーズ2（2027-01-03）: DIVE（全タブ）/ AOTY / GOAT / STATS / アーティスト詳細 /
SidePanels / レガシールート（checklist・new-releases・anniversary・share）を
`--md-*` トークンへ乗せ替え完了。評価表示は数字バッジ（1〜4無彩色・5緑・
5★アンバー）、スコア・順位・再生数は tabular-nums。BLK/WHTトグルはホーム
ボトム行に加え DIVE/AOTY/GOAT/STATS のヘッダー右端にも配置。GOATの
ジャンプバーは両テーマで不透明（`--md-bg`）。画像上オーバーレイと
モーダルスクリムの黒のみ例外として残す。iPod画面は引き続き対象外。
