# dsh-md-links

[![npm](https://img.shields.io/npm/v/dsh-md-links.svg)](https://www.npmjs.com/package/dsh-md-links)
[![test](https://github.com/jiangdacheng/dsh-md-links/actions/workflows/ci.yml/badge.svg)](https://github.com/jiangdacheng/dsh-md-links/actions/workflows/ci.yml)
[![license](https://img.shields.io/npm/l/dsh-md-links.svg)](./LICENSE)

**点得动的相对链接。**

DeepSeekRuntime（DSH）右侧栏的文档预览默认把相对 Markdown 链接渲染成**点不动的纯文本** ——
平台渲染器明确禁用相对链接（`MarkdownText`：*raw HTML, relative links, and unsafe protocols
are disabled*），所以 `[`AGENTS.md`](../AGENTS.md)` 在预览里只是一个灰底代码块。

这个插件补上这一块：**读当前文档的 Markdown 源文，取出链接的真实 `href`，点击时精确打开**。

```markdown
[`design.md`](design.md)   → 打开同目录的那篇
[`AGENTS.md`](../AGENTS.md)                     → 打开**上级目录**的那篇（不猜）
[`设计`](../research/notes.md)                   → 跨目录精确解析
```

---

## 安装

```bash
dsh plugin --profile <你的 profile 名> add dsh-md-links
```

安装后**重启 DeepSeekRuntime**（bundle 层是重启生效）。

卸载：

```bash
dsh plugin --profile <profile 名> remove dsh-md-links
```

---

## 它做什么，不做什么

| 文档里的写法 | 结果 |
|---|---|
| `` [`x.md`](x.md) ``、`` [`x`](../sub/x.md) `` | ✅ 蓝色链接 + 下划线 + 手型光标，点击**精确**打开 |
| `[说明](x.md)`（普通文本链接） | ✅ 同上（label 显示说明文字） |
| `` `AGENTS.md` ``（纯 code、文档里没有对应链接） | ❌ 保持灰底、不可点 —— **故意如此** |
| `https://…` 外链 | 交给平台，插件不干预 |
| 代码块（``` 围栏内） | ❌ 不处理 |
| 图片 `![]()` | ❌ 不处理 |

### 为什么不处理「纯 code 文件名」

同一工作区里可能有多个同名文件（`docs/AGENTS.md`、`AGENTS.md`）。
**没有 href 就没有可靠目标** —— 猜错会打开无关文件，比不可点更糟。
所以插件只在「文档里确实写了链接」时才让它可点。

> 想让某个文件可点？在文档里把它写成链接即可：`` [`AGENTS.md`](../AGENTS.md) ``。

### 多标签 / 跨会话

侧栏可以同时开多份文档。每份读完源文后，链接表是**跨文档合并**的 ——
所以切到哪个标签，里面的链接都照样可点，不依赖「当前 active 的是哪份」。

同名文件在不同文档里指向**不同目标**时，插件不标记（宁可不动，也不点错）。

---

## 实现（为什么这么写）

DSH 有几条硬约束，决定了实现路径：

1. **平台不把 `MarkdownText` 暴露给第三方插件** —— 所以无法「接管渲染、读 `props.content.text`」；
2. **`dsh-resource://` 协议不允许 `fetch`**（`URL scheme "dsh-resource" is not supported`）；
3. **页面运行在 `dsh-app://app/` 下** —— 相对路径不会落到 HTTP 端口，Host 的 `webServer` 路由在这条路径上不可达。

于是唯一可行的是**插件间 RPC**：

```
client（浏览器）
  ├─ ctx.sidebarRight.active()           取当前文档地址（dsh-resource://file/session/<sid>/<path>）
  ├─ remote.workspaceFiles.read(...)      读 Markdown 源文（实测接受工作区相对路径）
  ├─ 解析 [label](href) → Map(label→href)
  ├─ DOM 里只给「label 命中映射」的行内代码加标记
  └─ 点击 → resolveRelative(当前文档目录, href) → ctx.sidebarRight.openResource(目标)
```

不接管渲染 ⇒ 表格、公式（KaTeX）、代码高亮、滚动、tab 记忆全部由平台负责，插件只加一层链接。

**Host 侧为空壳**：不需要任何路由，插件不写文件、不发网络请求，只通过官方 Remote 读 Markdown 文本。

---

## 兼容性与降级

- 测试版本：DSH `0.2.2-rc.5`；
- 若宿主不提供 `remote.workspaceFiles.read`：自动降级为「按文本精确解析」（`docs/x.md`、`../x.md` 两种写法 + 存在性校验），纯文件名一律不处理；
- 所有失败都会在左下角弹一条 5 秒诊断条并在 Console 打 `[dsh-md-links]` 日志，不静默失败。

---

## 开发

```bash
node --check client.js && node --check index.js
node test-pure.cjs          # 纯函数单测：地址解析 / 相对路径 / 链接改写 / 文件名正则
```

包的形态遵循 DSH 插件规范：`dsh.bundle.patch`（组合层）+ `dsh.client`（浏览器端），
`exports` 暴露 `./client` 与 `./cordis.patch.yml`。

## 许可

MIT
