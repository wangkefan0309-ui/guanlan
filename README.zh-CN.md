<p align="center">
  <img src="docs/assets/tidepool-logo.svg" alt="潮池 Tidepool" width="84" height="84">
</p>

<h1 align="center">潮池（Tidepool）· 把信息流留在隔离池，只沉淀值得入库的 5%</h1>

<p align="center"><em>把互联网的潮水留在池中，只带走值得入库的贝壳。</em><br>一款面向 Obsidian 的本地优先信息源与精读工作台。纯插件零后台即可订阅 RSS、YouTube、播客与剪藏网页；原始信息流留在独立隔离池，不污染笔记库，只有经你划线与思考沉淀的精读卡和主题 Wiki 才写入 Vault。</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-v1.0.0-22615c" alt="版本: v1.0.0">
  <img src="https://img.shields.io/badge/Obsidian-desktop%201.13%2B-7454aa" alt="Obsidian: 桌面版 ≥ 1.13">
  <img src="https://img.shields.io/badge/%E7%BA%AF%E6%8F%92%E4%BB%B6-%E9%BB%98%E8%AE%A4%E9%9B%B6%E5%90%8E%E5%8F%B0-2c5d63" alt="纯插件：默认零后台">
  <img src="https://img.shields.io/badge/license-MIT-4c6c6c" alt="许可证: MIT">
</p>

<p align="center">
  <a href="README.md">English</a> · <a href="README.zh-TW.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a> · <a href="README.de.md">Deutsch</a>
</p>
<p align="center">
  <a href="#快速上手">快速上手</a> · <a href="#100-带来了什么">1.0.0 更新</a> · <a href="#界面使用指南">界面指南</a> · <a href="#ai-模型与可选能力">AI 与可选配置</a> · <a href="#为什么要做潮池">为什么要做潮池</a>
</p>

**潮池（Tidepool，原「观澜 / Guanlan Reader」）** 把 RSS/Atom、播客、YouTube 频道、公众号单号 RSS 和网页剪藏汇聚到 Obsidian 的一个安静工作台里——**默认无需安装或启动任何外部后台服务**。你可以在隔离信息池里安心阅读、划词高亮、记边注，或随时呼出侧边 AI 伴读；只有真正留下共鸣的那 5%，才整理成干净的原生 Markdown 精读卡、融入主题 Wiki，或一键交给 Claudian 及任意外部 Agent 继续深挖。

## 快速上手

**零后台、零配置门槛，不填 API Key 也能完整当免费本地阅读器使用。**

