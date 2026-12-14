import welcomeMd from '../../samples/welcome.md';
import selftestMd from '../../samples/selftest.md';
import previewCss from './preview.css';
import brandCss from './brand.css';
import katexCss from '../generated/katex-inline.css';
import { icon, hydrateIcons } from './icons.js';
import {
  renderMarkdown,
  hydrateMath,
  enhancePreview,
  headingList,
  toggleTaskMarker,
  enableTaskToggles,
} from '../lib/markdown.js';
import { renderDiagrams, downloadDiagramPng, rasterizeDiagram } from '../lib/diagrams.js';
import {
  DEFAULT_PREFS,
  loadState,
  saveState,
  makeDoc,
  loadPending,
  clearPending,
  readPrefsMirror,
} from '../lib/storage.js';
import {
  buildStandaloneHtml,
  buildWordDocument,
  downloadText,
  safeFilename,
  copyPlain,
  copyRich,
  downloadBlob,
  cleanRenderedHtml,
} from '../lib/export.js';
import {
  fsAccessAvailable,
  saveHandle,
  loadHandle,
  forgetHandle,
  permissionState,
  ensurePermission,
  writeHandle,
  handleFromDropItem,
  decodeFileBytes,
  encodeFileText,
  formatLabel,
} from '../lib/filelinks.js';
import { createLineSync } from '../lib/linesync.js';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const IS_MAC = /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);
const MOD = IS_MAC ? '⌘' : 'Ctrl';
const params = new URLSearchParams(location.search);
const selftestMode = params.get('selftest') === '1';

const els = {
  editor: $('#editor'),
  preview: $('#preview'),
  previewScroll: $('#preview-scroll'),
  title: $('#doc-title'),
  dirty: $('#dirty-dot'),
  saveState: $('#save-state'),
  saveLabel: $('#save-label'),
  wordCount: $('#word-count'),
  readTime: $('#read-time'),
  cursor: $('#cursor-pos'),
  previewStats: $('#preview-stats'),
  docList: $('#doc-list'),
  docSearch: $('#doc-search'),
  outlineList: $('#outline-list'),
  outlineEmpty: $('#outline-empty'),
  scrim: $('#scrim'),
  panelDocs: $('#panel-docs'),
  panelOutline: $('#panel-outline'),
  modeSwitch: $('#mode-switch'),
  divider: $('#divider'),
  workspace: $('#workspace'),
  toasts: $('#toasts'),
  dropOverlay: $('#drop-overlay'),
  fileInput: $('#file-input'),
  formatToolbar: $('#format-toolbar'),
  fileFormat: $('#file-format'),
  wcWords: $('#wc-words'),
  wcChars: $('#wc-chars'),
};

let state = { docs: [], activeId: null, prefs: { ...DEFAULT_PREFS } };
let dirty = false;
let saveTimer = null;
let renderTimer = null;
let renderToken = 0;
/* file links: docId -> { handle, lastModified, savedContent } (handles persisted in IndexedDB) */
const fileLinks = new Map();
let watchTimer = null;
let watchBusy = false;
let taskFocusLine = null; // keyboard-ticked task box: put focus back on it after re-render
let refocusEditorAfterRender = false; // mouse-ticked: return to typing
let lineSync = null;
let renamingId = null;
let dragDepth = 0;
let syncingScroll = false;
let restoringScroll = false;
let lastUserPreviewScroll = 0;
let lastCursorUpdate = 0;
let saveStateName = 'saved';
let toastId = 0;

/* ------------------------------------------------------------------ */
/* boot                                                                */
/* ------------------------------------------------------------------ */

function boot() {
  hydrateIcons();
  localizeShortcutLabels();
  buildStaticPanels();
  bindEvents();
  applyParamOverrides();

  init().catch((error) => {
    console.error(error);
    toast(`Startup failed: ${error.message || error}`, 'error');
  });
}

function applyParamOverrides() {
  const theme = params.get('theme');
  if (theme && ['light', 'dark'].includes(theme)) {
    document.documentElement.dataset.theme = theme;
  }
  const mode = params.get('mode');
  if (mode && ['split', 'write', 'read'].includes(mode)) {
    document.documentElement.dataset.mode = mode;
  }
}

async function init() {
  let loaded = null;
  try {
    loaded = await loadState();
  } catch (error) {
    console.error(error);
  }

  if (loaded) {
    state = loaded;
  } else {
    const doc = makeDoc('Welcome to Natt\'s Markdown Desk', welcomeMd);
    state = { docs: [doc], activeId: doc.id, prefs: { ...DEFAULT_PREFS } };
  }

  const mirrored = readPrefsMirror();
  if (mirrored && !loaded) state.prefs = { ...state.prefs, ...mirrored };

  if (params.get('theme') === 'dark') state.prefs.theme = 'dark';
  if (params.get('theme') === 'light') state.prefs.theme = 'light';
  if (params.get('mode')) state.prefs.mode = params.get('mode');
  if (params.get('font')) state.prefs.fontSize = Number(params.get('font')) || 14;

  await consumePending();

  applyTheme();
  applyMode();
  applySplit();
  applyFontSize();
  hydrateIcons();

  const doc = activeDoc();
  if (doc) {
    els.editor.value = doc.content;
    els.title.value = doc.title;
  }

  updateDocsPanel();
  updateThemeChecks();
  updateSyncCheck();
  renderNow();
  restoreLinks().then(startWatching).catch(() => {});
  updateSaveState('saved');
  schedulePostInit();

  if (!loaded) persist().catch(() => {});
  if (selftestMode) runSelftest();
  if (params.get('selftest') === 'features') {
    window.__MDLIVE_TEST__ = {
      loadFile,
      saveMarkdown,
      checkLinkedFile,
      activeLink,
      fileLinks,
      lineSync: () => lineSync,
      rasterizeDiagram,
      consumePending,
    };
  }
}

function schedulePostInit() {
  requestAnimationFrame(() => {
    if (state.prefs.mode !== 'read') els.editor.focus();
    updateCursor();
    updateOutlineActive();
  });
}

/* ------------------------------------------------------------------ */
/* state helpers                                                       */
/* ------------------------------------------------------------------ */

function activeDoc() {
  return state.docs.find((doc) => doc.id === state.activeId) || state.docs[0] || null;
}

function effectiveTheme() {
  const preference = state.prefs.theme || 'system';
  if (preference === 'system') {
    return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return preference;
}

function touchActiveDoc() {
  const doc = activeDoc();
  if (!doc) return;
  doc.content = els.editor.value;
  doc.updatedAt = Date.now();
  dirty = true;
  updateSaveState('saving');
  scheduleSave();
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => persist(), 450);
}

async function persist() {
  if (selftestMode) return;
  clearTimeout(saveTimer);
  try {
    await saveState(state);
    dirty = false;
    els.dirty.hidden = true;
    updateSaveState('saved');
  } catch (error) {
    console.error(error);
    updateSaveState('error');
    toast('Could not save. Extension storage may be full.', 'error');
  }
}

function flushSave() {
  if (!dirty) return;
  persist().catch(() => {});
}

function updateSaveState(kind) {
  saveStateName = kind;
  els.saveState.classList.toggle('saving', kind === 'saving');
  els.saveState.classList.toggle('error', kind === 'error');
  els.saveLabel.textContent =
    kind === 'saving' ? 'Saving…' : kind === 'error' ? 'Save failed' : 'Saved';
  els.dirty.hidden = !dirty;
}

/* ------------------------------------------------------------------ */
/* theme / mode / layout                                               */
/* ------------------------------------------------------------------ */

function applyTheme() {
  const theme = effectiveTheme();
  document.documentElement.dataset.theme = theme;
  const button = $('#btn-theme');
  if (button) {
    button.dataset.icon = state.prefs.theme === 'system' ? 'monitor' : theme === 'dark' ? 'moon' : 'sun';
    button.innerHTML = icon(button.dataset.icon);
  }
  updateThemeChecks();
}

function updateThemeChecks() {
  $$('[data-theme-option]').forEach((button) => {
    const check = button.querySelector('.menu-check');
    if (check) check.dataset.on = String(button.dataset.themeOption === state.prefs.theme);
  });
}

function applyMode() {
  const mode = state.prefs.mode || 'split';
  document.documentElement.dataset.mode = mode;
  document.body.dataset.mode = mode; // kept in step for anything that still reads it here
  $$('#mode-switch [data-mode]').forEach((button) => {
    button.setAttribute('aria-selected', String(button.dataset.mode === mode));
  });
  if (mode !== 'read') requestAnimationFrame(() => els.editor.focus({ preventScroll: true }));
}

function applySplit() {
  const value = Math.min(74, Math.max(26, Number(state.prefs.split) || 50));
  els.workspace.style.setProperty('--split', `${value}%`);
}

function applyFontSize() {
  const size = Math.min(20, Math.max(12, Number(state.prefs.fontSize) || 14));
  els.editor.style.setProperty('--editor-size', `${size}px`);
}

