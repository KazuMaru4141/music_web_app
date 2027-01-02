# DeepDive アプリ仕様

最終更新: 2027-01-01

自作音楽評価Webアプリ（Next.js / Vercel / Supabase / Spotify）。
再生中の曲を星評価し、アルバムスコア・年間ベスト・プレイリスト運用・新譜発掘を回すための個人用アプリ。
デザイン（トークン・共通コンポーネント・モーション・レスポンシブ）は [design-system.md](design-system.md) を正とする。

## 採点ルール

### 普段のアルバムスコア（表示・DB保存）

- 曲ごとの点数: ★6=120 / ★5=100 / ★4=80 / ★3=60 / ★2=10 / ★1・0=0
- アルバムスコア = 曲の点数合計 ÷ 分母
  - 分母 = max(総曲数 − 採点除外曲数, 採点済み曲数)
- 採点除外（`songs.excluded`）: インタールード等を分子・分母どちらからも外す。星は残り、戻せる
- 新規再生曲は自動で★3登録（既存評価は上書きしない）。手動の星付け替えは上書き可
- スコア上限なし（★6で100超えあり）。DB保存は小数2桁、表示は1桁
- 曲の同一判定は括弧内のバージョン表記（Acoustic / Demo / Remix / feat. 等）を区別する
  （remaster / deluxe / explicit / clean は同一扱い）

### 年間ベスト選考用スコア（選考時だけ。普段のスコアは不変）

- 対象: 前年12月〜当年11月末発売、アルバムのみ、通常スコア68点以上が候補
- ★3減点を2案併走: ★3=55案 / ★3=50案（他の星は普段と同じ配点）
- 最終点 = 選考用スコア + ★ボーナス + 再生数ボーナス。ボーナスは2方式併走
  - 通常案: ★ボーナス = ★5率×5 + ★4率×2（★6は★5側）／再生数ボーナス = 再生数÷25、上限+3
  - 改善案v2: ★ボーナス = ★6率×6 + ★5率×4（キラー曲評価）／再生数ボーナス = min(3, 周回数×0.4)、周回数 = 再生数 ÷ 分母曲数
- 再生数 = spotify_album_id一致分 + キー照合分（IDなし行のみ。二重計上なし）
- 算出API: `GET /api/best50?year=YYYY`（by_60 / by_55 / by_50 / by_55_v2 / by_50_v2、各上位60）
- 毎晩22時ごろに算出レポート（55案・50案・各v2の順位変動）。正式採用案は様子を見て決める

## 画面

### ホーム（NowPlaying）

- 上=表示、下=操作デッキ（指が届く配置）。スマホ／タブレット／PC横長に対応
  - スマホ横画面（アスペクト比19/10以上）: 左ジャケ＋星、右曲リスト
  - PC・タブレット横長（xl）: 右にサイドパネル（プレイリスト＋キュー、無限スクロール、+Tank / +Queue）
- ジャケット連動アクセントカラー、ガラス風UI（デッキ・ボタン・曲リスト行・サイドパネル）、
  金色グラデーションの星、バッジ（Album / ジャンル / スコア / 年間ベスト / All-Time金バッジ）
- 曲リスト: 行ごとにキュー追加・採点除外トグル・PickTank追加・小星表示。
  再生中の行はアクセントバー＋淡い背景。上下フェード（mask）
- デッキ: Rate & Next（既定OFF）、左右手切替、ハート、PickTank、ArtistTank、アルバムブロック、再生操作
- 統計バー: アーティスト／アルバム／曲／今日（今月切替）／総再生数
- 上部ピル: 発掘 / ベスト / アワード / iPod / レポート

### iPod風画面（/ipod）

- クリックホイール操作（回転=移動・星付け、中央=決定、MENU=戻る）、カチッ音＋バイブ
- 初期画面Now Playing。メニュー: ベスト（年別Cover Flow）/ 今日の1枚 / Now Playing / プレイリスト / キュー / 設定
- 白黒切替、HOLDスイッチ、バックライト減光、実バッテリー表示、マーキー
- Tank追加はアルバム人気上位・未採点3曲（アルバムモード）
- Rate & Nextは未実装（後回し決定済み）

### 発掘ハブ（/discover）

タブ: これから（発売予定）/ インボックス / チェックリスト（金曜新譜）/ 周年 / スルメ / レーベル

