import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule, installDom } from './helpers.mjs';

const fl = await loadModule('src/lib/filelinks.js');
const md = await loadModule('src/lib/markdown.js');
const storage = await loadModule('src/lib/storage.js');
const exporter = await loadModule('src/lib/export.js');
const dom = installDom();

const enc = new TextEncoder();
const bytesOf = (text) => enc.encode(text);
const BOM = '\uFEFF';

test('a Windows-style file is read for editing and written back byte for byte', () => {
  const original = bytesOf(`${BOM}# Notes\r\n\r\nFirst.\r\nSecond.\r\n`);
  const { text, format } = fl.decodeFileBytes(original.buffer);
  assert.equal(text, '# Notes\n\nFirst.\nSecond.\n'); // what the editor sees
  assert.deepEqual(format, { eol: 'CRLF', bom: true, mixed: false, encoding: 'UTF-8' });
  assert.deepEqual(fl.encodeFileText(text, format), original);
});

test('the editor text box is what loses the style, and saving restores it', () => {
  // This is the defect seen in Chrome: a <textarea> keeps only LF.
  const ta = dom.window.document.createElement('textarea');
  ta.value = 'a\r\nb';
  assert.equal(ta.value, 'a\nb');
  // NMD remembers the file's style and writes it back
  const { format } = fl.decodeFileBytes(bytesOf('a\r\nb').buffer);
  assert.equal(new TextDecoder().decode(fl.encodeFileText(ta.value, format)), 'a\r\nb');
});

test('Mac-style, old Mac-style, mixed and empty files are told apart', () => {
  const f = (text) => fl.decodeFileBytes(bytesOf(text).buffer).format;
  assert.deepEqual(f('a\nb\n'), { eol: 'LF', bom: false, mixed: false, encoding: 'UTF-8' });
  assert.deepEqual(f('a\rb\r'), { eol: 'CR', bom: false, mixed: false, encoding: 'UTF-8' });
  assert.deepEqual(f('a\r\nb\nc\r\n'), { eol: 'CRLF', bom: false, mixed: true, encoding: 'UTF-8' }); // keeps the most common
  assert.deepEqual(f('a\nb\r\n'), { eol: 'LF', bom: false, mixed: true, encoding: 'UTF-8' });
  assert.deepEqual(f(''), { eol: 'LF', bom: false, mixed: false, encoding: 'UTF-8' });
  assert.deepEqual(f('no line breaks'), { eol: 'LF', bom: false, mixed: false, encoding: 'UTF-8' });
});

test('encoding always starts from clean LF text', () => {
  assert.equal(new TextDecoder().decode(fl.encodeFileText('x\r\ny\rz', { eol: 'CRLF' })), 'x\r\ny\r\nz');
  assert.equal(new TextDecoder().decode(fl.encodeFileText('x\r\ny', { eol: 'LF' })), 'x\ny');
  assert.equal(new TextDecoder().decode(fl.encodeFileText('x\ny', { eol: 'CR' })), 'x\ry');
  const withBom = fl.encodeFileText('x', { eol: 'LF', bom: true });
  assert.deepEqual([...withBom.slice(0, 3)], [0xef, 0xbb, 0xbf]);
  assert.equal(withBom.length, 4);
});

test('the status label names the style, and says when a file is mixed', () => {
  assert.equal(fl.formatLabel({ eol: 'LF', bom: false, mixed: false, encoding: 'UTF-8' }), 'UTF-8 · LF');
  assert.equal(fl.formatLabel({ eol: 'CRLF', bom: true, mixed: false }), 'UTF-8 · CRLF · BOM');
  assert.equal(fl.formatLabel({ eol: 'CRLF', bom: false, mixed: true, encoding: 'UTF-8' }), 'UTF-8 · mixed → CRLF');
});

test('a document remembers its file style through save and reload', () => {
  const state = storage.normalizeState({
    docs: [
      { id: 'a', title: 'A', content: 'x', eol: 'CRLF', bom: true, mixed: false },
      { id: 'b', title: 'B', content: 'y', eol: 'CP/M', bom: 'yes' },
    ],
    activeId: 'a',
  });
  assert.deepEqual([state.docs[0].eol, state.docs[0].bom, state.docs[0].mixed], ['CRLF', true, false]);
  assert.deepEqual([state.docs[1].eol, state.docs[1].bom, state.docs[1].mixed], ['LF', false, false]); // repaired
});

/* ---------- task boxes ---------- */

test('ticking finds the task marker on the right line, including nested and numbered items', () => {
  const text = '# Plan\n\n- [ ] first\n- [x] second\n  - [ ] nested\n1. [ ] ordered\n';
  const at = (line) => {
    const r = md.toggleTaskMarker(text, line);
    return { mark: r.mark, checked: r.checked, slice: text.slice(r.start, r.end), changed: r.changed };
  };
  assert.deepEqual(at(2), { mark: '[x]', checked: true, slice: '[ ]', changed: true });
  assert.deepEqual(at(3), { mark: '[ ]', checked: false, slice: '[x]', changed: true });
  assert.deepEqual(at(4), { mark: '[x]', checked: true, slice: '[ ]', changed: true });
  assert.deepEqual(at(5), { mark: '[x]', checked: true, slice: '[ ]', changed: true });
  // replacing exactly that range leaves everything else alone
  const r = md.toggleTaskMarker(text, 4);
  const out = text.slice(0, r.start) + r.mark + text.slice(r.end);
  assert.equal(out, '# Plan\n\n- [ ] first\n- [x] second\n  - [x] nested\n1. [ ] ordered\n');
});