function updateSyncCheck() {
  $$('[data-check="sync"]').forEach((node) => {
    node.dataset.on = String(!!state.prefs.syncScroll);
  });
}

/* ------------------------------------------------------------------ */
/* rendering                                                           */
/* ------------------------------------------------------------------ */

function scheduleRender() {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(renderNow, 110);
}

function renderNow() {
  const doc = activeDoc();
  if (!doc) return;

  const text = els.editor.value;
  const scrollEl = els.previewScroll;
  const maxScroll = Math.max(1, scrollEl.scrollHeight - scrollEl.clientHeight);
  const ratio = scrollEl.scrollTop / maxScroll;

  const html = renderMarkdown(text);
  els.preview.innerHTML = html;
  hydrateMath(els.preview);
  enhancePreview(els.preview);
  enableTaskToggles(els.preview);
  restoreFocusAfterRender();
  addTableWrappers();

  buildOutline();
  updateStats();

  if (lineSync) lineSync.invalidate();
  const token = ++renderToken;
  renderDiagrams(els.preview, effectiveTheme(), {
    isStale: () => token !== renderToken,
    max: 24,
  })
    .then(() => lineSync && lineSync.invalidate())
    .catch((error) => console.error('diagram render failed', error));

  const renderStartedAt = performance.now();
  const finished = () => {
    // Don't fight the user: if they scrolled the preview after this render began, keep their position.
    if (lastUserPreviewScroll <= renderStartedAt) {
      const newMax = Math.max(1, scrollEl.scrollHeight - scrollEl.clientHeight);
      restoringScroll = true;
      scrollEl.scrollTop = Math.min(newMax, ratio * newMax);
      requestAnimationFrame(() => {
        restoringScroll = false;
      });
    }
    updateOutlineActive();
  };
  requestAnimationFrame(finished);
  setTimeout(finished, 140);
}

function addTableWrappers() {
  /* markdown-it already wraps tables; kept as a guard for raw HTML tables. */
  $$('table', els.preview).forEach((table) => {
    if (table.parentElement && table.parentElement.classList.contains('table-wrap')) return;
    const wrap = document.createElement('div');
    wrap.className = 'table-wrap';
    table.parentNode.insertBefore(wrap, table);
    wrap.appendChild(table);
  });
}

function buildOutline() {
  const headings = headingList(els.preview);
  els.outlineList.innerHTML = '';
  if (!headings.length) {
    els.outlineEmpty.hidden = false;
    return;
  }
  els.outlineEmpty.hidden = true;
  headings.forEach((heading) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'outline-item';
    button.dataset.id = heading.id;
    button.style.paddingLeft = `${8 + (heading.level - 1) * 12}px`;
    button.textContent = heading.text || 'Untitled section';
    button.title = heading.text;
    els.outlineList.appendChild(button);
  });
  updateOutlineActive();
}

function updateOutlineActive() {
  const items = $$('.outline-item', els.outlineList);
  if (!items.length) return;
  const scrollTop = els.previewScroll.getBoundingClientRect().top;
  let activeId = items[0].dataset.id;
  for (const heading of $$('h1[id], h2[id], h3[id], h4[id]', els.preview)) {
    const top = heading.getBoundingClientRect().top - scrollTop;
    if (top <= 90) activeId = heading.id;
    else break;
  }
  items.forEach((item) => item.classList.toggle('active', item.dataset.id === activeId));
}

function countWords(text) {
  const clean = String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
  const script = /[\u3400-\u9fff\uf900-\ufaff\u0e00-\u0e7f]/g;
  const cjk = (clean.match(/[\u3400-\u9fff\uf900-\ufaff]/g) || []).length;
  // Thai is written without spaces between words, so its words can only be estimated.
  // Vowels and tone marks written above or below a consonant are not counted as letters.
  const thaiMarks = /[\u0e31\u0e34-\u0e3a\u0e47-\u0e4e]/g;
  const thaiText = (clean.match(/[\u0e00-\u0e7f]/g) || []).join('');
  const thaiLetters = thaiText.replace(thaiMarks, '').length;
  const estimated = thaiLetters > 0;
  const latin = clean
    .replace(script, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  const chars = (String(text || '').match(/\S/g) || []).length;
  return { words: latin + cjk + (estimated ? Math.round(thaiLetters / 4) : 0), chars, estimated };
}

function updateStats() {
  const stats = countWords(els.editor.value);
  const words = `${stats.estimated ? '≈ ' : ''}${stats.words.toLocaleString()} ${stats.words === 1 ? 'word' : 'words'}`;
  const chars = `${stats.chars.toLocaleString()} ${stats.chars === 1 ? 'character' : 'characters'}`;
  els.wcWords.textContent = words;
  els.wcChars.textContent = chars;
  els.previewStats.textContent = `${words} · ${chars}`;
  els.wordCount.title = stats.estimated
    ? 'Thai is written without spaces between words, so Thai words are estimated. Characters exclude spaces.'
    : 'Characters exclude spaces.';
  const minutes = stats.words === 0 ? 0 : Math.max(1, Math.ceil(stats.words / 200));
  els.readTime.textContent = `${minutes} min read`;
  updateCursor();
}

function updateCursor() {
  const now = Date.now();
  if (now - lastCursorUpdate < 40) return;
  lastCursorUpdate = now;
  const pos = els.editor.selectionStart || 0;
  const before = els.editor.value.slice(0, pos);
  const line = before.split('\n').length;
  const col = pos - before.lastIndexOf('\n');
  els.cursor.textContent = `Ln ${line}, Col ${col}`;
}

/* ------------------------------------------------------------------ */
/* documents                                                           */
/* ------------------------------------------------------------------ */

function updateDocsPanel() {
  const query = (els.docSearch.value || '').trim().toLowerCase();
  const docs = [...state.docs]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .filter((doc) => {
      if (!query) return true;
      return (
        doc.title.toLowerCase().includes(query) ||
        doc.content.toLowerCase().includes(query)
      );
    });

  els.docList.innerHTML = '';
  if (!docs.length) {
    const empty = document.createElement('div');
    empty.className = 'panel-empty';
    empty.textContent = query ? 'No documents match that search.' : 'No documents yet.';
    els.docList.appendChild(empty);
    return;
  }

  for (const doc of docs) {
    const item = document.createElement('div');
    item.className = `doc-item${doc.id === state.activeId ? ' active' : ''}`;
    item.dataset.id = doc.id;
    item.tabIndex = 0;
    item.setAttribute('role', 'listitem');

    const title = document.createElement('div');
    title.className = 'doc-item-title';
    title.textContent = doc.title;

    const meta = document.createElement('div');
    meta.className = 'doc-item-meta';
    const words = countWords(doc.content).words;
    meta.textContent = `${words.toLocaleString()} ${words === 1 ? 'word' : 'words'} · ${relativeTime(doc.updatedAt)}`;

    const actions = document.createElement('div');
    actions.className = 'doc-actions';
    actions.append(
      miniButton('pencil', 'Rename', 'rename'),
      miniButton('duplicate', 'Duplicate', 'duplicate'),
      miniButton('trash', 'Delete', 'delete')
    );

    item.append(title, meta, actions);
    els.docList.appendChild(item);
  }

  if (renamingId) startRename(renamingId);
}

function miniButton(iconName, label, action) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'icon-btn';
  button.dataset.docAction = action;
  button.setAttribute('aria-label', label);
  button.title = label;
  button.innerHTML = icon(iconName, 13);
  return button;
}

