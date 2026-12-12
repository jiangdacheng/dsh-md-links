# Changelog

## 0.1.0 — 2026-12-12

首个版本。

**能力**

- 右侧栏文档预览里的相对 Markdown 链接可点：蓝色链接 + 下划线 + 手型光标，点击在同一侧栏打开目标文件；
- 通过 `remote.workspaceFiles.read` 读取文档源文，拿到链接的**真实 `href`**，因此 `../AGENTS.md`、`../sibling/x.md` 都能精确解析；
- 纯 code 的文件名（文档里没有对应链接）保持不可点 —— 同名文件无法可靠判定，宁可不动。
- 侧栏同时打开多份文档时，每个标签里的链接都可点（映射按会话合并，不再只看 active 的那份）；
  同名 label 指向不同文件时**不标记**，避免点错。

**实现要点（都是实测结论）**

- 平台不把 `MarkdownText` 暴露给第三方插件，因此不接管渲染；表格、KaTeX、代码高亮、tab 记忆全部由平台负责；
- `dsh-resource://` 不允许 `fetch`；页面在 `dsh-app://` 下，相对路径也不会落到 HTTP 端口 —— 所以不用 HTTP 路由；
- `ctx.inject(['remote'], …)` 在本机不回调，改为直接探测 `remote.workspaceFiles`；
- `remote.workspaceFiles.read` 实测接受**工作区相对路径**（官方类型注释写的是绝对路径）。

**降级**

- 拿不到源文时退回「按文本精确解析」：`docs/x.md` 与 `../x.md` 两种写法 + 存在性校验，纯文件名一律不处理；
- 任何失败都会弹出 5 秒屏幕诊断条并打 `[dsh-md-links]` 控制台日志。

**兼容**

- 测试版本：DeepSeekRuntime `0.2.2-rc.5`。
