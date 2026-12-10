<p align="center">
  <img src="docs/assets/tidepool-logo.svg" alt="Tidepool" width="84" height="84">
</p>

<h1 align="center">Tidepool（潮池）· 情報流を Vault 外のプールで読み、残す価値のある 5% だけをノートへ</h1>

<p align="center"><em>Catch the web's tide outside your vault. Keep only what lasts.</em><br>Obsidian 向けのローカルファースト RSS・YouTube・ポッドキャスト・ウェブクリップ環境。未整理の本文は独立したプールに隔離し、ハイライトや思考を経て厳選した精読カードとテーマ Wiki だけを Vault に残します。</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-v1.0.0-22615c" alt="バージョン: v1.0.0">
  <img src="https://img.shields.io/badge/Obsidian-desktop%201.13%2B-7454aa" alt="Obsidian: デスクトップ版 1.13 以降">
  <img src="https://img.shields.io/badge/backend-none%20required-2c5d63" alt="バックエンド不要">
  <img src="https://img.shields.io/badge/license-MIT-4c6c6c" alt="ライセンス: MIT">
</p>

<p align="center">
  <a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-TW.md">繁體中文</a> · <a href="README.ko.md">한국어</a> · <a href="README.de.md">Deutsch</a>
</p>
<p align="center">
  <a href="#クイックスタート">クイックスタート</a> · <a href="#100-の主な進化">1.0.0 の進化</a> · <a href="#画面ガイド">画面ガイド</a> · <a href="#ai-モデルとオプション機能">AI とオプション設定</a> · <a href="#開発の背景">開発の背景</a>
</p>

**Tidepool（旧称：Guanlan Reader / 観瀾）** は、RSS/Atom、ポッドキャスト、YouTube チャンネル、WeChat 公式アカウントの RSS、ウェブ記事クリップを一つの静かな Obsidian ワークベンチに集めるプラグインです。**v1.0.0 からは外部サーバーの起動が不要**になり、プラグイン単体ですぐに使い始められます。

## クイックスタート

**バックエンド不要・API キー不要。** まずは無料のローカル読書環境としてそのまま使えます。（日本語版 Obsidian では初期表示は英語になります）

