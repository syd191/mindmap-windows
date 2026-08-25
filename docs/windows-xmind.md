# Windows 与 XMind 兼容说明

## Windows 版本

- 支持 Windows 10/11 64 位。
- `npm run tauri:build:windows` 同时生成 NSIS 安装程序（`.exe`）和 Windows Installer（`.msi`）。
- 应用数据使用 Windows 标准目录 `%APPDATA%\MindMap`。
- 附件通过系统默认程序打开，并可在文件管理器中定位。
- 图片附件支持缩略图；PDF、Office 等非图片附件显示清晰的类型图标。

原项目的原生 `.mmap` 是一个包含 `meta.json`、`content.json` 和附件的目录包，不是单一文件。Windows 版“打开”会让用户选择这个 `.mmap` 目录。需要给其他软件或同事发送一个普通文件时，建议使用“导出 XMind”。

## XMind 导入

支持两类常见工作簿：

- 现代 XMind：ZIP 中含 `content.json`。
- XMind 8：ZIP 中含 `content.xml`。

当前导入：主题层级、主题文字、折叠状态、优先级标记、常见字体/颜色/边框样式和内嵌图片。一个 `.mmap` 只承载一个画布，所以多画布工作簿会提示并导入第一个画布。

## XMind 导出

导出的 `.xmind` 同时包含现代 `content.json` 和兼容用的 `content.xml`，以及 `manifest.json`、`metadata.json` 与内嵌图片资源。导出内容包括主题层级、主题文字、折叠状态、P0–P3 优先级、常见样式和可嵌入图片。

## 暂不转换的内容

- XMind 的关系线、边界、摘要、备注、标签、贴纸、公式和任务详情。
- 第二个及之后的画布。
- 本应用的提醒和普通附件（内嵌节点图片除外）。
- 无法映射为 P0–P3 的自定义标记在导入后可能只保留为内部图标标识，导出时不会写回。

建议重要文件首次交换后，在双方软件里人工检查布局和上述高级元素。XMind 是第三方文件格式；本项目不包含 XMind 商业软件代码，也不代表 XMind 官方认证。
