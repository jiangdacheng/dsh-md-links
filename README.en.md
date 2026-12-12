# dsh-md-links

[![npm](https://img.shields.io/npm/v/dsh-md-links.svg)](https://www.npmjs.com/package/dsh-md-links)
[![test](https://github.com/jiangdacheng/dsh-md-links/actions/workflows/ci.yml/badge.svg)](https://github.com/jiangdacheng/dsh-md-links/actions/workflows/ci.yml)
[![license](https://img.shields.io/npm/l/dsh-md-links.svg)](./LICENSE)

**Clickable relative links** in the DeepSeekRuntime (DSH) right-sidebar document preview.

The built-in preview renders relative Markdown links as **plain, unclickable text** — the
platform renderer explicitly disables them (`MarkdownText`: *raw HTML, relative links, and
unsafe protocols are disabled*). So `` [`AGENTS.md`](../AGENTS.md) `` shows up as an inert
code span.

This plugin fixes that: it **reads the document's Markdown source**, takes the link's real
`href`, and opens exactly that file on click.

```markdown
[`design.md`](design.md)   → same directory
[`AGENTS.md`](../AGENTS.md)                     → parent directory (exact, never guessed)
[`notes`](../research/notes.md)                  → cross-directory
```

## Install

```bash
dsh plugin --profile <your-profile> add dsh-md-links
```

Restart DSH afterwards (bundle layers apply on restart). Remove with `remove dsh-md-links`.

## Scope

| In the document | Behaviour |
|---|---|
| `` [`x.md`](x.md) `` / `` [`x`](../sub/x.md) `` | ✅ blue link, underlined, opens exactly |
| `[label](x.md)` | ✅ same |
| `` `AGENTS.md` `` — bare code, no link in the source | ❌ stays inert (by design) |
| `https://…` | left to the platform |
| fenced code blocks / images | not touched |

**Bare filenames are deliberately not clickable.** A workspace can contain several files
with the same name; without an `href` there is no reliable target, and opening the wrong
document is worse than opening nothing. Write it as a link (`` [`AGENTS.md`](../AGENTS.md) ``)
to make it clickable.

### Multiple tabs

The sidebar can hold several documents at once. After each one's source is read,
the link table is **merged across documents**, so links stay clickable regardless
of which tab is active. A name that points to different targets in different
documents is left unmarked (never guessed).

## How it works

Three platform constraints decide the design:

1. `MarkdownText` is not exposed to third-party plugins, so taking over the renderer to read
   `props.content.text` is impossible;
2. `dsh-resource://` cannot be `fetch`ed (`URL scheme "dsh-resource" is not supported`);
3. the page runs under `dsh-app://app/`, so relative URLs never reach the HTTP port and host
   `webServer` routes are unreachable there.

The only workable path is the **plugin-to-plugin RPC**:

```
client (browser)
  ├─ ctx.sidebarRight.active()           current document address
  ├─ remote.workspaceFiles.read(...)     Markdown source (accepts workspace-relative paths)
  ├─ parse [label](href) → Map(label→href)
  ├─ mark only those inline code spans whose label is in the map
  └─ click → resolveRelative(dir, href) → ctx.sidebarRight.openResource(target)
```

Rendering is left entirely to the platform (tables, KaTeX, highlighting, scroll, tab
memory); the plugin adds only the link layer. The host half is an empty shell: no routes,
no file writes, no network calls.

## Compatibility

- Tested with DSH `0.2.2-rc.5`;
- without `remote.workspaceFiles.read` it degrades to text-based exact resolution
  (`docs/x.md` and `../x.md` forms plus an existence check) and never guesses bare names;
- failures surface as a 5-second on-screen diagnostic plus `[dsh-md-links]` console lines.

## License

MIT
