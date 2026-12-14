import MarkdownIt from 'markdown-it';
import footnote from 'markdown-it-footnote';
import taskLists from 'markdown-it-task-lists';
import katex from 'katex';
import hljs from 'highlight.js';
import DOMPurify from 'dompurify';
import { full as emoji } from 'markdown-it-emoji';
import mark from 'markdown-it-mark';
import { icon } from '../app/icons.js';

/* ------------------------------------------------------------------ */
/* escaping helpers                                                    */
/* ------------------------------------------------------------------ */

export function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function escapeAttr(value) {
  return escapeHtml(value).replace(/'/g, '&#39;');
}

/* ------------------------------------------------------------------ */
/* markdown-it instance                                                */
/* ------------------------------------------------------------------ */

const md = new MarkdownIt({
  html: true,
  linkify: true,
  typographer: false,
  breaks: false,
});

md.use(footnote);
// label:false — the plugin's label mode re-emits the raw item text, duplicating inline markup.
md.use(taskLists, { enabled: false, label: false });
md.use(mark); // ==highlighted text==
md.use(emoji); // :rocket: → 🚀 (names bundled; nothing is fetched)

/* ------------------------------------------------------------------ */
/* math ($...$ and $$...$$)                                            */
/* ------------------------------------------------------------------ */

function isValidDelim(state, pos) {
  const prevChar = pos > 0 ? state.src.charCodeAt(pos - 1) : -1;
  const nextChar = pos + 1 <= state.posMax ? state.src.charCodeAt(pos + 1) : -1;
  const isSpace = (c) => c === 0x20 || c === 0x09 || c === 0x0a;
  // Opening $ must not be followed by whitespace; closing $ must not be
  // preceded by whitespace nor followed by a digit (keeps "$5 and $10" as text).
  const canOpen = !isSpace(nextChar);
  const canClose = !isSpace(prevChar) && !(nextChar >= 0x30 && nextChar <= 0x39);
  return { canOpen, canClose };
}

function mathInline(state, silent) {
  if (state.src[state.pos] !== '$') return false;
  let res = isValidDelim(state, state.pos);
  if (!res.canOpen) {
    if (!silent) state.pending += '$';
    state.pos += 1;
    return true;
  }
  const start = state.pos + 1;
  let match = start;
  while ((match = state.src.indexOf('$', match)) !== -1) {
    let pos = match - 1;
    while (state.src[pos] === '\\') pos -= 1;
    if ((match - pos) % 2 === 1) break;
    match += 1;
  }
  if (match === -1) {
    if (!silent) state.pending += '$';
    state.pos = start;
    return true;
  }
  if (match - start === 0) {
    if (!silent) state.pending += '$$';
    state.pos = start + 1;
    return true;
  }
  res = isValidDelim(state, match);
  if (!res.canClose) {
    if (!silent) state.pending += '$';
    state.pos = start;
    return true;
  }
  if (!silent) {
    const token = state.push('math_inline', 'math', 0);
    token.markup = '$';
    token.content = state.src.slice(start, match);
  }
  state.pos = match + 1;
  return true;
}

function mathBlock(state, start, end, silent) {
  let firstLine;
  let lastLine;
  let next;
  let lastPos;
  let found = false;
  let pos = state.bMarks[start] + state.tShift[start];
  let max = state.eMarks[start];

  if (pos + 2 > max) return false;
  if (state.src.slice(pos, pos + 2) !== '$$') return false;
  pos += 2;
  firstLine = state.src.slice(pos, max);
  if (silent) return true;

  if (firstLine.trim().slice(-2) === '$$') {
    firstLine = firstLine.trim().slice(0, -2);
    found = true;
  }

  for (next = start; !found; ) {
    next += 1;
    if (next >= end) break;
    pos = state.bMarks[next] + state.tShift[next];
    max = state.eMarks[next];
    if (pos < max && state.tShift[next] < state.blkIndent) break;
    if (state.src.slice(pos, max).trim().slice(-2) === '$$') {
      lastPos = state.src.slice(0, max).lastIndexOf('$$');
      lastLine = state.src.slice(pos, lastPos);
      found = true;
    }
  }

  state.line = next + 1;
  const token = state.push('math_block', 'math', 0);
  token.block = true;
  token.content =
    (firstLine && firstLine.trim() ? firstLine + '\n' : '') +
    state.getLines(start + 1, next, state.tShift[start], true) +
    (lastLine && lastLine.trim() ? lastLine : '');
  token.map = [start, state.line];
  token.markup = '$$';
  return true;
}

md.inline.ruler.after('escape', 'math_inline', mathInline);
md.block.ruler.after('blockquote', 'math_block', mathBlock, {
  alt: ['paragraph', 'reference', 'blockquote', 'list'],
});

md.renderer.rules.math_inline = (tokens, idx) => {
  const token = tokens[idx];
  const display = !!(token.meta && token.meta.display);
  const cls = display ? 'math-block' : 'math-inline';
  // a span (not a div) so it is valid where it appears, inside a paragraph
  return `<span class="${cls}" data-tex="${escapeAttr(token.content)}"></span>`;
};

/* Maths written with brackets: \( x \) inline and \[ x \] on its own line.
 * Runs before the escape rule, which would otherwise turn "\(" into a plain "(". */
function mathBracket(state, silent) {
  const src = state.src;
  const start = state.pos;
  if (src.charCodeAt(start) !== 0x5c /* \\ */ || start + 3 > state.posMax) return false;
  const open = src[start + 1];
  if (open !== '(' && open !== '[') return false;
  const end = src.indexOf(open === '(' ? '\\)' : '\\]', start + 2);
  if (end < 0) return false;
  const content = src.slice(start + 2, end);
  if (!content.trim()) return false;
  if (!silent) {
    const token = state.push('math_inline', 'math', 0);
    token.markup = open === '(' ? '\\(' : '\\[';
    token.content = content;
    token.meta = { display: open === '[' };
  }
  state.pos = end + 2;
  return true;
}

md.inline.ruler.before('escape', 'math_bracket', mathBracket);

md.renderer.rules.math_block = (tokens, idx) =>
  `<div class="math-block"${lineAttr(tokens[idx])} data-tex="${escapeAttr(tokens[idx].content)}"></div>`;

/* ------------------------------------------------------------------ */
/* code fences                                                         */
/* ------------------------------------------------------------------ */

const LANGUAGE_LABELS = {
  js: 'JavaScript',
  jsx: 'JSX',
  ts: 'TypeScript',
  tsx: 'TSX',
  py: 'Python',
  sh: 'Shell',
  bash: 'Bash',
  zsh: 'Zsh',
  json: 'JSON',
  yml: 'YAML',
  yaml: 'YAML',
  md: 'Markdown',
  html: 'HTML',
  css: 'CSS',
  sql: 'SQL',
  go: 'Go',
  rs: 'Rust',
  java: 'Java',
  c: 'C',
  cpp: 'C++',
  swift: 'Swift',
  kt: 'Kotlin',
};

function languageLabel(lang) {
  if (!lang) return 'text';
  return LANGUAGE_LABELS[lang.toLowerCase()] || lang;
}

function mermaidBlock(code, line) {
  return (
    `<div class="mermaid-block"${line} data-mermaid>` +
    '<div class="diagram-head"><span class="diagram-label">Mermaid</span>' +
    '<span class="diagram-actions"><button type="button" class="chip-btn" data-mermaid-copy>Copy</button>' +
    '<button type="button" class="chip-btn" data-mermaid-png title="Save this diagram as a picture (PNG)">Save PNG</button></span></div>' +
    '<div class="mermaid-diagram" data-mermaid-target><span class="diagram-pending">Rendering diagram…</span></div>' +
    `<pre class="mermaid-source" hidden>${escapeHtml(code)}</pre>` +
    '</div>'
  );
}

md.renderer.rules.fence = (tokens, idx) => {
  const token = tokens[idx];
  const info = token.info ? token.info.trim().split(/\s+/)[0] : '';
  const code = token.content;

  if (info.toLowerCase() === 'mermaid') return mermaidBlock(code, lineAttr(token));

  let highlighted = '';
  if (info && hljs.getLanguage(info)) {
    try {
      highlighted = hljs.highlight(code, { language: info, ignoreIllegals: true }).value;
    } catch {
      highlighted = escapeHtml(code);
    }
  } else if (code.length <= 20000) {
    try {
      highlighted = hljs.highlightAuto(code).value;
    } catch {
      highlighted = escapeHtml(code);
    }
  } else {
    highlighted = escapeHtml(code);
  }

  const label = languageLabel(info);
  return (
    `<div class="code-block"${lineAttr(token)}>` +
    `<div class="code-head"><span class="code-lang">${escapeHtml(label)}</span>` +
    '<button type="button" class="chip-btn" data-copy-code>Copy</button></div>' +
    `<pre class="code-pre"><code class="hljs">${highlighted}</code></pre>` +
    '</div>'
  );
};

/* ------------------------------------------------------------------ */
/* tables: alignment classes instead of inline styles                  */
/* ------------------------------------------------------------------ */

md.renderer.rules.code_block = md.renderer.rules.fence; // indented code: same box, colouring and Copy button

md.renderer.rules.table_open = (tokens, idx) => `<div class="table-wrap"${lineAttr(tokens[idx])}><table>`;
md.renderer.rules.table_close = () => '</table></div>';

for (const tag of ['th', 'td']) {
  const original = md.renderer.rules[`${tag}_open`];
  md.renderer.rules[`${tag}_open`] = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    const style = token.attrGet('style') || '';
    const align = style.match(/text-align:\s*(left|center|right)/i);
    token.attrs = (token.attrs || []).filter(([name]) => name !== 'style');
    if (align) token.attrJoin('class', `align-${align[1].toLowerCase()}`);
    return original
      ? original(tokens, idx, options, env, self)
      : self.renderToken(tokens, idx, options);
  };
}