- これから: `upcoming_releases`。週次収集（月曜朝）。発売済みはSpotify ID解決でTank追加可
- チェックリスト: 金曜新譜リスト。Supabase同期、過去週も選択可。金曜cronが自動登録
- 周年: ハート付きアーティストの対象年（1997 / 2007 / 2017）アルバム。Spotify実タイトル照合＋化けバッジ
- スルメ: よく聴いたのにスコア60未満の盤（RPC `surume_candidates`）。
  全期間／直近1年、発売年セレクタ、採点済み曲数バッジ、全曲採点済みは自動除外
- レーベル: Discogs連携（`DISCOGS_TOKEN`）。お気に入り3レーベル
  （The Militia Group / Drive-Thru Records / Tooth & Nail Records）、
  年代・未聴のみ・Spotifyで聴ける盤のみ、各行AlbumTankボタン、応答1日キャッシュ、もっと見る

### その他

- アーティストページ（/artists/[id]）: 統計、人気曲（行ごとTank）、ディスコグラフィ、Last.fm About/類似
- ベストページ: 年別（1960〜）・All-Time。対象期間は前年12月〜当年11月末、60点以上
- アワード: 総合点 = S×0.5 + R×0.3 + P×0.2（Rは★4=1 / ★5=2 / ★6=3の重み）
- レポート: 日／月／年別の再生統計

## プレイリスト運用

### PickTank / CatchTank

- PickTank（`6rLNo5wRAXwDSzyGwQQRsB`、旧AlbumTank）: 自分で選んだ盤。
  経路は共有リンク（link）／プレイリスト手動取り込み（playlist_manual）／
  直接投入（NowPlaying・周年・レーベル・あんこ投入等）
- CatchTank（`5Cnz7cbqCvN9uvB48wZKr6`）: 機械が網で集めた新譜。
  経路はペルソナ（persona）／公式プレイリスト抽出（playlist）／
  新譜監視（watch、旧「新譜」セグメント含む）／Apple（apple）
- 合体行は出どころ（`origin_kinds` / `sources`）に link か
  playlist_manual が1つでもあればPickTank優先、機械経路のみなら
  CatchTank。行の「…」メニュー「別Tankへ追加」で明示的に逃がせる
  （＋ボタン長押しでも同じメニュー）
- アルバムモード: 人気上位3曲、アルバムのみ、未採点のみ（再生済みでは補わない）、1分未満除外、Tank内重複スキップ
- 曲指定モード: 手動で選んだ曲は採点済みでも追加可（重複チェックのみ）
- 投入API: `POST /api/album-tank` の `tank: "pick" | "catch"`
  （既定 pick。APIパス・識別子は旧名のまま）
- 掃除: 両Tank共通。追加後に再生した曲だけを毎朝4時ごろ自動削除
  （追加24時間以内除外、1回最大300曲/Tank、削除があった日だけ報告）。
  既存PickTankの中身は遡及移行しない

### 自動生成プレイリスト

- DailyBlend（20曲）: Not Rated 8 / Featured 5 / High Score 4 / Top-100 3。
  last_touched基準、聴き直し系は★1〜2除外、ミュート対応
- RecentNotRated: 直近30日更新のハート付きアルバム未聴曲、1アルバム1曲・上限200曲、日曜置換更新
- RecentFeatured: 5週間以内にハートしたアルバムの未採点上位3曲、上限100曲、日曜置換更新
- 聞き込みブレンド（30曲、月曜未明更新）: ★4で30日以上未接触12 / 直近60日発売・★4以上アルバムの未聴曲10 / ★3で180日以上未接触8
- 消化クリーンアップ: DailyBlend / RecentNotRated / RecentFeatured から、
  再生済み・Tank入り済み（PickTank / CatchTank両方、追加24時間以内除外）の
  曲を毎朝5時ごろ一括削除。
  未聴かつTank未入りの曲は消えない（未聴曲を埋もれさせない原則）

### 新譜取り込み

- 金曜新譜リスト: DeepDiveペルソナ49種で検索、チェックリストへ自動登録
- Spotify公式プレイリスト週次取り込み（土曜朝）: 93本をミラーし、直近7日のアルバムから
  「今週の新譜 Top2」生成＋チェックリスト登録。ジャンルブロック
  （hip hop / rap / trap / drill / grime / phonk / amapiano / gqom、Last.fmタグでも判定）