1. **Obsidian デスクトップ版 1.13 以降**で **設定 → コミュニティプラグイン → 閲覧** を開き、**Tidepool**（プラグイン ID は従来どおり `source-workbench`）をインストールして有効にします。 [コミュニティプラグインのページ](https://community.obsidian.md/plugins/source-workbench)
2. 左側のアイコンからワークベンチを開きます。初回ガイドでおすすめパックを選ぶか、**Sources** に RSS / Atom / ポッドキャスト / YouTube チャンネルの URL を貼って **Sync All** を押します。**Today** 上部の入力欄にウェブ記事の URL を貼って `Enter` を押すだけで全文クリップもでき、手元の Markdown / SRT / VTT ファイルも取り込めます。
3. 記事をクリックすると内蔵の**集中リーダー（Immersive Reader）**が開きます。テキストを選んでハイライトやメモを残し（`Ctrl+C` の標準コピーはそのまま維持）、要約のみのフィードは **Fetch Full Text** で全文を取得できます。長期的に残したい記事だけ右側の **Distill** を開き、クリーンな Markdown の精読カードやテーマ Wiki へ出力するか、Claudian や外部 AI エージェントに引き継ぎます。

> **Guanlan Reader 0.24.0 からのアップデートについて**：プラグイン ID（`source-workbench`）と作者名（`Fan`）は維持されています。Obsidian のコミュニティプラグイン画面からそのまま `1.0.0` に更新しても、設定・外部アーカイブのパス・保存済み記事・メモ・読書位置はすべて保持され、手動移行は不要です。

## 1.0.0 の主な進化

- **プラグイン単体・バックエンド不要が標準に**：RSS/Atom・ポッドキャスト・YouTube・単一アカウント WeChat RSS の直接同期、ウェブ全文クリップ、OPML 入出力をプラグイン本体に統合。Node.js 補助サービスは任意のオプションになりました。
- **情報プールと Vault の物理的な分離**：新規インストールでは `<vault.configDir>/plugins/source-workbench/pool/` に分割遅延読み込みインデックス（Schema v2）で未整理の記事を隔離し、Vault のノートツリーを汚しません。Vault に入るのは、あなたが選んだ精読カードとテーマ Wiki（純粋な Markdown + YAML 出典）だけです。
- **Obsidian ネイティブな新 UI と集中リーダー**：厚いサイドバーを廃止し、1 行のネイティブヘッダー（`Today | Discover | Library | Sources`）へ刷新。GFM テーブル対応の安全な静的 Markdown 描画、W3C テキスト引用ベースのハイライトとメモ、サムネイル優先の YouTube 再生と 3 段階字幕連携（InnerTube → ローカル `yt-dlp` → 手動 SRT/VTT）、要約フィードのワンクリック／自動全文取得、フルスクリーン集中モード（`F`）を搭載しました。
- **マルチプロトコル AI 伴走と 5% の知見抽出**：`openai-chat`、`anthropic-messages`、`gemini-content` の 3 プロトコルと 8 種のプリセット（OpenAI / Anthropic / Gemini / DeepSeek / OpenRouter / SiliconFlow / Kimi / Ollama + カスタム）に標準対応。サイド AI チャット、高密度な精読カード、複数ページにまたがるテーマ Wiki 統合に加え、Claudian や外部 AI へのオープンな引き継ぎ口を備えています。
- **分野横断の発見 & GitHub ソース解析 2.0**：購読先以外から良記事を見つける Cross-Domain Picks と、固定コミットのディレクトリ構成・README・依存マニフェストに基づいて解説する GitHub Teardowns を搭載。
- **大規模フィード耐性と Scorecard 準拠**：XML/HTML 解析を `fast-xml-parser`（1 MB 超の巨大フィードは隔離 Web Worker で処理）と `htmlparser2` に刷新し、巨大ポッドキャスト XML でのクラッシュを根絶。`eslint-plugin-obsidianmd` 警告ゼロを達成しました。

## 画面ガイド

以下のスクリーンショットは **Obsidian デスクトップ版 1.15.1** 上の **Tidepool 1.0.0**（英語 UI）で実機撮影したものです。画面言語は英語と簡体字中国語に対応しています。

### Today & 集中リーダー

新着の閲覧、URL からのワンラインクリップ、ハイライトとメモ、そして右側の **Distill** ドロワーからの精読カード／テーマ Wiki 出力までを 1 画面で完結できます。

![Tidepool Today 画面と集中リーダー、ハイライト、GFM テーブル、Distill ドロワー](docs/assets/readme-1.0/reader-en.png)

### Library と要約フィードの全文取得

独立プールに保存された資料を、読書状態・配信元・種類・期間の 4 軸で絞り込めます。要約のみの RSS 記事には **Fetch Full Text** バナーが表示され、読書位置やハイライトを保ったまま全文へアップグレードできます。

![Tidepool Library の 4 軸フィルターと要約記事のワンクリック全文取得](docs/assets/readme-1.0/library-en.png)

<details>
<summary>Discover の画面を見る（Cross-Domain Picks & GitHub Teardowns）</summary>

![Tidepool Discover の分野横断おすすめと GitHub Teardowns タブ](docs/assets/readme-1.0/discover-en.png)

</details>

<details>
<summary>Sources の画面を見る（直接購読とソース別自動全文取得）</summary>

![Tidepool Sources での RSS・YouTube・ポッドキャスト管理と OPML 入出力](docs/assets/readme-1.0/sources-en.png)

</details>

## ワークフロー

[![Tidepool v1.0 ワークフロー：直接購読・ウェブクリップ・発見は独立プールへ入り、選んだ知見だけが精読カード・テーマ Wiki として Vault に保存されます。](docs/workflow/public/ja/readme-overview.svg)](docs/workflow/public/ja/readme-overview.svg)

購読の新着、ウェブクリップ、手元のファイル、Discover で保存した記事はいずれも独立プールに入ります。そこで落ち着いて読み、ハイライトし、本当に残す価値のあるものだけを純粋な Markdown として Vault に昇格させます。 [図を拡大する](docs/workflow/public/ja/readme-overview.svg) · [任意バックエンドの詳細仕様（英語）](docs/workflow/public/en/README.md)

## AI モデルとオプション機能

必要な機能だけを有効にできます。クラウド契約や特定のツールへのロックインはありません。

| やりたいこと | 必要な設定 |
| --- | --- |
| RSS/Atom・ポッドキャスト・YouTube の購読、ウェブクリップ、ハイライトとメモ | **プラグイン単体で完結**（API キー・バックエンド不要） |
| サイド AI チャット、精読カード生成、テーマ Wiki 統合、Discover、GitHub ソース解析 | **Settings → AI Model** で任意のモデルを接続（OpenAI / Anthropic / Gemini / DeepSeek / OpenRouter / SiliconFlow / Kimi / Ollama / カスタム） |
| Claudian や外部 AI エージェントに記事を渡す | **Distill** ドロワーの **Copy Context** で任意のエージェントへ貼り付け、または [Claudian](https://github.com/YishenTu/claudian#requirements) でワンクリック引き継ぎ |
| Obsidian を閉じている間の常駐収集、Bilibili RSSHub、X 検索 | 任意：セルフホストの補助収集サービスを起動し、**Settings → Advanced** で有効化 |

### AI モデルを接続する（任意）

1. **Settings → Tidepool → AI Model** を開きます。
2. プリセット（DeepSeek、OpenAI、Anthropic、Gemini、ローカルの Ollama など）または **Custom** を選び、API キーとモデル名を入力します。
3. **Test Connection** で接続を確認してから **Save** を押します。
4. **Knowledge Distillation** で精読カードとテーマ Wiki の保存先フォルダー（既定：`Guanlan/Readings` と `Guanlan/Wiki`）を確認します。

<details>
<summary>任意：補助収集サービスの起動（常駐収集や 0.24.0 構成を維持する場合）</summary>

v1.0.0 では通常、補助サービスは不要です。常駐ポーリング、Bilibili RSSHub、X 検索などを使う場合のみ実行してください。

1. [1.0.0 のソース ZIP](https://github.com/wangkefan0309-ui/guanlan/archive/refs/tags/1.0.0.zip) を展開し、**Node.js 22.13 以降**で次を実行します。

   ```sh
   npm ci
   npm run dev:server
   ```

2. **Settings → Tidepool → Advanced** で補助サービスを有効にし、`http://127.0.0.1:27183` と `.local/server/token.txt` のトークンを設定して保存します。 [収集サービスの設定（中国語）](docs/collection-setup.md)

</details>

<details>
<summary>GitHub Releases からの手動インストール</summary>

[GitHub Releases](https://github.com/wangkefan0309-ui/guanlan/releases/latest) から `manifest.json`、`main.js`、`styles.css` をダウンロードし、Vault 内の `.obsidian/plugins/source-workbench/` に配置して **Tidepool** を有効にします。ソースからのビルドは `npm ci && npm run build`（出力先：`dist/plugin/`）です。 [更新ガイド（中国語）](docs/plugin-updates.md)

</details>

## 開発の背景

気がつくと、読むことよりも探すことに時間を取られていました。ある人の新着記事を確認するには WeChat を開き、別の人の投稿を見るには動画サイトで検索する。勉強しようと思って開いたのに、いつの間にか短い動画を次々見ている。アプリを切り替えるたびに、前にどこまで読んだか、今回は何を探しに来たかを思い出す必要がありました。

**集中して読める時間と注意力には限りがあります。** そして Obsidian を使い込むうちにもう一つの課題に気づきました。購読した記事やウェブクリップをそのまま Vault に入れると、数か月後には未消化のテキストで検索結果が埋め尽くされてしまいます。

Tidepool（潮池）という名前は、この割り切りから生まれました。日々押し寄せる情報流は Vault 外の静かなプールで受け止め、本当に思考を動かした **5% だけ** を、出典付きのきれいな Markdown ノートとして自分の知識ベースに持ち帰る。v1.0.0 ではさらにバックエンドの壁を取り払い、プラグインだけで完結するローカルファーストな読書体験へと仕上げました。

## プラットフォームごとの接続方法

| 配信元 | v1.0.0 での使い方 |
| --- | --- |
| **RSS / Atom / ニュースレター / ポッドキャスト** | **Sources** に URL を貼って直接同期。1 MB を超える巨大 XML は Web Worker で安全に解析します。要約フィードにはソース別の **Auto Full Text** が使えます。 |
| **ウェブ記事** | **Today** 上部の入力欄（または右上のリンクボタン）に URL を貼って全文クリップ。 |
| **YouTube** | チャンネル URL またはフィードを **Sources** に追加。リーダー内はサムネイル優先のオンデマンド再生で、字幕は InnerTube → ローカル `yt-dlp` → 手動 SRT/VTT の 3 段階で取得できます。 |
| **WeChat 公式アカウント** | アカウント単位の RSS を **Sources** に追加するか、単発記事の URL を **Today** でクリップします。 [収集の検証記録（中国語）](README.zh-CN.md#wechat-notes) |
| **Bilibili・X（任意）** | オプションの補助収集サービス経由で対応します。 [収集設定（中国語）](docs/collection-setup.md) · [X 設定（中国語）](docs/free-x-setup.md) |

すべての通信は公開 URL 検証とサイズ・タイムアウト上限を適用し、記事本文内のリモート画像は自動読み込みしません（YouTube 項目は再生前に `i.ytimg.com` からサムネイルを表示し、再生クリック後にプレーヤーを読み込みます）。 [通信先・データ・費用（英語）](docs/data-and-network.md)

## 自分の AI エージェントでカスタマイズ

コードは `src/core`（純粋エンジンと保存層）、`src/plugin`（Obsidian 接続）、`src/ui`（画面と集中リーダー）、`src/server`（任意補助サービス）に整理されています。

| 変更したい箇所 | 参照先 |
| --- | --- |
| 独立プール保存と分割遅延読み込み | [Pool storage](src/core/pool-storage.ts) · [Reading library](src/core/library.ts) · [Architecture](docs/architecture.md) |
| XML/HTML 解析、クリップ、全文アップグレード | [Direct XML](src/core/direct-xml.ts) · [Direct HTML](src/core/direct-html.ts) · [Clipper](src/core/direct-clipper.ts) · [Full-text](src/core/full-text.ts) |
| 集中リーダー、ハイライト、YouTube 字幕、AI 伴走 | [Immersive reader](src/ui/immersive-reader.ts) · [Annotations](src/core/annotations.ts) · [YouTube subtitles](src/core/youtube-subtitles.ts) · [Reader chat](src/core/reader-chat.ts) · [Model presets](src/core/model-presets.ts) |
| 精読カード、テーマ Wiki 統合、Vault 書き込み保護 | [Reading card](src/core/reading-card.ts) · [Wiki fusion](src/core/wiki-fusion.ts) · [Vault notes](src/core/vault-notes.ts) |
| 発見、GitHub 解析、ワークベンチ画面 | [Discovery v2](src/core/discovery-v2.ts) · [GitHub teardown](src/core/github-teardown.ts) · [Workbench v2](src/ui/workbench-v2.ts) · [Plugin entry](src/plugin/main.ts) |

コード規約は `npm run lint`、型チェック・テスト・ビルド一式は `npm run verify` で検証できます。フロー図の再生成は `py -3 -X utf8 docs/workflow/generate.py --public` です。

## 認証情報とクレジット

API キー、非公開 RSS、任意トークンはすべてローカル設定に留まります（任意の GitHub PAT はセッションメモリのみに保持し、`data.json` には保存しません）。 [通信先とプライバシー（英語）](docs/data-and-network.md)

Tidepool は [MIT ライセンス](LICENSE) で配布しています。初期の収集・探索設計は Khazix 氏の [AIHOT](https://github.com/KKKKhazix/AIHOT) を参考にし、任意の Bilibili 経路では RSSHub を利用します。 [AIHOT 利用範囲（中国語）](docs/aihot-reuse.md) · [サードパーティーライセンス](THIRD_PARTY_NOTICES/)
