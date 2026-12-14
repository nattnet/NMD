import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule, sample, installDom } from './helpers.mjs';

const md = await loadModule('src/lib/markdown.js');
const dom = installDom();

function render(text) {
  const host = dom.window.document.createElement('div');
  host.innerHTML = md.renderMarkdown(text);
  return host;
}

test('headings get unique slug ids', () => {
  const host = render('# Hello World\n\n## Hello World\n\n### Ünïcode & symbols!');
  const ids = [...host.querySelectorAll('h1,h2,h3')].map((h) => h.id);
  assert.deepEqual(ids, ['hello-world', 'hello-world-1', 'ünïcode-symbols']);
});

test('tables are wrapped and carry alignment classes instead of inline styles', () => {
  const host = render('| L | C | R |\n| :-- | :-: | --: |\n| 1 | 2 | 3 |');
  assert.ok(host.querySelector('.table-wrap > table'));
  assert.equal(host.querySelectorAll('thead th').length, 3);
  assert.ok(host.querySelector('th.align-left'));
  assert.ok(host.querySelector('th.align-center'));
  assert.ok(host.querySelector('td.align-right'));
  assert.equal(host.querySelectorAll('[style]').length, 0);
});

test('task lists render disabled checkboxes with correct checked state', () => {
  const host = render('- [x] done\n- [ ] todo');
  const boxes = host.querySelectorAll('input[type="checkbox"]');
  assert.equal(boxes.length, 2);
  assert.equal(boxes[0].checked, true);
  assert.equal(boxes[1].checked, false);
  assert.ok([...boxes].every((b) => b.disabled));
});

test('task items with inline markup render their text exactly once', () => {
  const host = render('- [ ] Drag a `.md` file onto **this** window');
  const li = host.querySelector('li.task-list-item');
  assert.equal(li.textContent.trim(), 'Drag a .md file onto this window');
  assert.equal(li.querySelectorAll('code').length, 1);
  assert.doesNotMatch(li.innerHTML, /`/);
});

test('footnotes produce references and a footnotes section', () => {
  const host = render('Claim.[^a]\n\n[^a]: Source.');
  assert.ok(host.querySelector('.footnote-ref a'));
  assert.ok(host.querySelector('section.footnotes, .footnotes'));
  assert.match(host.querySelector('.footnotes').textContent, /Source\./);
});

test('fenced code is highlighted with a language label and copy button', () => {
  const host = render('```javascript\nconst x = 1;\n```');
  const block = host.querySelector('.code-block');
  assert.ok(block);
  assert.equal(block.querySelector('.code-lang').textContent, 'javascript');
  assert.ok(block.querySelector('code.hljs span.hljs-keyword'));
  assert.ok(block.querySelector('[data-copy-code]'));
});

test('mermaid fences become placeholders holding escaped source', () => {
  const host = render('```mermaid\nflowchart LR\n  A --> B\n```');
  const block = host.querySelector('[data-mermaid]');
  assert.ok(block);
  assert.match(block.querySelector('.mermaid-source').textContent, /A --> B/);
  assert.equal(host.querySelector('.code-block'), null);
});

test('math placeholders hydrate into KaTeX markup', () => {
  const host = render('Inline $E = mc^2$ here.\n\n$$\n\\frac{a}{b}\n$$');
  assert.equal(host.querySelector('.math-inline').getAttribute('data-tex'), 'E = mc^2');
  assert.match(host.querySelector('.math-block').getAttribute('data-tex'), /\\frac\{a\}\{b\}/);
  const count = md.hydrateMath(host);
  assert.equal(count, 2);
  assert.ok(host.querySelector('.math-inline .katex'));
  assert.ok(host.querySelector('.math-block .katex-display'));
});

test('dollar amounts are not treated as math', () => {
  const host = render('It costs $5 and $ 10 total.');
  assert.equal(host.querySelectorAll('.math-inline').length, 0);
  assert.match(host.textContent, /\$5/);
});

test('XSS vectors are stripped by the sanitiser', () => {
  const host = render(
    [
      '<script>alert(1)</script>',
      '<img src=x onerror="alert(2)">',
      '<a href="javascript:alert(3)">x</a>',
      '[md link](javascript:alert(4))',
      '<iframe src="https://example.com"></iframe>',
      '<div style="background:url(x)" onclick="alert(5)">styled</div>',
      '<svg><script>alert(6)</script></svg>',
    ].join('\n\n')
  );
  const html = host.innerHTML;
  assert.equal(host.querySelectorAll('script, iframe').length, 0);
  assert.equal(host.querySelectorAll('[onerror], [onclick], [style]').length, 0);
  assert.equal(host.querySelectorAll('a[href^="javascript:"]').length, 0);
  assert.doesNotMatch(html, /<script|onerror=|href="javascript:/i);
  assert.equal([...host.querySelectorAll('a')].filter((a) => /^javascript:/i.test(a.getAttribute('href') || '')).length, 0);
});

test('selftest fixture renders every feature', () => {
  const host = render(sample('selftest.md'));
  md.hydrateMath(host);
  assert.ok(host.querySelector('h1#selftest-heading'));
  assert.ok(host.querySelector('table'));
  assert.equal(host.querySelectorAll('input[type=checkbox]').length, 2);
  assert.ok(host.querySelector('.footnotes'));
  assert.ok(host.querySelector('.katex'));
  assert.ok(host.querySelector('[data-mermaid]'));
  assert.equal(host.querySelectorAll('script,iframe,[onerror]').length, 0);
});

test('headingList returns outline entries', () => {
  const host = render('# A\n\n## B\n\n#### D\n\n##### E');
  const list = md.headingList(host);
  assert.deepEqual(
    list.map((h) => [h.level, h.text]),
    [
      [1, 'A'],
      [2, 'B'],
      [4, 'D'],
    ]
  );
});

test('external links open in a new tab with noopener', () => {
  const host = render('[x](https://example.com) [y](#local)');
  const [ext, local] = host.querySelectorAll('a');
  assert.equal(ext.getAttribute('target'), '_blank');
  assert.match(ext.getAttribute('rel'), /noopener/);
  assert.equal(local.getAttribute('target'), null);
});