- 好きなアーティスト新譜監視: DB×Spotify API週次（60点以上 or ハート付き、約2,250人）
- 過去曲DB登録: 除外した旧盤系プレイリスト96本から未登録アルバムだけを評価なしで登録
  （毎日早朝、8本ずつ日替わり、1回上限50件、既存評価・ハート上書きなし）

## データ

- Supabase（ap-south-1）。主なテーブル: albums / artists / songs / plays /
  muted_artists / muted_albums / checklist_items / upcoming_releases / daily_picks / heart_events
- plays: 約34.8万行。spotify_album_id付きは約0.7%のため、アルバム単位集計はキー照合が主
- キー正規化（TS/Python共通、変更時は両側＋既存キー移行が必要）:
  NFKDアクセント除去（コードポイント0x250未満）、小文字化、括弧内削除、
  バージョン語を含む「 - 」以降の削除、英数字以外は空白化
- エディション解決: 曲のアーティストをアルバム側より優先。候補がなければ
  タイトル一致＋曲リスト重なり（0.6以上）で正本を探す（Spotify誤帰属対策）
- single / compilation はDBから削除済み（2026-12-22、albumのみ約5.8万枚）。
  自動★3で少しずつ戻るが対策なし（数年に一度掃除）

## Android（widget/、同一APK）

- ホーム画面ウィジェット: 🏆ベスト / 📅これから / 🎧今日の1枚 / 📋金曜チェック
- ランチャーウィジェット: 半透明ダーク×モノクロ、6列、タブ下、実アイコングレースケール、設定UI
- ダッシュボード（タブレット用）: ホーム / 音楽 / DeepDive（WebView）の3タブ
- 自家製Last.fmスクロブラー: シャドウ試作中（検知ログ＋下記の並行記録トグル）。
  確定条件は設定可能（初期50% or 4分）。Last.fmへの送信はまだしない
- APKビルドはGitHub Actions
- HubScreen（2027-01-02〜）: ダッシュボードアイコンを置き換えた統合ハブ画面。
  ダーク機材風3層レイアウト（上段固定 INSTRUMENT / NOW PLAYING / PADS 4×2、
  中段のみアプリ一覧スクロール、最下段フィルタ＋検索）。フェーズ1は土台＋
  アプリ一覧・検索＋ウィジェット同期（PR #55）。PADSは音楽・記録特化8枠
  （タップ＝1段目、下引き＝2段目）
- HubScreen星つけ（フェーズ2a、Web側）: `POST /api/player/rate-by-meta`。
  MediaSessionメタ（artist / title / album / duration_ms）から曲を解決して
  `saveLikedSong` で保存し、`prev_rating` / `prev_excluded` を返す（UNDO用）。
  `track_id` 付き（NOW再生中、`now-playing?minimal=true` 経由）は検索を省略。
  無い場合はSpotify検索を正規化タイトル＋アーティスト＋アルバム＋尺±2秒で
  絞り、1件に定まらなければ保存せず `409 ambiguous`（Android側は要確認として
  件数＋一覧表示と破棄のみ、評価はDeepDive側で手動）。認証は `X-Api-Key` と
  環境変数 `HUB_API_KEY` の照合で、未設定時は503で閉じる（fail-closed）。
  `rating: 0` は未評価への復帰（既存行を0にし、行が無ければ何も登録しない。
  スコア集計では0は未評価扱いで点数にも採点済み数にも入らない）。
  `excluded` のみの送信は現在の評価を保ったまま除外フラグだけ切り替える。
  `now-playing?minimal=true` は `rating` / `excluded` も返す（読み取り専用で
  自動★3登録はしない。未評価は0）
- HubScreen星つけ（フェーズ2b、Android側）: NOW PLAYINGカードはNOW＋直近3曲を
  スワイプ切替（前後ボタン併設）、再生中と一時停止から15分（定数
  `NOW_PLAYING_PAUSE_VISIBLE_MS`）だけ表示。評価キー1〜6＋INT、ハプティック＋
  LEDフラッシュ＋Optimistic表示、6秒カウントダウンUNDO（未送信ならキューから
  キャンセル、送信済みならサーバ返却のprev値へ戻すUNDOをキューへ）。
  評価キューはSharedPreferences JSON＋WorkManager単一UniqueWork
  （APPEND_OR_REPLACE）でFIFO直列送信。409/422は要確認として残しHub内に
  件数＋一覧＋破棄のみ（候補選択UIなし、評価はDeepDive手動）、401は認証エラーで
  停止し次回enqueueで再試行。NOW評価は`now-playing?minimal=true`で取れた
  track_idを添付（曲名照合一致時のみ）、取れなければメタのみ。
  `HUB_API_KEY`はBuildConfig注入で、CIはGitHub Secret→環境変数、ローカルは
  `widget/local.properties`からフォールバック読み込み（gitignore済み）。
  キーが空のAPKではキューが認証エラー表示で止まり、クラッシュしない
