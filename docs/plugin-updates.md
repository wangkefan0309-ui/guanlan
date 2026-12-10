# 安装与更新潮池（Tidepool）

## 社区市场安装与更新（推荐）

在 Obsidian 桌面版（1.13 或更新）的 **设置 → 第三方插件 → 浏览** 中搜索 **Tidepool**（原 **Guanlan Reader**，插件 ID 保持 `source-workbench`，作者 `Fan`），安装、启用与检查更新均在此完成。 [Obsidian 社区条目](https://community.obsidian.md/plugins/source-workbench)

### 从 0.24.0（Guanlan Reader）原地升级至 1.0.0
- 插件 ID 保持 `source-workbench`，在社区市场直接更新即可**零迁移原地升级**。
- 原有的 `data.json` 配置、外置语料库（`DiskArchive`）或既有阅读目录、已收录材料、批注、阅读进度与回收站状态全部保留。
- v1.0.0 默认以**纯插件零后台模式**运行；如果你此前依赖自建伴侣服务（例如常驻采集、B 站 RSSHub 或免费 X），可在「**设置 → Tidepool → 高级**」中保持开启并继续连接。

## 手动安装（GitHub Releases）

1. 从 [GitHub Releases](https://github.com/wangkefan0309-ui/guanlan/releases/latest) 下载同一版本的 `main.js`、`manifest.json` 和 `styles.css`。
2. 放入当前 Vault 的 `<vault.configDir>/plugins/source-workbench/` 目录（通常为 `.obsidian/plugins/source-workbench/`）。
3. 替换已有安装前，建议先保存未保存草稿、关闭插件并备份旧程序与 `data.json`；替换完成后重新启用插件。

## 可选伴侣服务的更新

自建伴侣采集服务（`src/server`）在 v1.0.0 中是**完全可选**的独立进程。通过 Obsidian 社区市场更新插件不会自动升级伴侣服务；如你启用了伴侣服务，请按 [运维说明](operator-runbook.md) 单独更新并备份账本。

## 维护者构建与发版流程

在干净检出目录中执行：

```sh
npm ci
npm run lint
npm run verify
npm run package:community
```

- `npm run lint`：执行 Obsidian Scorecard 规范门禁（`eslint-plugin-obsidianmd --max-warnings 0`）。
- `npm run verify`：执行 TypeScript 类型检查、Vitest 全量测试、插件与可选伴侣服务构建。
- `npm run package:community`：生成社区发布附件至 `release/community/<版本>/`（含 `main.js`、`manifest.json`、`styles.css`）及同级 SHA-256 校验清单。
- 推送与 `manifest.json` 完全一致的三段版本标签（例如 `1.0.0`）后，GitHub Actions（`.github/workflows/community-release.yml`）会自动运行 `lint` + `verify` + 打包并生成构建来源证明（Attestation），从对应 Actions 下载已证明文件上传至 GitHub Release 即可。需要本地手动安装 ZIP 时可运行 `npm run package`。
