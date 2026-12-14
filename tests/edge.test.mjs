import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule, installDom } from './helpers.mjs';

const md = await loadModule('src/lib/markdown.js');
const dom = installDom();
const render = (text) => {
  const host = dom.window.document.createElement('div');
  host.innerHTML = md.renderMarkdown(text);
  return host;
};

/* ---------- header block at the top of a file ---------- */

test('a header block becomes a labelled box, not a heading', () => {
  const host = render('---\ntitle: Quarterly review\ntags: [finance, board]\nauthor:\n  name: Natt\n---\n\n# Body\n');
  const box = host.querySelector('.front-matter');
  assert.ok(box);
  assert.equal(host.querySelector('.front-matter h2, .front-matter h1'), null);
  const rows = [...box.querySelectorAll('.front-matter-row')].map((r) => r.textContent.replace(/\s+/g, ' ').trim());
  assert.deepEqual(rows, ['titleQuarterly review', 'tagsfinance, board', 'author', 'nameNatt']);
  assert.equal(host.querySelector('h1').textContent, 'Body');
  assert.equal(host.querySelector('hr'), null);
});

test('two rules around ordinary text are not mistaken for a header block', () => {
  const host = render('---\n\nOrdinary text between rules.\n\n---\n\n## Next');
  assert.equal(host.querySelector('.front-matter'), null);
  assert.equal(host.querySelectorAll('hr').length, 2);
});

test('a header block may end with three dots, and needs its closing line', () => {
  assert.ok(render('---\ntitle: A\n...\n\nText').querySelector('.front-matter'));
  assert.equal(render('---\ntitle: A\n\nNo closing line').querySelector('.front-matter'), null);
});

/* ---------- three more notations ---------- */

test('==highlight== renders as highlighted text, with other formatting inside', () => {
  const host = render('A ==highlighted== word and ==nested **bold**==.');
  assert.deepEqual([...host.querySelectorAll('mark')].map((m) => m.textContent), ['highlighted', 'nested bold']);
  assert.equal(host.textContent.includes('=='), false);
});

test('a lone == pair does nothing', () => {
  const host = render('a == b and == c ==');
  assert.equal(host.querySelector('mark'), null);
});

test('emoji codes become emoji, and ordinary colons are left alone', () => {
  const host = render('Ship :rocket: at 10:30 and 12:15: ok');
  assert.match(host.textContent, /🚀/);
  assert.match(host.textContent, /at 10:30 and 12:15: ok/);
});