- HubScreenフェーズ3（Android側）: PADS下引きジェスチャー（閾値
  `PAD_PULL_THRESHOLD_DP`=28dp、超えた瞬間にハプティック＋2ndラベル
  ハイライト＋パッド面が指に追従、離して2段目発火。長押し／空き枠タップで
  割り当てシート＝プリセット選択・未設定へ戻す・設定誘導）。URLアクションは
  Custom Tabs（ツールバー `#17171A`、失敗時は通常VIEWへフォールバック）。
  1枠目はDEEPDIVE（↓iPod）、KEEPは1段目Keep起動／2段目新規メモ
  （KeepへのACTION_SEND共有インテント）。右端ジャンプバーは高さに合わせて
  英字セクションを等間隔アンカーに間引く（かな・#は全表示）。
  スクロブラードットはresume時＋15秒ごとに再読み込み
- HubScreenフェーズ4（曲一覧シート）: NOW PLAYINGカードにジャケ（56dp）と
  スコアリング（保存済み`albums.score`、80以上金・60以上緑）を常時表示。
  星キーは1〜5で、5再タップで6（TIMELESS・金）、もう一度で5に戻る。
  「曲一覧」ボタンでボトムシート（`GET /api/player/hub-album`、
  `X-Api-Key`必須・読み取り専用で自動★3登録なし）を開き、各曲の★付け
  （同ルール）・INT除外・キュー追加（`/api/player/queue`）・Tank追加
  （`/api/album-tank` track_ids、PickTank行き）をアイコンで行う。
  シート上部に「人気3曲をTankへ」（album_idsモード）。★とINTは
  track_id付きで評価キュー経由。`now-playing?minimal=true`は
  `artist_id`と`album_score`も返す。評価キューが空になったらスコアを
  取り直してリングに反映。曲一覧シートは直近曲ページでも開け、
  アルバムIDが無い場合は`hub-album`が曲メタ（アーティスト・タイトル・
  アルバム・尺）からrate-by-metaと同じ厳密フィルタで解決する
  （表示用途のため複数エディションが残ればアルバム名完全一致優先）。
  解決したジャケ・スコアはその曲のカードにも表示される。
  スコアはアルバム単位で共有し、ページごとにずれない。曲一覧の
  トリガーはジャケ（☰バッジ付き）とスコアリングのタップで、
  独立したボタン行は無い。シートは選択中の曲へ自動スクロールし、
  行タップで評価キー（1〜5・5再タップTIMELESS・INT・クリア）が
  アコーディオン展開する
- 再生回数アプリ経由化・並行記録（2027-01-02設計確定、Web側PR-1）:
  `POST /api/player/plays-shadow` がAndroidスクロブラーの再生イベント
  （バッチ最大100件、`event_id`冪等、項目ごと結果）を別テーブル
  `plays_shadow`（`docs/specs/plays-shadow.sql`、RLS有効・ポリシーなし）
  へ記録する。認証は`rate-by-meta`と同じ`X-Api-Key`／`HUB_API_KEY`
  （未設定時503）。Spotify検索解決はせず、メタデータ＋`normalizeKey`
  キーを保存。集計・表示は従来どおり`plays`が正で、`plays_shadow`は
  比較専用（消費者なし）。Android側送信（PR-2）は、セッション開始時に
  `event_id`を発行して`sess_*`へ永続化し、終了時（曲切替・リプレイ・
  復元精算・15分停止での打ち切り）に最終聴取量でイベントを確定して、
  評価キューとは別の`PlayEventQueue`
  （SharedPreferences JSON＋WorkManager単一UniqueWork、
  最大100件バッチ・キュー上限2,000件）から送る。設定画面のトグルは
  初期OFFで、ON中に検知したセッションだけを記録する（OFF後に終わった
  分もキューに残る）。OFFでは未送信分も送らず、次回ONで再開する。
  401は認証エラーで止まり次回enqueue／トグルON／手動再送で
  再開、項目ごとの`rejected`は破棄して件数を設定画面に残す

