<p align="center">
  <img src="docs/assets/tidepool-logo.svg" alt="潮池 Tidepool" width="84" height="84">
</p>

<h1 align="center">潮池（Tidepool）· 把資訊流留在隔離池，只沉澱值得入庫的 5%</h1>

<p align="center"><em>把網際網路的潮水留在池中，只帶走值得入庫的貝殼。</em><br>一款專為 Obsidian 打造的本地優先資訊源與精讀工作台。純外掛免後端即可訂閱 RSS、YouTube、Podcast 與剪藏網頁；原始資訊流留在獨立隔離池，不污染筆記庫，只有經你劃詞與思考沉澱的精讀卡和主題 Wiki 才寫入 Vault。</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-v1.0.0-22615c" alt="版本: v1.0.0">
  <img src="https://img.shields.io/badge/Obsidian-desktop%201.13%2B-7454aa" alt="Obsidian: 桌面版 ≥ 1.13">
  <img src="https://img.shields.io/badge/%E7%B4%94%E5%A4%96%E6%8E%9B-%E9%A0%90%E8%A8%AD%E5%85%8D%E5%BE%8C%E7%AB%AF-2c5d63" alt="純外掛：預設免後端">
  <img src="https://img.shields.io/badge/license-MIT-4c6c6c" alt="授權條款: MIT">
</p>

<p align="center">
  <a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a> · <a href="README.de.md">Deutsch</a>
</p>
<p align="center">
  <a href="#快速上手">快速上手</a> · <a href="#100-帶來了什麼">1.0.0 更新</a> · <a href="#介面使用指南">介面指南</a> · <a href="#ai-模型與可選能力">AI 與可選設定</a> · <a href="#為什麼要做潮池">為什麼要做潮池</a>
</p>

**潮池（Tidepool，原「觀瀾 / Guanlan Reader」）** 把 RSS/Atom、Podcast、YouTube 頻道、公眾號單號 RSS 與網頁剪藏匯聚到 Obsidian 的一個安靜工作台裡——**預設無需安裝或啟動任何外部後端服務**。你可以在隔離資訊池裡安心閱讀、劃詞重點、寫邊註，或隨時呼出側邊 AI 伴讀；只有真正留下共鳴的那 5%，才整理成乾淨的原生 Markdown 精讀卡、融入主題 Wiki，或一鍵交給 Claudian 及任意外部 Agent 繼續深挖。

## 快速上手

**免後端、零門檻，不填 API Key 也能完整當作免費本地閱讀器使用。**（目前外掛介面提供簡體中文與英語，會依 Obsidian 語言自動切換，也可在設定中手動指定）