function relativeTime(timestamp) {
  const diff = Math.max(0, Date.now() - Number(timestamp || 0));
  const minute = 60000;
  const hour = 3600000;
  const day = 86400000;
  if (diff < minute) return 'just now';
  if (diff < hour) return `${Math.floor(diff / minute)}m ago`;
  if (diff < day) return `${Math.floor(diff / hour)}h ago`;
  if (diff < day * 7) return `${Math.floor(diff / day)}d ago`;
  return new Date(timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function selectDoc(id) {
  if (!id || id === state.activeId) return;
  flushSave();
  state.activeId = id;
  hideFileBar();
  const doc = activeDoc();
  if (doc) {
    els.editor.value = doc.content;
    els.title.value = doc.title;
  }
  renderNow();
  updateDocsPanel();
  updateFileBadge();
  refreshActiveLink();
  closePanels();
  if (state.prefs.mode !== 'read') els.editor.focus();
  persist().catch(() => {});
}

function newDocument() {
  flushSave();
  const doc = makeDoc('Untitled', '');
  state.docs.unshift(doc);
  state.activeId = doc.id;
  hideFileBar();
  els.editor.value = '';
  els.title.value = doc.title;
  els.title.focus();
  els.title.select();
  renderNow();
  updateDocsPanel();
  updateFileBadge();
  closePanels();
  persist().catch(() => {});
}

function duplicateDoc(id) {
  const source = state.docs.find((doc) => doc.id === id);
  if (!source) return;
  const copy = makeDoc(`${source.title} copy`, source.content, docFormat(source));
  state.docs.unshift(copy);
  state.activeId = copy.id;
  hideFileBar();
  els.editor.value = copy.content;
  els.title.value = copy.title;
  renderNow();
  updateDocsPanel();
  updateFileBadge();
  persist().catch(() => {});
  toast('Document duplicated');
}

async function deleteDoc(id) {
  const doc = state.docs.find((item) => item.id === id);
  if (!doc) return;
  const ok = await askConfirm({
    title: 'Delete document?',
    message: `“${doc.title}” will be removed from this browser. This cannot be undone.`,
    confirmLabel: 'Delete',
    danger: true,
  });
  if (!ok) return;
  state.docs = state.docs.filter((item) => item.id !== id);
  if (!state.docs.length) {
    const fresh = makeDoc('Untitled', '');
    state.docs.push(fresh);
    state.activeId = fresh.id;
  } else if (state.activeId === id) {
    state.activeId = state.docs[0].id;
  }
  unlinkDoc(id);
  const active = activeDoc();
  els.editor.value = active ? active.content : '';
  els.title.value = active ? active.title : '';
  renderNow();
  updateDocsPanel();
  updateFileBadge();
  persist().catch(() => {});
}

function startRename(id) {
  const item = els.docList.querySelector(`.doc-item[data-id="${CSS.escape(id)}"]`);
  if (!item) return;
  const doc = state.docs.find((entry) => entry.id === id);
  if (!doc) return;
  renamingId = id;
  const titleEl = item.querySelector('.doc-item-title');
  if (!titleEl) return;
  const input = document.createElement('input');
  input.className = 'doc-rename';
  input.value = doc.title;
  input.setAttribute('aria-label', 'Document name');
  titleEl.replaceWith(input);
  input.focus();
  input.select();

  const finish = (commit) => {
    if (!renamingId) return;
    renamingId = null;
    if (commit && input.value.trim()) {
      doc.title = input.value.trim();
      doc.updatedAt = Date.now();
      if (doc.id === state.activeId) els.title.value = doc.title;
      persist().catch(() => {});
    }
    updateDocsPanel();
  };

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      finish(true);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      finish(false);
    }
  });
  input.addEventListener('blur', () => finish(true));
}

/* ------------------------------------------------------------------ */
/* files                                                               */
/* ------------------------------------------------------------------ */

/** Read a file the way the editor sees it: text with Mac-style line breaks, plus the file's own format. */
async function readFileForEditor(file) {
  return decodeFileBytes(await file.arrayBuffer());
}

function docFormat(doc) {
  const encoding = doc && ['UTF-16LE', 'UTF-16BE', 'unknown'].includes(doc.encoding) ? doc.encoding : 'UTF-8';
  return { eol: doc && doc.eol ? doc.eol : 'LF', bom: !!(doc && doc.bom), mixed: !!(doc && doc.mixed), encoding };
}

/** Remember on the document how its file is written. Returns true when something changed. */
function setDocFormat(doc, format) {
  if (!doc) return false;
  const next = docFormat({ ...doc, ...format });
  const changed =
    doc.eol !== next.eol || !!doc.bom !== next.bom || !!doc.mixed !== next.mixed || docFormat(doc).encoding !== next.encoding;
  doc.eol = next.eol;
  doc.bom = next.bom;
  doc.mixed = next.mixed;
  doc.encoding = next.encoding;
  return changed;
}

function updateFormatIndicator() {
  if (!els.fileFormat) return;
  const doc = activeDoc();
  const format = docFormat(doc);
  els.fileFormat.textContent = formatLabel(format);
  if (format.encoding === 'unknown') {
    els.fileFormat.title = 'This file is not UTF-8 text, so some characters may look wrong. NMD will not save it back, to avoid damaging it.';
    return;
  }
  els.fileFormat.title = doc && doc.eol
    ? `This file uses ${format.mixed ? 'mixed line breaks, saved as ' + format.eol : format.eol + ' line breaks'}${format.bom ? ' and starts with a byte-order mark' : ''}. Saving keeps that.`
    : 'New files are saved with Mac-style line breaks (LF).';
}

/** The Markdown as bytes, written the way the document's file is written. */
function markdownBytes(doc, text) {
  return encodeFileText(text, docFormat(doc));
}

function activeLink() {
  const doc = activeDoc();
  return doc ? fileLinks.get(doc.id) || null : null;
}

async function linkDoc(doc, handle, file, text) {
  if (!handle) return;
  fileLinks.set(doc.id, { handle, lastModified: file ? file.lastModified : 0, savedContent: text });
  await saveHandle(doc.id, handle);
  updateFileBadge();
}

function unlinkDoc(id) {
  fileLinks.delete(id);
  forgetHandle(id);
  hideFileBar();
  updateFileBadge();
}

/** On startup, re-attach remembered file handles (permission may need a click to re-grant). */
async function restoreLinks() {
  if (!fsAccessAvailable()) return;
  for (const doc of state.docs) {
    const handle = await loadHandle(doc.id);
    if (!handle) continue;
    fileLinks.set(doc.id, { handle, lastModified: 0, savedContent: null, needsPermission: true });
  }
  const link = activeLink();
  if (link && (await permissionState(link.handle, 'read')) === 'granted') {
    link.needsPermission = false;
    try {
      const file = await link.handle.getFile();
      const { text, format } = await readFileForEditor(file);
      link.lastModified = file.lastModified;
      link.savedContent = text;
      setDocFormat(activeDoc(), format);
    } catch {
      /* file moved or deleted; badge will say so on next check */
    }
  }
  updateFileBadge();
}

function fileIsInSync(link) {
  return link && link.savedContent !== null && link.savedContent === els.editor.value;
}

function updateFileBadge() {
  updateFormatIndicator();
  const badge = $('#file-link');
  if (!badge) return;
  const link = activeLink();
  if (!link) {
    badge.hidden = true;
    return;
  }
  badge.hidden = false;
  const name = link.handle.name;
  const label = badge.querySelector('.file-link-name');
  label.textContent = name;
  let stateName = 'synced';
  let title = `Linked to ${name}. ${MOD}S saves to it.`;
  if (link.needsPermission) {
    stateName = 'paused';
    title = `Linked to ${name}. Click to reconnect so changes can be saved and watched.`;
  } else if (link.missing) {
    stateName = 'missing';
    title = `${name} can no longer be found on disk.`;
  } else if (!fileIsInSync(link)) {
    stateName = 'edited';
    title = `Edited since last saved to ${name}. ${MOD}S saves to it.`;
  }
  badge.dataset.state = stateName;
  badge.title = title;
  const status = badge.querySelector('.file-link-state');
  status.textContent =
    stateName === 'synced' ? 'saved to file' : stateName === 'edited' ? 'not saved to file' : stateName === 'paused' ? 'reconnect' : 'file missing';
}

async function refreshActiveLink() {
  const link = activeLink();
  if (!link || link.savedContent !== null) return;
  if ((await permissionState(link.handle, 'read')) !== 'granted') return;
  try {
    const file = await link.handle.getFile();
    const { text, format } = await readFileForEditor(file);
    link.needsPermission = false;
    link.lastModified = file.lastModified;
    link.savedContent = text;
    setDocFormat(activeDoc(), format);
  } catch {
    link.missing = true;
  }
  updateFileBadge();
}

async function openFilePicker() {
  if (fsAccessAvailable()) {
    try {
      const [handle] = await window.showOpenFilePicker({
        multiple: false,
        types: [
          {
            description: 'Markdown',
            accept: { 'text/markdown': ['.md', '.markdown', '.mdx'], 'text/plain': ['.txt'] },
          },
        ],
      });
      const file = await handle.getFile();
      await loadFile(file, handle);
      return;
    } catch (error) {
      if (error && error.name === 'AbortError') return;
      console.warn('showOpenFilePicker failed, falling back', error);
    }
  }
  els.fileInput.click();
}

async function loadFile(file, handle = null) {
  if (!file) return;
  if (file.size > 8 * 1024 * 1024) {
    toast('That file is larger than 8 MB. Large files may slow the preview.', 'error');
  }
  const { text, format } = await readFileForEditor(file);
  flushSave();
  const title = file.name.replace(/\.(md|markdown|mdx|txt)$/i, '') || 'Imported Markdown';
  const doc = makeDoc(title, text, format);
  state.docs.unshift(doc);
  state.activeId = doc.id;
  els.editor.value = text;
  els.title.value = title;
  if (handle) await linkDoc(doc, handle, file, text);
  else updateFileBadge();
  if (format.encoding === 'unknown') {
    toast('This file is not UTF-8 text, so some characters may look wrong. NMD will not save it back.', 'error');
  }
  hideFileBar();
  renderNow();
  updateDocsPanel();
  closePanels();
  persist().catch(() => {});
  toast(handle ? `Opened ${file.name} — ${MOD}S saves to it` : `Opened ${file.name}`);
  startWatching();
}

