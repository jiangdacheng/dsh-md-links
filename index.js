/**
 * dsh-md-links — Host 入口（空壳）。
 *
 * 插件的全部行为都在浏览器端（`client.js`）。这里只作为 Bundle 的可导入载体存
 * 在，让 Loader 能解析到本包、并在「设置 → 插件」列表里显示；`apply` 不做任何事。
 *
 * 为什么浏览器端不自己读文件：平台把 `MarkdownText` 与 `documentPreviews` 之外的
 * 内部能力留给了自家插件，`dsh-resource://` 又不允许 `fetch`。所以 client 走
 * **插件间 RPC**（`remote.workspaceFiles.read`，实测接受工作区相对路径）取回 md
 * 源文 —— 这也是本插件唯一的读取入口，Host 侧无需任何路由。
 *
 * @module dsh-md-links
 */

export const name = 'md-links'

/** Host 端无操作。 */
export function apply() {}