/* ------------------------------------------------------------------ */
/* source lines: data-line on block elements (drives line-by-line sync) */
/* ------------------------------------------------------------------ */

const LINE_TYPES = new Set([
  'heading_open',
  'paragraph_open',
  'list_item_open',
  'blockquote_open',
  'table_open',
  'tr_open',
  'fence',
  'code_block',
  'hr',
  'math_block',
  'front_matter',
]);

function lineAttr(token) {
  const line = token.attrGet('data-line');
  return line === null || line === undefined ? '' : ` data-line="${line}"`;
}

md.core.ruler.push('source_lines', (state) => {
  for (const token of state.tokens) {
    if (token.map && token.nesting !== -1 && LINE_TYPES.has(token.type)) {
      token.attrSet('data-line', String(token.map[0]));
    }
  }
});

/* ------------------------------------------------------------------ */
/* GitHub-style call-outs: > [!NOTE] / [!TIP] / [!IMPORTANT] / ...     */
/* ------------------------------------------------------------------ */

const CALLOUTS = {
  note: { label: 'Note', icon: 'calloutNote' },
  tip: { label: 'Tip', icon: 'calloutTip' },
  important: { label: 'Important', icon: 'calloutImportant' },
  warning: { label: 'Warning', icon: 'calloutWarning' },
  caution: { label: 'Caution', icon: 'calloutCaution' },
};
const CALLOUT_RE = /^\[!(note|tip|important|warning|caution)\][ \t]*([^\n]*)\n?/i;

