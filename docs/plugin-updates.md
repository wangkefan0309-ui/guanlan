# 安装与更新观澜

在 Obsidian 第三方插件页面搜索 **Guanlan Reader**。安装、启用及检查更新都在这里。 [社区条目](https://community.obsidian.md/plugins/source-workbench)

从 GitHub 手动安装时，在当前 Vault 的插件配置目录下创建或复用 `source-workbench`，复制同一 Release 的 `main.js`、`manifest.json` 和 `styles.css`。替换已有安装前先保存草稿并禁用插件，再备份旧程序、`data.json`、活动语料和 Wiki。更新完成后重新启用。回退时配套恢复旧程序与同批数据备份。如果旧版签名更新中断，先在旧版完成恢复再更换程序。

材料服务是可选的独立进程。更换插件不会升级服务和服务账本；服务的升级与备份见[运维说明](operator-runbook.md)。社区版通过 Obsidian 分发，没有旧手装版本中的内置更新器。

维护者可在干净检出运行 `npm ci`、`npm run verify` 和 `npm run package:community`。后者把三项附件放到 `release/community/<版本>/`，SHA-256 清单在同级目录。

推送与 `manifest.json` 完全一致的三段版本标签后，GitHub Actions 会运行验证并为安装文件生成构建来源证明。从对应的 Actions 运行下载三个已证明的文件，再分别上传为该标签的 Release 附件。需要本地手动安装 ZIP 时可运行 `npm run package`。首次上架及后续审核结果可在 [Obsidian Community Directory](https://community.obsidian.md) 查看。
