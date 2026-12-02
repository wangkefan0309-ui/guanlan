<p align="center">
  <img src="docs/assets/guanlan-radar.svg" alt="" width="84" height="84">
</p>

<h1 align="center">Guanlan Reader · Obsidian で新着を集めて読む</h1>

<p align="center">購読先の更新、読みたい記事、知識ノートを Obsidian にひとまとめに。AI エージェントと一緒に、読んで得た知識を自分のナレッジベースに残せます。</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-v0.24.0-31595b" alt="バージョン: v0.24.0">
  <img src="https://img.shields.io/badge/Obsidian-desktop%201.13%2B-7454aa" alt="Obsidian: デスクトップ版 1.13 以降">
</p>

<p align="center">
  <a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="#セットアップ">セットアップ</a> · <a href="#0240-の変更点">0.24.0 の変更点</a> · <a href="#購読と-ai-を設定する">購読と AI の設定</a> · <a href="#画面ガイド">画面ガイド</a> · <a href="#なぜ观澜を作ったのか">開発の背景</a>
</p>

Guanlan Reader は、WeChat 公式アカウント、YouTube、Bilibili、その他の RSS フィードの更新を Obsidian に集めるプラグインです。フォローしている人の新着を確認し、気になるものを読んだり、以前保存した記事を探したりできます。**読み終えた記事はワンクリックで Claudian に引き継ぎ、Obsidian 内の AI エージェントに処理を任せられます。**

## セットアップ

**手元の Markdown ファイルを一つ取り込んでみましょう。** Guanlan Reader は無料で、資料の取り込み、閲覧、読書位置の記録は Obsidian だけで試せます。日本語版 Obsidian で使う場合、Guanlan の初期表示は英語です。