md.core.ruler.push('callouts', (state) => {
  const tokens = state.tokens;
  for (let i = 0; i < tokens.length; i += 1) {
    const open = tokens[i];
    if (open.type !== 'blockquote_open') continue;
    const para = tokens[i + 1];
    const inline = tokens[i + 2];
    if (!para || para.type !== 'paragraph_open' || !inline || inline.type !== 'inline') continue;
    const match = inline.content.match(CALLOUT_RE);
    if (!match) continue;
    const kind = match[1].toLowerCase();
    const spec = CALLOUTS[kind];
    const customTitle = match[2].trim(); // "> [!NOTE] Your own title" (as on GitHub)
    open.attrJoin('class', `callout callout-${kind}`);

    const rest = inline.content.slice(match[0].length);
    inline.content = rest;
    inline.children = [];
    if (rest.trim()) {
      state.md.inline.parse(rest, state.md, state.env, inline.children);
    } else {
      // marker alone in its paragraph: drop the empty <p>
      para.hidden = true;
      if (tokens[i + 3] && tokens[i + 3].type === 'paragraph_close') tokens[i + 3].hidden = true;
    }

    const title = new state.Token('html_block', '', 0);
    title.content = `<p class="callout-title">${icon(spec.icon, 18)}<span>${escapeHtml(customTitle || spec.label)}</span></p>\n`;
    tokens.splice(i + 1, 0, title);
    i += 1;
  }
});

/* ------------------------------------------------------------------ */
/* header block at the top of a file ("front matter")                  */
/*   ---                                                               */
/*   title: Quarterly review                                           */
/*   tags: [finance, board]                                            */
/*   ---                                                               */
/* Many note and website tools start files this way. Left to Markdown  */
/* alone it turns into a rule and a large subheading, so it is shown   */
/* as a small labelled box instead.                                    */
/* ------------------------------------------------------------------ */

