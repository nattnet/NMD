import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers.mjs';

const exp = await loadModule('src/lib/export.js');
const storage = await loadModule('src/lib/storage.js');

test('standalone HTML is a complete, self-contained document with escaped title', () => {
  const html = exp.buildStandaloneHtml({
    title: '<Report> & "notes"',
    bodyHtml: '<h1>Hi</h1>',
    previewCss: '.markdown-body{color:red}',
    katexCss: '.katex{font:1em KaTeX_Main}',
  });
  assert.match(html, /^<!doctype html>/i);
  assert.match(html, /<title>&lt;Report&gt; &amp; &quot;notes&quot;<\/title>/);
  assert.match(html, /<article class="markdown-body"><h1>Hi<\/h1><\/article>/);
  assert.match(html, /\.katex\{font/);
  assert.doesNotMatch(html, /<script/i);
  assert.doesNotMatch(html, /<link[^>]+href="https?:/i);
});

test('Word export includes Office namespaces and print view', () => {
  const doc = exp.buildWordDocument({ title: 'T', bodyHtml: '<p>x</p>' });
  assert.match(doc, /urn:schemas-microsoft-com:office:word/);
  assert.match(doc, /<w:View>Print<\/w:View>/);
  assert.match(doc, /<body><p>x<\/p><\/body>/);
});

test('safeFilename strips path and reserved characters', () => {
  assert.equal(exp.safeFilename('a/b:c*?"<>|d'), 'a-b-c-d');
  assert.equal(exp.safeFilename('   '), 'document');
  assert.ok(exp.safeFilename('x'.repeat(300)).length <= 90);
});

test('normalizeState rejects garbage and repairs partial state', () => {
  assert.equal(storage.normalizeState(null), null);
  assert.equal(storage.normalizeState({ docs: [] }), null);
  const state = storage.normalizeState({
    docs: [{ id: 'a', title: '  ', content: 5 }, { nope: true }, { id: 'b', title: 'B', content: 'x' }],
    activeId: 'missing',
    prefs: { theme: 'neon', mode: 'zen', split: 3, fontSize: 99, syncScroll: false },
  });
  assert.equal(state.docs.length, 2);
  assert.equal(state.docs[0].title, 'Untitled');
  assert.equal(state.docs[0].content, '');
  assert.equal(state.activeId, 'a');
  assert.equal(state.prefs.theme, 'system');
  assert.equal(state.prefs.mode, 'split');
  assert.equal(state.prefs.split, 28);
  assert.equal(state.prefs.fontSize, 20);
  assert.equal(state.prefs.syncScroll, false);
});

test('localStorage fallback round-trips state and pending imports', async () => {
  const mem = new Map();
  globalThis.localStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  };
  const doc = storage.makeDoc('Notes', '# hi');
  await storage.saveState({ docs: [doc], activeId: doc.id, prefs: { ...storage.DEFAULT_PREFS, theme: 'dark' } });
  const loaded = await storage.loadState();
  assert.equal(loaded.docs[0].content, '# hi');
  assert.equal(loaded.prefs.theme, 'dark');
  assert.deepEqual(storage.readPrefsMirror().theme, 'dark');
  assert.ok(mem.has('mdlive.state'));

  await storage.setPending({ title: 'x', content: 'y' });
  assert.equal((await storage.loadPending()).content, 'y');
  await storage.clearPending();
  assert.equal(await storage.loadPending(), undefined);
});