## 運用ルール・注意

- Spotify APIの重い処理はクォータ超過（QUOTA_EXCEEDED、丸一日戻らないことも）を招く。
  制限時はリトライを重ねず休ませる。公式プレイリストはアプリ認証で404のため
  spotify-api CLIかImport Mirror経由で読む
- APIルートは現状無認証（既知の課題。認証導入は設計が必要で未着手）。
  例外はHubScreen用 `rate-by-meta`・`hub-album`・`plays-shadow` の `X-Api-Key`（`HUB_API_KEY`、未設定時503）
- Vercel自動デプロイ（main）。画像最適化は無効化済み（クォータ対策）
- コード変更は範囲とdiffを見せて承認を得てからコミット。実機確認で完了とする
- 定期実行はGitHub Actionsよりcron（APIを叩く形）を優先する

### Weekly Branch（週イチ未聴ディグ10選）

- `POST /api/weekly-branch`（`dry_run` 既定true、本実行は明示false）。
  日曜7:00 JSTに外部cronが叩き、メール送信はcron側（APIは件名・本文・X下書きを返す）
- Seed: 直近30日の再生・★4以上（saved_at近似）・ハート盤からスコア上位12組。
  `log2(1+plays)*10 + min(★4曲数,5)*8 + min(★5曲数,3)*6 + min(ハート盤,2)*5`、ミュート除外
- 候補: 各SeedのLast.fm `artist.getsimilar`（limit 30）の交差点スコア
  `sqrt(被りSeed数) * match合計 * 100`。既知（再生1回以上 or 採点済み or
  ハート付き盤あり）・ミュート・Seed自身・直近90日選出済みを除外
- 並びは被りSeed数2以上の交差点候補を優先し、同層内はスコア順。
  上位からSpotify実在確認（名前一致）＋Top Tracks 2曲（1分以上、
  ライブ/リミックス後回し）を並行度3で段階的に最大120組まで確認し、
  10組揃ったら打ち切って確定。公開プレイリスト
  「Deep Dive: Weekly Branch」20曲を全置換。説明文は `YYYY/MM/DD更新｜Seed: ...`
- 選出履歴は `branch_weekly_history`（RLS有効・ポリシー無し、service roleのみ）
- 認証: `CRON_SECRET` 設定時は `x-cron-secret` ヘッダ必須（未設定時はスキップ）

### リンクInbox（第1段階、2027-01-01）

- 目的: 「後でチェック」リンクの受け口をDeepDive自身にする。X / AOTY /
  Apple Music / YouTube / Bandcamp / Spotify等、共有できるもの全部が
  `link_inbox` テーブルに溜まり、DIVE > Inbox >「リンク」セグメントで捌く
  （既存の新譜Inboxとは別。セグメント横にpending件数を小さく表示）
- 送る側: PWA `share_target`（manifest、`/share` ページ）。結果表示のみで
  判断UIなし。POST後は `history.replaceState` でクエリを消し二重送信防止。
  Service Workerは現状なし（キャッシュ競合なし）
- 受け口: `POST /api/link-inbox`。Spotifyリンク（intlロケール・URI含む）は
  ID確定。`spotify.link` / `t.co` はリダイレクトを辿ってSpotifyか確認。
  X投稿ページ自体は取得しない。公式oEmbedで本文のみ取得する
  （Xアプリ共有は投稿URLのみで埋め込みSpotifyカードを含まないため。
  本文内リンクは既存の解決ロジックへ回し、無ければ本文1行目を
  title / search_query の材料にする。取得失敗時は未確定で保存。
  クエリが無い既存のX行は候補検索時にoEmbed取得を試みる）。
  プレイリスト／アーティスト／YouTubeプレイリストは保存するが
  Tank対象外バッジ