test('maths written with brackets renders as maths, inline and on its own line', () => {
  const host = render('Inline \\(x^2 + 1\\) here.\n\nDisplay:\n\n\\[ \\int_0^1 x\\,dx \\]\n\nDone.');
  assert.equal(host.querySelector('.math-inline').getAttribute('data-tex'), 'x^2 + 1');
  assert.equal(host.querySelector('.math-block').getAttribute('data-tex').trim(), '\\int_0^1 x\\,dx');
  assert.doesNotMatch(host.textContent, /\\\(|\\\[|\\\)/);
  md.hydrateMath(host);
  assert.ok(host.querySelector('.math-inline .katex'));
  assert.ok(host.querySelector('.math-block .katex-display'));
});

test('an unclosed bracket is left as typed', () => {
  const host = render('A \\( never closed here.');
  assert.equal(host.querySelector('.math-inline'), null);
});

test('dollar signs inside code are not maths', () => {
  const host = render('Cost `$5` and `$$x$$` in code.');
  assert.equal(host.querySelector('.math-inline, .math-block'), null);
  assert.match(host.textContent, /\$5/);
});

/* ---------- code ---------- */

test('indented code gets the same box, colouring and Copy button as fenced code', () => {
  const host = render('Text.\n\n    const x = 1;\n');
  const block = host.querySelector('.code-block');
  assert.ok(block, 'wrapped in .code-block');
  assert.ok(block.querySelector('[data-copy-code]'));
  assert.ok(block.querySelector('.code-pre code'));
});

test('a call-out can carry its own title', () => {
  const host = render('> [!WARNING] Check the numbers\n> Body.');
  const title = host.querySelector('.callout-warning .callout-title');
  assert.equal(title.textContent.trim(), 'Check the numbers');
  assert.match(host.querySelector('.callout-warning').textContent, /Body\./);
});

/* ---------- line endings ---------- */

test('Windows line breaks give the same result as Mac line breaks', () => {
  const lf = render('# T\n\n- a\n- b\n\n> [!NOTE]\n> X\n').innerHTML;
  const crlf = render('# T\r\n\r\n- a\r\n- b\r\n\r\n> [!NOTE]\r\n> X\r\n').innerHTML;
  assert.equal(crlf, lf);
});

/* ---------- hostile content must not survive ---------- */

const HOSTILE = {
  'uppercase javascript link': '<a href="jAvAsCrIpT:alert(1)">x</a>',
  'tab entity in javascript link': '<a href="java&Tab;script:alert(1)">x</a>',
  'markdown javascript link': '[x](javascript:alert(1))',
  'markdown vbscript link': '[x](vbscript:msgbox(1))',
  'markdown data link': '[x](data:text/html;base64,PHNjcmlwdD4=)',
  'markdown file link': '[x](file:///etc/hosts)',
  'autolink javascript': '<javascript:alert(1)>',
  'image onerror': '<img src=x onerror="alert(1)">',
  'svg onload': '<svg onload="alert(1)"></svg>',
  'svg animate onbegin': '<svg><animate onbegin="alert(1)" attributeName="x"></animate></svg>',
  'iframe': '<iframe src="https://evil.example"></iframe>',
  'iframe javascript': '<iframe src="javascript:alert(1)"></iframe>',
  'object': '<object data="javascript:alert(1)"></object>',
  'embed': '<embed src="https://evil.example/x">',
  'form': '<form action="https://evil.example"><input type="submit"></form>',
  'button formaction': '<button formaction="javascript:alert(1)">x</button>',
  'input image onerror': '<input type="image" src=x onerror="alert(1)">',
  'video source onerror': '<video><source src=x onerror="alert(1)"></video>',
  'details ontoggle': '<details open ontoggle="alert(1)"><summary>s</summary></details>',
  'marquee onstart': '<marquee onstart="alert(1)">x</marquee>',
  'style import': '<style>@import url("https://evil.example/x.css");</style>',
  'stylesheet link': '<link rel="stylesheet" href="https://evil.example/x.css">',
  'meta refresh': '<meta http-equiv="refresh" content="0;url=https://evil.example">',
  'base href': '<base href="https://evil.example/">',
  'template script': '<template><script>alert(1)</script></template>',
  'inline style': '<div style="background:url(javascript:alert(1))">x</div>',
  'math mXSS': '<math><mtext><table><mglyph><style><!--</style><img src=x onerror="alert(1)">',
  'noscript mXSS': '<noscript><p title="</noscript><img src=x onerror=alert(1)>">',
};

for (const [name, payload] of Object.entries(HOSTILE)) {
  test(`hostile content is removed: ${name}`, () => {
    const host = render(`${payload}\n\nAfter.`);
    const html = host.innerHTML;
    assert.equal(host.querySelectorAll('script, iframe, object, embed, style, link, meta, base, form, template').length, 0, html);
    const dangerous = [...host.querySelectorAll('*')].flatMap((el) =>
      [...el.attributes].filter((a) => /^on/i.test(a.name) || a.name === 'style' || /^\s*(javascript|vbscript|data:text\/html|file:)/i.test(a.value))
    );
    assert.deepEqual(dangerous.map((a) => `${a.name}=${a.value}`), [], html);
    if (name !== 'math mXSS') assert.match(host.textContent, /After\./, 'the rest of the document survives');
    // (that payload opens an HTML comment it never closes, so it hides the rest of the document in any browser)
  });
}

test('a link that opens a new tab never lets the new page control this one', () => {
  const host = render('<a href="https://example.com" target="_blank">raw html link</a>\n\n[markdown link](https://example.org)');
  for (const a of host.querySelectorAll('a[target="_blank"]')) {
    assert.match(a.getAttribute('rel') || '', /noopener/);
  }
});

test('Markdown links to other sites are marked to open in a new tab', () => {
  const host = render('[markdown link](https://example.org)\n\n[local](#here)');
  assert.equal(host.querySelectorAll('a[target="_blank"]').length, 1);
});