async function saveMarkdown() {
  const doc = activeDoc();
  if (!doc) return;
  const content = els.editor.value;
  const bytes = markdownBytes(doc, content);
  const filename = `${safeFilename(doc.title)}.md`;
  const link = fileLinks.get(doc.id);

  if (link && docFormat(doc).encoding === 'unknown') {
    // writing UTF-8 bytes into a file saved in another encoding would damage it
    toast('This file is not UTF-8 text, so NMD cannot save it back without damaging it. Choose where to save a copy.', 'error');
  } else if (link) {
    try {
      if (!(await ensurePermission(link.handle, 'readwrite'))) throw new Error('Permission was not given');
      const info = await writeHandle(link.handle, bytes);
      link.lastModified = info.lastModified;
      link.savedContent = content;
      link.needsPermission = false;
      link.missing = false;
      hideFileBar();
      updateFileBadge();
      toast(`Saved to ${link.handle.name}`);
      startWatching();
      return;
    } catch (error) {
      console.warn('Could not write to linked file', error);
      toast(`Could not save to ${link.handle.name}: ${error.message || error}. Choose where to save.`, 'error');
    }
  }

  if (window.showSaveFilePicker) {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: link ? link.handle.name : filename,
        types: [{ description: 'Markdown', accept: { 'text/markdown': ['.md'] } }],
      });
      const info = await writeHandle(handle, bytes);
      fileLinks.set(doc.id, { handle, lastModified: info.lastModified, savedContent: content });
      await saveHandle(doc.id, handle);
      updateFileBadge();
      toast(`Saved to ${handle.name} — ${MOD}S will keep saving there`);
      startWatching();
      return;
    } catch (error) {
      if (error && error.name === 'AbortError') return;
      console.warn('showSaveFilePicker failed, downloading instead', error);
    }
  }

  downloadBlob(new Blob([bytes], { type: 'text/markdown;charset=utf-8' }), filename);
  toast('This browser cannot save back to the file, so a copy was downloaded');
}

/** Click on the badge: reconnect a paused link (needs a user gesture), or save. */
async function onFileBadgeClick() {
  const link = activeLink();
  if (!link) return;
  if (link.needsPermission) {
    if (await ensurePermission(link.handle, 'readwrite')) {
      link.needsPermission = false;
      try {
        const file = await link.handle.getFile();
        const { text, format } = await readFileForEditor(file);
        setDocFormat(activeDoc(), format);
        link.lastModified = file.lastModified;
        if (text !== els.editor.value) {
          link.savedContent = text;
          showFileBar(link, text);
        } else {
          link.savedContent = text;
        }
      } catch {
        link.missing = true;
      }
      updateFileBadge();
      startWatching();
    }
    return;
  }
  saveMarkdown();
}

/* ---------- watching the linked file for changes on disk ---------- */

function startWatching() {
  clearInterval(watchTimer);
  watchTimer = setInterval(checkLinkedFile, 2000);
}

function stopWatching() {
  clearInterval(watchTimer);
  watchTimer = null;
}

async function checkLinkedFile() {
  if (watchBusy || document.visibilityState !== 'visible') return;
  const doc = activeDoc();
  const link = doc && fileLinks.get(doc.id);
  if (!link || link.needsPermission) return;
  watchBusy = true;
  try {
    let file;
    try {
      file = await link.handle.getFile();
    } catch {
      if (!link.missing) {
        link.missing = true;
        updateFileBadge();
      }
      return;
    }
    if (link.missing) {
      link.missing = false;
      updateFileBadge();
    }
    if (file.lastModified === link.lastModified) return;
    const { text, format } = await readFileForEditor(file);
    link.lastModified = file.lastModified;
    if (setDocFormat(doc, format)) {
      // another program rewrote the file with a different line-break style: follow it
      updateFormatIndicator();
      scheduleSave();
    }
    if (text === link.savedContent) return; // touched but unchanged
    if (activeDoc() !== doc) return;
    if (fileIsInSync(link) || els.editor.value === text) {
      applyFileText(doc, link, text);
      toast('Updated from file');
    } else {
      showFileBar(link, text);
    }
  } finally {
    watchBusy = false;
  }
}

function applyFileText(doc, link, text) {
  const top = els.editor.scrollTop;
  const caret = els.editor.selectionStart;
  els.editor.value = text;
  els.editor.scrollTop = top;
  els.editor.selectionStart = els.editor.selectionEnd = Math.min(caret, text.length);
  link.savedContent = text;
  doc.content = text;
  doc.updatedAt = Date.now();
  dirty = true;
  scheduleSave();
  renderNow();
  hideFileBar();
  updateFileBadge();
}

let pendingFileText = null;

function showFileBar(link, text) {
  pendingFileText = text;
  const bar = $('#file-bar');
  bar.querySelector('.file-bar-text').textContent = `${link.handle.name} changed on disk.`;
  bar.hidden = false;
}

function hideFileBar() {
  pendingFileText = null;
  const bar = $('#file-bar');
  if (bar) bar.hidden = true;
}

function insertImageFile(file) {
  if (!file) return;
  if (file.size > 2 * 1024 * 1024) {
    toast('Images larger than 2 MB are not embedded. Use a link instead.', 'error');
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    const alt = file.name ? file.name.replace(/\.[^.]+$/, '') : 'image';
    const snippet = `![${alt}](${reader.result})`;
    insertAtCursor(snippet);
    toast('Image embedded in the document');
  };
  reader.readAsDataURL(file);
}

/* ------------------------------------------------------------------ */
/* editor actions                                                      */
/* ------------------------------------------------------------------ */

function notifyInput() {
  els.editor.dispatchEvent(new Event('input', { bubbles: true }));
}

function replaceRange(start, end, text, selectStart, selectEnd) {
  els.editor.setRangeText(text, start, end, 'end');
  if (typeof selectStart === 'number') {
    els.editor.selectionStart = selectStart;
    els.editor.selectionEnd = typeof selectEnd === 'number' ? selectEnd : selectStart;
  }
  els.editor.focus();
  notifyInput();
  updateCursor();
}

function wrapSelection(before, after, placeholder) {
  const start = els.editor.selectionStart;
  const end = els.editor.selectionEnd;
  const selected = els.editor.value.slice(start, end) || placeholder;
  const text = before + selected + after;
  replaceRange(start, end, text, start + before.length, start + before.length + selected.length);
}

function insertAtCursor(text, selectOffsetStart, selectOffsetEnd) {
  const start = els.editor.selectionStart;
  const end = els.editor.selectionEnd;
  const base = start + (typeof selectOffsetStart === 'number' ? selectOffsetStart : text.length);
  replaceRange(
    start,
    end,
    text,
    base,
    typeof selectOffsetEnd === 'number' ? start + selectOffsetEnd : base
  );
}

function selectedLineRange() {
  const value = els.editor.value;
  const start = els.editor.selectionStart;
  const end = els.editor.selectionEnd;
  const lineStart = value.lastIndexOf('\n', start - 1) + 1;
  let lineEnd = value.indexOf('\n', end);
  if (lineEnd === -1) lineEnd = value.length;
  return { lineStart, lineEnd };
}

