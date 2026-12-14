/* Line-by-line scroll sync between a soft-wrapping <textarea> and the rendered preview.
 * Preview blocks carry data-line (their source line, from markdown-it token.map). For the
 * editor we measure where each source line really starts, using a hidden mirror element that
 * copies the textarea's text metrics, because wrapped lines make "line × line-height" wrong. */

export function createLineSync({ editor, previewScroll, preview }) {
  let lineTops = [0]; // editor pixel offset of each source line start
  let anchors = []; // [{ line, top }] preview offsets of data-line blocks, sorted
  let mirror = null;
  let dirty = true;

  function ensureMirror() {
    if (mirror) return mirror;
    mirror = document.createElement('div');
    mirror.setAttribute('aria-hidden', 'true');
    mirror.style.cssText =
      'position:absolute;left:-99999px;top:0;visibility:hidden;white-space:pre-wrap;overflow-wrap:break-word;';
    document.body.appendChild(mirror);
    return mirror;
  }

  function measureEditor() {
    const cs = getComputedStyle(editor);
    const m = ensureMirror();
    for (const prop of [
      'fontFamily',
      'fontSize',
      'fontWeight',
      'lineHeight',
      'letterSpacing',
      'tabSize',
      'paddingLeft',
      'paddingRight',
      'paddingTop',
      'boxSizing',
      'wordSpacing',
    ]) {
      m.style[prop] = cs[prop];
    }
    // the textarea's content width excludes its scrollbar
    m.style.width = `${editor.clientWidth}px`;
    const lines = editor.value.split('\n');
    const frag = document.createDocumentFragment();
    for (const line of lines) {
      const div = document.createElement('div');
      div.textContent = line.length ? line : '\u200b';
      frag.appendChild(div);
    }
    m.replaceChildren(frag);
    const padTop = parseFloat(cs.paddingTop) || 0;
    lineTops = [...m.children].map((child) => child.offsetTop - padTop);
    if (!lineTops.length) lineTops = [0];
  }

  function measurePreview() {
    const base = preview.getBoundingClientRect().top - previewScroll.getBoundingClientRect().top + previewScroll.scrollTop;
    const seen = new Set();
    anchors = [];
    for (const el of preview.querySelectorAll('[data-line]')) {
      const line = Number(el.getAttribute('data-line'));
      if (!Number.isFinite(line) || seen.has(line)) continue;
      if (el.closest('.footnotes')) continue;
      seen.add(line);
      const top = el.getBoundingClientRect().top - preview.getBoundingClientRect().top + base;
      anchors.push({ line, top });
    }
    anchors.sort((a, b) => a.line - b.line);
    // keep only monotonic tops so interpolation never runs backwards
    const mono = [];
    for (const a of anchors) if (!mono.length || a.top >= mono[mono.length - 1].top) mono.push(a);
    anchors = mono;
  }

  function refresh() {
    if (!editor.clientWidth) return;
    measureEditor();
    measurePreview();
    dirty = false;
  }

  const ensure = () => {
    if (dirty) refresh();
  };

  /** Fractional source line at the top of the editor viewport. */
  function editorTopLine() {
    ensure();
    const y = editor.scrollTop;
    let lo = 0;
    let hi = lineTops.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineTops[mid] <= y) lo = mid;
      else hi = mid - 1;
    }
    const start = lineTops[lo];
    const next = lo + 1 < lineTops.length ? lineTops[lo + 1] : start + 1;
    return lo + Math.min(1, Math.max(0, (y - start) / Math.max(1, next - start)));
  }

  function editorOffsetForLine(line) {
    ensure();
    const i = Math.max(0, Math.min(lineTops.length - 1, Math.floor(line)));
    const start = lineTops[i];
    const next = i + 1 < lineTops.length ? lineTops[i + 1] : start;
    return start + (next - start) * (line - i);
  }

  function previewOffsetForLine(line) {
    ensure();
    if (!anchors.length) return null;
    if (line <= anchors[0].line) return anchors[0].top * (anchors[0].line ? line / anchors[0].line : 0);
    for (let i = 0; i < anchors.length - 1; i += 1) {
      const a = anchors[i];
      const b = anchors[i + 1];
      if (line >= a.line && line < b.line) return a.top + ((b.top - a.top) * (line - a.line)) / (b.line - a.line);
    }
    const last = anchors[anchors.length - 1];
    const endLine = Math.max(last.line + 1, lineTops.length);
    const endTop = previewScroll.scrollHeight;
    return last.top + ((endTop - last.top) * (line - last.line)) / Math.max(1, endLine - last.line);
  }

  function lineForPreviewOffset(y) {
    ensure();
    if (!anchors.length) return 0;
    if (y <= anchors[0].top) return anchors[0].top ? (anchors[0].line * y) / anchors[0].top : 0;
    for (let i = 0; i < anchors.length - 1; i += 1) {
      const a = anchors[i];
      const b = anchors[i + 1];
      if (y >= a.top && y < b.top) return a.line + ((b.line - a.line) * (y - a.top)) / Math.max(1, b.top - a.top);
    }
    const last = anchors[anchors.length - 1];
    const endLine = Math.max(last.line + 1, lineTops.length);
    const span = Math.max(1, previewScroll.scrollHeight - last.top);
    return Math.min(endLine, last.line + ((endLine - last.line) * (y - last.top)) / span);
  }

  return {
    invalidate() {
      dirty = true;
    },
    refresh,
    editorTopLine,
    editorOffsetForLine,
    previewOffsetForLine,
    lineForPreviewOffset,
    get lineTops() {
      ensure();
      return lineTops;
    },
    get anchors() {
      ensure();
      return anchors;
    },
  };
}
