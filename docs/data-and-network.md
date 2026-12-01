# Data, network access, and costs

Guanlan is free to use and does not include usage telemetry. Optional third-party services may require their own accounts, API keys, or subscriptions.

| Feature | Destination and data |
| --- | --- |
| Local reading, Markdown or SRT/VTT import, reading progress | Saved on your computer in the selected reading library. New installations use a folder alongside the vault. Existing installations can retain their in-vault library. The file picker reads only what you select, including a file outside the Vault. |
| Subscriptions, links, HTML/PDF extraction, public video captions | The configured material service receives subscription addresses, links or selected file contents and a service token as applicable. It fetches configured feeds and public pages. Depending on your setup, this may involve an RSS provider, WeChat pages, YouTube and its Data API, Bilibili, Bluesky, the selected Mastodon or PeerTube instance, a newsletter or podcast host, or a separate RSSHub instance. A remote service operator can see the content you send. |
| AI guides and discovery | The configured model endpoint receives the request, relevant reading text or excerpts, and the configured preferences or queries. DeepSeek native search can use its official model endpoint. Other public search or Tavily goes through the configured material service. Optional X search or capture uses a separate configured X session or SocialData API through the service. Model usage, paid feeds and optional APIs may incur charges. |
| Knowledge handoff | Choose an item to send its saved material and context to Claudian. A vault task points to the selected files and hashes. For an external Wiki, Claudian prepares the three delivery files in the vault. After you authorize direct Wiki delivery, Guanlan verifies their bytes and copies them to the chosen path. Network use and model billing depend on Claudian's configuration. Compatibility checks use the local interface. |
| Reading and opening originals | Opening a source link visits its website. Reading notes that contain external images can cause Obsidian to load those images from their original hosts. |

The service URL starts as localhost with an empty token. Remote service and model URLs require HTTPS. Automatic AI and discovery are off by default. The plugin stores configuration, including entered service tokens and API keys, in its Vault configuration. If you sync that folder, the configuration may be synced as well. When using the service, its storage (including subscription and captured material data) is separate from the Vault. Do not include token, API key, or account session files in a bug report.

Some imports use Base64 to represent original file bytes in JSON and recover those bytes when saving the original. Base64 is an encoding; use the destinations in the table to determine where the material goes.

## 中文

观澜本身免费，不包含使用行为统计。部分第三方服务可能要求各自的账号、密钥或订阅。

| 功能 | 数据与去向 |
| --- | --- |
| 本地阅读、Markdown 或 SRT/VTT 导入、进度保存 | 保存到本机选定的阅读库。新装默认使用 Vault 同级文件夹；既有用户可继续使用原库内目录。导入只读取你在文件选择器里选中的文件，可以来自库外。 |
| 订阅、网页、HTML/PDF 提取、公开视频字幕 | 按功能把订阅地址、链接或选中的文件内容连同服务令牌发给你配置的材料服务。后台按配置访问 RSS、微信、YouTube/官方 API、B 站、Bluesky、所选 Mastodon 或 PeerTube 实例、Newsletter 或播客主机，也可访问独立 RSSHub。部署在远程时，运行该服务的人能看到你发送的内容。 |
| AI 导读与兴趣发现 | 把相关正文或摘录、阅读偏好或检索词发送到你配置的模型接口。DeepSeek 原生联网使用其官方模型端点，公开检索或 Tavily 由材料服务调用。X 搜索及相关提取依赖材料服务配置的账号会话或 SocialData。模型、付费订阅源和可选接口可能产生费用。 |
| 知识接续 | 你选定材料后，插件把来源文件、哈希和任务交给 Claudian。写入外部 Wiki 时，Claudian 在当前 Vault 生成三份交付文件。你选择直接写入后，观澜校验内容并写入指定路径。后续联网与费用取决于 Claudian 配置，验证接续接口只检查本地接口。 |
| 查看原文和远程图片 | 点击原文会访问对应网站；笔记含外部图片时，Obsidian 可能向原图网站请求图片。 |

材料服务默认地址是本机，令牌为空；远程服务和模型地址要求 HTTPS。自动 AI 和探索默认关闭。输入的令牌和密钥保存在库内插件配置中，如果同步这个配置目录，密钥也可能随之同步。独立材料服务有自己的数据目录。反馈问题时不要附带令牌、API Key 或账号会话文件。

部分导入流程用 Base64 在 JSON 中表示原件字节，保存原件时再还原。Base64 是编码，材料会发往哪里取决于上表中的功能和配置。