1. **Obsidian デスクトップ版 1.13 以降**で、設定からコミュニティプラグインの一覧を開きます。**Guanlan Reader** を検索してインストールし、有効にします。 [コミュニティプラグインのページ](https://community.obsidian.md/plugins/source-workbench)
2. 左側のレーダーアイコンを押します。**Library → Add material → Import file** で Markdown または SRT・VTT 字幕を選び、次の画面の **Import file** で確定します。試すだけなら短い Markdown を一つ作れば十分です。
3. 取り込んだ資料の詳細で **Open reading note** を押します。一覧からは **Details** で詳細を開けます。読んだ位置を残すには **Reading progress** に見出しやページを入力し、**Save progress** を押します。詳細を開き直すと、保存した位置を確認できます。

RSS の購読やウェブ記事の保存には収集サービスを使います。WeChat の公式アカウントを購読する場合は、アカウント単位の RSS が必要です。AI で知識ノートを作るには、別途 Claudian を使えます。一部の配信元やモデルは有料です。 [購読を設定する](#購読先を一つ追加する) · [Claudian を設定する](#記事を-claudian-に渡す)

0.24.0 では、保存したノートの項目名に中国語が表示される場合があります。取り込んだ本文は原文の言語で残ります。

## 0.24.0 の変更点

- **Project Lens** は一日一つのプロジェクトを取り上げます。何を解決するのか、身近な使い方、自分の制作に取り入れられる手順を、リンクと README の引用を添えて紹介します。
- **Discover** は購読先の外にある公開サイトを探します。X を接続すると関連投稿も候補に入ります。一日の目標は初期設定で 12 件、11～30 件に変更でき、不足分も表示されます。
- **読書資料と Wiki の保存先を別々に選べます。** 原本と本文は資料フォルダーへ、Claudian がまとめた読者向けノート、引用付きの出典記録、テーマページは Wiki へ保存します。
- **新着や過去の未読を表示する条件を調整できます。** Updates の並び順や絞り込み、Rediscover の件数と対象期間、配信元ごとの優先度と確認件数を設定できます。

## 画面ガイド

このガイドでは英語の画面名を使います。Guanlan の画面は英語と簡体字中国語に対応し、初期設定では Obsidian の言語に従います。スクリーンショットは、デスクトップ版 Obsidian で動かした Guanlan Reader 0.24.0 のデモです。日付は北京時間（UTC+8）で切り替わります。

### Library

保存した資料を、タイトル、配信元、カテゴリ、読書状況で探せます。ウェブ記事の詳細にある **Open original** で原文を、**Read article** で Obsidian に保存したノートを開けます。Claudian で作った読者向けノートや出典記録は **Wiki** にあります。

![Library に保存したウェブ記事の原文ボタンと、前回読んだ位置](docs/assets/readme-0.24/library-en.png)

**Add material** では HTML と PDF も取り込めます。収集サービスが HTML や文字を選択できる PDF から本文を抽出します。 [ファイル形式と通信先（英語）](docs/data-and-network.md)

### Today

| 画面 | できること |
| --- | --- |
| **Updates** | 購読先の新着を公開日ごとに確認。**Today’s reading** では、使える時間に合わせて今日読む候補を開けます。 |
| **Discover** | 購読先以外の記事や動画を探します。記事カードの **Open source** で原文を開き、**Save article** で Library に保存します。 |
| **Rediscover** | 保存していた過去の未読を見つけ、続きから読めます。 |
| **Project Lens** | 実際のプロジェクトを一つ取り上げ、使い方の例、元のリポジトリ、README からの引用を示します。 |

<details>
<summary>Discover の画面を見る</summary>

![Discover の推薦件数、分野の絞り込み、Open source と Save article のボタン](docs/assets/readme-0.24/discover-en.png)

</details>

<details>
<summary>Project Lens の画面を見る</summary>

![Project Lens でブックマーク管理ツール linkding の使い方と README の引用を読む](docs/assets/readme-0.24/project-en.png)

</details>

### Sources

購読先を追加・停止し、前回の確認結果を見ます。**Check and sync** は対象の配信元を確認して同期します。**Sync collected items** は収集サービスがすでに保存した資料を同期します。

## ワークフロー

[![購読、Discover で保存した候補、手動取り込みが Library に集まります。Claudian と Project Lens はそれぞれ別の操作で使います。](docs/workflow/public/ja/readme-overview.svg)](docs/workflow/public/ja/readme-overview.svg)

購読先の新着や手動で取り込んだ資料が Library に集まります。Discover で見つけた資料は、保存することも、原文をそのまま開くこともできます。Project Lens は専用画面にレポートを作ります。読んだ資料を掘り下げたいときは、その資料を選んで Claudian に渡せます。 [図を拡大する](docs/workflow/public/ja/readme-overview.svg)

## 購読と AI を設定する

**収集サービス**は、購読先やウェブページから資料を取得する補助プログラムです。Obsidian と同じパソコンで動かせます。Discover の公開サイト取得と Project Lens には **0.24.0 以降の収集サービス**が必要です。

| やりたいこと | 用意するもの |
| --- | --- |
| RSS などの購読、ウェブ記事の保存、公開字幕の取得 | 収集サービスを起動します。購読やウェブ記事の取得にモデルは不要です。 |
| 公開サイトから Discover の候補を得る | 収集サービスを起動します。必要に応じて候補を評価するモデルや X を追加できます。 |
| Project Lens のレポートを作る | 収集サービスを起動し、モデルを設定します。 |
| AI の短い読書ガイドを作る | **Settings → Daily reading and short guides** でモデルを設定します。 |
| 選んだ資料を知識ノートにまとめる | 対応する Claudian を有効にし、Claudian 側でモデルを設定します。 |

### 購読先を一つ追加する

1. [0.24.0 のソース ZIP](https://github.com/wangkefan0309-ui/guanlan/archive/refs/tags/0.24.0.zip)をダウンロードして展開します。**Node.js 22.13 以降**を用意し、`package.json` があるフォルダーで次のコマンドを実行します。起動した収集サービスはそのまま動かしておきます。

   ```sh
   npm ci
   npm run dev:server
   ```

2. Guanlan の **Settings → Connection and sync** に既定のアドレス `http://127.0.0.1:27183` と、ソースフォルダー内の `.local/server/token.txt` にあるトークンを入力します。**Test material service** を押してから **Save settings** を押します。
3. **Sources → Add source** を開き、`https://news.mit.edu/rss/feed` などの RSS/Atom を貼り付けるか、対象サービスとアカウントを指定します。**Verify source** で確認して **Add subscription** を押します。
4. **Check and sync** を押します。配信元のカードで **View collected updates** を選ぶと、最後に記事を保存した日が開きます。初期設定では北京時間で当日公開された記事を取り込むため、確認に成功して新着がゼロのこともあります。

新しく作ったテスト用の収集サービスで既存の記事も試すには、**Manage subscriptions and categories → Subscription collection window** で **All items currently offered by the feed** を選び、**Save subscriptions** を押します。この設定はその収集サービスの全購読先に適用されます。

新しい候補を探すには **Today → Discover → Find new content** を選びます。プロジェクトのレポートを作るには **Settings → Daily reading and short guides** でモデルを設定し、**Today → Project Lens → Generate today's report** を押します。

### 記事を Claudian に渡す

Claudian は別の Obsidian プラグインです。インストールして有効にし、Claudian 側でエージェントとモデルを使える状態にしてから検証します。 [Claudian の導入手順（英語）](https://github.com/YishenTu/claudian#requirements)

1. Guanlan の **Settings → Claudian handoff → Verify Claudian** を押します。
2. 資料の詳細で **Send to Claudian** を選ぶと、Claudian で記事について質問や相談ができます。そのまままとめたいときは **Write to Wiki directly** を選びます。動画を渡すときは、公開字幕を取得するか、SRT・VTT を取り込んでおきます。
3. 保存後に **Library → Wiki** を開くと、読者向けノートや出典記録から原文と引用箇所をたどれます。

**Settings → Library and storage** で **Corpus path** と **Wiki path** を個別に設定できます。新規インストールでは資料を Vault の隣、`Guanlan Wiki` を Vault の中に置きます。初めて使う場合はそのまま使えます。既存の `fanos-raw` を使う Vault では Wiki path を空欄にして、従来の設定を引き継げます。資料フォルダーを移すときは **Copy and switch** でコピーを確認してから切り替えます。 [引き継ぎの詳細（中国語）](docs/knowledge-integration.md)

## なぜ观澜を作ったのか

気がつくと、読むことよりも探すことに時間を取られていました。ある人の新着記事を確認するには WeChat を開き、別の人の投稿を見るには動画サイトで検索する。勉強しようと思って開いたのに、いつの間にか短い動画を次々見ている。あとで読み返したいリンクは自分宛てに送るか、Obsidian に貼り付ける。アプリを切り替えるたびに、前にどこまで読んだか、今回は何を探しに来たかを思い出す必要がありました。

**集中して読める時間と注意力には限りがあります。** 動画を一本探しに来ただけなのに、トップページにはショート動画やトレンド、自動再生がずらりと並びます。何をしに来たのか思い出した頃には、本当に読みたかった記事や長い動画に使える時間も気力も、かなり減っています。观澜を設計するうえで、出発点になったのはこの体験です。

**01 / 新着を探す場所と、読む場所をひとつに**

追いたいのは何人かの決まった書き手やクリエイターなのに、毎日一人ずつ更新を確認するのが手間でした。「Updates」では、各サービスから取り込んだ新着を投稿者と実際の公開日で整理し、各配信元の最新の一件を先に表示します。動画もタイトルと投稿者、リンクを見てから、元のサイトを開くか決められます。パソコンが起動し、収集サービスが動いていれば先に収集できます。自動同期を有効にしておけば、Obsidian を開いたときに保存済みの資料を取り込めます。

**02 / 限られた読書時間に区切りをつける**

ワークベンチを開く前から、今日は二十分しかないと分かっていることがあります。そんなとき、未読が何百件もあっても困ります。「Today’s reading」は、その日に使える時間や気力に合わせて数件を選びます。全部の新着を見たければ「Updates」に戻れます。購読先以外の書き手や記事は、別の「Discover」画面で探せます。おすすめする理由と根拠を添えて数件だけ出し、条件に合うものが少ない日は無理に件数を埋めません。知りたいことを意識しながら読み、十分読んだら閉じられます。

**03 / 保存したものを探し直し、続きから読む**

サービスのブックマークには保存した事実は残ります。でも、二週間前に途中まで読んで、一文しか覚えていない記事を探すのは大変です。观澜では本文、出典、取得時の原本、読んでいた位置を読書ライブラリに保存し、Obsidian から開けます。「Library」では配信元、カテゴリ、読書状況で絞り込めます。「Rediscover」には古い未読資料が日替わりで出てきます。開くのは以前のノートなので、自分の書き込みや読んでいた位置も残っています。

**04 / 更新が見当たらないとき、どこで止まったかを知る**

新着が空でも、投稿がなかったのか、購読期限が切れたのか、通信がタイムアウトしたのか、原ページとアカウントが一致しなかったのかで対処が変わります。収集サービスが保存を済ませ、プラグインの同期を待っている場合もあります。「Sources」には確認結果と次の再試行時刻を、「Updates」には取り込んだ資料を表示します。動画へのリンク、記事の抜粋、全文も区別します。本文や字幕が必要なら、資料の詳細画面から次の操作に進めます。

**05 / 原文を読んでから、知識ノートに残すかを決める**

書籍、記事、おすすめ理由の一文では、判断に使える根拠が違います。出典や自分の書き込みに加えて、AI の生成結果が何に基づくかも後で確認したい。そこで观澜は、取得した原本、本文ノートの各版、短いガイドを分けて保存します。残す価値がある記事は、使う版を指定して Claudian に渡し、議論するか、そのまままとめるかを選べます。「Knowledge handoff」では処理結果の記録と実際のファイルを照合して、どこまで進んだかを表示します。

これは私の読み方に合わせた設計です。RSS 一本と読書フォルダ一つから始めても構いません。配信元、カテゴリ、読書時間、関心のある話題、モデル、知識ノートの作り方を変えたければ、使っている AI エージェントに自分の希望を伝えてください。

**06 / 読んだ記事をワンクリックで AI エージェントに渡す**

手作業で渡す場合は、資料を Vault にドラッグしてから、Claude Code や Codex などのエージェントを開き、ファイルの場所と依頼内容を伝えます。対応するバージョンの Claudian を有効にして、观澜で「Send to Claudian」をクリックすると、記事に紐づいた会話が開き、原文と読書ノートへのリンクを添えたプロンプトが送信されます。あとから同じ会話を開いて、話を続けられます。

### この版で考えたこと

おすすめ一覧では、今どの記事を開くかが分かれば十分です。一つのプロジェクトをじっくり見るときは、どんな困りごとを解くのか、どの手順を試せるかまで知りたい。そこで Project Lens は別の画面にし、一日一つのプロジェクトを具体例と README の原文で紹介します。

記事、字幕、取得した原本は少しずつ増えていきます。何度も開く読者向けノートやテーマページは手元に置き、原本は容量に余裕があるドライブに置けます。あとで一文を確かめたくなったら、出典記録から使った版の原文を開けます。

## プラットフォームごとの接続方法

| 配信元 | 最初の設定 |
| --- | --- |
| **RSS、Atom、ニュースレター、ポッドキャスト** | 配信元のフィードを追加します。一つの記事だけなら **Library → Add material → Add link** が使えます。 |
| **WeChat 公式アカウント** | アカウント単位の RSS を追加します。契約先に全文 RSS の設定がある場合は、先に有効にします。単発の記事には **Add link** が使えます。 [収集を試した記録（中国語）](README.zh-CN.md#wechat-notes) |
| **YouTube** | チャンネルを追加します。Data API のキーは **Sources → Manage subscriptions and categories → YouTube connection** で設定できます。チャンネルのフィードと公開ページも使えます。字幕の取得は **Get video transcript** から行います。 [YouTube Data API の設定](https://developers.google.com/youtube/data/getting-started?hl=ja) |
| **Bilibili、Bluesky、Mastodon、PeerTube** | **Add source** でサービスを選び、プロフィール、チャンネル、またはフィードを指定します。Bilibili では設定済みの RSSHub フィードも使えます。 [収集サービスの設定（中国語）](docs/collection-setup.md) |
| **X** | X 設定で自分のアカウントか、選んだプロバイダーを接続します。投稿は **Discover** の候補になります。 [X の設定（中国語）](docs/free-x-setup.md) |

収集サービスには、各サービスへ接続できるネットワークが必要です。動画の新着として保存されるのはタイトル、日付と元のリンクです。字幕は配信元が提供している場合に取得できます。 [通信先と料金（英語）](docs/data-and-network.md)

<details>
<summary>手動インストールと収集サービスの更新</summary>

[GitHub Releases](https://github.com/wangkefan0309-ui/guanlan/releases/latest) から `manifest.json`、`main.js`、`styles.css` をダウンロードし、Vault 内の `.obsidian/plugins/source-workbench/` に入れます。Community plugins の設定で Guanlan Reader を有効にします。ソースからビルドするときは `npm ci` と `npm run build` を実行します。ファイルは `dist/plugin/` に生成されます。

Obsidian から更新できるのはプラグインです。収集サービスはソースから個別に更新します。 [インストールと更新（中国語）](docs/plugin-updates.md)

</details>

## 自分の AI エージェントでカスタマイズ

インストールする場合は、Release の 3 ファイル、この README、実現したいことを AI エージェントに渡してください。機能を変える場合は、モジュール、型、テスト、フロー図、ビルド手順がある**リポジトリのソースコード**も渡してください。

まず自分の読み方を伝えてください。たとえば「法律ブログ十件と動画チャンネル二件だけを追いたい。読むのは毎日二十分。裁判所、企業コンプライアンス、技術に分けたい。ノートはローカルに残し、今は X も Wiki への書き込みも使わない」といった具合です。設定を変えるだけで対応できる部分も多くあります。

次の依頼文をそのままエージェントに渡せます。

> README とリポジトリの指示を読み、テスト用の Vault で观澜を動かしてください。テスト用のフィードを一件つなぎ、確認・同期を実行し、保存した本文と原本を開けることを確かめてください。配信元、読書フォルダ、一日の時間、探索したいテーマを先に設定してください。コード変更が必要なら、変更箇所と検証方法を説明してください。新しい配信元はテストデータで重複、タイムアウト、識別情報の不一致、再開を確認してください。認証情報は私がローカルで入力します。最後に設定の一覧、変更内容、検証結果、インストール用パッケージを渡してください。

| 変更したいもの | 参照先 |
| --- | --- |
| 関心、カテゴリ、読書時間、初期配信元 | [設定の既定値](src/core/settings.ts) · [カテゴリ](src/core/categories.ts) · [探索の分野](src/core/discovery-topics.ts) · [配信元の登録](src/core/source-registry.ts) |
| 新しいフィードや API への接続 | [購読サービス](src/server/subscriptions.ts) · [HTTP 仕様](docs/integration-guide.md) |
| 画面、ボタン、設定、Obsidian との接続 | [画面の実装](src/ui/workbench-view.ts) · [プラグインの入口](src/plugin/main.ts) |
| 重複の判定、ファイルの保存、読書履歴 | [読書ライブラリ](src/core/library.ts) · [設計](docs/architecture.md) |
| 独自のエージェント、Wiki、知識フォルダとの接続 | [Claudian アダプター](src/plugin/claudian.ts) · [引き継ぎ仕様](docs/knowledge-integration.md) |

`npm run verify` で型検査、テスト、ビルドを行います。Windows では `npm run package` で `release/source-workbench-<version>.zip` を生成できます。フロー図を編集する場合は [生成スクリプト](docs/workflow/generate.py)を参照し、`py -3 -X utf8 docs/workflow/generate.py --public` で[公開用の図と技術資料](docs/workflow/public/en/README.md)を再生成できます。

## 認証情報とクレジット

非公開フィードの URL、サービスのトークン、API キーはローカル環境で設定してください。設定したサービスには、使う機能に必要なデータが送られます。 [通信先について（英語）](docs/data-and-network.md)

Guanlan は [MIT ライセンス](LICENSE)で配布しています。取得や探索の一部は Khazix の [AIHOT](https://github.com/KKKKhazix/AIHOT) を参考にしています。Bilibili ではオプションで RSSHub を使えます。 [AIHOT の利用範囲（中国語）](docs/aihot-reuse.md) · [サードパーティーのライセンス](THIRD_PARTY_NOTICES/)
