/**
 * dsh-md-links — 让右侧栏「文档预览」里的相对路径 Markdown 链接可点。
 *
 * 依据（全部来自 npm 上官方包的类型定义）：
 *   1. `MarkdownText`：「raw HTML, relative links, and unsafe protocols are
 *      disabled」——相对链接**不生成 <a>**，拦截点击无从下手。
 *   2. 同一份定义里的 `MarkdownFileMentions.resolve(token)`：
 *      「links inline-code tokens its resolver recognizes as real files」。
 *   3. `documentpreview` 标 Extensible：`ctx.documentPreviews.register({
 *      extensions, priority:'extension' })` + 同 id 的 keyed slot body
 *      `sidebar.right.tab.document`。
 *   4. 导航面是 `ctx.sidebarRight`（`openResource` / `active()`）。
 *
 * cordis 的两条硬规则（上一版就死在这）：
 *   - **未注入的服务属性会抛异常**（`cannot get property "x" without inject`），
 *     所以读服务必须 try/catch 或先 `ctx.inject([...], cb)`；
 *   - `ctx.inject` 是**按服务名分别就绪**的：把一堆服务塞进一次 inject，
 *     任何一个不存在，回调就永不执行。因此这里分层注入：
 *       第一层 sidebarRight（降级路径只需要它）
 *       第二层 documentPreviews + slots（主路径才需要）
 *
 * 路径选择：
 *   主路径：拿得到平台 `MarkdownText` → 接管 md 渲染，fileMentions 让所有相对
 *           链接（含 `[说明](x.md)`）可点；
 *   降级：否则**不接管渲染**（内置渲染照常），只给「文件名 code」加手型光标与点击。
 * 任何失败都会在屏幕左下角弹一条 5 秒诊断条，不静默。
 */

