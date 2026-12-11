const fs = require('fs');
const path = require('path');
const vm = require('vm');

global.window = { __ModuleLoader__: { load: (def) => { global.__def = def } } };
global.document = {
  head: { appendChild() {} },
  createElement: () => ({ setAttribute() {}, set textContent(v) {}, remove() {} }),
  addEventListener() {}, removeEventListener() {},
};

vm.runInThisContext(fs.readFileSync(path.join(__dirname, 'client.js'), 'utf8'), { filename: 'client.js' });
const def = global.__def;
const mod = def.factory(() => ({ MarkdownText: null }));
const P = mod.__pure;

let fails = 0;
function check(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + '  ->  ' + JSON.stringify(got));
  if (!ok) { fails++; console.log('          want ' + JSON.stringify(want)); }
}

console.log('registered id:', def.id);
check('parseAddress', P.parseAddress('dsh-resource://file/session/session-abc/docs/fp.md'),
  { sessionId: 'session-abc', relPath: 'docs/fp.md' });
check('parseAddress 非法', P.parseAddress('https://x/y.md'), null);
check('resolve 同级', P.resolveRelative('docs', 'limit-order-mpc.md'), 'docs/limit-order-mpc.md');
check('resolve 上级', P.resolveRelative('docs', '../README.md'), 'README.md');
check('resolve 根+./x', P.resolveRelative('', './x.md'), 'x.md');
check('http 外链', P.isExternalHref('https://a/b.md'), true);
check('锚点', P.isExternalHref('#sec'), true);
check('绝对路径', P.isExternalHref('/abs/x.md'), true);
check('相对路径', P.isExternalHref('x.md'), false);

const src = [
  '看 [说明](design.md) 和 [`路径`](./sub/x.md)。',
  '外链 [GitHub](https://example.com/a.md) 不动。',
  'inline code `a[1](2)` 不动。',
  '```',
  '[代码块里](should-not-rewrite.md)',
  '```',
  '[相对](../README.md)',
  '![图片](img/a.png)',
].join('\n');
const out = P.rewriteRelativeLinks(src);
const L = out.split('\n');
console.log('--- rewrite ---\n' + out + '\n---');
check('text link → label|path', L[0].includes('`说明|design.md`'), true);
check('code-label link → label|path', L[0].includes('`路径|./sub/x.md`'), true);
check('行内代码原样（不被改写）', L[2].includes('`a[1](2)`'), true);
check('外链原样', L[1].includes('[GitHub](https://example.com/a.md)'), true);
check('围栏内不改写', L[4].includes('[代码块里](should-not-rewrite.md)'), true);
check('上级路径 → token', L[6].includes('`相对|../README.md`'), true);
check('图片原样（不改写）', L[7].includes('![图片](img/a.png)'), true);


check('候选：docs 下引用仓库根文件', P.candidatePaths('docs', 'AGENTS.md'), ['docs/AGENTS.md', 'AGENTS.md']);
check('候选：同目录文件优先', P.candidatePaths('docs', 'fp-prerequisites.md')[0], 'docs/fp-prerequisites.md');
check('候选：自带目录的 href 也在候选里', P.candidatePaths('docs', 'docs/x.md').includes('docs/x.md'), true);
check('候选：上级目录 href 精确解析', P.candidatePaths('docs', '../sibling/x.md')[0], 'sibling/x.md');
check('文件名正则：AGENTS.md', P.MD_NAME_RE.test('AGENTS.md'), true);
check('文件名正则：docs/x.md', P.MD_NAME_RE.test('docs/x.md'), true);
check('文件名正则：*.md（grep 通配）不算', P.MD_NAME_RE.test('*.md'), false);
check('文件名正则：整段 bash 不算', P.MD_NAME_RE.test('grep -rn "levels" docs/ --include=*.md'), false);
console.log(fails === 0 ? '\nALL PASS' : '\n' + fails + ' FAILED');
process.exit(fails === 0 ? 0 : 1);