function frontMatter(state, startLine, endLine, silent) {
  if (startLine !== 0 || state.blkIndent !== 0) return false;
  if (state.eMarks[0] !== 3 || state.src.slice(0, 3) !== '---') return false;

  let close = -1;
  for (let line = 1; line < endLine; line += 1) {
    const pos = state.bMarks[line] + state.tShift[line];
    if (pos !== state.bMarks[line]) continue; // indented: belongs to the block
    const text = state.src.slice(pos, state.eMarks[line]);
    if (text === '---' || text === '...') {
      close = line;
      break;
    }
  }
  if (close < 1) return false;

  const body = state.getLines(1, close, 0, false);
  // needs at least one "name: value" line, so two rules around ordinary text are not mistaken for it
  if (!/^[ \t]*[^\s:#][^:\n]*:(?:\s|$)/m.test(body)) return false;

  if (silent) return true;
  const token = state.push('front_matter', '', 0);
  token.content = body;
  token.map = [0, close + 1];
  state.line = close + 1;
  return true;
}

md.block.ruler.before('hr', 'front_matter', frontMatter, {
  alt: ['paragraph', 'reference', 'blockquote', 'list'],
});

function frontMatterValue(value) {
  let v = value.trim();
  if (
    v.length >= 2 &&
    ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))
  ) {
    v = v.slice(1, -1);
  }
  if (v.startsWith('[') && v.endsWith(']')) v = v.slice(1, -1); // [a, b] → a, b
  return v;
}

md.renderer.rules.front_matter = (tokens, idx) => {
  const token = tokens[idx];
  let html = `<div class="front-matter"${lineAttr(token)}><div class="front-matter-label">File header</div><dl class="front-matter-list">`;
  let rawOpen = false;
  for (const rawLine of token.content.split('\n')) {
    const line = rawLine.replace(/\s+$/, '');
    if (!line.trim()) {
      if (rawOpen) {
        html += '</div>';
        rawOpen = false;
      }
      continue;
    }
    const pair = line.match(/^(\s*)([^:\s][^:]*?)\s*:\s*(.*)$/);
    if (pair && !/^[-#\[{&*!>%@`|]/.test(pair[2])) {
      if (rawOpen) {
        html += '</div>';
        rawOpen = false;
      }
      const depth = Math.min(3, Math.floor(pair[1].replace(/\t/g, '  ').length / 2));
      const cls = depth ? ` class="front-matter-row depth-${depth}"` : ' class="front-matter-row"';
      html += `<div${cls}><dt>${escapeHtml(pair[2].replace(/^["']|["']$/g, ''))}</dt><dd>${escapeHtml(frontMatterValue(pair[3]))}</dd></div>`;
    } else {
      // a continuation line (list item, multi-line value): shown as written
      if (!rawOpen) {
        html += '<div class="front-matter-row raw">';
        rawOpen = true;
      }
      html += `<dd>${escapeHtml(line.trim())}</dd>`;
    }
  }
  if (rawOpen) html += '</div>';
  return `${html}</dl></div>\n`;
};

/* ------------------------------------------------------------------ */
/* heading ids                                                         */
/* ------------------------------------------------------------------ */

function slugify(text) {
  return String(text)
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

md.renderer.rules.heading_open = (tokens, idx, options, env, self) => {
  const token = tokens[idx];
  const inline = tokens[idx + 1];
  let text = inline ? inline.content : '';
  if (inline && inline.children) {
    text = inline.children
      .filter((child) => child.type === 'text' || child.type === 'code_inline')
      .map((child) => child.content)
      .join('');
  }
  const base = slugify(text) || 'section';
  if (env && env.slugs) {
    const count = env.slugs.get(base) || 0;
    env.slugs.set(base, count + 1);
    token.attrSet('id', count ? `${base}-${count}` : base);
  } else {
    token.attrSet('id', base);
  }
  return self.renderToken(tokens, idx, options);
};

/* ------------------------------------------------------------------ */
/* links                                                               */
/* ------------------------------------------------------------------ */

const defaultLinkOpen =
  md.renderer.rules.link_open ||
  ((tokens, idx, options, env, self) => self.renderToken(tokens, idx, options));

md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  const href = tokens[idx].attrGet('href') || '';
  if (/^https?:/i.test(href)) {
    tokens[idx].attrSet('target', '_blank');
    tokens[idx].attrSet('rel', 'noopener noreferrer');
  }
  return defaultLinkOpen(tokens, idx, options, env, self);
};

/* ------------------------------------------------------------------ */
/* sanitising                                                          */
/* ------------------------------------------------------------------ */

const SANITIZE_CONFIG = {
  FORBID_TAGS: ['style', 'script', 'iframe', 'object', 'embed', 'form', 'meta', 'link', 'base', 'template'],
  FORBID_ATTR: ['style', 'srcdoc', 'formaction'],
  ADD_ATTR: ['target', 'rel', 'checked', 'disabled', 'start', 'colspan', 'rowspan', 'align'],
  ALLOW_DATA_ATTR: true,
};

/* A link that opens a new tab must never let that tab steer this one back somewhere else. */
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A' && node.getAttribute('target') === '_blank' && !/\bnoopener\b/i.test(node.getAttribute('rel') || '')) {
    node.setAttribute('rel', `${node.getAttribute('rel') || ''} noopener noreferrer`.trim());
  }
});