- 候補検索と自動確定（2027-01-01本人の決定で変更）: 受け口では軽い
  メタ取得（og:title / YouTube oEmbed / iTunes Search API lookup）の後、
  未確定行に1回だけSpotify候補検索を行い `candidates`（最大5件、
  `album_type` 付き）に保存する。一覧表示時（未確定行を1件ずつ。
  候補保存済みの行はSpotifyを叩かず保存済み候補で判定）または
  「検索し直す」時の `POST /api/link-inbox/:id/search` でも同じ判定を
  効かせる。候補1位が厳しい完全一致条件を満たす場合のみ候補選択なしで
  自動確定する（Tank追加は手動のまま）。条件: 正規化（全角半角・大小・
  ラテン文字アクセント・記号・空白を畳む。ただしDeluxe/Remaster等の
  エディション表記は畳まない）後に、共有元アーティスト名＋アルバム名と
  候補が完全一致（分離メタ／「Artist - Album」形式／クエリ連結のいずれか）、
  候補が `album_type: album`（シングル/EP/コンピ・曲候補・種別不明は対象外）、
  共有元に発売年が分かる場合は年も一致。条件を満たさなければ従来通り
  候補選択（`/:id/resolve`）で確定してTankへ進む。検索失敗・トークン不可・
  クォータ時は未確定で保存し共有は失敗させない（リトライなし）。
  自動確定で既存確定行と重複する場合は行を増やさない（dismissedなら復帰）
- Tank: `POST /api/link-inbox/:id/tank` が既存 `/api/album-tank` の
  ハンドラを直接呼ぶ（ルールは既存のまま）。未再生0曲は `tanked` にして
  「未再生0曲（追加なし）」表示。シングル/EPはpendingのまま422。
  401はpendingのまま「DeepDiveに再ログインして」
- スルー: `/:id/dismiss`（行は残す）＋Undoトースト（`/:id/restore`）。
  dismissed済みの再送はpendingに戻して一覧先頭へ（`updated_at desc`）
- 削除: 各行のゴミ箱ボタン（確定・未確定どちらも、確認ダイアログあり）で
  `DELETE /api/link-inbox/:id` 完全削除。スルーと違い行を残さないため、
  同じリンクの再共有は新規行として入る
- 済み一括掃除: 一覧ヘッダーの「済みを掃除」ボタン（件数表示・確認
  ダイアログあり）。`GET /api/link-inbox/cleanup` で tanked + dismissed
  件数を取得し、`POST` で一括完全削除。pending行は対象外（status条件で保証）
- DB: `link_inbox`（`source_service` で出どころ表示、`source` は送信経路）。
  RLS有効・ポリシー無し、サーバー側service roleのみ。SQLは
  `docs/specs/link-inbox.sql`
- 認証: アプリ独自セッションは無くCookieはSpotifyトークンのみのため、
  同一オリジンPOSTはOrigin/Refererホスト一致で検証（厳密な認証ではない）。
  第2段階Chrome拡張向けに `LINK_INBOX_TOKEN`（Bearer、設定時は
  `source:"extension"` に必須）で保護できる構造。残課題は既存API全般と
  同じ無認証水準で、URLを知る第三者の直接POSTは防げない
- 外部URL取得はSSRF対策（http/httpsのみ、プライベートIP拒否、
  リダイレクト3回まで、4秒タイムアウト、512KB上限）。失敗しても保存は成功
- 第2段階（未着手）: Chrome拡張（右クリック送信・XのTankボタン）。
  Inbox統一か直接Tankかは着手前に最終確認。X自動収集は既定OFF・保留

### Inbox統合 フェーズ1（受け口＋UI、2027-01-01）

- 目的: 全経路（共有リンク／ペルソナ抽出／公式プレイリスト抽出／
  新譜監視／Apple RSS／プレイリスト手動取り込み）の候補を
  `link_inbox` 1テーブル・1行=1アルバムに集約し、DIVE > Inbox の
  単一一覧＋経路フィルタチップで捌く。フェーズ1は受け口とUIのみで、
  生産者の接続（投入先変更）はフェーズ2以降。既存の「新譜（旧）」
  セグメント（`new_releases`）はフェーズ4まで併存する
- 経路: `origin_kind`（代表経路）＋`origin_kinds text[]`（合体した
  全経路、GIN索引）。フィルタは配列包含で、合体行は含まれる全経路に
  出る。代表経路は `link` / `playlist_manual` が合体したときに昇格し、
  機械経路同士では変えない。`origin_detail`（ペルソナ名／プレイリスト名等）、
  `origin_week`（週の月曜）、`reason`（選出理由、追記式）、
  `priority`（spotlight・合体経路数等で加点、一覧はpriority降順→
  更新日時降順、上限500件）、`sources jsonb`（出どころ履歴）、
  `ingest_key`（冪等キー）、`checklist_item_id`（フェーズ3 Check連携用、
  今回は保持のみ）、`archived_at` / `archived_from`
