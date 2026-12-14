import brandCss from '../app/brand.css';
import readerCss from './reader.css';
import previewCss from '../app/preview.css';
import katexCss from '../generated/katex-inline.css';
import { renderMarkdown, hydrateMath, enhancePreview, headingList } from '../lib/markdown.js';
import { renderDiagrams, downloadDiagramPng } from '../lib/diagrams.js';
import { copyPlain, safeFilename } from '../lib/export.js';
import { icon } from '../app/icons.js';

const MD_PATH = /\.(md|markdown|mdx|mdown|mkd)$/i;

export function isMarkdownPage(doc = document, loc = location) {
  const type = (doc.contentType || '').toLowerCase();
  if (type.includes('html') || type.includes('xml')) return false;
  if (type.includes('markdown')) return true;
  let path = '';
  try {
    path = decodeURIComponent(loc.pathname || '');
  } catch {
    path = loc.pathname || '';
  }
  if (!MD_PATH.test(path)) return false;
  const body = doc.body;
  if (!body) return false;
  const children = [...body.children];
  return children.length === 1 && children[0].tagName === 'PRE';
}

function chromeAvailable() {
  return typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id;
}

function fileName() {
  try {
    const parts = decodeURIComponent(location.pathname).split('/');
    return parts[parts.length - 1] || 'document.md';
  } catch {
    return 'document.md';
  }
}

function prefersDark() {
  return window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches;
}

function button(label, action, title) {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'mdlr-btn';
  el.dataset.action = action;
  el.textContent = label;
  el.title = title || label;
  return el;
}

function injectStyles() {
  const style = document.createElement('style');
  style.textContent = `${brandCss}\n${katexCss}\n${previewCss}\n${readerCss}`;
  (document.head || document.documentElement).appendChild(style);
}

async function readTheme() {
  try {
    if (chromeAvailable() && chrome.storage && chrome.storage.local) {
      const data = await chrome.storage.local.get('mdlive.readerTheme');
      if (data && (data['mdlive.readerTheme'] === 'dark' || data['mdlive.readerTheme'] === 'light')) {
        return data['mdlive.readerTheme'];
      }
    }
  } catch {
    /* ignore */
  }
  return prefersDark() ? 'dark' : 'light';
}

function saveTheme(theme) {
  try {
    if (chromeAvailable() && chrome.storage && chrome.storage.local) {
      chrome.storage.local.set({ 'mdlive.readerTheme': theme });
    }
  } catch {
    /* ignore */
  }
}