export function sanitizeHtml(html) {
  return DOMPurify.sanitize(html, SANITIZE_CONFIG);
}

/* ------------------------------------------------------------------ */
/* public API                                                          */
/* ------------------------------------------------------------------ */

/**
 * Render Markdown to sanitised HTML.
 * Math and Mermaid placeholders are hydrated later by hydrateMath/renderDiagrams.
 */
export function renderMarkdown(text) {
  const env = { slugs: new Map() };
  // files may use Windows line breaks; the rules here expect \n
  const raw = md.render(String(text ?? '').replace(/\r\n?|\n/g, '\n'), env);
  return sanitizeHtml(raw);
}

/** Replace math placeholders with KaTeX output (trusted local rendering). */
export function hydrateMath(root) {
  if (!root) return 0;
  let count = 0;
  root.querySelectorAll('.math-inline, .math-block').forEach((el) => {
    const tex = el.getAttribute('data-tex') || '';
    try {
      katex.render(tex, el, {
        displayMode: el.classList.contains('math-block'),
        throwOnError: false,
        strict: false,
        output: 'htmlAndMathml',
      });
      count += 1;
    } catch (error) {
      el.textContent = tex;
      el.classList.add('math-error');
      el.setAttribute('title', String(error && error.message ? error.message : error));
    }
  });
  return count;
}

/**
 * Find the task marker ([ ] or [x]) on a source line and say how to replace it.
 * Pure: returns { changed:false } when the line is not a task item.
 */
export function toggleTaskMarker(text, line) {
  const lines = String(text).split('\n');
  const target = lines[line];
  if (target === undefined) return { changed: false };
  const match = target.match(/^(\s*(?:[-*+]|\d+\.)\s+)\[([ xX])\](?=\s|$)/);
  if (!match) return { changed: false };
  let start = 0;
  for (let i = 0; i < line; i += 1) start += lines[i].length + 1;
  start += match[1].length;
  const mark = /[xX]/.test(match[2]) ? '[ ]' : '[x]';
  return { changed: true, start, end: start + 3, mark, checked: mark === '[x]' };
}

/**
 * Let task boxes be ticked in the editor's preview (the app listens for clicks and rewrites the
 * Markdown source). The read-only .md reader never calls this, so its boxes stay disabled.
 */
export function enableTaskToggles(root) {
  if (!root) return 0;
  const boxes = root.querySelectorAll('input.task-list-item-checkbox[disabled]');
  boxes.forEach((box) => {
    box.disabled = false;
    box.title = 'Tick to update the Markdown';
  });
  return boxes.length;
}

/** Add ids/anchors and copy affordances after HTML is in the DOM. */
export function enhancePreview(root) {
  if (!root) return;
  root.querySelectorAll('h1[id], h2[id], h3[id], h4[id], h5[id], h6[id]').forEach((heading) => {
    if (heading.querySelector('.heading-anchor')) return;
    const anchor = document.createElement('a');
    anchor.className = 'heading-anchor';
    anchor.href = `#${heading.id}`;
    anchor.setAttribute('aria-label', 'Link to this section');
    anchor.textContent = '#';
    heading.appendChild(anchor);
  });
}

export function headingList(root) {
  if (!root) return [];
  return [...root.querySelectorAll('h1[id], h2[id], h3[id], h4[id]')].map((heading) => ({
    id: heading.id,
    text: heading.textContent.replace(/#$/, '').trim(),
    level: Number(heading.tagName.slice(1)),
  }));
}

export { md };