- 機械投入: `POST /api/inbox/ingest`（`origin_kind` は
  persona / playlist / watch / apple、最大200件）。Spotify APIは
  叩かず保存と合体判定のみ。未確定行は一覧表示時の遅延自動確定
  （最大10件/回、429・クォータ検知でその回の残りを止める）で確定する。
  項目ごとに created / merged / already_tanked / dismissed_kept /
  restored / error を返す。認証は既存水準（Bearerが付いていれば
  `LINK_INBOX_TOKEN` との一致必須、付いていなければ従来通り許可。
  ローカル生産者＝土曜パイプライン・金曜ペルソナcronはシークレットを
  読めないため必須にしない。Apple Actions等、保持できる生産者は送る）
- 合体ルール: ingest_key → spotify_id → source_url → 未確定行との
  アーティスト＋タイトル完全一致の順で既存行を探す。pendingは
  出どころ・理由を追記して浮上、tankedは履歴記録のみ、dismissedは
  link再共有のときだけpending復帰（機械投入・手動取り込みでは
  蒸し返さない）、archivedは `archived_from` で分岐（tanked由来は
  履歴のみ、dismissed由来はlink含みのみ復帰）
- 後追い合体: 遅延自動確定・手動候補選択で確定したIDを既存行が
  持っていたら、未確定行を既存行へ合体して消す（状態別分岐は上と同じ。
  復帰判定は未確定行側の経路で行う）
- 済み掃除は論理アーカイブ化（`status='archived'`）。済み件数は
  archivedを数えない。個別ゴミ箱削除は物理削除のまま（再共有で
  新規行として戻る）。UIの見た目・操作は不変
- 一括操作: `POST /api/inbox/bulk`（tank / dismiss、最大200件）。
  Tankは既存 `/api/album-tank` ルールのまま1回で委譲し、部分失敗を
  行ごとに返す。Check連携はフェーズ3
- アーティストミュート: `POST /api/inbox/mute`。`muted_artists` へ
  記録し、同アーティストのpending行を一括dismiss（経路を問わない）
- UI: 経路チップ（全部／リンク／ペルソナ／プレイリスト／監視／
  Apple／手動取り込み、件数付き）、出どころバッジ、reason表示、
  週グループ見出し＋グループ一括スルー（ペルソナ絞り込み時は
  ペルソナ別サブグループ）、複数選択一括Tank/スルー、行タップ再生、
  アーティストミュート
- SQL: `docs/specs/inbox-unification.sql`（再実行可能。プレビューを
  開く前に実行する。新カラム参照のため未実行だと一覧APIがエラーになる）
- やらないこと（フェーズ1）: 生産者接続、プレイリスト手動取り込みと
  Tank振り分け/NewTank（1.5）、Check連携（3）、自動Tank投入（全経路手動）

### Inbox統合 フェーズ1.5（プレイリスト手動取り込み＋Tank経路分け、2027-01-01）

- プレイリスト手動取り込み: Inboxヘッダー「プレイリストから取り込む」
  （スマホはボトムシート）。リンク貼り付け→プレビュー→投入の2段階で、
  投入先はTank直接ではなくInbox（`origin_kind='playlist_manual'`、
  土曜公式抽出の `playlist` と分ける。Tank振り分け先が正反対のため）
- プレビュー: `POST /api/inbox/import-playlist`（`dry_run: true`）。
  ◯曲→△枚（同一アルバムを畳む、albumのみ）、新規／既知（pending合体）／
  除外（Tank済み・スルー済み・single/EP/compilation）内訳と、抽出済み
  アルバム配列（上限500枚、超過は件数表示）を返す。公式プレイリストで
  中身が読めない場合はその旨を表示して投入しない
  （Import Mirror経由の土曜抽出が拾う）
- 確定: プレビュー配列をフロントから送り返す（二重フェッチ回避）。
  サーバー検証は500枚上限・spotify_id形式・文字列長・image_urlは
  httpsのみ。`origin_kind` はサーバーで playlist_manual 固定
  （経路偽装防止）。合体・除外は確定時点のDBで再判定し、dismissedは
  蒸し返さない。`origin_detail` はプレイリスト名のみ（IDは表示に出さず
  `ingest_key` 側に保持。旧行の「名前 (ID)」も表示時に名前だけへ整形し、
  reasonと名前が重複する場合は1行に畳む）、
  `ingest_key` は `playlist_manual:<playlist_id>:<spotify_id>`