export async function mountReader(source, options = {}) {
  const originalPre = document.body.querySelector('pre');
  const name = options.name || fileName();
  const theme = options.theme || (await readTheme());

  injectStyles();
  document.title = name;

  const root = document.createElement('div');
  root.className = 'mdlr';
  root.dataset.theme = theme;
  document.documentElement.classList.add('mdlr-active');
  document.documentElement.dataset.mdlrTheme = theme;

  const progress = document.createElement('div');
  progress.className = 'mdlr-progress';

  const bar = document.createElement('header');
  bar.className = 'mdlr-bar';
  const brand = document.createElement('div');
  brand.className = 'mdlr-brand';
  const mono = document.createElement('span');
  mono.className = 'mdlr-mono';
  mono.title = "Natt's Markdown Desk";
  mono.innerHTML = icon('markdown', 22);
  const title = document.createElement('span');
  title.className = 'mdlr-name';
  title.textContent = name;
  title.title = decodeURIComponent(location.pathname || name);
  brand.append(mono, title);

  const actions = document.createElement('div');
  actions.className = 'mdlr-actions';
  const editBtn = button('Edit', 'edit', 'Open in Natt\'s Markdown Desk');
  if (!chromeAvailable()) editBtn.hidden = true;
  actions.append(
    editBtn,
    button('Copy', 'copy', 'Copy Markdown source'),
    button('Print', 'print', 'Print or save as PDF'),
    button('Raw', 'raw', 'Toggle original text'),
    button(theme === 'dark' ? 'Light' : 'Dark', 'theme', 'Toggle theme')
  );
  bar.append(brand, actions);

  const layout = document.createElement('div');
  layout.className = 'mdlr-layout';
  const toc = document.createElement('nav');
  toc.className = 'mdlr-toc';
  toc.setAttribute('aria-label', 'Contents');
  const article = document.createElement('article');
  article.className = 'markdown-body';
  const raw = document.createElement('pre');
  raw.className = 'mdlr-raw';
  raw.textContent = source;
  raw.hidden = true;
  const main = document.createElement('main');
  main.className = 'mdlr-main';
  main.append(article, raw);
  layout.append(main, toc);

  root.append(progress, bar, layout);

  article.innerHTML = renderMarkdown(source);
  hydrateMath(article);
  enhancePreview(article);

  const headings = headingList(article).filter((h) => h.level <= 3);
  if (headings.length >= 2) {
    const label = document.createElement('div');
    label.className = 'mdlr-toc-label';
    label.textContent = 'Contents';
    toc.appendChild(label);
    headings.forEach((heading) => {
      const link = document.createElement('a');
      link.href = `#${heading.id}`;
      link.textContent = heading.text;
      link.className = `mdlr-toc-item level-${heading.level}`;
      link.dataset.id = heading.id;
      toc.appendChild(link);
    });
  } else {
    toc.hidden = true;
    layout.classList.add('no-toc');
  }

  if (originalPre) originalPre.hidden = true;
  document.body.appendChild(root);

  const drawDiagrams = () =>
    renderDiagrams(article, root.dataset.theme, { max: 40 }).catch((error) =>
      console.warn('[NMD] diagram render failed', error)
    );
  await drawDiagrams();

  const tocLinks = [...toc.querySelectorAll('.mdlr-toc-item')];
  const onScroll = () => {
    const max = document.documentElement.scrollHeight - innerHeight;
    progress.style.transform = `scaleX(${max > 0 ? Math.min(1, scrollY / max) : 0})`;
    let active = tocLinks[0] ? tocLinks[0].dataset.id : null;
    for (const heading of article.querySelectorAll('h1[id],h2[id],h3[id]')) {
      if (heading.getBoundingClientRect().top < 120) active = heading.id;
      else break;
    }
    tocLinks.forEach((link) => link.classList.toggle('active', link.dataset.id === active));
  };
  addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  root.addEventListener('click', async (event) => {
    const copyCode = event.target.closest('[data-copy-code]');
    if (copyCode) {
      const code = copyCode.closest('.code-block')?.querySelector('code');
      if (code) flash(copyCode, (await copyPlain(code.textContent || '')) ? 'Copied' : 'Failed');
      return;
    }
    const copyDiagram = event.target.closest('[data-mermaid-copy]');
    if (copyDiagram) {
      const src = copyDiagram.closest('.mermaid-block')?.querySelector('.mermaid-source');
      if (src) flash(copyDiagram, (await copyPlain(src.textContent || '')) ? 'Copied' : 'Failed');
      return;
    }
    const savePng = event.target.closest('[data-mermaid-png]');
    if (savePng) {
      const block = savePng.closest('.mermaid-block');
      const svg = block && block.querySelector('.mermaid-diagram svg');
      const index = [...article.querySelectorAll('.mermaid-block')].indexOf(block) + 1;
      try {
        await downloadDiagramPng(svg, `${safeFilename(name.replace(MD_PATH, ''))}-diagram-${index}.png`);
        flash(savePng, 'Saved');
      } catch (error) {
        console.warn('[NMD] could not save diagram', error);
        flash(savePng, 'Failed');
      }
      return;
    }
    const away = event.target.closest('a[href]');
    if (away && !/^#/i.test(away.getAttribute('href') || '')) {
      event.preventDefault(); // keep the reader on this file
      window.open(away.href, '_blank', 'noopener,noreferrer');
      return;
    }
    const anchor = event.target.closest('a[href^="#"]');
    if (anchor) {
      const target = document.getElementById(decodeURIComponent(anchor.getAttribute('href').slice(1)));
      if (target) {
        event.preventDefault();
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        history.replaceState(null, '', anchor.getAttribute('href'));
      }
      return;
    }
    const action = event.target.closest('[data-action]');
    if (!action) return;
    const actionName = action.dataset.action;
    if (actionName === 'copy') {
      flash(action, (await copyPlain(source)) ? 'Copied' : 'Failed');
    } else if (actionName === 'print') {
      window.print();
    } else if (actionName === 'raw') {
      const showRaw = raw.hidden;
      raw.hidden = !showRaw;
      article.hidden = showRaw;
      action.textContent = showRaw ? 'Rendered' : 'Raw';
      layout.classList.toggle('raw-mode', showRaw);
    } else if (actionName === 'theme') {
      const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
      root.dataset.theme = next;
      document.documentElement.dataset.mdlrTheme = next;
      action.textContent = next === 'dark' ? 'Light' : 'Dark';
      saveTheme(next);
      article.innerHTML = renderMarkdown(source);
      hydrateMath(article);
      enhancePreview(article);
      drawDiagrams();
    } else if (actionName === 'edit') {
      try {
        await chrome.storage.local.set({
          'mdlive.pending': { title: name.replace(MD_PATH, ''), content: source, mode: 'split', at: Date.now() },
        });
        await chrome.runtime.sendMessage({ type: 'mdlive:open-editor' });
      } catch (error) {
        console.warn('[NMD] could not open editor', error);
        flash(action, 'Unavailable');
      }
    }
  });

  return root;
}

function flash(el, text) {
  const original = el.dataset.label || el.textContent;
  el.dataset.label = original;
  el.textContent = text;
  setTimeout(() => {
    el.textContent = original;
  }, 1200);
}

export function start() {
  try {
    if (!document.body || !isMarkdownPage()) return;
    if (document.documentElement.classList.contains('mdlr-active')) return;
    const pre = document.body.querySelector('pre');
    const source = pre ? pre.textContent : document.body.innerText;
    mountReader(source).catch((error) => {
      console.warn('[NMD] reader failed, leaving original text', error);
      document.querySelectorAll('.mdlr').forEach((node) => node.remove());
      document.documentElement.classList.remove('mdlr-active');
      if (pre) pre.hidden = false;
    });
  } catch (error) {
    console.warn('[NMD] reader skipped', error);
  }
}