test('lines that are not task items are left alone', () => {
  const text = '- [ ] ok\n- plain item\nnot a list [ ]\n- [ ]nospace\n- [ ]';
  assert.equal(md.toggleTaskMarker(text, 1).changed, false);
  assert.equal(md.toggleTaskMarker(text, 2).changed, false);
  assert.equal(md.toggleTaskMarker(text, 3).changed, false);
  assert.equal(md.toggleTaskMarker(text, 9).changed, false); // no such line
  assert.equal(md.toggleTaskMarker(text, 4).changed, true); // marker at the end of the line is valid
});

test('task boxes are disabled by default and only enabled where asked', () => {
  const mk = () => {
    const host = dom.window.document.createElement('div');
    host.innerHTML = md.renderMarkdown('- [ ] one\n- [x] two');
    return host;
  };
  const editor = mk();
  const reader = mk();
  assert.equal(md.enableTaskToggles(editor), 2);
  assert.ok([...editor.querySelectorAll('input')].every((b) => !b.disabled));
  assert.ok([...reader.querySelectorAll('input')].every((b) => b.disabled), 'the read-only reader keeps its boxes disabled');
});

test('a diagram offers Copy and Save PNG', () => {
  const host = dom.window.document.createElement('div');
  host.innerHTML = md.renderMarkdown('```mermaid\nflowchart LR\n  A --> B\n```');
  const buttons = [...host.querySelectorAll('.mermaid-block button')].map((b) => b.textContent);
  assert.deepEqual(buttons, ['Copy', 'Save PNG']);
});

/* ---------- encodings and clean exports (found in the bug hunt) ---------- */

test('a UTF-16 file is read correctly and saved back as UTF-16', () => {
  const text = '# รายงาน\r\n\r\nHello.\r\n';
  const le = new Uint8Array(2 + text.length * 2);
  le.set([0xff, 0xfe]);
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    le[2 + i * 2] = c & 255;
    le[3 + i * 2] = c >> 8;
  }
  const { text: seen, format } = fl.decodeFileBytes(le.buffer);
  assert.equal(seen, '# รายงาน\n\nHello.\n');
  assert.equal(format.encoding, 'UTF-16LE');
  assert.equal(format.eol, 'CRLF');
  assert.equal(fl.formatLabel(format), 'UTF-16 · CRLF');
  assert.deepEqual(fl.encodeFileText(seen, format), le);
  const be = le.slice();
  be.set([0xfe, 0xff]);
  assert.equal(fl.decodeFileBytes(be.buffer).format.encoding, 'UTF-16BE');
});

test('a file that is not UTF-8 is recognised, so it is never saved back damaged', () => {
  // TIS-620 bytes for Thai text: not valid UTF-8
  const tis = new Uint8Array([0x23, 0x20, 0xb9, 0xd3, 0xb7, 0xd5, 0xe8, 0xd0, 0xd2, 0x0a]);
  const { format } = fl.decodeFileBytes(tis.buffer);
  assert.equal(format.encoding, 'unknown');
  assert.equal(fl.formatLabel(format), 'Not UTF-8 · LF');
  const emoji = new TextEncoder().encode('# Title\n\nSnowman ☃ stays.\n');
  assert.equal(fl.decodeFileBytes(emoji.buffer).format.encoding, 'UTF-8', 'valid UTF-8, including 3-byte characters, is fine');
});

test('the document remembers that its file could not be read as UTF-8', () => {
  const state = storage.normalizeState({
    docs: [{ id: 'a', title: 'A', content: 'x', encoding: 'unknown' }, { id: 'b', title: 'B', content: 'y', encoding: 'UTF-32' }],
    activeId: 'a',
  });
  assert.equal(state.docs[0].encoding, 'unknown');
  assert.equal(state.docs[1].encoding, 'UTF-8'); // a value NMD does not know is repaired
});

test('a clean copy of the rendered preview has no dead controls', () => {
  const cleaned = exporter.cleanRenderedHtml(
    '<div class="code-block"><div class="code-head"><span class="code-lang">JavaScript</span><button type="button" class="chip-btn">Copy</button></div><pre><code>x</code></pre></div>' +
      '<div class="mermaid-block"><div class="diagram-head"><span class="diagram-label">Mermaid</span><span class="diagram-actions"><button class="chip-btn">Copy</button><button class="chip-btn">Save PNG</button></span></div><div class="mermaid-diagram"><svg></svg></div></div>' +
      '<h2 id="a">Title<a class="heading-anchor" href="#a">#</a></h2>' +
      '<ul><li class="task-list-item"><input type="checkbox" class="task-list-item-checkbox" checked title="Tick to update the Markdown"></li></ul>'
  );
  assert.equal((cleaned.match(/<button/g) || []).length, 0);
  assert.equal((cleaned.match(/heading-anchor/g) || []).length, 0);
  assert.match(cleaned, /code-lang">JavaScript</);
  assert.match(cleaned, /<svg><\/svg>/, 'the diagram picture stays');
  assert.match(cleaned, /<input[^>]*disabled/, 'the tick box stays but can no longer be ticked');
});
