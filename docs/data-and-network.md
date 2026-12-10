# Data, network access, and costs

**Tidepool** (formerly Guanlan Reader, plugin ID `source-workbench`) is free, open source, and contains **zero usage telemetry**. By default in v1.0.0, Tidepool runs as a pure Obsidian plugin with no background server required. Optional AI models and optional self-hosted companion services may require your own accounts, API keys, or subscriptions.

| Feature | Destination and data |
| --- | --- |
| **Isolated reading pool, local imports & highlights** | New installations store raw feeds, clipped articles, reading progress, and W3C annotations inside `<vault.configDir>/plugins/source-workbench/pool/` (outside your vault's Markdown note tree). Existing 0.24.0 users retain their configured external archive or legacy directory without migration. Local file imports read only the files you explicitly pick. |
| **Direct subscriptions, webpage clipping & full-text upgrades (default)** | The plugin fetches only the public URLs you subscribe to or explicitly clip (RSS/Atom, podcasts, YouTube channel feeds, single-account WeChat RSS feeds, or public web articles). If you enable per-source **Auto Full Text**, syncing that feed also requests the article URLs listed in its feed entries to extract full text. All direct requests validate public HTTP(S) destinations and enforce size and timeout bounds. Feeds over 1 MB (UTF-8 bytes) parse inside an isolated local Web Worker. |
| **YouTube playback & 3-tier captions** | Opening a YouTube item displays a click-to-load thumbnail fetched from `i.ytimg.com` before playback; the embedded `youtube-nocookie.com` iframe loads only after you click Play. Caption fetching happens only when you trigger it: InnerTube public captions, optional local `yt-dlp` binary if installed on your machine, or manual local `.srt`/`.vtt` import. |
| **AI reading chat, reading cards, topic Wiki, Cross-Domain Discovery & GitHub Teardowns (optional)** | Off until you configure an AI model in **Settings → AI Model** and trigger an action. Supports native `openai-chat`, `anthropic-messages`, and `gemini-content` protocols (including local Ollama). Reading chat and reading cards send the selected article text and your highlights; **Topic Wiki fusion** additionally reads and sends your saved reading card, `Wiki/_index.md`, and up to 3 existing related topic pages (paths and Markdown content) from your configured Wiki directory so the model can merge cleanly. Cross-Domain Discovery and GitHub Teardowns fetch public feeds (such as Hacker News, Show HN, and GitHub public APIs) only when triggered. |
| **Vault distillation & open handoff** | Reading cards (default `Guanlan/Readings`) and topic Wiki pages (default `Guanlan/Wiki`) write clean native Markdown + YAML provenance inside your vault with atomic CAS conflict protection. Optional **Claudian** handoff uses local plugin interfaces; **Copy Context** copies text to your local clipboard only. |
| **Optional self-hosted companion service** | Disabled by default (`companionEnabled: false`). Only if you enable it under **Settings → Advanced** will the plugin talk to your configured companion server (default `http://127.0.0.1:27183`) for unattended background polling, Bilibili RSSHub, server-side PDF extraction, or optional X search. |
| **Reading and external images** | The built-in safe Markdown renderer never executes publisher scripts or post-processors and never auto-loads remote article images; external images inside article bodies appear as safe links you can choose to open (YouTube item previews load thumbnails from `i.ytimg.com` as noted above). |

**Credentials and privacy notes**:
- Remote model and optional companion URLs require HTTPS (only localhost/loopback allows HTTP).
- Model API keys and private RSS URLs are saved locally in the plugin's `data.json` inside `<vault.configDir>/plugins/source-workbench/`. If you sync your Obsidian config folder, be aware that `data.json` syncs with it.
- **OPML export** writes your configured subscription feed URLs verbatim—including any private RSS URLs—so review or remove private entries before sharing an exported OPML file.
- Optional **GitHub Personal Access Tokens (PAT)** are kept strictly in runtime session memory and are **never written to `data.json`**.
- Never attach API keys, private RSS URLs, or companion tokens to bug reports.

---

## 中文

**潮池（Tidepool，原观澜 / Guanlan Reader，插件 ID `source-workbench`）** 完全免费开源，**不包含任何使用行为统计或遥测**。v1.0.0 默认以纯插件零后台模式运行；可选的 AI 模型与可选自建伴侣服务由你自行按需配置。

| 功能 | 数据与网络去向 |
| --- | --- |
| **插件独立信息池、本地导入与划词批注** | 新用户默认将订阅原文、剪藏正文、阅读进度和 W3C 划词批注保存在 `<vault.configDir>/plugins/source-workbench/pool/`（与你的 Obsidian 笔记目录物理隔离）。0.24.0 老用户原样沿用已有外置语料库或旧目录。本地文件导入仅读取你主动选中的文件。 |
| **纯插件直连订阅、网页剪藏与一键抓全文（默认）** | 插件仅请求你主动添加的公开订阅地址（RSS/Atom、播客、YouTube 频道、单公众号 RSS）或你主动剪藏的网页链接；若对单个订阅源开启了「**自动抓全文**」，同步时也会自动请求该源条目中的文章链接以提取全文。所有直连请求均校验公网地址并设置响应体积与超时上限；超过 1 MB（UTF-8 字节）的 XML 源在本地隔离 Web Worker 中解析。 |
| **YouTube 按需播放与三级字幕** | 打开 YouTube 条目时，点击播放前会向 `i.ytimg.com` 加载视频封面图；点击播放后才加载 `youtube-nocookie.com` 内嵌播放器。字幕仅在你主动触发时获取：优先直取公开字幕（InnerTube），次选调用本机已安装的 `yt-dlp`，或手动导入 `.srt`/`.vtt`。 |
| **侧边 AI 伴读、精读卡、主题 Wiki、跨界精选与 GitHub 拆解（可选）** | 未配置模型时不会发任何模型请求。原生支持 `openai-chat`、`anthropic-messages` 与 `gemini-content` 三套协议（含本地 Ollama）。AI 伴读与精读卡发送选中正文与划线；**主题 Wiki 融合**还会从你配置的 Wiki 目录读取并发送已生成的精读卡、`Wiki/_index.md` 及最多 3 篇相关已有主题页（含路径与 Markdown 正文），以便模型完成融合规划。跨界精选与 GitHub 拆解仅在触发时读取公开候选源与 GitHub 公开接口。 |
| **沉淀入库与开放协作** | 精读卡（默认 `Guanlan/Readings`）与主题 Wiki（默认 `Guanlan/Wiki`）仅写入干净原生 Markdown + YAML 溯源，并受原子 CAS 冲突保护。可选 **Claudian** 交接仅走本地接口，「复制全文与批注」仅写入本机剪贴板。 |
| **可选自建伴侣采集服务** | 默认关闭（`companionEnabled: false`）。仅当你到「设置 → 高级」主动开启后，插件才会与自建伴侣服务（默认 `http://127.0.0.1:27183`）通信，用于后台常驻采集、B 站 RSSHub、服务端 PDF 提取或免费 X 搜索。 |
| **安全阅读与远程图片** | 内置静态安全 Markdown 渲染器零 `innerHTML`、不触发第三方可执行代码块，且文章正文不自动加载远程图片以防追踪请求，外部图片仅以安全链接呈现（YouTube 条目封面按上文说明从 `i.ytimg.com` 加载）。 |

**凭据与隐私提示**：
- 远程模型接口与远程伴侣地址均强制 HTTPS（仅本机回环地址允许 HTTP）。
- 模型 API Key 与私密 RSS 地址保存在本机 `<vault.configDir>/plugins/source-workbench/data.json`；若你开启了 Obsidian 配置目录同步，请注意同步范围。
- **OPML 导出**会按原样写出已配置订阅地址（包括私密单号 RSS），对外分享 OPML 文件前请先移除私密订阅链接。
- 可选的 **GitHub PAT 仅保存在当前会话内存中，绝不写入 `data.json`**。
- 提交 Issue 或反馈问题时，请勿附带 API Key、私密订阅地址或服务令牌。