- 共有導線: Spotifyプレイリストの共有は対象外行を作らず、`/share` から
  `/discover?tab=inbox&import=<url>` の取り込みプレビューへ誘導する。
  既存の対象外プレイリスト行にも「プレイリストを取り込む」導線あり
- Tank経路分け: 上記 PickTank / CatchTank 節の通り。＋ボタンは
  「+Pick」/「+Catch」で行き先を表示し経路で自動振り分け。一括Tankは
  行ごとに振り分け、トーストに内訳（PickTank◯件／CatchTank△件）
- やらないこと（フェーズ1.5）: 生産者接続（フェーズ2以降）、Check連携
  （フェーズ3）、自動Tank投入、cron変更（掃除APIが両Tank対応のため
  既存cronのままで両Tank掃除が効く）

### Inbox統合 フェーズ2（土曜プレイリスト抽出→Inbox投入、2027-01-01）

- 生産者接続の第1弾: 土曜プレイリスト抽出（weekly_pipeline.py）の
  投入先をチェックリスト登録から `POST /api/inbox/ingest`
  （`origin_kind='playlist'`）へ差し替える。直近7日のアルバムからの
  「今週の新譜 Top2」生成は従来通り併走する
- 投入項目: `origin_week` はその週の金曜、`ingest_key` は
  `playlist:<week>:<spotify_id>`（冪等。再実行で二重投入しない）、
  `origin_detail` と `reason` は収録公式プレイリスト名
- 前提API: `POST /api/playlist-albums` が各アルバムに `image_url`
  （ジャケット）と `track_ids`（そのアルバムに属する曲ID、重複なし）を
  返す。`track_ids` で収録公式プレイリスト名を特定し、Inbox行の
  ジャケット表示に `image_url` を使う
- 失敗分は処理済みにしない: ingestに失敗したアルバムは処理済みとして
  記録せず、次回実行で再投入を試みる

### Inbox統合 フェーズ3（金曜ペルソナ接続＋Check連携、2027-01-01）

- 生産者接続の第2弾: 金曜ペルソナ抽出（cron `friday-new-releases`）の
  投入先をチェックリスト自動登録から `POST /api/inbox/ingest`
  （`origin_kind='persona'`）へ差し替える。チャット注目分・
  「金曜新譜リスト」Space全量・チェックリストHTMLは併走する
  （廃止は様子見後、フェーズ4で判断）
- 投入項目: アルバム本編のみ（EP・シングル簡易一覧は入れない）。
  `origin_detail` はペルソナ名、`origin_week` はその金曜、
  `reason` は一言コメント、`spotlight` は注目分。
  `ingest_key` はID確認済みが `persona:<week>:<spotify_id>`、
  ID未確認は `persona:<week>:unresolved:<artist>|<title>`（小文字化）。
  ID未確認分も未確定行として投入し、一覧表示時の遅延自動確定
  （完全一致条件）に任せる。落とさない
- Check連携（案A）: InboxでTankしたアルバムだけを
  `checklist_items` へupsertする（個別Tank・一括Tank・Tank済み行の
  再タップすべて）。スルーした盤はCheckに入れない
  （Inbox＝聴く前の選別、Check＝聴いた後の判定、の役割分離）
- 連携内容: 週は `origin_week` 優先、無ければTankした週の金曜。
  `persona` はペルソナ名（無ければ出どころ詳細／経路名）、
  `note` は `reason`、`spotlight` 引き継ぎ、`tank=true`、
  `tank_added` は追加曲数（既存値より小さい場合は下げない）。
  既存Check行（`checklist_item_id` → `spotify_album_id` →
  同週のアーティスト＋タイトル完全一致の順で照合）がある場合は
  重複させず、`heard` / `rating` / `skip` / `memo` は上書きしない。
  紐付けは `link_inbox.checklist_item_id` へ保存する
- 一括Tank時は対象週の最大 `position` を取得して連番を振り、
  一括insertする（`(week, position)` 一意制約との衝突回避。
  並列採番しない）。曲（track）行はCheck対象外
- Check連携の失敗はTank追加を失敗させない。結果はTank API応答の
  `check`（inserted / updated / skipped / links / error）で返す。
  再Tank（Tank済み行の再タップ）で連携を再試行できる
- やらないこと（フェーズ3）: Apple接続（3.5）、監視統合（4）、
  Space/HTML/Top2廃止、自動Tank投入
