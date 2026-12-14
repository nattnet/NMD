const STATE_KEY = 'mdlive.state';
const PENDING_KEY = 'mdlive.pending';
const PREFS_MIRROR = 'mdlive.prefs';

export const DEFAULT_PREFS = {
  theme: 'system',
  mode: 'split',
  split: 50,
  syncScroll: true,
  fontSize: 14,
};

const hasChromeStorage = () =>
  typeof chrome !== 'undefined' && !!(chrome.storage && chrome.storage.local);

function storageArea() {
  return hasChromeStorage() ? chrome.storage.local : null;
}

async function getKey(key) {
  const area = storageArea();
  if (area) {
    const result = await area.get(key);
    return result ? result[key] : undefined;
  }
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : undefined;
  } catch {
    return undefined;
  }
}

async function setKeys(values) {
  const area = storageArea();
  if (area) {
    await area.set(values);
    return;
  }
  for (const [key, value] of Object.entries(values)) {
    localStorage.setItem(key, JSON.stringify(value));
  }
}

async function removeKey(key) {
  const area = storageArea();
  if (area) {
    await area.remove(key);
    return;
  }
  localStorage.removeItem(key);
}

export function uid(prefix = 'd') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function makeDoc(title, content, overrides = {}) {
  const now = Date.now();
  return {
    id: uid(),
    title: title || 'Untitled',
    content: content || '',
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

export function normalizeState(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.docs)) return null;
  const docs = raw.docs
    .filter((doc) => doc && typeof doc.id === 'string')
    .map((doc) => ({
      id: doc.id,
      title: typeof doc.title === 'string' && doc.title.trim() ? doc.title : 'Untitled',
      content: typeof doc.content === 'string' ? doc.content : '',
      createdAt: Number(doc.createdAt) || Date.now(),
      updatedAt: Number(doc.updatedAt) || Date.now(),
      // how the file was written on disk, so saving keeps it (see lib/filelinks.js)
      eol: ['CRLF', 'CR', 'LF'].includes(doc.eol) ? doc.eol : 'LF',
      bom: doc.bom === true,
      mixed: doc.mixed === true,
      encoding: ['UTF-16LE', 'UTF-16BE', 'unknown'].includes(doc.encoding) ? doc.encoding : 'UTF-8',
    }));
  if (!docs.length) return null;
  const prefs = { ...DEFAULT_PREFS, ...(raw.prefs || {}) };
  if (!['light', 'dark', 'system'].includes(prefs.theme)) prefs.theme = 'system';
  if (!['split', 'write', 'read'].includes(prefs.mode)) prefs.mode = 'split';
  prefs.split = Math.min(72, Math.max(28, Number(prefs.split) || 50));
  prefs.fontSize = Math.min(20, Math.max(12, Number(prefs.fontSize) || 14));
  prefs.syncScroll = prefs.syncScroll !== false;
  const activeId = docs.some((doc) => doc.id === raw.activeId) ? raw.activeId : docs[0].id;
  return { version: 1, docs, activeId, prefs };
}

export async function loadState() {
  const raw = await getKey(STATE_KEY);
  return normalizeState(raw);
}

export async function saveState(state) {
  const payload = {
    version: 1,
    docs: state.docs,
    activeId: state.activeId,
    prefs: state.prefs,
    savedAt: Date.now(),
  };
  await setKeys({ [STATE_KEY]: payload });
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(PREFS_MIRROR, JSON.stringify(state.prefs));
    } catch {
      /* quota is not fatal for the mirror */
    }
  }
}

export async function loadPending() {
  return getKey(PENDING_KEY);
}

export async function setPending(value) {
  await setKeys({ [PENDING_KEY]: value });
}

export async function clearPending() {
  await removeKey(PENDING_KEY);
}

export function readPrefsMirror() {
  try {
    const raw = localStorage.getItem(PREFS_MIRROR);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export const isExtension = () => hasChromeStorage();