function stripBlockMarker(line) {
  return line.replace(/^(\s*)(?:[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+\.\s+|>\s?)/, '$1');
}

function prefixSelectedLines(kind) {
  const { lineStart, lineEnd } = selectedLineRange();
  const block = els.editor.value.slice(lineStart, lineEnd);
  const lines = block.split('\n');
  const next = lines.map((line, index) => {
    const indent = (line.match(/^\s*/) || [''])[0];
    const body = stripBlockMarker(line).slice(indent.length);
    if (kind === 'quote') return `${indent}> ${body}`;
    if (kind === 'ul') return `${indent}- ${body}`;
    if (kind === 'ol') return `${indent}${index + 1}. ${body}`;
    if (kind === 'task') return `${indent}- [ ] ${body}`;
    if (kind === 'h1') return `${indent}# ${body}`;
    if (kind === 'h2') return `${indent}## ${body}`;
    return line;
  });
  const text = next.join('\n');
  replaceRange(lineStart, lineEnd, text, lineStart, lineStart + text.length);
}

function insertTable() {
  const table = [
    '| Column | Column | Column |',
    '| :--- | :--- | :--- |',
    '| Cell | Cell | Cell |',
    '| Cell | Cell | Cell |',
  ].join('\n');
  insertAtCursor(`\n${table}\n`);
}

function insertCodeBlock() {
  const start = els.editor.selectionStart;
  const end = els.editor.selectionEnd;
  const selected = els.editor.value.slice(start, end);
  const text = `\`\`\`\n${selected}\n\`\`\``;
  replaceRange(start, end, text, start + 4, start + 4 + selected.length);
}

function applyFormat(kind) {
  els.editor.focus();
  switch (kind) {
    case 'bold':
      wrapSelection('**', '**', 'bold text');
      break;
    case 'italic':
      wrapSelection('*', '*', 'italic text');
      break;
    case 'strike':
      wrapSelection('~~', '~~', 'struck text');
      break;
    case 'code':
      wrapSelection('`', '`', 'code');
      break;
    case 'link':
      wrapSelection('[', '](https://example.com)', 'link text');
      break;
    case 'image':
      wrapSelection('![', '](https://example.com/image.png)', 'alt text');
      break;
    case 'quote':
    case 'ul':
    case 'ol':
    case 'task':
    case 'h1':
    case 'h2':
      prefixSelectedLines(kind);
      break;
    case 'table':
      insertTable();
      break;
    case 'codeblock':
      insertCodeBlock();
      break;
    case 'hr':
      insertAtCursor('\n\n---\n\n');
      break;
    default:
      break;
  }
}

function handleEditorKeydown(event) {
  const { key, metaKey, ctrlKey, shiftKey, altKey } = event;
  const mod = metaKey || ctrlKey;

  if (key === 'Tab') {
    event.preventDefault();
    const value = els.editor.value;
    const start = els.editor.selectionStart;
    const end = els.editor.selectionEnd;
    const lineStart = value.lastIndexOf('\n', start - 1) + 1;
    let lineEnd = value.indexOf('\n', end);
    if (lineEnd === -1) lineEnd = value.length;

    if (shiftKey) {
      const block = value.slice(lineStart, lineEnd);
      const next = block
        .split('\n')
        .map((line) => line.replace(/^ {1,2}/, ''))
        .join('\n');
      replaceRange(lineStart, lineEnd, next, Math.max(lineStart, start - 2), Math.max(lineStart, end - (block.length - next.length)));
    } else if (start !== end || value.slice(lineStart, start).trim() === '') {
      const block = value.slice(lineStart, lineEnd);
      const next = block.split('\n').map((line) => `  ${line}`).join('\n');
      replaceRange(lineStart, lineEnd, next, start + 2, end + 2 * block.split('\n').length);
    } else {
      insertAtCursor('  ');
    }
    return;
  }

  if (key === 'Enter' && !shiftKey && !mod && !altKey) {
    const value = els.editor.value;
    const pos = els.editor.selectionStart;
    if (pos !== els.editor.selectionEnd) return;
    const lineStart = value.lastIndexOf('\n', pos - 1) + 1;
    const line = value.slice(lineStart, pos);

    const list = line.match(/^(\s*)([-*+]|\d+\.)\s+(\[[ xX]\]\s+)?(.*)$/);
    if (list) {
      const [, indent, marker, task, content] = list;
      if (!content.trim()) {
        event.preventDefault();
        replaceRange(lineStart, pos, '', lineStart, lineStart);
        return;
      }
      const nextMarker = /^\d+\./.test(marker) ? `${parseInt(marker, 10) + 1}.` : marker;
      event.preventDefault();
      insertAtCursor(`\n${indent}${nextMarker} ${task ? '[ ] ' : ''}`);
      return;
    }

    const quote = line.match(/^(\s*>\s?)(.*)$/);
    if (quote && quote[2].trim()) {
      event.preventDefault();
      insertAtCursor(`\n${quote[1]}`);
    }
    return;
  }

  if (mod && !altKey) {
    if (key.toLowerCase() === 'b') {
      event.preventDefault();
      applyFormat('bold');
    } else if (key.toLowerCase() === 'i') {
      event.preventDefault();
      applyFormat('italic');
    } else if (key.toLowerCase() === 'k') {
      event.preventDefault();
      applyFormat('link');
    } else if (key.toLowerCase() === 'e') {
      event.preventDefault();
      applyFormat(shiftKey ? 'codeblock' : 'code');
    }
  }
}

/* ------------------------------------------------------------------ */
/* preview interactions                                                */
/* ------------------------------------------------------------------ */

async function handlePreviewClick(event) {
  const copyCode = event.target.closest('[data-copy-code]');
  if (copyCode) {
    const block = copyCode.closest('.code-block');
    const code = block ? block.querySelector('code') : null;
    if (code) {
      const ok = await copyPlain(code.textContent || '');
      toast(ok ? 'Code copied' : 'Copy failed', ok ? 'info' : 'error');
    }
    return;
  }

  const copyDiagram = event.target.closest('[data-mermaid-copy]');
  if (copyDiagram) {
    const block = copyDiagram.closest('.mermaid-block');
    const source = block ? block.querySelector('.mermaid-source') : null;
    if (source) {
      const ok = await copyPlain(source.textContent || '');
      toast(ok ? 'Diagram source copied' : 'Copy failed', ok ? 'info' : 'error');
    }
    return;
  }

  const savePng = event.target.closest('[data-mermaid-png]');
  if (savePng) {
    const block = savePng.closest('.mermaid-block');
    const svg = block ? block.querySelector('.mermaid-diagram svg') : null;
    const index = block ? [...els.preview.querySelectorAll('.mermaid-block')].indexOf(block) + 1 : 1;
    try {
      await downloadDiagramPng(svg, `${safeFilename(activeDoc() ? activeDoc().title : 'document')}-diagram-${index}.png`);
      toast('Diagram saved as a PNG picture');
    } catch (error) {
      toast(`Could not save the diagram: ${error.message || error}`, 'error');
    }
    return;
  }

  const away = event.target.closest('a[href]');
  if (away && !/^#/i.test(away.getAttribute('href') || '')) {
    // a link to somewhere else: open it in a new tab, so NMD stays where it is
    event.preventDefault();
    window.open(away.href, '_blank', 'noopener,noreferrer');
    return;
  }

  const link = event.target.closest('a[href^="#"]');
  if (link) {
    event.preventDefault();
    const id = decodeURIComponent(link.getAttribute('href').slice(1));
    const target = document.getElementById(id);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      const heading = target.closest('h1,h2,h3,h4,h5,h6') || target;
      if (heading.setAttribute) heading.setAttribute('tabindex', '-1');
      if (heading.focus) heading.focus({ preventScroll: true });
    }
  }
}

function syncGuard() {
  syncingScroll = true;
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      syncingScroll = false;
    })
  );
}

function handlePreviewScroll() {
  if (!restoringScroll && !syncingScroll) lastUserPreviewScroll = performance.now();
  updateOutlineActive();
  if (!state.prefs.syncScroll || syncingScroll || restoringScroll || state.prefs.mode !== 'split' || !lineSync) return;
  const line = lineSync.lineForPreviewOffset(els.previewScroll.scrollTop);
  syncGuard();
  els.editor.scrollTop = lineSync.editorOffsetForLine(line);
}

function handleEditorScroll() {
  if (!state.prefs.syncScroll || syncingScroll || state.prefs.mode !== 'split' || !lineSync) return;
  const line = lineSync.editorTopLine();
  const y = lineSync.previewOffsetForLine(line);
  if (y === null) return;
  syncGuard();
  lastUserPreviewScroll = performance.now();
  els.previewScroll.scrollTop = y;
}

/** Click a block in the preview → put the editor caret on that block's source line. */
function handlePreviewJump(event) {
  if (state.prefs.mode !== 'split') return;
  if (event.target.closest('a, button, input, summary, .mermaid-diagram svg a')) return;
  if (window.getSelection && String(window.getSelection()).length) return; // user is selecting text
  const block = event.target.closest('[data-line]');
  if (!block || !els.preview.contains(block)) return;
  const line = Number(block.getAttribute('data-line'));
  if (!Number.isFinite(line)) return;
  const value = els.editor.value;
  let pos = 0;
  for (let i = 0; i < line && pos !== -1; i += 1) pos = value.indexOf('\n', pos) + (pos === -1 ? 0 : 1);
  if (pos < 0) pos = value.length;
  els.editor.focus({ preventScroll: true });
  els.editor.setSelectionRange(pos, pos);
  if (lineSync) {
    syncGuard();
    els.editor.scrollTop = Math.max(0, lineSync.editorOffsetForLine(line) - els.editor.clientHeight * 0.25);
  }
  updateCursor();
  block.classList.add('jump-flash');
  setTimeout(() => block.classList.remove('jump-flash'), 650);
}

/* ------------------------------------------------------------------ */
/* task boxes: tick on the formatted side, the Markdown follows        */
/* ------------------------------------------------------------------ */

