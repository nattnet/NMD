import mermaid from 'mermaid';
import { downloadBlob } from './export.js';

let currentTheme = null;
let counter = 0;
/* Finished pictures, kept by theme and source. While typing, the preview is rebuilt on every
 * pause; without this the diagrams would vanish and be drawn again each time (about a tenth of
 * a second with six diagrams). */
const pictureCache = new Map();
const PICTURE_CACHE_LIMIT = 80;

const pictureTheme = (theme) => (theme === 'dark' ? 'dark' : 'light');

export function mermaidTheme(theme) {
  return theme === 'dark' ? 'dark' : 'light';
}

function ensureMermaid(theme) {
  const target = mermaidTheme(theme);
  if (currentTheme === target) return;
  mermaid.initialize({
    startOnLoad: false,
    theme: 'base', // the only Mermaid theme that honours themeVariables fully
    securityLevel: 'strict',
    fontFamily: '"NL Body", "Sarabun", system-ui, sans-serif',
    flowchart: { htmlLabels: true, curve: 'basis' },
    themeVariables:
      target === 'dark'
        ? {
            background: '#222E3F',
            primaryColor: '#2A384B',
            primaryTextColor: '#E9EEF4',
            primaryBorderColor: '#8FB0DE',
            lineColor: '#9AA6B3',
            secondaryColor: '#324257',
            tertiaryColor: '#222E3F',
            edgeLabelBackground: '#222E3F',
            clusterBkg: '#2A384B',
            clusterBorder: '#44566E',
            noteBkgColor: '#324257',
            noteTextColor: '#E9EEF4',
            actorBkg: '#2A384B',
            actorBorder: '#8FB0DE',
            actorTextColor: '#E9EEF4',
            signalColor: '#C9D3DE',
            signalTextColor: '#E9EEF4',
            darkMode: true,
          }
        : {
            // his working tints: pale sapphire fills, sapphire borders, slate text
            background: '#FFFFFF',
            primaryColor: '#E8EEF7',
            primaryTextColor: '#2F3E52',
            primaryBorderColor: '#1D4F91',
            lineColor: '#8A96A3',
            secondaryColor: '#E3F4F2',
            tertiaryColor: '#F6F8FB',
            edgeLabelBackground: '#FFFFFF',
            clusterBkg: '#F6F8FB',
            clusterBorder: '#C9D3DE',
            noteBkgColor: '#F6E9EE',
            noteTextColor: '#2F3E52',
            actorBkg: '#E8EEF7',
            actorBorder: '#1D4F91',
            actorTextColor: '#2F3E52',
            signalColor: '#4B5866',
            signalTextColor: '#2F3E52',
          },
  });
  currentTheme = target;
}

function errorCard(message, code) {
  const wrap = document.createElement('div');
  wrap.className = 'diagram-error';
  const title = document.createElement('strong');
  title.textContent = 'Diagram could not be rendered';
  const detail = document.createElement('span');
  detail.className = 'diagram-error-message';
  detail.textContent = message;
  const pre = document.createElement('pre');
  pre.textContent = code;
  wrap.append(title, detail, pre);
  return wrap;
}

/**
 * Render every [data-mermaid] block inside root.
 * @returns {Promise<{rendered:number, failed:number, capped:number}>}
 */
export async function renderDiagrams(root, theme, options = {}) {
  const max = options.max ?? 30;
  const isStale = options.isStale || (() => false);
  const blocks = [...root.querySelectorAll('[data-mermaid]')];
  const result = { rendered: 0, failed: 0, capped: 0 };
  if (!blocks.length) return result;

  ensureMermaid(theme);

  for (const block of blocks) {
    if (isStale()) break;
    const target = block.querySelector('[data-mermaid-target]');
    const source = block.querySelector('.mermaid-source');
    if (!target || !source) continue;

    if (result.rendered + result.failed >= max) {
      result.capped += 1;
      target.innerHTML =
        '<div class="diagram-note">Diagram limit reached for this render. Switch to Read mode to refresh.</div>';
      continue;
    }

    const code = source.textContent || '';
    if (!code.trim()) {
      target.innerHTML = '<div class="diagram-note">Empty diagram.</div>';
      continue;
    }

    const key = `${pictureTheme(theme)}\u0000${code}`;
    const remembered = pictureCache.get(key);
    if (remembered) {
      target.innerHTML = remembered;
      target.classList.add('diagram-rendered');
      result.rendered += 1;
      continue;
    }

    const id = `mmd-${Date.now().toString(36)}-${counter++}`;
    try {
      const { svg } = await mermaid.render(id, code);
      if (isStale()) break;
      target.innerHTML = svg;
      target.classList.add('diagram-rendered');
      result.rendered += 1;
      if (pictureCache.size >= PICTURE_CACHE_LIMIT) pictureCache.delete(pictureCache.keys().next().value);
      pictureCache.set(key, svg);
    } catch (error) {
      if (isStale()) break;
      const message = String((error && error.message) || error).split('\n')[0];
      target.innerHTML = '';
      target.appendChild(errorCard(message, code));
      result.failed += 1;
    } finally {
      const orphan = document.getElementById(`d${id}`);
      if (orphan) orphan.remove();
    }
  }

  return result;
}

/** Draw a rendered diagram onto a canvas. scale 2 keeps it crisp on high-density screens. */
export async function rasterizeDiagram(svg, { scale = 2, maxSide = 4000 } = {}) {
  if (!svg) throw new Error('The diagram is still being drawn');
  const box = svg.viewBox && svg.viewBox.baseVal;
  let w = box && box.width > 0 ? box.width : 0;
  let h = box && box.height > 0 ? box.height : 0;
  if (!w || !h) {
    const rect = svg.getBoundingClientRect();
    w = rect.width;
    h = rect.height;
  }
  if (!w || !h) throw new Error('The diagram has no size to save');

  const ratio = Math.max(1, Math.min(scale, maxSide / Math.max(w, h)));
  const width = Math.ceil(w * ratio);
  const height = Math.ceil(h * ratio);

  const clone = svg.cloneNode(true);
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
  clone.setAttribute('width', String(width));
  clone.setAttribute('height', String(height));
  clone.removeAttribute('style'); // Mermaid's max-width style would shrink it inside the picture

  const source = new XMLSerializer().serializeToString(clone);
  const image = new Image();
  await new Promise((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error('The diagram could not be drawn as a picture'));
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}`;
  });

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d').drawImage(image, 0, 0, width, height);
  return canvas;
}

/** Save a rendered diagram as a PNG file (transparent background). */
export async function downloadDiagramPng(svg, filename, options = {}) {
  const canvas = await rasterizeDiagram(svg, options);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('The picture could not be created');
  downloadBlob(blob, filename);
}
