/* Links between in-browser documents and real files on disk (File System Access API).
 * Handles are kept per document in IndexedDB (they cannot go in chrome.storage / localStorage),
 * so "⌘S saves to the file" and "watch for changes" survive a reload. */

const DB_NAME = 'mdlive-files';
const STORE = 'handles';

export const fsAccessAvailable = () =>
  typeof window !== 'undefined' && typeof window.showOpenFilePicker === 'function';

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx(mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const store = t.objectStore(STORE);
    const req = fn(store);
    t.oncomplete = () => {
      db.close();
      resolve(req ? req.result : undefined);
    };
    t.onerror = () => {
      db.close();
      reject(t.error);
    };
  });
}

export async function saveHandle(docId, handle) {
  try {
    await tx('readwrite', (s) => s.put(handle, docId));
  } catch (error) {
    console.warn('[NMD] could not remember file link', error);
  }
}

export async function loadHandle(docId) {
  try {
    return (await tx('readonly', (s) => s.get(docId))) || null;
  } catch {
    return null;
  }
}

export async function forgetHandle(docId) {
  try {
    await tx('readwrite', (s) => s.delete(docId));
  } catch {
    /* ignore */
  }
}

/** Current permission without prompting ('granted' | 'prompt' | 'denied'). */
export async function permissionState(handle, mode = 'read') {
  try {
    return await handle.queryPermission({ mode });
  } catch {
    return 'denied';
  }
}

/** Ask for permission. Must be called from a user gesture when the answer is 'prompt'. */
export async function ensurePermission(handle, mode) {
  const current = await permissionState(handle, mode);
  if (current === 'granted') return true;
  try {
    return (await handle.requestPermission({ mode })) === 'granted';
  } catch {
    return false;
  }
}

export async function writeHandle(handle, text) {
  const writable = await handle.createWritable();
  await writable.write(text instanceof Uint8Array ? text.buffer : text);
  await writable.close();
  const file = await handle.getFile();
  return { lastModified: file.lastModified, size: file.size };
}

/** Get a writable handle from a drop event item, if the browser offers one. */
export async function handleFromDropItem(item) {
  try {
    if (item && typeof item.getAsFileSystemHandle === 'function') {
      const handle = await item.getAsFileSystemHandle();
      if (handle && handle.kind === 'file') return handle;
    }
  } catch {
    /* not offered (e.g. dropped from another app that only gives a File) */
  }
  return null;
}

/* ---------- text format: the marker at the start of a file and its line-break style ----------
 * A <textarea> silently turns every line break into LF and drops a leading byte-order mark (BOM).
 * To save a file back the way it was, the file's own format is remembered per document. */

export const DEFAULT_FORMAT = Object.freeze({ eol: 'LF', bom: false, mixed: false, encoding: 'UTF-8' });

const count = (text, re) => (text.match(re) || []).length;

/** Read a file's bytes. Returns the text for editing (BOM removed, line breaks as LF) and the file's format. */
function describeEol(raw, extra = {}) {
  const crlf = count(raw, /\r\n/g);
  const lf = count(raw, /(?<!\r)\n/g);
  const cr = count(raw, /\r(?!\n)/g);
  let eol = 'LF';
  let mixed = false;
  if (crlf && !lf && !cr) eol = 'CRLF';
  else if (!crlf && !lf && cr) eol = 'CR';
  else if (crlf || cr) {
    // more than one style in the file: keep the most common one and say so
    mixed = true;
    eol = lf >= crlf && lf >= cr ? 'LF' : crlf >= cr ? 'CRLF' : 'CR'; // a tie goes to LF
  }
  return { text: raw.replace(/\r\n?/g, '\n'), format: { eol, mixed, ...extra } };
}

export function decodeFileBytes(buffer) {
  const bytes = new Uint8Array(buffer);
  // UTF-16 files (Windows "Unicode") start with FF FE or FE FF. Read as UTF-8 they are gibberish.
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return describeEol(new TextDecoder('utf-16le').decode(bytes.subarray(2)), { bom: true, encoding: 'UTF-16LE' });
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return describeEol(new TextDecoder('utf-16be').decode(bytes.subarray(2)), { bom: true, encoding: 'UTF-16BE' });
  }
  const bom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const raw = new TextDecoder('utf-8').decode(bom ? bytes.subarray(3) : bytes);
  // U+FFFD means bytes that are not UTF-8: the file uses another encoding (for example TIS-620)
  const encoding = raw.includes('\ufffd') ? 'unknown' : 'UTF-8';
  return describeEol(raw, { bom, encoding });
}

/** Turn editor text into the bytes to write, in the given format. */
export function encodeFileText(text, format = DEFAULT_FORMAT) {
  const lf = String(text).replace(/\r\n?/g, '\n');
  let out = lf;
  if (format.eol === 'CRLF') out = lf.replace(/\n/g, '\r\n');
  else if (format.eol === 'CR') out = lf.replace(/\n/g, '\r');
  if (format.encoding === 'UTF-16LE' || format.encoding === 'UTF-16BE') {
    const little = format.encoding === 'UTF-16LE';
    const bytes = new Uint8Array(2 + out.length * 2);
    bytes[0] = little ? 0xff : 0xfe;
    bytes[1] = little ? 0xfe : 0xff;
    for (let i = 0; i < out.length; i += 1) {
      const code = out.charCodeAt(i);
      bytes[2 + i * 2] = little ? code & 255 : code >> 8;
      bytes[3 + i * 2] = little ? code >> 8 : code & 255;
    }
    return bytes;
  }
  const body = new TextEncoder().encode(out);
  if (!format.bom) return body;
  const bytes = new Uint8Array(3 + body.length);
  bytes.set([0xef, 0xbb, 0xbf]);
  bytes.set(body, 3);
  return bytes;
}

/** Short label for the status bar, e.g. "UTF-8 · CRLF · BOM". */
export function formatLabel(format = DEFAULT_FORMAT) {
  if (format.encoding === 'unknown') return `Not UTF-8 · ${format.eol}`;
  const style = format.mixed ? `mixed → ${format.eol}` : format.eol;
  if (format.encoding === 'UTF-16LE' || format.encoding === 'UTF-16BE') return `UTF-16 · ${style}`;
  return `UTF-8 · ${style}${format.bom ? ' · BOM' : ''}`;
}