function handleTaskToggle(event) {
  const box = event.target.closest('input.task-list-item-checkbox');
  if (!box || !els.preview.contains(box)) return;
  const item = box.closest('li[data-line]');
  const line = item ? Number(item.getAttribute('data-line')) : NaN;
  const next = toggleTaskMarker(els.editor.value, line);
  if (!next.changed) {
    renderNow(); // the source line is not a task item after all: put the box back as it was
    return;
  }
  // Replace the marker the way typing does, so ⌘Z takes the tick back.
  els.editor.focus({ preventScroll: true });
  const caretStart = els.editor.selectionStart;
  const caretEnd = els.editor.selectionEnd;
  els.editor.setSelectionRange(next.start, next.end);
  if (!document.execCommand('insertText', false, next.mark)) {
    els.editor.setRangeText(next.mark, next.start, next.end); // not undoable, but always works
    notifyInput();
  }
  // the marker is the same length as before, so the typing position is unchanged
  els.editor.setSelectionRange(caretStart, caretEnd);
  updateCursor();
  // A click with the keyboard carries detail 0: keep focus on the box so Tab still works.
  // A mouse click (detail 1 or more) leaves focus in the editor for continued typing.
  if (event.detail === 0) taskFocusLine = line;
}

function restoreFocusAfterRender() {
  if (taskFocusLine !== null) {
    const line = taskFocusLine;
    taskFocusLine = null;
    const box = els.preview.querySelector(`li[data-line="${line}"] input.task-list-item-checkbox`);
    if (box) box.focus({ preventScroll: true });
    return;
  }
  if (refocusEditorAfterRender) {
    refocusEditorAfterRender = false;
    if (state.prefs.mode !== 'read') els.editor.focus({ preventScroll: true });
  }
}

/* ------------------------------------------------------------------ */
/* exports                                                             */
/* ------------------------------------------------------------------ */

function currentFilename(extension) {
  const doc = activeDoc();
  return `${safeFilename(doc ? doc.title : 'document')}.${extension}`;
}

function exportHtml() {
  const doc = activeDoc();
  const html = buildStandaloneHtml({
    title: doc ? doc.title : 'Markdown document',
    bodyHtml: cleanRenderedHtml(els.preview.innerHTML),
    previewCss: `${brandCss}\n${previewCss}`,
    katexCss,
  });
  downloadText(html, currentFilename('html'), 'text/html;charset=utf-8');
  toast('Standalone HTML downloaded');
}

function exportWord() {
  const doc = activeDoc();
  const html = buildWordDocument({
    title: doc ? doc.title : 'Markdown document',
    bodyHtml: cleanRenderedHtml(els.preview.innerHTML),
  });
  downloadText(html, currentFilename('doc'), 'application/msword;charset=utf-8');
  toast('Word document downloaded (.doc)');
}

function exportMarkdown() {
  const doc = activeDoc();
  downloadBlob(new Blob([markdownBytes(doc, els.editor.value)], { type: 'text/markdown;charset=utf-8' }), currentFilename('md'));
  toast('Markdown downloaded');
}

function exportText() {
  downloadText(els.preview.innerText, currentFilename('txt'), 'text/plain;charset=utf-8');
  toast('Plain text downloaded');
}

async function copyMarkdown() {
  const ok = await copyPlain(els.editor.value);
  toast(ok ? 'Markdown copied' : 'Copy failed', ok ? 'info' : 'error');
}

async function copyHtml() {
  const ok = await copyRich(cleanRenderedHtml(els.preview.innerHTML), els.preview.innerText);
  toast(ok ? 'Rendered HTML copied' : 'Copy failed', ok ? 'info' : 'error');
}

async function copyText() {
  const ok = await copyPlain(els.preview.innerText);
  toast(ok ? 'Rendered text copied' : 'Copy failed', ok ? 'info' : 'error');
}

function printDocument() {
  flushSave();
  window.print();
}

/* ------------------------------------------------------------------ */
/* panels / menus                                                      */
/* ------------------------------------------------------------------ */

function openPanel(panel) {
  closeMenus();
  closePanels();
  if (!panel) return;
  panel.classList.add('open');
  panel.setAttribute('aria-hidden', 'false');
  els.scrim.hidden = false;
  if (panel === els.panelDocs) {
    updateDocsPanel();
    setTimeout(() => {
      if (panel.classList.contains('open')) els.docSearch.focus(); // skip if it was closed meanwhile
    }, 60);
  }
}

function closePanels() {
  [els.panelDocs, els.panelOutline].forEach((panel) => {
    if (!panel) return;
    panel.classList.remove('open');
    panel.setAttribute('aria-hidden', 'true');
  });
  els.scrim.hidden = true;
  renamingId = null;
}

function togglePanel(panel) {
  if (panel.classList.contains('open')) closePanels();
  else openPanel(panel);
}

function closeMenus() {
  $$('.menu').forEach((menu) => {
    menu.hidden = true;
  });
  $$('[aria-expanded="true"]').forEach((button) => button.setAttribute('aria-expanded', 'false'));
}

function toggleMenu(buttonId, menuId) {
  const button = $(`#${buttonId}`);
  const menu = $(`#${menuId}`);
  if (!menu) return;
  const willOpen = menu.hidden;
  closeMenus();
  if (willOpen) {
    menu.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    const first = menu.querySelector('button');
    if (first) first.focus();
  }
}

function openModal(id) {
  closeMenus();
  closePanels();
  $$('.modal-layer').forEach((layer) => {
    layer.hidden = true;
  });
  const layer = $(`#${id}`);
  if (layer) {
    layer.hidden = false;
    const focusable = layer.querySelector('button, input, [tabindex]');
    if (focusable) setTimeout(() => focusable.focus(), 30);
  }
}

function closeModals() {
  $$('.modal-layer').forEach((layer) => {
    layer.hidden = true;
  });
}

function askConfirm({ title, message, confirmLabel = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    const layer = document.createElement('div');
    layer.className = 'modal-layer';
    layer.innerHTML = `
      <div class="modal-backdrop" data-confirm-cancel></div>
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
        <div class="modal-head"><h2 id="confirm-title"></h2>
          <button type="button" class="icon-btn" data-confirm-cancel aria-label="Close">${icon('x')}</button>
        </div>
        <div class="modal-body prose"><p></p></div>
        <div class="modal-foot">
          <button type="button" class="btn" data-confirm-cancel>Cancel</button>
          <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-confirm-ok></button>
        </div>
      </div>`;
    layer.querySelector('h2').textContent = title;
    layer.querySelector('.modal-body p').textContent = message;
    layer.querySelector('[data-confirm-ok]').textContent = confirmLabel;
    document.body.appendChild(layer);

    const finish = (value) => {
      layer.remove();
      document.removeEventListener('keydown', onKey);
      resolve(value);
    };
    const onKey = (event) => {
      if (event.key === 'Escape') finish(false);
      if (event.key === 'Enter') finish(true);
    };
    document.addEventListener('keydown', onKey);
    layer.querySelectorAll('[data-confirm-cancel]').forEach((node) => {
      node.addEventListener('click', () => finish(false));
    });
    layer.querySelector('[data-confirm-ok]').addEventListener('click', () => finish(true));
    layer.querySelector('[data-confirm-ok]').focus();
  });
}

/* ------------------------------------------------------------------ */
/* toasts                                                              */
/* ------------------------------------------------------------------ */

function toast(message, kind = 'info') {
  if (!els.toasts) return;
  const node = document.createElement('div');
  node.className = `toast${kind === 'error' ? ' error' : ''}`;
  node.innerHTML = `<span class="toast-icon">${icon(kind === 'error' ? 'x' : 'check', 14)}</span><span></span>`;
  node.querySelector('span:last-child').textContent = message;
  const id = ++toastId;
  node.dataset.id = String(id);
  els.toasts.appendChild(node);
  setTimeout(() => {
    node.style.opacity = '0';
    node.style.transform = 'translateY(4px)';
    node.style.transition = 'opacity 160ms, transform 160ms';
    setTimeout(() => node.remove(), 200);
  }, 2600);
}

/* ------------------------------------------------------------------ */
/* static panels                                                       */
/* ------------------------------------------------------------------ */

function buildStaticPanels() {
  const shortcuts = [
    ['Save document', `${MOD}S`],
    ['Open file', `${MOD}O`],
    ['Print / Save as PDF', `${MOD}P`],
    ['Bold', `${MOD}B`],
    ['Italic', `${MOD}I`],
    ['Link', `${MOD}K`],
    ['Inline code', `${MOD}E`],
    ['Code block', `${MOD}⇧E`],
    ['Shortcuts', `${MOD}/`],
    ['Close menu or panel', 'Esc'],
    ['Indent / outdent', 'Tab / ⇧Tab'],
  ];
  const grid = $('#shortcut-grid');
  if (grid) {
    grid.innerHTML = '';
    shortcuts.forEach(([label, keys]) => {
      const name = document.createElement('div');
      name.className = 'shortcut-label';
      name.textContent = label;
      const kbd = document.createElement('kbd');
      kbd.textContent = keys;
      grid.append(name, kbd);
    });
  }

  const cheats = [
    ['Heading', '# Heading'],
    ['Bold', '**bold**'],
    ['Italic', '*italic*'],
    ['Strikethrough', '~~struck~~'],
    ['Link', '[text](https://example.com)'],
    ['Image', '![alt](image.png)'],
    ['Inline code', '`code`'],
    ['Code block', '```js\nconsole.log("hi")\n```'],
    ['Quote', '> quoted text'],
    ['Bullet list', '- item'],
    ['Numbered list', '1. item'],
    ['Task list', '- [ ] task'],
    ['Table', '| A | B |\n| --- | --- |\n| 1 | 2 |'],
    ['Math inline', '$E = mc^2$'],
    ['Math display', '$$\n\\int_0^1 x\\,dx\n$$'],
    ['Mermaid', '```mermaid\nflowchart LR\n  A --> B\n```'],
    ['Footnote', 'Text[^1]\n\n[^1]: Note'],
    ['Rule', '---'],
  ];
  const cheatGrid = $('#cheat-grid');
  if (cheatGrid) {
    cheatGrid.innerHTML = '';
    cheats.forEach(([label, snippet]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'cheat-item';
      const code = document.createElement('code');
      code.textContent = snippet.split('\n')[0] + (snippet.includes('\n') ? ' …' : '');
      const name = document.createElement('span');
      name.textContent = label;
      button.append(code, name);
      button.addEventListener('click', () => {
        insertAtCursor(snippet);
        closeModals();
      });
      cheatGrid.appendChild(button);
    });
  }
}