window.__ModuleLoader__.load({
  id: 'dsh-md-links',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });

    const TAG = '[dsh-md-links]';
    const NAME = 'md-links';
    const RENDERER_ID = 'md-linkable';
    const ADDRESS_RE = /^dsh-resource:\/\/file\/session\/([^/]+)\/(.*)$/;
    const MD_NAME_RE = /^[\w.\-/\u4e00-\u9fff]+\.(md|mdx)$/i;
    /** 主路径：接管 md 渲染，从而拿到 md 源文里的**真实 href**（sibling/上级目录都能精确解析）。 */
    const ENABLE_TAKEOVER = true;

    // ── 纯函数 ─────────────────────────────────────────────────────────────
    function parseAddress(address) {
      const m = ADDRESS_RE.exec(String(address || ''));
      if (!m) return null;
      let rel = m[2];
      try { rel = decodeURIComponent(rel); } catch (err) { /* 按字面 */ }
      return { sessionId: m[1], relPath: String(rel).replace(/\\/g, '/') };
    }
    function directoryOf(relPath) {
      const i = relPath.lastIndexOf('/');
      return i < 0 ? '' : relPath.slice(0, i);
    }
    function resolveRelative(base, rel) {
      const parts = (base ? base.split('/') : []).concat(rel.split('/'));
      const out = [];
      for (const part of parts) {
        if (!part || part === '.') continue;
        if (part === '..') { if (out.length) out.pop(); continue; }
        out.push(part);
      }
      return out.join('/');
    }
    function resourceAddress(sessionId, relPath) {
      const encoded = relPath.split('/').map(encodeURIComponent).join('/');
      return 'dsh-resource://file/session/' + sessionId + '/' + encoded;
    }
    /** 两个 target 是否指同一个文件：绝对路径与其尾部的相对路径算同一个。 */
    function sameTarget(a, b) {
      if (a === b) return true;
      const aAbs = looksAbsolute(a);
      const bAbs = looksAbsolute(b);
      if (aAbs === bAbs) return false;
      const abs = (aAbs ? a : b).replace(/\\/g, '/');
      const rel = (aAbs ? b : a).replace(/\\/g, '/');
      return abs === rel || abs.endsWith('/' + rel);
    }

    function isExternalHref(href) {
      const h = String(href || '');
      return /^[a-z][a-z0-9+.-]*:/i.test(h) || h.startsWith('#') || h.startsWith('/');
    }

    function toast(message) {
      try {
        const el = document.createElement('div');
        el.setAttribute('data-dsh-md-links-toast', '1');
        el.textContent = message;
        el.style.cssText = [
          'position:fixed', 'left:16px', 'bottom:16px', 'z-index:2147483647',
          'max-width:70vw', 'padding:8px 12px', 'border-radius:8px',
          'background:#1b1b1f', 'color:#f5f5f5', 'font:12px/1.5 ui-monospace,monospace',
          'box-shadow:0 6px 24px rgba(0,0,0,.45)', 'opacity:.96',
        ].join(';');
        document.body.appendChild(el);
        setTimeout(() => { try { el.remove(); } catch (e) { /* 已移除 */ } }, 5000);
      } catch (err) { /* 诊断失败就算了 */ }
      try { console.info(TAG + ' ' + message); } catch (err) { /* 忽略 */ }
    }

    // ── Markdown 预处理（主路径） ──────────────────────────────────────────
    const LINK_RE = /\[([^\]]*)\]\(([^)\s]+)\)/;

    function rewriteLine(line) {
      let out = '';
      let i = 0;
      const n = line.length;
      while (i < n) {
        if (line[i] === '`') {
          let j = i;
          let ticks = 0;
          while (j < n && line[j] === '`') { j++; ticks++; }
          const closing = line.indexOf('`'.repeat(ticks), j);
          if (closing < 0) { out += line.slice(i); return out; }
          out += line.slice(i, closing + ticks);
          i = closing + ticks;
          continue;
        }
        const rest = line.slice(i);
        const m = LINK_RE.exec(rest);
        if (m) {
          const ticksBefore = (rest.slice(0, m.index).match(/`/g) || []).length;
          if (ticksBefore % 2 === 0) {
            const before = rest.slice(0, m.index);
            const label = m[1];
            const href = m[2];
            const isImage = before.endsWith('!');
            out += before;
            if (isImage || isExternalHref(href)) {
              out += m[0];
            } else {
              const bare = label.replace(/`/g, '').trim();
              const hrefBare = href.replace(/^\.\//, '');
              const token = bare && bare !== href && bare !== hrefBare ? bare + '|' + href : href;
              out += '`' + token + '`';
            }
            i += m.index + m[0].length;
            continue;
          }
        }
        const nextTick = rest.indexOf('`');
        const segment = nextTick < 0 ? rest : rest.slice(0, nextTick);
        out += segment;
        i += segment.length;
      }
      return out;
    }

    function rewriteRelativeLinks(text) {
      const lines = String(text || '').split('\n');
      const out = [];
      let fenceChar = '';
      for (const line of lines) {
        const trimmed = line.replace(/^\s+/, '');
        const fence = /^(```+|~~~+)/.exec(trimmed);
        if (fence) {
          const ch = fence[1][0];
          if (!fenceChar) fenceChar = ch;
          else if (fenceChar === ch) fenceChar = '';
          out.push(line);
          continue;
        }
        out.push(fenceChar ? line : rewriteLine(line));
      }
      return out.join('\n');
    }

    // ── 服务读取（绝不碰未注入属性：先看 cordis 的注入标记） ───────────────
    /**
     * 安全读取服务：cordis 对未注入的服务属性会抛异常，因此
     *   1) 先 try 属性；2) 再 try ctx.get(name)；3) 都不行返回 undefined。
     */
    function serviceOf(ctx, name) {
      if (!ctx) return undefined;
      try {
        const direct = ctx[name];
        if (direct !== undefined && direct !== null) return direct;
      } catch (err) { /* 未注入：继续 */ }
      if (typeof ctx.get === 'function') {
        try {
          const got = ctx.get(name);
          if (got !== undefined && got !== null) return got;
        } catch (err) { /* 未提供：继续 */ }
      }
      return undefined;
    }

    function resolveMarkdownText(ctx) {
      const attempts = [
        () => { const m = require('@deepseek-ai/dsh-client-ui-primitives'); return m && m.MarkdownText; },
        () => { const m = require('dsh-client-ui-primitives'); return m && m.MarkdownText; },
        () => { const s = serviceOf(ctx, 'primitives'); return s && s.MarkdownText; },
      ];
      for (let k = 0; k < attempts.length; k++) {
        try {
          const got = attempts[k]();
          if (typeof got === 'function') return { fn: got, source: '#' + (k + 1) };
        } catch (err) { /* 下一个 */ }
      }
      return { fn: null, source: '' };
    }

    // ── 打开目标 ───────────────────────────────────────────────────────────
    function makeOpener(ctx) {
      return function openTarget(sessionId, target) {
        const nav = serviceOf(ctx, 'sidebarRight');
        if (!nav || typeof nav.openResource !== 'function') {
          toast('打开失败：ctx.sidebarRight 不可用');
          return false;
        }
        try {
          nav.openResource(resourceAddress(sessionId, target));
          return true;
        } catch (err) {
          toast('打开失败：' + (err && err.message) + ' → ' + target);
          return false;
        }
      };
    }

    // ── 主路径 body ────────────────────────────────────────────────────────
    /** 渲染兜底：MarkdownText 抛错时不至于整片空白，至少把改写后的源文摊开。 */
    function makeBoundary(React) {
      return class MdLinksBoundary extends React.Component {
        constructor(props) { super(props); this.state = { err: null }; }
        static getDerivedStateFromError(err) { return { err: err }; }
        componentDidCatch(err) {
          try { console.warn(TAG + ' MarkdownText 渲染出错，已回退源文：' + (err && err.message)); } catch (e) { /* 忽略 */ }
        }
        render() {
          if (this.state.err) {
            return React.createElement('pre', { className: 'md-links-fallback' }, this.props.raw || '');
          }
          return this.props.children;
        }
      };
    }

    /** 精确打开：href 来自 md 源文，直接按相对路径解析，不做任何猜测。 */
    function openResolved(sessionId, baseDir, href) {
      const target = resolveRelative(baseDir, String(href || '').replace(/^\.\//, ''));
      if (!target) { toast('打开失败：href 解析为空 → ' + href); return; }
      if (typeof opener !== 'function') { toast('打开失败：opener 未装配'); return; }
      if (!opener(sessionId, target)) toast('打开失败：' + target);
    }

    function makeBody(React, MarkdownText, openTarget) {
      const Boundary = makeBoundary(React);
      return function MdLinkableBody(props) {
        const address = props && props.resourceAddress;
        const content = props && props.content;
        const text = content && content.kind === 'text' ? content.text : '';
        const parsed = React.useMemo(() => parseAddress(address), [address]);

        const fileMentions = React.useMemo(() => {
          if (!parsed) return undefined;
          const baseDir = directoryOf(parsed.relPath);
          const sessionId = parsed.sessionId;
          return {
            resolve(value) {
              const raw = String(value || '');
              const sep = raw.indexOf('|');
              // 不带 `|` 的是**纯 code mention**（文档里只是提到文件名，没有链接）：
              // 不猜目录、不做成可点 —— 不同文件夹可能有同名文件，猜错比没有更糟。
              if (sep < 0) return undefined;
              const label = raw.slice(0, sep);
              const href = raw.slice(sep + 1);
              if (!href || isExternalHref(href)) return undefined;
              // href 是 md 源文里的**原始写法**（`../AGENTS.md` 等），精确解析。
              const target = resolveRelative(baseDir, href.replace(/^\.\//, ''));
              return {
                label: label || target,
                title: target,
                open() { openResolved(sessionId, baseDir, href); },
              };
            },
          };
        }, [address]);

        const rewritten = React.useMemo(() => rewriteRelativeLinks(text), [text]);
        return React.createElement('div', { className: 'md-links-body' },
          React.createElement(Boundary, { raw: rewritten },
            React.createElement(MarkdownText, { text: rewritten, fileMentions: fileMentions })));
      };
    }

    /**
     * 目标候选（工作区相对路径），按可能性排序：
     *   1. 用 md 源文里的**原始 href** 精确解析（`../AGENTS.md`、`../sibling/x.md` 都对）；
     *   2. 把 href 直接当工作区相对路径（文档里有时就这么写）；
     *   3. 从当前目录逐级向上拼同名文件（纯 code mention 没有 href，靠这个兜底）；
     * 调用方会用 `remote.workspaceFiles.list` 逐个验证存在性。
     */
    function candidatePaths(baseDir, href) {
      const rel = String(href || '').replace(/^\.\//, '');
      const out = [resolveRelative(baseDir, rel)];
      if (rel.indexOf('/') >= 0) out.push(rel);
      let d = baseDir;
      for (let i = 0; i < 5 && d; i++) { out.push(d + '/' + rel); d = directoryOf(d); }
      out.push(rel);
      const seen = new Set();
      return out.filter((c) => c && !seen.has(c) && (seen.add(c), true));
    }

    /** 文件存在性校验器；由第二层注入的 `remote` 装配，未装好时为 null（退化为取首个候选）。 */
    let fileProbe = null;
    /** 由第二层注入的 `remote` 装配的源文读取器。 */
    let sourceReader = null;
    /** 由装配阶段注入的打开函数（模块级，供 openResolved 使用）。 */
    let opener = null;
    function getFileProbe() { return fileProbe; }

    function looksAbsolute(p) {
      const s = String(p || '');
      return /^[a-zA-Z]:[\\/]/.test(s) || s.startsWith('/');
    }

    /**
     * 当前文档的**绝对路径**，三个来源依次尝试：
     *   1. `active()` 地址里携带的 path（官方注释：地址携带的就是绝对路径）；
     *   2. TabRecord 的 params / resource 字段；
     *   3. DOM 里带全路径的 title 属性。
     */
    function guessAbsoluteDocPath(rec, parsed) {
      const fromParsed = parsed && parsed.relPath;
      if (looksAbsolute(fromParsed)) return fromParsed;
      // 只信「文件名与当前文档一致」的绝对路径。不再全页扫描 [title]：0.3.0 里
      // 页面其它元素也带绝对路径 title，会把别的文档（如 README.md）误认成当前
      // 文档，读错源文后污染跨文档合并表。
      const wantName = String(fromParsed || '').split('/').pop().toLowerCase();
      try {
        const bag = [rec && rec.params, rec && rec.resource && rec.resource.params, rec];
        for (const b of bag) {
          if (!b || typeof b !== 'object') continue;
          for (const k of ['absolutePath', 'path', 'file', 'absPath', 'resourcePath']) {
            const v = b[k];
            if (typeof v !== 'string' || !looksAbsolute(v) || !/\.(md|mdx)$/i.test(v)) continue;
            const name = String(v).split(/[\\/]/).pop().toLowerCase();
            if (wantName && name !== wantName) continue;
            return v;
          }
        }
      } catch (err) { /* 忽略 */ }
      return null;
    }

    /** 源文读取器：typert remote 分页读完整文本（`read` 用绝对路径）。 */
    function makeSourceReader(remote) {
      const wf = remote && remote.workspaceFiles;
      if (!wf || typeof wf.read !== 'function') return null;
      return async function readSource(sessionId, absolutePath) {
        let offset = 1;
        const parts = [];
        for (let page = 0; page < 200; page++) {
          const res = await wf.read(sessionId, absolutePath, { offset: offset, limit: 200 });
          const val = res && res.value ? res.value : res;
          if (!val || typeof val.text !== 'string') {
            console.warn(TAG + ' read 返回异常：' + JSON.stringify(val && Object.keys(val)));
            break;
          }
          parts.push(val.text);
          const textLines = val.text ? val.text.split('\n').length : 0;
          try {
            console.debug(TAG + ' 分页 offset=' + offset + ' lines=' + val.lines
              + ' eof=' + val.eof + ' 本页行数=' + textLines);
          } catch (e) { /* 忽略 */ }
          if (val.eof) break;
          const lines = typeof val.lines === 'number' && val.lines > 0 ? val.lines : textLines;
          if (!lines) break;
          offset += lines;
        }
        return parts.join('\n');
      };
    }

    /** 用 `remote.workspaceFiles.list` 校验一个工作区相对路径是否存在（有则返回 true）。 */
    function makeFileProbe(remote) {
      const wf = remote && remote.workspaceFiles;
      if (!wf || typeof wf.list !== 'function') return null;
      return async function probe(sessionId, relPath) {
        const dir = directoryOf(relPath);
        const name = relPath.slice(dir ? dir.length + 1 : 0);
        try {
          const res = await wf.list(sessionId, dir);
          const listing = res && res.value ? res.value : res;   // 兼容 { ok, value } 包装
          const entries = listing && listing.entries;
          if (!Array.isArray(entries)) return false;
          return entries.some((e) => e && e.name === name);
        } catch (err) {
          return false;
        }
      };
    }

    // ── 降级：文件名 code 可点 + 手型光标 ─────────────────────────────────
    function mountFallback(ctx) {
      opener = makeOpener(ctx);
      const disposers = [];

      /** 资源地址 → Map(label → 工作区相对路径)，各自来自该文档的 md 源文。 */
      const linkMaps = new Map();
      const loading = new Map();
      /**
       * 跨文档合并表：label → { sessionId, target }。
       * 侧边栏可以同时开多个文档标签，只在「当前 active 文档」里查映射会导致
       * 切过去的那份才可点、其余全失效 —— 所以这里按会话合并所有已读到的映射。
       */
      const merged = new Map();
      /** 同名 label 指向不同文件（或不同会话）时不合并：宁可不标记，也不猜错。 */
      const conflicted = new Set();

      function mergeInto(address) {
        const map = linkMaps.get(address);
        const parsed = parseAddress(address);
        if (!map || !parsed) return;
        const sessionId = parsed.sessionId || '';
        for (const [label, target] of map) {
          const prev = merged.get(label);
          if (!prev) { merged.set(label, { sessionId: sessionId, target: target }); continue; }
          // 只有「解析后的目标路径不同」才是真歧义。同一份文件在不同分叉会话里
          // 都被读过不算冲突 —— 否则被多份文档共同引用的文件名，会因为一次
          // 跨会话阅读就永久失去链接。
          if (prev.target !== target && !sameTarget(prev.target, target)) conflicted.add(label);
        }
      }

      function currentDoc() {
        const nav = serviceOf(ctx, 'sidebarRight');
        if (!nav || typeof nav.active !== 'function') return null;
        let rec = null;
        try { rec = nav.active(); } catch (err) { return null; }
        if (!rec) return null;
        const address = rec.address || rec.resourceAddress || rec.contentId || rec.id;
        const parsed = parseAddress(address);
        if (!parsed) return null;
        return { address: address, parsed: parsed, rec: rec };
      }

      async function linkMapFor(address, rec) {
        if (linkMaps.has(address)) return linkMaps.get(address);
        if (loading.has(address)) return loading.get(address);
        const job = (async () => {
          const map = new Map();
          try {
            // 优先级：插件间 RPC 读源文（绝对路径来自 address/params/DOM）→ host 只读路由
            const parsedAddr = parseAddress(address) || {};
            const sessionId = parsedAddr.sessionId || '';
            const relPath = parsedAddr.relPath || '';
            const baseDir = directoryOf(relPath);
            const absPath = guessAbsoluteDocPath(rec, parsedAddr);
            try {
              console.info(TAG + ' 文档 relPath=' + relPath
                + ' | 绝对路径=' + (absPath || '(未找到)')
                + ' | recKeys=' + (rec && Object.keys(rec).join(',')));
              const boot = window.__DSH_BOOT__;
              if (boot) console.info(TAG + ' bootKeys=' + Object.keys(boot).join(','));
            } catch (e) { /* 忽略 */ }

            let text = '';
            if (typeof sourceReader === 'function') {
              // read 官方要求绝对路径，但 provider 也可能按会话根解析相对路径 —— 两种都试
              // 相对路径优先（provider 按会话根解析）；绝对路径只作后备 ——
              // 0.3.0 里同一文档的地址时而是绝对路径、时而是相对路径，先后都会遇到。
              const tries = [];
              if (relPath) tries.push(relPath);
              if (absPath && absPath !== relPath) tries.push(absPath);
              for (const candidate of tries) {
                try {
                  const got = await sourceReader(sessionId, candidate);
                  if (got) {
                    if (candidate !== absPath) {
                      console.info(TAG + ' remote.read 接受相对路径：' + candidate);
                    }
                    text = got;
                    break;
                  }
                } catch (err) {
                  console.warn(TAG + ' remote.read 失败（' + candidate + '）：'
                    + (err && err.message ? err.message : String(err)));
                }
              }
            }
            // 无源文读取器（不支持的宿主版本）时不做兜底请求：直接走下方「按文本精确解析」。
            const re = /\[([^\]]*)\]\(([^)\s]+)\)/g;
            let m;
            while ((m = re.exec(text)) !== null) {
              const label = m[1].replace(/`/g, '').trim();
              const href = m[2];
              if (!label || !href || isExternalHref(href)) continue;
              // 存「相对该文档解析后的工作区路径」，这样不同文档的映射才能合并成一张表
              const target = resolveRelative(baseDir, href.replace(/^\.\//, ''));
              if (!target) continue;
              if (!map.has(label)) map.set(label, target);
            }
            try { console.info(TAG + ' 从 md 源文读到 ' + map.size + ' 条相对链接'); } catch (e) { /* 忽略 */ }
          } catch (err) {
            try { console.warn(TAG + ' 读取文档源文失败（fetch）：' + (err && err.message)); } catch (e) { /* 忽略 */ }
          }
          linkMaps.set(address, map);
          mergeInto(address);
          loading.delete(address);
          return map;
        })();
        loading.set(address, job);
        return job;
      }

      function markOne(el) {
        const t = String(el.textContent || '').trim();
        if (!t || /\n/.test(t)) return;
        if (conflicted.has(t)) return;
        const hit = merged.get(t);
        if (!hit) return;
        if (!el.hasAttribute('data-dsh-md-links')) {
          el.setAttribute('data-dsh-md-links', '1');
          el.title = '点击打开 ' + hit.target;
        }
      }

      const onClick = (e) => {
        const el = e && e.target && e.target.closest ? e.target.closest('code') : null;
        if (!el) return;
        if (el.closest('pre')) return;
        const raw = String(el.textContent || '').trim();
        if (!raw || /\n/.test(raw)) return;
        // 1) 合并表命中：直接打开，与本页哪个标签是 active 无关
        if (!conflicted.has(raw)) {
          const hit = merged.get(raw);
          if (hit) {
            e.preventDefault();
            e.stopPropagation();
            // 会话可能换过（同一目标在不同分叉会话里都读过）：优先用当前文档所在会话
            let sessionId = hit.sessionId;
            try {
              const cur = currentDoc();
              if (cur && cur.parsed && cur.parsed.sessionId) sessionId = cur.parsed.sessionId;
            } catch (err) { /* 拿不到就用记录里的 */ }
            if (!opener(sessionId, hit.target)) toast('打开失败：' + hit.target);
            return;
          }
        }
        // 2) 有映射但不含该 token：它是纯 code mention —— 不做成可点
        if (merged.size > 0) return;
        // 3) 一条映射都没有（源文读不到）：退化为按文本精确解析
        const cur = currentDoc();
        if (!cur) return;
        // 源文读不到：退化为「带目录的文本，按工作区相对/文件相对两种习惯试」
        if (raw.indexOf('/') < 0 || !MD_NAME_RE.test(raw)) return;
        const baseDir = directoryOf(cur.parsed.relPath);
        const rel = raw.replace(/^\.\//, '');
        const candidates = [rel, resolveRelative(baseDir, rel)];
        const unique = candidates.filter((c, i) => c && candidates.indexOf(c) === i);
        const probe = getFileProbe();
        e.preventDefault();
        e.stopPropagation();
        (async () => {
          let chosen = null;
          for (const cand of unique) {
            if (probe) {
              try { if (await probe(cur.parsed.sessionId, cand)) { chosen = cand; break; } } catch (err) { /* 下一个 */ }
            } else if (!chosen) chosen = cand;
          }
          if (!chosen) { toast('未找到目标文件：' + rel + '（已试 ' + unique.join(' / ') + '）'); return; }
          if (!opener(cur.parsed.sessionId, chosen)) toast('打开失败：' + chosen);
        })();
      };
      document.addEventListener('click', onClick, true);
      disposers.push(() => document.removeEventListener('click', onClick, true));

      const linkStyle = document.createElement('style');
      linkStyle.setAttribute('data-dsh-md-links-style', '1');
      linkStyle.textContent = [
        'code[data-dsh-md-links] { cursor: pointer; color: #1a73e8 !important;',
        '  background: transparent !important;',
        '  text-decoration: underline !important; text-underline-offset: 2px; }',
        'code[data-dsh-md-links]:hover { color: #0b57d0 !important; }',
        '@media (prefers-color-scheme: dark) {',
        '  code[data-dsh-md-links] { color: #7ab0ff !important; }',
        '  code[data-dsh-md-links]:hover { color: #a8c7fa !important; }',
        '}',
      ].join('\n');
      document.head.appendChild(linkStyle);
      disposers.push(() => { try { linkStyle.remove(); } catch (e) { /* 忽略 */ } });

      let lastAddress = '';
      let scheduled = false;
      const markAll = () => {
        if (merged.size === 0) return;
        try {
          // 遍历整页：同时开着的每个文档标签都会被标到
          for (const el of document.querySelectorAll('code')) {
            if (el.closest('pre')) continue;
            markOne(el);
          }
        } catch (err) { /* 忽略 */ }
      };
      const runTick = () => {
        const cur = currentDoc();
        if (!cur) return;
        if (cur.address !== lastAddress) {
          lastAddress = cur.address;
          linkMapFor(cur.address, cur.rec).then(() => markAll());
          return;
        }
        markAll();
      };
      const tick = () => {
        if (scheduled) return;
        scheduled = true;
        setTimeout(() => { scheduled = false; try { runTick(); } catch (e) { /* 忽略 */ } }, 150);
      };
      runTick();
      try {
        const mo = new MutationObserver(tick);
        mo.observe(document.body, { childList: true, subtree: true });
        disposers.push(() => { try { mo.disconnect(); } catch (e) { /* 忽略 */ } });
      } catch (err) { /* 忽略 */ }

      return () => { while (disposers.length) { try { disposers.pop()(); } catch (e) { /* 忽略 */ } } };
    }

    function mountMain(ctx) {
      const React = require('react');
      const slots = serviceOf(ctx, 'slots');
      const previews = serviceOf(ctx, 'documentPreviews');
      if (!slots || !previews || typeof previews.register !== 'function'
          || typeof slots.register !== 'function') {
        console.warn(TAG + ' 主路径不可用（服务缺失）：slots=' + !!slots
          + ' documentPreviews=' + !!previews
          + ' previews.register=' + (previews && typeof previews.register));
        return false;   // 交给降级路径
      }
      const { fn: MarkdownText, source } = resolveMarkdownText(ctx);
      if (typeof MarkdownText !== 'function') {
        console.warn(TAG + ' 主路径不可用：MarkdownText 拿不到（require 三种方式都失败）');
        return false;
      }
      console.info(TAG + ' MarkdownText 来源 ' + source);

      const openTarget = makeOpener(ctx);
      const body = makeBody(React, MarkdownText, openTarget);
      const disposers = [];
      disposers.push(previews.register({
        id: RENDERER_ID,
        extensions: ['md', 'mdx'],
        priority: 'extension',
        title: () => 'Markdown',
        loading: 'text-pages',
        wrap: true,
      }));
      const registerBody = () => slots.register(
        { name: 'sidebar.right.tab.document', key: RENDERER_ID },
        body,
      );
      disposers.push(typeof slots.inject === 'function'
        ? slots.inject('sidebar.right.tab.document', registerBody)
        : registerBody());

      const css = document.createElement('style');
      css.setAttribute('data-dsh-md-links', '1');
      // 文件提及（mention）由平台渲染，外观是默认的代码样式；这里把它还原成链接样子。
      // 只命中 title 以 .md/.mdx 结尾的元素（我们的 resolve 把 title 设成目标路径），
      // 所以普通行内代码、代码块、纯 code mention 都不会被染色。
      css.textContent = [
        '.md-links-body { padding: 0 2px 24px; overflow-wrap: anywhere; }',
        '.md-links-body [title$=".md"], .md-links-body [title$=".mdx"] {',
        '  color: #1a73e8; cursor: pointer; text-decoration: underline;',
        '  text-underline-offset: 2px; }',
        '.md-links-body [title$=".md"] code, .md-links-body [title$=".mdx"] code {',
        '  background: transparent; color: inherit; text-decoration: inherit; }',
        '.md-links-body [title$=".md"]:hover, .md-links-body [title$=".mdx"]:hover {',
        '  color: #0b57d0; }',
        '@media (prefers-color-scheme: dark) {',
        '  .md-links-body [title$=".md"], .md-links-body [title$=".mdx"] { color: #7ab0ff; }',
        '  .md-links-body [title$=".md"]:hover, .md-links-body [title$=".mdx"]:hover { color: #a8c7fa; }',
        '}',
        '/* 由脚本标记的可点 mention（不依赖平台是否暴露 title 属性） */',
        '.md-links-body [data-dsh-md-links] { color: #1a73e8 !important; cursor: pointer;',
        '  text-decoration: underline !important; text-underline-offset: 2px; }',
        '.md-links-body [data-dsh-md-links] code { background: transparent !important;',
        '  color: inherit !important; text-decoration: inherit; }',
        '.md-links-body [data-dsh-md-links]:hover { color: #0b57d0 !important; }',
        '@media (prefers-color-scheme: dark) {',
        '  .md-links-body [data-dsh-md-links] { color: #7ab0ff !important; }',
        '  .md-links-body [data-dsh-md-links]:hover { color: #a8c7fa !important; }',
        '}',
      ].join('\n');
      document.head.appendChild(css);
      disposers.push(() => { try { css.remove(); } catch (e) { /* 忽略 */ } });

      // 给平台渲染出的 mention 元素打标记：mention 是「可交互控件里包着一段 code」，
      // 与纯 code mention（订在文中的普通行内代码）靠父元素区分。
      const markMentions = () => {
        try {
          for (const code of document.querySelectorAll('.md-links-body code')) {
            const p = code.parentElement;
            if (!p || p === code) continue;
            const tag = p.tagName;
            const interactive = tag === 'BUTTON' || tag === 'A' || p.getAttribute('role') === 'button';
            if (interactive && !p.hasAttribute('data-dsh-md-links')) {
              p.setAttribute('data-dsh-md-links', '1');
            }
          }
        } catch (err) { /* 忽略 */ }
      };
      markMentions();
      try {
        const mo = new MutationObserver(() => { markMentions(); });
        mo.observe(document.body, { childList: true, subtree: true });
        disposers.push(() => { try { mo.disconnect(); } catch (e) { /* 忽略 */ } });
      } catch (err) { /* 无 MutationObserver 就只标一次 */ }

      if (typeof ctx.effect === 'function') {
        ctx.effect(() => () => {
          while (disposers.length) { try { disposers.pop()(); } catch (e) { /* 忽略 */ } }
        }, 'dsh-md-links: markdown takeover');
      }
      console.info(TAG + ' 主路径生效：已接管 Markdown 渲染（id=' + RENDERER_ID + '）');
      return true;
    }

    // ── 入口：分层注入 ─────────────────────────────────────────────────────
    const inject = [];

    function apply(ctx) {
      /** 第二层：主路径需要 documentPreviews + slots。 */
      const tryMain = (c) => {
        if (!ENABLE_TAKEOVER) return false;
        let mounted = false;
        try {
          mounted = mountMain(c);
        } catch (err) {
          toast('主路径装配失败：' + (err && err.message));
        }
        if (!mounted) {
          console.info(TAG + ' 降级路径：不接管渲染，只给文件名 code 加点击');
        }
        return mounted;
      };

      /** 第一层：降级路径只需要 sidebarRight。 */
      const boot = (c) => {
        let disposeFallback = null;
        try { disposeFallback = mountFallback(c); } catch (err) { toast('降级路径装配失败：' + (err && err.message)); }
        const dropFallback = () => {
          if (disposeFallback) { try { disposeFallback(); } catch (e) { /* 忽略 */ } disposeFallback = null; }
        };
        const settleMain = (c2) => {
          let mounted = false;
          try { mounted = tryMain(c2); } catch (err) { toast('主路径装配失败：' + (err && err.message)); }
          if (mounted) {
            // 主路径已接管渲染：撤掉 DOM 点击监听，避免同一次点击打开两次
            dropFallback();
            console.info(TAG + ' 已用 md 源文里的真实 href 解析链接（无需候选猜测）');
          }
          return mounted;
        };
        // 直接探测 remote（不依赖 inject 回调 —— 本机上 `ctx.inject(['remote'])` 从未触发）
        try {
          const ns = serviceOf(c, 'remote.workspaceFiles')
            || ((serviceOf(c, 'remote') || {}).workspaceFiles)
            || ((serviceOf(c, 'typert') || {}).workspaceFiles);
          if (ns && typeof ns.read === 'function') {
            const rd = makeSourceReader({ workspaceFiles: ns });
            if (rd) { sourceReader = rd; console.info(TAG + ' 源文读取器已装配（探测 remote.workspaceFiles）'); }
            const pb = makeFileProbe({ workspaceFiles: ns });
            if (pb) fileProbe = pb;
          } else {
            console.warn(TAG + ' remote 探测失败：remote=' + !!serviceOf(c, 'remote')
              + ' dotted=' + !!serviceOf(c, 'remote.workspaceFiles')
              + ' typert=' + !!serviceOf(c, 'typert')
              + (ns ? ' nsKeys=' + Object.keys(ns).join(',') : ' ns=(无)'));
          }
        } catch (err) { /* 探测失败不阻塞 */ }

        if (typeof c.inject === 'function') {
          // 第二层 A：文件存在性校验器（纯 code mention 靠它兜底）
          c.inject(['remote'], (c2) => {
            try {
              const remote = serviceOf(c2, 'remote');
              const probe = makeFileProbe(remote);
              if (probe) {
                fileProbe = probe;
                console.info(TAG + ' 文件存在性校验已启用（remote.workspaceFiles.list）');
              }
              const reader = makeSourceReader(remote);
              if (reader) {
                sourceReader = reader;
                console.info(TAG + ' 源文读取器已启用（remote.workspaceFiles.read）');
              } else {
                console.warn(TAG + ' remote.workspaceFiles.read 不可用（remote keys='
                  + (remote && Object.keys(remote).join(',')) + '）');
              }
            } catch (err) { /* 校验器不可用就退化 */ }
          });
          // 第二层 B：主路径（接管渲染，拿到真实 href）
          c.inject(['documentPreviews', 'slots'], (c2) => { settleMain(c2); });
        } else {
          settleMain(c);
        }
      };

      if (typeof ctx.inject === 'function') {
        ctx.inject(['sidebarRight'], boot);
      } else {
        boot(ctx);
      }
    }

    exports.name = NAME;
    exports.inject = inject;
    exports.apply = apply;
    exports.__pure = { parseAddress, resolveRelative, rewriteRelativeLinks, isExternalHref, candidatePaths, MD_NAME_RE, sameTarget };
    return module.exports;
  },
});