1. 打开 **Obsidian 桌面版（1.13 或更新）→ 设置 → 第三方插件 → 浏览**，搜索 **Tidepool**（原 Guanlan Reader，插件 ID 保持 `source-workbench`），安装并启用。 [Obsidian 社区条目](https://community.obsidian.md/plugins/source-workbench)
2. 点左侧栏潮池图标打开工作台。首次进入可直接勾选预设兴趣包，或在「**订阅**」粘贴任意 RSS / Atom / 播客 / YouTube 频道链接点击「**全部同步**」；也可以在「**今日**」顶部的快捷栏粘贴任意文章链接按回车直接剪藏全文，或导入本地 Markdown / SRT / VTT 文件。
3. 点击文章进入内置**沉浸阅读器**：划词即可高亮或写边注（完整保留系统 `Ctrl+C` 复制），遇到摘要源可点一键「**抓取全文**」，按 `F` 进入真全屏。读完觉得值得长期留存时，打开右侧「**整理入库**」生成精读卡、融入主题 Wiki，或点击「**复制全文与批注**」/「**交给 Claudian**」。

> **从观澜 0.24.0 升级？** 潮池保留了完全一致的插件 ID（`source-workbench`）与作者署名（`Fan`）。在社区市场原地更新到 `1.0.0` 时，你原有的配置、外置语料库路径、已存材料、批注与阅读进度**零迁移、零丢失**；如仍需自建伴侣采集服务，可在「设置 → 高级」继续连接。

## 1.0.0 带来了什么

- **纯插件零后台默认架构**：插件内置 RSS / Atom / 播客 / YouTube / 公众号单号 RSS 直连同步、网页正文剪藏与 OPML 导入导出，新用户装完即用，不再强制启动 Node.js 后台。
- **信息池（流）与知识库（存）物理隔离**：新安装默认将未筛选的原始文章存放在 `<vault.configDir>/plugins/source-workbench/pool/`（Schema v2 轻量索引 + 分片正文懒加载），绝不往你的 Obsidian 笔记目录灌垃圾文件；只有沉淀出的精读卡与主题 Wiki 才以干净原生 Markdown + YAML 溯源写入 Vault。
- **全新原生工作台与沉浸阅读器**：砍掉厚重的 196px 左侧栏，换上清爽单行原生顶栏（`今日 | 发现 | 资料库 | 订阅` + 右侧剪藏/同步/帮助/设置）；内置静态安全 Markdown 渲染器（支持 GFM 表格、零可执行脚本风险）、W3C 划词高亮与边注、YouTube 封面按需播与三级字幕联动（InnerTube → 本机 `yt-dlp` → 手动导入 SRT/VTT）、摘要源一键/单源自动抓全文、真全屏（`F`）与窄屏覆层抽屉。
- **多协议 AI 伴读与 5% 精华沉淀**：原生支持 `openai-chat`、`anthropic-messages` 与 `gemini-content` 三套协议，内置 8 家服务商预设（OpenAI、Anthropic、Gemini、DeepSeek、OpenRouter、硅基流动、Kimi、Ollama 及自定义接口）与连接测试；支持侧边 AI 伴读、一键高信噪比精读卡、多页主题 Wiki 智能融合，以及不锁死工作流的开放协作入口（一键复制全文与批注 / 交接 Claudian）。
- **跨界发现 & GitHub 源码级拆解 2.0**：每日跨界好文精选，以及拉取固定 Commit 源码树、README 与依赖清单生成的真实源码级开源项目拆解。
- **大源稳定性与社区规范**：XML/HTML 解析全线迁移至 `fast-xml-parser`（超过 1 MB 自动切入隔离 Web Worker，根治超大播客 XML 崩溃问题）+ `htmlparser2`，通过 `eslint-plugin-obsidianmd` 零警告门禁。

## 界面使用指南

以下截图均在 **Obsidian 桌面版 1.15.1** 中使用 **潮池 1.0.0** 实机拍摄。界面自动跟随 Obsidian 语言，也可在设置里手动切换简体中文或英语。

### 今日与沉浸阅读器

在「**今日**」浏览最新订阅或粘贴链接一键剪藏，右侧直接进入沉浸阅读器。划词高亮与边注自动落盘；值得沉淀时展开右侧「**整理入库**」抽屉，一键生成精读卡、融入主题 Wiki，或直接复制带批注上下文交给外部 AI。

![潮池今日页与沉浸阅读器：展示单行原生顶栏、GFM 表格、划词高亮与右侧整理入库抽屉](docs/assets/readme-1.0/reader-zh.png)

### 资料库与摘要抓全文

在「**资料库**」按阅读状态、来源、类型、时间与 6 种排序方式快速定位隔离池中的任何内容。遇到只给摘要的 RSS 源，标题下方会出现轻量的「**抓取全文**」条，一键原地升级正文并保留已有阅读进度和批注。

![潮池资料库：展示四维筛选排序栏与摘要文章的一键抓取全文入口](docs/assets/readme-1.0/library-zh.png)

<details>
<summary>查看「发现」截图（跨界精选 & GitHub 源码拆解）</summary>

![潮池发现页：展示跨界精选卡片与 GitHub 拆解切签](docs/assets/readme-1.0/discover-zh.png)

</details>

<details>
<summary>查看「订阅」截图（纯插件直连与单源自动抓全文）</summary>

![潮池订阅页：展示 RSS、YouTube、播客管理、OPML 导入导出与单源自动抓全文开关](docs/assets/readme-1.0/sources-zh.png)

</details>

## 完整工作流

[![潮池 v1.0 工作流：订阅直连、剪藏导入与跨界发现进入插件独立信息池，经沉浸阅读批注后仅把 5% 精华沉淀为 Vault 精读卡与主题 Wiki。](docs/workflow/public/zh-CN/readme-overview.svg)](docs/workflow/public/zh-CN/readme-overview.svg)

订阅更新、网页剪藏、本地文件与发现收藏全部先落入独立信息池；你在池中阅读、划词、伴读，不会给 Vault 增加任何噪音。只有你明确选择沉淀的内容，才会变成干净的原生 Markdown 精读卡或主题 Wiki 写入笔记库。 [打开流程大图](docs/workflow/public/zh-CN/readme-overview.svg) · [可选伴侣服务细化参考](docs/workflow/public/zh-CN/README.md)

## AI 模型与可选能力

每项能力按需开启，不绑架你的工作流，也不强迫任何云端订阅。

| 想做什么 | 需要准备什么 |
| --- | --- |
| 订阅 RSS / 播客 / YouTube、剪藏网页、沉浸阅读、划词高亮与边注 | **仅插件即可** — 无需 API Key，无需后台服务。 |
| 侧边 AI 伴读、一键生成精读卡、主题 Wiki 融合、跨界精选、GitHub 源码拆解 | 在「**设置 → AI 模型**」配置任意兼容模型（支持 OpenAI、Anthropic、Gemini、DeepSeek、OpenRouter、硅基流动、Kimi、Ollama 或自定义）。 |
| 把文章交给 Claudian 或其他外部 Agent 继续处理 | 在「**整理入库**」抽屉直接点「**复制全文与批注**」粘给任意 AI；或安装 [Claudian](https://github.com/YishenTu/claudian#requirements) 一键交接会话。 |
| 关掉 Obsidian 后常驻采集、B 站 RSSHub 或免费 X 探索 | 可选：按需运行自建伴侣采集服务，并在「**设置 → 高级**」中连接。 |

### 连接 AI 模型（可选）

1. 打开 **Obsidian 设置 → Tidepool → AI 模型**。
2. 选择内置服务商预设（如 DeepSeek、OpenAI、Anthropic、Gemini 或本地 Ollama）或自定义接口，填入 API Key 与模型名。
3. 点「**测试连接**」确认连通后，点击「**保存设置**」。
4. 在「**知识沉淀路径**」确认精读卡与主题 Wiki 目录（默认 `Guanlan/Readings` 与 `Guanlan/Wiki`，系统会自动校验路径隔离，避免与信息池或配置目录重叠）。

<details>
<summary>可选：运行自建伴侣采集服务（仅需后台常驻或 0.24.0 旧工作流时）</summary>

v1.0.0 默认不需要伴侣服务。只有在需要后台定时轮询、B 站 RSSHub 采集、服务端 PDF 提取或免费 X 搜索时才需启动：

1. 下载并解压 [1.0.0 源码 ZIP](https://github.com/wangkefan0309-ui/guanlan/archive/refs/tags/1.0.0.zip)。安装 **Node.js 22.13 或更新版本**后，在项目目录运行：

   ```sh
   npm ci
   npm run dev:server
   ```

2. 在「**设置 → Tidepool → 高级（自建采集服务）**」开启伴侣服务，填入 `http://127.0.0.1:27183` 与 `.local/server/token.txt` 中的令牌，测试连接并保存。 [采集与伴侣服务说明](docs/collection-setup.md) · [Windows 常驻采集](docs/local-automation.md)

</details>

<details>
<summary>从 GitHub Releases 手动安装</summary>

从 [GitHub Releases](https://github.com/wangkefan0309-ui/guanlan/releases/latest) 下载 `manifest.json`、`main.js`、`styles.css`，放入 Vault 内 `.obsidian/plugins/source-workbench/` 目录，再在第三方插件列表中启用 **Tidepool**。如需自行构建，运行 `npm ci && npm run build`，产物在 `dist/plugin/`。 [安装与更新说明](docs/plugin-updates.md)

</details>

## 为什么要做潮池

我发现自己花在找信息上的力气，常常比花在读信息上的还多：如果想看一个作者最近写了什么，要在微信翻公众号；想找另一位创作者的内容，又得打开某个视频平台去搜索。中途可能还会有各种和摄取高质量信息目标所违背的“不良诱惑”来干扰你，可能本来是为了去好好学习的，结果却刷起视频来了。最后，可能还要把值得反复读的链接发给自己，或者复制进 Obsidian。每换一个地方，都得重新找入口、回想上次看到哪儿，以及思考这次到底要找什么。

**当今时代，注意力是很稀缺且宝贵的资源。** 明明只想找一个视频，首页却已经给我安排了一串短视频、热搜和续播。等我再想起来开这个 App 是做什么的，留给那篇文章或那段长视频的时间和精力已经少了一大截。潮池（原观澜）就是从这个取舍开始的。

**01 / 把「信息流」挡在知识库外面**

用 Obsidian 久了就会发现一个痛点：如果把所有 RSS 文章和网页剪藏都直接塞进 Vault，几个月后搜索结果全是没消化过的原文，双链图谱也会迅速贬值。1.0 改名「潮池」正是为了把这件事做透——每日涌来的潮水留在独立的本地信息池里安心消费，只把真正留得下来的 5% 精华沉淀进你的笔记库。

**02 / 装完即用，不再被“搭服务”劝退**

0.24 时代最常收到的反馈是：“我想在 Obsidian 里读 RSS，为什么还要开个终端跑 Node 后台？” 1.0 把订阅同步、网页剪藏、播客解析、AI 伴读与精读卡整理全部做进了插件本体。现在点开社区市场装完就能用，而老用户的外置语料库与可选伴侣服务依然无缝兼容。

**03 / 收藏之后，还能找回来、接着读**

平台收藏夹知道我点过收藏，却很难帮我找回半个月前读到一半、只记得一句话的文章。潮池把正文、来源信息、阅读位置和划词批注统一存在隔离池里，资料库按状态、来源、类型和时间四维筛选，随时接着上次往下读。

**04 / 区分原文、批注和 AI，保持每一条知识的出处**

一篇文章的订阅摘要、完整正文、你的划线边注和 AI 整理出的精读卡，能支撑的判断完全不同。潮池将它们严格分开：遇到摘要源可以一键原地抓全文且不丢已有批注；生成进 Vault 的精读卡和主题 Wiki 只写干净原生 Markdown 与 YAML 溯源，不留脚本和运行垃圾。

**05 / 开放生态，把控制权还给你**

所有写入 Vault 的笔记都是纯文本 Markdown。你可以接 OpenAI、Claude、Gemini、DeepSeek 或本机 Ollama，也可以不接任何模型，或者点一下「复制全文与批注」/「交给 Claudian」，把整理好的材料交给你趁手的任何 AI Agent。

## 各平台是怎么接进来的

<a name="wechat-notes"></a>

### 微信公众号

已有单公众号的 RSS，直接在「**订阅**」粘贴即可纯插件同步；如果使用的供应商支持全文 RSS，建议先在供应商侧开启全文，也可对单源开启潮池的「**自动抓全文**」。只留单篇文章时，直接在「**今日**」顶部剪藏栏粘贴文章链接回车即可。

<details>
<summary>我对公众号采集的测试和选择</summary>

手动复制一篇文章链接可以导入，但是如果你想要完全地自动化这个任务，还需要一个持续返回发文列表的来源。目前微信公众平台开放的是运营者管理自己账号的能力，官方没有能直接订阅任意公众号的公开通用接口。截至 2026 年 10 月，微信官方已关闭批量获取文章链接的接口，大量开源项目随之失效。

我尝试了自建 **WeRSS**。当时测试的五个账号可以登记，调取列表却碰到 `200013`，自动拿到的正文是零。加退避只减少反复请求，无法保证接口恢复。期间还试过单篇公开链接提取，它适合临时收藏，持续更新仍需要列表。 [WeRSS 实测](docs/werss-runtime.md)

同时我也对市面上类似“取阅”的方案进行了调研，结论相似：公众号后台 `appmsgpublish`、客户端凭据 `profile_ext/getmsg`（25 分钟失效）或 hook 监听群发，个人本地维护代价很高且有风控风险。目前个人最省心的路线仍是成熟的单号 RSS 服务或付费 API：

| 路线 | 怎么用 |
| --- | --- |
| **取阅（Quyue）** | 在取阅订阅目标公众号，套餐支持全文时开启「RSS 全文输出」，复制**单公众号 RSS** 粘贴到潮池「订阅」页。私密订阅地址请当作凭据妥善保管。 [取阅入口](https://feed.zoro.build/) · [接入记录](docs/acceptance-v0.4.0-2026-10-10.md) |
| **极致了（Dajiala）等 API 备选** | 通过供应商 API 查询历史发文列表并转为 RSS，再接入潮池「订阅」。仓库未内置该采集器，也未做付费实采。 |
| **已有 RSS 或单篇链接** | 有稳定 RSS/Atom 直接进「订阅」；只留一篇直接在「今日」剪藏链接即可。 |

另外，如果大家有找到可持续的本地化开源方案，也非常欢迎交流！

</details>

### YouTube、播客与普通网站

- **RSS / Atom / 播客**：在「**订阅**」直接粘贴地址即可同步。超过 1 MB 的大型播客 XML 会自动在隔离 Web Worker 中解析，不阻塞 Obsidian 界面；支持 OPML 一键导入导出。
- **YouTube**：直接粘贴频道主页或 Feed 链接即可订阅。阅读器内默认展示封面图（来自 `i.ytimg.com`），点击播放后才加载 `youtube-nocookie.com` 播放器，并支持**三级字幕联动**：优先尝试直取公开字幕（InnerTube）→ 若本机安装了 `yt-dlp` 可按需调用 → 随时拖入或导入自有 `.srt` / `.vtt` 字幕文件。如需使用官方 YouTube Data API 稳定通道，可配合可选伴侣服务使用（[配置步骤](docs/youtube-official-api.md)）。
- **B 站与 X（可选）**：如需要 B 站 RSSHub 或免费 X 关键词探索，可启用可选伴侣采集服务。 [采集说明](docs/collection-setup.md) · [X 设置与登录](docs/free-x-setup.md)

所有直连请求都会校验公网地址、限制响应体积与超时，且阅读器默认不自动加载远程图片以防追踪请求。 [数据去向、网络访问与费用](docs/data-and-network.md#中文)

## 交给你的 Agent 改造

潮池代码结构清晰：`src/core` 为纯核心引擎与存储，`src/plugin` 为 Obsidian 宿主适配，`src/ui` 为工作台与沉浸阅读器视图，`src/server` 为可选伴侣服务。如果你想按自己的习惯定制，把仓库交给你的 AI Agent 即可：

| 想改什么 | 从哪里开始 |
| --- | --- |
| 独立信息池存储与分片懒加载 | [Pool 存储](src/core/pool-storage.ts) · [阅读库核心](src/core/library.ts) · [架构说明](docs/architecture.md) |
| XML/HTML 直连解析、网页剪藏与自动抓全文 | [XML 解析](src/core/direct-xml.ts) · [HTML 解析](src/core/direct-html.ts) · [网页剪藏](src/core/direct-clipper.ts) · [全文升级](src/core/full-text.ts) |
| 沉浸阅读器、划词批注、YouTube 字幕与多协议伴读 | [沉浸阅读器](src/ui/immersive-reader.ts) · [划词批注](src/core/annotations.ts) · [YouTube 字幕](src/core/youtube-subtitles.ts) · [AI 伴读](src/core/reader-chat.ts) · [模型预设](src/core/model-presets.ts) |
| 精读卡、主题 Wiki 融合与 Vault 写入保护 | [精读卡](src/core/reading-card.ts) · [Wiki 融合](src/core/wiki-fusion.ts) · [Vault 笔记隔离](src/core/vault-notes.ts) |
| 跨界发现、GitHub 源码拆解与工作台界面 | [跨界发现 2.0](src/core/discovery-v2.ts) · [GitHub 拆解](src/core/github-teardown.ts) · [工作台界面](src/ui/workbench-v2.ts) · [插件入口](src/plugin/main.ts) |

规范门禁运行 `npm run lint`（`eslint-plugin-obsidianmd --max-warnings 0`），全量构建与测试运行 `npm run verify`。修改流程图后运行 `py -3 -X utf8 docs/workflow/generate.py --public` 重新生成 [公开工作流图](docs/workflow/public/zh-CN/readme-overview.svg)。

## 凭据与项目来源

API Key、私密 RSS 地址与可选伴侣令牌均仅保存在本地（可选 GitHub PAT 仅存当前会话内存，不写入 `data.json`）。 [服务、数据去向与可能的费用](docs/data-and-network.md#中文)

潮池采用 [MIT 许可证](LICENSE)。早期采集与发现思路受数字生命卡兹克的 [AIHOT](https://github.com/KKKKhazix/AIHOT) 启发，可选 B 站路线使用 RSSHub。 [AIHOT 复用说明](docs/aihot-reuse.md) · [第三方许可](THIRD_PARTY_NOTICES/)