function localizeShortcutLabels() {
  if (IS_MAC) return;
  $$('kbd, [title]').forEach((node) => {
    if (!node.textContent && !node.getAttribute('title')) return;
    const update = (value) =>
      value
        .replace(/⌘⇧/g, 'Ctrl+Shift+')
        .replace(/⌘/g, 'Ctrl+')
        .replace(/⇧/g, 'Shift+');
    if (node.textContent.includes('⌘') || node.textContent.includes('⇧')) {
      node.textContent = update(node.textContent);
    }
    const title = node.getAttribute('title');
    if (title && (title.includes('⌘') || title.includes('⇧'))) {
      node.setAttribute('title', update(title));
    }
  });
}

/* ------------------------------------------------------------------ */
/* pending import                                                      */
/* ------------------------------------------------------------------ */

async function consumePending() {
  try {
    const pending = await loadPending();
    if (!pending || typeof pending.content !== 'string') return;
    await clearPending();
    const title = pending.title || 'Imported Markdown';
    const existing = state.docs.find((doc) => doc.title === title && doc.content === pending.content);
    const doc = existing || makeDoc(title, pending.content);
    const isNew = !existing;
    if (isNew) state.docs.unshift(doc);
    state.activeId = doc.id;
    if (pending.mode && ['split', 'write', 'read'].includes(pending.mode)) {
      state.prefs.mode = pending.mode;
    }
    els.editor.value = doc.content;
    els.title.value = doc.title;
    applyMode();
    applySplit();
    renderNow();
    updateDocsPanel();
    updateFileBadge();
    refreshActiveLink();
    hideFileBar();
    if (isNew) persist().catch(() => {});
    toast(isNew ? `Opened ${doc.title}` : `${doc.title} is already open`);
  } catch (error) {
    console.warn('pending import failed', error);
  }
}

/* ------------------------------------------------------------------ */
/* divider                                                             */
/* ------------------------------------------------------------------ */

function initDivider() {
  const divider = els.divider;
  let dragging = false;
  let moveHandler = null;
  let upHandler = null;

  const orientation = () => (window.matchMedia('(max-width: 900px)').matches ? 'vertical' : 'horizontal');

  divider.addEventListener('dblclick', () => {
    state.prefs.split = 50;
    applySplit();
    persist().catch(() => {});
  });

  divider.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const step = event.shiftKey ? 5 : 1;
    const delta = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -step : step;
    state.prefs.split = Math.min(74, Math.max(26, state.prefs.split + delta));
    applySplit();
    persist().catch(() => {});
  });

  divider.addEventListener('pointerdown', (event) => {
    if (state.prefs.mode !== 'split') return;
    event.preventDefault();
    dragging = true;
    divider.classList.add('dragging');
    document.body.classList.add('resizing');
    divider.setPointerCapture(event.pointerId);

    moveHandler = (moveEvent) => {
      if (!dragging) return;
      const rect = els.workspace.getBoundingClientRect();
      const ratio =
        orientation() === 'vertical'
          ? ((moveEvent.clientY - rect.top) / rect.height) * 100
          : ((moveEvent.clientX - rect.left) / rect.width) * 100;
      state.prefs.split = Math.min(74, Math.max(26, ratio));
      applySplit();
    };
    upHandler = () => {
      dragging = false;
      divider.classList.remove('dragging');
      document.body.classList.remove('resizing');
      window.removeEventListener('pointermove', moveHandler);
      window.removeEventListener('pointerup', upHandler);
      persist().catch(() => {});
    };
    window.addEventListener('pointermove', moveHandler);
    window.addEventListener('pointerup', upHandler);
  });
}

/* ------------------------------------------------------------------ */
/* events                                                              */
/* ------------------------------------------------------------------ */

