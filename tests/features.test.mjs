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

test('block elements carry their source line (data-line) through the sanitiser', () => {
  const src = [
    '# Title', //0
    '', //1
    'Para one.', //2
    '', //3
    '| a | b |', //4
    '| - | - |', //5
    '| 1 | 2 |', //6
    '', //7
    '```js', //8
    'x', //9
    '```', //10
    '', //11
    '$$', //12
    'x^2', //13
    '$$', //14
    '', //15
    '- item', //16
    '', //17
    '```mermaid', //18
    'flowchart LR', //19
    '```', //20
  ].join('\n');
  const host = render(src);
  const line = (sel) => host.querySelector(sel)?.getAttribute('data-line');
  assert.equal(line('h1'), '0');
  assert.equal(line('p'), '2');
  assert.equal(line('.table-wrap'), '4');
  assert.equal(line('.code-block'), '8');
  assert.equal(line('.math-block'), '12');
  assert.equal(line('li'), '16');
  assert.equal(line('.mermaid-block'), '18');
});

const KINDS = ['note', 'tip', 'important', 'warning', 'caution'];

for (const kind of KINDS) {
  test(`call-out [!${kind.toUpperCase()}] renders a titled box with the marker removed`, () => {
    const host = render(`> [!${kind.toUpperCase()}]\n> Body with **bold**.`);
    const box = host.querySelector(`blockquote.callout.callout-${kind}`);
    assert.ok(box, 'call-out box');
    const title = box.querySelector('.callout-title');
    assert.equal(title.textContent.trim().toLowerCase(), kind);
    assert.ok(title.querySelector('svg'), 'icon survives sanitiser');
    assert.doesNotMatch(box.textContent, /\[!/);
    assert.ok(box.querySelector('strong'));
  });
}

test('call-out markers are case-insensitive and may sit alone on the first line', () => {
  const host = render('> [!tip]\n>\n> Second paragraph.');
  const box = host.querySelector('blockquote.callout-tip');
  assert.ok(box);
  assert.equal(box.querySelectorAll('p:not(.callout-title)').length, 1);
  assert.match(box.textContent, /Second paragraph/);
});

test('an ordinary blockquote is not a call-out, and an unknown marker is left alone', () => {
  const plain = render('> just a quote');
  assert.equal(plain.querySelector('blockquote').classList.contains('callout'), false);
  const unknown = render('> [!BANANA]\n> text');
  assert.equal(unknown.querySelector('.callout'), null);
  assert.match(unknown.textContent, /\[!BANANA\]/);
});

test('call-out content is still sanitised', () => {
  const host = render('> [!WARNING]\n> <img src=x onerror="alert(1)"> <script>alert(2)</script>');
  assert.ok(host.querySelector('.callout-warning'));
  assert.equal(host.querySelectorAll('script,[onerror]').length, 0);
});