1. 開啟 **Obsidian 桌面版（1.13 或更新）→ 設定 → 社群外掛 → 瀏覽**，搜尋 **Tidepool**（原 Guanlan Reader，外掛 ID 維持 `source-workbench`），安裝並啟用。 [Obsidian 社群外掛頁面](https://community.obsidian.md/plugins/source-workbench)
2. 點選左側工具列的潮池圖示開啟工作台。首次進入可直接勾選預設興趣包，或在「**訂閱**」貼上任意 RSS / Atom / Podcast / YouTube 頻道連結並點擊「**全部同步**」；也可以在「**今日**」頂部的快捷列貼上任意文章連結按 `Enter` 直接剪藏全文，或匯入本地 Markdown / SRT / VTT 檔案。
3. 點擊文章進入內建**沉浸閱讀器**：劃詞即可標記重點或寫邊註（完整保留系統 `Ctrl+C` 複製），遇到摘要源可點一鍵「**抓取全文**」，按 `F` 進入真全螢幕。讀完覺得值得長期留存時，展開右側「**整理入庫**」產生精讀卡、融入主題 Wiki，或點擊「**複製全文與批註**」/「**交給 Claudian**」。

> **從觀瀾 0.24.0 升級？** 潮池保留了完全一致的外掛 ID（`source-workbench`）與作者署名（`Fan`）。在社群外掛列表原地更新至 `1.0.0` 時，原有的設定、外置語料庫路徑、已存材料、批註與閱讀進度**零遷移、零遺失**；若仍需自建伴侶採集服務，可在「設定 → 進階」繼續連線。

## 1.0.0 帶來了什麼

- **純外掛免後端預設架構**：外掛內建 RSS / Atom / Podcast / YouTube / 公眾號單號 RSS 直連同步、網頁正文剪藏與 OPML 匯入匯出，新使用者裝完即用，不再強制啟動 Node.js 後端。
- **資訊池（流）與知識庫（存）物理隔離**：新安裝預設將未篩選的原始文章存放在 `<vault.configDir>/plugins/source-workbench/pool/`（Schema v2 輕量索引 + 分片正文延遲載入），絕不向你的 Obsidian 筆記目錄灌入雜訊；只有沉澱後的精讀卡與主題 Wiki 才以乾淨原生 Markdown + YAML 溯源寫入 Vault。
- **全新原生工作台與沉浸閱讀器**：移除厚重的 196px 左側欄，換上清爽單行原生頂欄（`今日 | 發現 | 資料庫 | 訂閱` + 右側剪藏/同步/說明/設定）；內建靜態安全 Markdown 算繪器（支援 GFM 表格、零可執行腳本風險）、W3C 劃詞重點與邊註、YouTube 封面按需播放與三級字幕聯動（InnerTube → 本機 `yt-dlp` → 手動匯入 SRT/VTT）、摘要源一鍵/單源自動抓全文、真全螢幕（`F`）與窄螢幕覆層抽屜。
- **多協定 AI 伴讀與 5% 精華沉澱**：原生支援 `openai-chat`、`anthropic-messages` 與 `gemini-content` 三套協定，內建 8 家服務商預設（OpenAI、Anthropic、Gemini、DeepSeek、OpenRouter、SiliconFlow、Kimi、Ollama 及自訂端點）與連線測試；支援側邊 AI 伴讀、一鍵高信噪比精讀卡、多頁主題 Wiki 智慧融合，以及不鎖死工作流的開放協作入口。
- **跨界發現 & GitHub 原始碼級拆解 2.0**：每日跨界好文精選，以及拉取固定 Commit 目錄樹、README 與相依清單產生的真實原始碼級開源專案拆解。
- **大源穩定性與社群規範**：XML/HTML 解析全線遷移至 `fast-xml-parser`（超過 1 MB UTF-8 自動切入隔離 Web Worker，根治超大 Podcast XML 崩潰問題）+ `htmlparser2`，通過 `eslint-plugin-obsidianmd` 零警告門禁。

## 介面使用指南

以下截圖取自 **Obsidian 桌面版 1.15.1** 中的 **潮池 1.0.0** 實機畫面。目前外掛介面提供簡體中文與英語兩種顯示語言。

### 今日與沉浸閱讀器

在「**今日**」瀏覽最新訂閱或貼上連結一鍵剪藏，右側直接進入沉浸閱讀器。劃詞重點與邊註自動落盤；值得沉澱時展開右側「**整理入庫**」抽屜，一鍵產生精讀卡、融入主題 Wiki，或直接複製帶批註的上下文交給外部 AI。

![潮池今日頁與沉浸閱讀器：展示單行原生頂欄、GFM 表格、劃詞重點與右側整理入庫抽屜](docs/assets/readme-1.0/reader-zh.png)

### 資料庫與摘要抓全文

在「**資料庫**」依閱讀狀態、來源、類型、時間與 6 種排序方式快速定位隔離池中的任何內容。遇到僅提供摘要的 RSS 源，標題下方會出現輕量的「**抓取全文**」列，一鍵原地升級正文並保留既有閱讀進度與批註。

![潮池資料庫：展示四維篩選排序列與摘要文章的一鍵抓取全文入口](docs/assets/readme-1.0/library-zh.png)

<details>
<summary>查看「發現」截圖（跨界精選 & GitHub 原始碼拆解）</summary>

![潮池發現頁：展示跨界精選卡片與 GitHub 拆解切籤](docs/assets/readme-1.0/discover-zh.png)

</details>

<details>
<summary>查看「訂閱」截圖（純外掛直連與單源自動抓全文）</summary>

![潮池訂閱頁：展示 RSS、YouTube、Podcast 管理、OPML 匯入匯出與單源自動抓全文開關](docs/assets/readme-1.0/sources-zh.png)

</details>

## 完整工作流

[![潮池 v1.0 工作流：訂閱直連、剪藏匯入與跨界發現進入外掛獨立資訊池，經沉浸閱讀批註後僅把 5% 精華沉澱為 Vault 精讀卡與主題 Wiki。](docs/workflow/public/zh-TW/readme-overview.svg)](docs/workflow/public/zh-TW/readme-overview.svg)

訂閱更新、網頁剪藏、本地檔案與發現收藏全數先落入獨立資訊池；你在池中閱讀、劃詞、伴讀，不會為 Vault 增加任何雜訊。只有你明確選擇沉澱的內容，才會成為乾淨的原生 Markdown 精讀卡或主題 Wiki 寫入筆記庫。 [開啟流程大圖](docs/workflow/public/zh-TW/readme-overview.svg) · [可選伴侶服務細化參考（簡中）](docs/workflow/public/zh-CN/README.md)

## AI 模型與可選能力

每項能力按需開啟，不綁架你的工作流，也不強迫任何雲端訂閱。

| 想做什麼 | 需要準備什麼 |
| --- | --- |
| 訂閱 RSS / Podcast / YouTube、剪藏網頁、沉浸閱讀、劃詞重點與邊註 | **僅外掛即可** — 無需 API Key，無需後端服務。 |
| 側邊 AI 伴讀、一鍵產生精讀卡、主題 Wiki 融合、跨界精選、GitHub 原始碼拆解 | 在「**設定 → AI 模型**」配置任意相容模型（支援 OpenAI、Anthropic、Gemini、DeepSeek、OpenRouter、SiliconFlow、Kimi、Ollama 或自訂）。 |
| 把文章交給 Claudian 或其他外部 Agent 繼續處理 | 在「**整理入庫**」抽屜直接點「**複製全文與批註**」貼給任意 AI；或安裝 [Claudian](https://github.com/YishenTu/claudian#requirements) 一鍵交接對話。 |
| 關閉 Obsidian 後常駐採集、B 站 RSSHub 或免費 X 探索 | 可選：按需執行自建伴侶採集服務，並在「**設定 → 進階**」中連線。 |

### 連接 AI 模型（可選）

1. 開啟 **Obsidian 設定 → Tidepool → AI 模型**。
2. 選擇內建服務商預設（如 DeepSeek、OpenAI、Anthropic、Gemini 或本地 Ollama）或自訂端點，填入 API Key 與模型名稱。
3. 點擊「**測試連線**」確認連通後，點擊「**儲存設定**」。
4. 在「**知識沉澱路徑**」確認精讀卡與主題 Wiki 目錄（預設 `Guanlan/Readings` 與 `Guanlan/Wiki`，系統會自動檢查路徑隔離，避免與資訊池或設定目錄重疊）。

<details>
<summary>可選：執行自建伴侶採集服務（僅需背景常駐或 0.24.0 舊工作流時）</summary>

v1.0.0 預設不需要伴侶服務。只有在需要背景定時輪詢、B 站 RSSHub 採集、伺服器端 PDF 擷取或免費 X 搜尋時才需啟動：

1. 下載並解壓縮 [1.0.0 原始碼 ZIP](https://github.com/wangkefan0309-ui/guanlan/archive/refs/tags/1.0.0.zip)。安裝 **Node.js 22.13 或更新版本**後，在專案目錄執行：

   ```sh
   npm ci
   npm run dev:server
   ```

2. 在「**設定 → Tidepool → 進階（自建採集服務）**」開啟伴侶服務，填入 `http://127.0.0.1:27183` 與 `.local/server/token.txt` 中的權杖，測試連線並儲存。 [採集與伴侶服務說明（簡中）](docs/collection-setup.md)

</details>

<details>
<summary>從 GitHub Releases 手動安裝</summary>

從 [GitHub Releases](https://github.com/wangkefan0309-ui/guanlan/releases/latest) 下載 `manifest.json`、`main.js`、`styles.css`，放入 Vault 內 `.obsidian/plugins/source-workbench/` 目錄，再於社群外掛列表中啟用 **Tidepool**。自行建置請執行 `npm ci && npm run build`，產物位於 `dist/plugin/`。 [安裝與更新說明（簡中）](docs/plugin-updates.md)

</details>

## 為什麼要做潮池

我發現自己花在「找資訊」上的力氣，常常比花在「讀資訊」上的還多：想看某位作者的新文章得翻微信公眾號；想看另一位創作者的影片又得打開影音平台搜尋。途中還常常被演算法推薦的短影音和熱門話題帶偏，原本打算靜下心學習，回過神時專注力已經耗掉一大半。

**在這個時代，注意力是最稀缺也最珍貴的資源。** 而用久了 Obsidian 之後，又會碰到第二個痛點：如果把所有 RSS 文章和網頁剪藏都直接塞進 Vault，幾個月後搜尋結果全是未消化的原文，雙鏈筆記庫會迅速貶值。

「潮池（Tidepool）」這個名字正是來自這兩個取捨：每日湧來的網際網路潮水留在獨立的本地資訊池裡安心消費，只有真正留下思考與劃線的 **5% 精華**，才以乾淨的 Markdown 精讀卡與主題 Wiki 沉澱進你的長期知識庫。v1.0.0 更徹底移除強制後端門檻，裝完外掛即可開始使用。

## 各平台連接方式

| 來源 | v1.0.0 使用方式 |
| --- | --- |
| **RSS / Atom / 電子報 / Podcast** | 在「**訂閱**」貼上 Feed 連結即可純外掛同步。超過 1 MB（UTF-8）的大型 XML 自動於隔離 Web Worker 中解析；支援單源開啟「自動抓全文」與 OPML 匯入匯出。 |
| **一般網頁文章** | 在「**今日**」頂部剪藏列（或右上角連結按鈕）貼上公開網址即可擷取全文進入資訊池。 |
| **YouTube** | 在「**訂閱**」貼上頻道網址或 Feed。閱讀器預設載入來自 `i.ytimg.com` 的封面縮圖，點擊播放才載入 `youtube-nocookie.com` 播放器；字幕支援三級聯動（InnerTube → 本機 `yt-dlp` → 手動匯入 SRT/VTT）。 |
| **微信公眾號** | 在「**訂閱**」貼上單號 RSS，或在「**今日**」剪藏單篇公開文章連結。 [作者對公眾號採集的實測筆記（簡中）](README.zh-CN.md#wechat-notes) |
| **B 站與 X（可選）** | 透過可選的自建伴侶服務支援（B 站 RSSHub 與免費 X 搜尋）。 [採集設定（簡中）](docs/collection-setup.md) · [X 設定（簡中）](docs/free-x-setup.md) |

所有直連請求均會校驗公網位址、限制回應體積與逾時，且文章正文預設不自動載入遠端圖片以防追蹤請求（YouTube 條目封面依上文從 `i.ytimg.com` 載入）。 [資料去向、網路存取與費用說明](docs/data-and-network.md#中文)

## 交給你的 Agent 客製化

潮池架構清晰：`src/core` 為純核心引擎與儲存、`src/plugin` 為 Obsidian 宿主適配、`src/ui` 為工作台與沉浸閱讀器介面、`src/server` 為可選伴侶服務。

| 想調整什麼 | 入口檔案 |
| --- | --- |
| 獨立資訊池儲存與分片延遲載入 | [Pool 儲存](src/core/pool-storage.ts) · [閱讀庫核心](src/core/library.ts) · [架構說明](docs/architecture.md) |
| XML/HTML 直連解析、網頁剪藏與自動抓全文 | [XML 解析](src/core/direct-xml.ts) · [HTML 解析](src/core/direct-html.ts) · [網頁剪藏](src/core/direct-clipper.ts) · [全文升級](src/core/full-text.ts) |
| 沉浸閱讀器、劃詞批註、YouTube 字幕與多協定伴讀 | [沉浸閱讀器](src/ui/immersive-reader.ts) · [劃詞批註](src/core/annotations.ts) · [YouTube 字幕](src/core/youtube-subtitles.ts) · [AI 伴讀](src/core/reader-chat.ts) · [模型預設](src/core/model-presets.ts) |
| 精讀卡、主題 Wiki 融合與 Vault 寫入保護 | [精讀卡](src/core/reading-card.ts) · [Wiki 融合](src/core/wiki-fusion.ts) · [Vault 筆記隔離](src/core/vault-notes.ts) |
| 跨界發現、GitHub 拆解與工作台介面 | [跨界發現 2.0](src/core/discovery-v2.ts) · [GitHub 拆解](src/core/github-teardown.ts) · [工作台介面](src/ui/workbench-v2.ts) · [外掛入口](src/plugin/main.ts) |

規範檢查執行 `npm run lint`，完整建置與測試執行 `npm run verify`。修改流程圖後執行 `py -3 -X utf8 docs/workflow/generate.py --public` 重新產生 [公開工作流圖](docs/workflow/public/zh-TW/readme-overview.svg)。

## 憑證與授權

API Key、私密 RSS 位址與可選伴侶權杖均僅保存於本機設定（可選 GitHub PAT 僅駐留於當前工作階段記憶體，絕不寫入 `data.json`；請注意 OPML 匯出會原樣包含訂閱連結，分享前請移除私密網址）。 [服務、資料去向與費用說明](docs/data-and-network.md#中文)

潮池採用 [MIT 授權條款](LICENSE)。早期採集與發現思路受 [AIHOT](https://github.com/KKKKhazix/AIHOT) 啟發，可選 B 站路線使用 RSSHub。 [AIHOT 複用說明](docs/aihot-reuse.md) · [第三方授權聲明](THIRD_PARTY_NOTICES/)