function bindEvents() {
  els.editor.addEventListener('input', () => {
    touchActiveDoc();
    scheduleRender();
    if (activeLink()) updateFileBadge();
    if (lineSync) lineSync.invalidate();
  });
  $('#file-link').addEventListener('click', onFileBadgeClick);
  $('#file-bar-reload').addEventListener('click', () => {
    const doc = activeDoc();
    const link = activeLink();
    if (doc && link && pendingFileText !== null) applyFileText(doc, link, pendingFileText);
    toast('Reloaded from file');
  });
  $('#file-bar-keep').addEventListener('click', () => {
    // keep the local version; the next ⌘S overwrites the file with it
    const link = activeLink();
    if (link && pendingFileText !== null) link.savedContent = pendingFileText;
    hideFileBar();
    updateFileBadge();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      checkLinkedFile();
      consumePending(); // the reader's Edit button sends the file here and then brings this tab forward
    }
  });
  els.editor.addEventListener('keydown', handleEditorKeydown);
  els.editor.addEventListener('scroll', handleEditorScroll);
  els.editor.addEventListener('keyup', updateCursor);
  els.editor.addEventListener('click', updateCursor);
  els.editor.addEventListener('select', updateCursor);
  els.editor.addEventListener('paste', (event) => {
    const items = [...(event.clipboardData ? event.clipboardData.items : [])];
    const image = items.find((item) => item.type.startsWith('image/'));
    if (image) {
      event.preventDefault();
      insertImageFile(image.getAsFile());
    }
  });

  els.title.addEventListener('input', () => {
    const doc = activeDoc();
    if (!doc) return;
    doc.title = els.title.value.trim() || 'Untitled';
    doc.updatedAt = Date.now();
    dirty = true;
    updateSaveState('saving');
    scheduleSave();
    updateDocsPanel();
  });
  els.title.addEventListener('blur', () => {
    const doc = activeDoc();
    if (doc && els.title.value !== doc.title) els.title.value = doc.title;
  });
  els.title.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      els.editor.focus();
    }
  });

  els.previewScroll.addEventListener('scroll', handlePreviewScroll, { passive: true });
  els.preview.addEventListener('click', handlePreviewClick);
  els.preview.addEventListener('click', handlePreviewJump);
  els.preview.addEventListener('click', handleTaskToggle);
  lineSync = createLineSync({ editor: els.editor, previewScroll: els.previewScroll, preview: els.preview });
  window.__MDLIVE_LINESYNC__ = lineSync;
  const resync = () => lineSync && lineSync.invalidate();
  window.addEventListener('resize', resync);
  new ResizeObserver(resync).observe(els.editor);

  $('#mode-switch').addEventListener('click', (event) => {
    const button = event.target.closest('[data-mode]');
    if (!button) return;
    state.prefs.mode = button.dataset.mode;
    applyMode();
    persist().catch(() => {});
  });

  els.formatToolbar.addEventListener('click', (event) => {
    const button = event.target.closest('[data-format]');
    if (button) applyFormat(button.dataset.format);
  });

  $('#btn-docs').addEventListener('click', () => togglePanel(els.panelDocs));
  $('#btn-outline').addEventListener('click', () => togglePanel(els.panelOutline));
  $('#btn-new-doc').addEventListener('click', newDocument);
  $('#btn-open-file').addEventListener('click', openFilePicker);
  $('#btn-export').addEventListener('click', () => toggleMenu('btn-export', 'menu-export'));
  $('#btn-copy').addEventListener('click', () => toggleMenu('btn-copy', 'menu-copy'));
  $('#btn-theme').addEventListener('click', () => toggleMenu('btn-theme', 'menu-theme'));
  $('#btn-more').addEventListener('click', () => toggleMenu('btn-more', 'menu-more'));

  els.scrim.addEventListener('click', closePanels);
  $$('[data-close-panel]').forEach((button) => button.addEventListener('click', closePanels));
  $$('[data-close-modal]').forEach((button) => button.addEventListener('click', closeModals));

  els.docSearch.addEventListener('input', updateDocsPanel);
  els.docList.addEventListener('click', (event) => {
    const item = event.target.closest('.doc-item');
    if (!item) return;
    const actionButton = event.target.closest('[data-doc-action]');
    if (actionButton) {
      event.stopPropagation();
      const id = item.dataset.id;
      if (actionButton.dataset.docAction === 'rename') startRename(id);
      else if (actionButton.dataset.docAction === 'duplicate') duplicateDoc(id);
      else if (actionButton.dataset.docAction === 'delete') deleteDoc(id);
      return;
    }
    if (event.target.closest('.doc-rename')) return;
    selectDoc(item.dataset.id);
  });
  els.docList.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const item = event.target.closest('.doc-item');
    if (item && event.target === item) {
      event.preventDefault();
      selectDoc(item.dataset.id);
    }
  });
  els.docList.addEventListener('dblclick', (event) => {
    const item = event.target.closest('.doc-item');
    if (item && !event.target.closest('[data-doc-action]')) startRename(item.dataset.id);
  });

  els.outlineList.addEventListener('click', (event) => {
    const button = event.target.closest('.outline-item');
    if (!button) return;
    const target = document.getElementById(button.dataset.id);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      button.classList.add('active');
    }
  });

  $('#file-input').addEventListener('change', async (event) => {
    const file = event.target.files && event.target.files[0];
    event.target.value = '';
    if (file) await loadFile(file, null);
  });

  $$('[data-theme-option]').forEach((button) => {
    button.addEventListener('click', () => {
      state.prefs.theme = button.dataset.themeOption;
      applyTheme();
      updateThemeChecks();
      closeMenus();
      renderNow();
      persist().catch(() => {});
    });
  });

  document.addEventListener('click', (event) => {
    const action = event.target.closest('[data-action]');
    if (action) {
      const name = action.dataset.action;
      closeMenus();
      if (name === 'export-md') exportMarkdown();
      else if (name === 'export-html') exportHtml();
      else if (name === 'export-doc') exportWord();
      else if (name === 'export-txt') exportText();
      else if (name === 'print') printDocument();
      else if (name === 'copy-md') copyMarkdown();
      else if (name === 'copy-html') copyHtml();
      else if (name === 'copy-text') copyText();
      else if (name === 'open') openFilePicker();
      else if (name === 'save') saveMarkdown();
      else if (name === 'save-as') exportMarkdown();
      else if (name === 'toggle-sync') {
        state.prefs.syncScroll = !state.prefs.syncScroll;
        updateSyncCheck();
        persist().catch(() => {});
        toast(state.prefs.syncScroll ? 'Scroll sync on' : 'Scroll sync off');
      } else if (name === 'fullscreen') {
        if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
        else document.exitFullscreen().catch(() => {});
      } else if (name === 'shortcuts') openModal('modal-shortcuts');
      else if (name === 'cheatsheet') openModal('modal-cheatsheet');
      else if (name === 'about') openModal('modal-about');
      else if (name === 'reset') {
        askConfirm({
          title: 'Reset this document?',
          message: 'The document content will be cleared. The title stays the same.',
          confirmLabel: 'Reset',
          danger: true,
        }).then((ok) => {
          if (!ok) return;
          els.editor.value = '';
          touchActiveDoc();
          renderNow();
          els.editor.focus();
        });
      }
      return;
    }

    if (!event.target.closest('.menu-wrap')) closeMenus();
  });

  document.addEventListener('keydown', (event) => {
    const mod = event.metaKey || event.ctrlKey;
    if (event.key === 'Escape') {
      closeMenus();
      closePanels();
      closeModals();
      return;
    }
    if (!mod) return;
    const tag = (event.target.tagName || '').toLowerCase();
    const typing = tag === 'input' || tag === 'textarea';
    const key = event.key.toLowerCase();
    if (key === 's') {
      event.preventDefault();
      saveMarkdown();
      return;
    }
    if (key === 'o') {
      event.preventDefault();
      openFilePicker();
      return;
    }
    if (key === 'p') {
      event.preventDefault();
      printDocument();
      return;
    }
    if (key === '/') {
      event.preventDefault();
      openModal('modal-shortcuts');
      return;
    }
    if (typing) return;
    if (key === 'b') {
      event.preventDefault();
      applyFormat('bold');
    } else if (key === 'i') {
      event.preventDefault();
      applyFormat('italic');
    } else if (key === 'k') {
      event.preventDefault();
      applyFormat('link');
    } else if (key === 'e') {
      event.preventDefault();
      applyFormat(event.shiftKey ? 'codeblock' : 'code');
    }
  });

  window.addEventListener('beforeunload', (event) => {
    if (!dirty) return;
    event.preventDefault();
    event.returnValue = '';
  });

  window.addEventListener('pagehide', flushSave);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushSave();
  });

  /* drag and drop */
  window.addEventListener('dragenter', (event) => {
    if (!event.dataTransfer || !event.dataTransfer.types.includes('Files')) return;
    dragDepth += 1;
    document.body.classList.add('dragging');
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) document.body.classList.remove('dragging');
  });
  window.addEventListener('dragover', (event) => {
    if (event.dataTransfer && event.dataTransfer.types.includes('Files')) {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
    }
  });
  window.addEventListener('drop', async (event) => {
    if (!event.dataTransfer || !event.dataTransfer.files.length) return;
    event.preventDefault();
    dragDepth = 0;
    document.body.classList.remove('dragging');
    const files = [...event.dataTransfer.files];
    // ask for file handles synchronously: DataTransfer items are only readable during the event
    const handlePromises = [...event.dataTransfer.items]
      .filter((item) => item.kind === 'file')
      .map((item) => handleFromDropItem(item));
    const image = files.find((file) => file.type.startsWith('image/'));
    if (image) {
      insertImageFile(image);
      return;
    }
    const docIndex = files.findIndex((file) => /\.(md|markdown|mdx|txt)$/i.test(file.name));
    const doc = docIndex >= 0 ? files[docIndex] : null;
    if (doc) {
      const handles = await Promise.all(handlePromises);
      const handle = handles.find((h) => h && h.name === doc.name) || null;
      await loadFile(doc, handle);
    } else {
      toast('Drop a .md, .markdown, .mdx or .txt file', 'error');
    }
  });

  initDivider();

  /* system theme changes */
  const media = matchMedia('(prefers-color-scheme: dark)');
  media.addEventListener('change', () => {
    if (state.prefs.theme !== 'system') return;
    applyTheme();
    renderNow();
  });
}

/* ------------------------------------------------------------------ */
/* self test                                                           */
/* ------------------------------------------------------------------ */

async function runSelftest() {
  const errors = [];
  window.addEventListener('error', (event) => errors.push(String(event.message)));
  els.editor.value = selftestMd;
  renderNow();

  const started = Date.now();
  while (Date.now() - started < 9000) {
    const pending = $('.diagram-pending', els.preview);
    const svg = $('.mermaid-diagram svg', els.preview);
    const failed = $('.diagram-error', els.preview);
    if (!pending || svg || failed) break;
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
  await new Promise((resolve) => setTimeout(resolve, 250));

  const count = (selector) => els.preview.querySelectorAll(selector).length;
  const checks = {
    heading: !!els.preview.querySelector('h1#selftest-heading'),
    table: count('.table-wrap table thead th') === 3,
    tableAlignment: count('th.align-right') >= 1,
    taskList: count('input[type="checkbox"]') === 2,
    taskChecked: count('input[type="checkbox"]:checked') === 1,
    footnote: !!els.preview.querySelector('.footnotes') && count('.footnote-ref') >= 1,
    codeHighlight: count('.code-block code.hljs span') >= 1,
    mathInline: count('.math-inline .katex') >= 1,
    mathDisplay: count('.math-block .katex-display') >= 1,
    mermaid: !!els.preview.querySelector('.mermaid-diagram svg'),
    mermaidNoError: count('.diagram-error') === 0,
    headingAnchors: count('.heading-anchor') >= 1,
    noScripts: count('script') === 0,
    noIframe: count('iframe') === 0,
    noOnError: count('[onerror]') === 0,
    noJsLinks: count('a[href^="javascript:"]') === 0,
    noXss: typeof window.__XSS === 'undefined',
    noErrors: errors.length === 0,
  };

  const result = {
    ok: Object.values(checks).every(Boolean),
    checks,
    counts: {
      katex: count('.katex'),
      mermaid: count('.mermaid-diagram svg'),
      code: count('.code-block'),
      headings: count('h1,h2,h3,h4'),
    },
    errors,
    theme: document.documentElement.dataset.theme,
    mode: document.documentElement.dataset.mode,
  };

  const pre = document.createElement('pre');
  pre.id = 'selftest-result';
  pre.textContent = JSON.stringify(result);
  document.body.appendChild(pre);
  document.title = result.ok ? 'SELFTEST_OK' : 'SELFTEST_FAIL';
  window.__MDLIVE_SELFTEST__ = result;
}

/* ------------------------------------------------------------------ */

boot();
