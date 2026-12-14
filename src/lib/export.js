import { escapeHtml } from './markdown.js';

export function safeFilename(name, fallback = 'document') {
  const cleaned = String(name || '')
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90);
  return cleaned || fallback;
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function downloadText(text, filename, mime = 'text/plain;charset=utf-8') {
  downloadBlob(new Blob([text], { type: mime }), filename);
}

const EXPORT_BASE_CSS = `
:root { color-scheme: only light; }
html, body { margin: 0; padding: 0; background: #F6F8FB; }
body.export-page {
  --bg: #F6F8FB;
  --surface: #FFFFFF;
  --surface-2: #EEF3F9;
  --text: #1E242B;
  --muted: #4B5866;
  --faint: #66727F;
  --line: #E6EBF1;
  --heading: #2F3E52;
  --structure: #1D4F91;
  --point: #0F9488;
  --point-ink: #0B7068;
  --code-bg: #F3F6FA;
  font-family: "Sarabun", system-ui, sans-serif;
}
.export-shell { max-width: 860px; margin: 0 auto; padding: 56px 56px 96px; }
.export-footer {
  max-width: 860px; margin: 0 auto; padding: 0 56px 64px;
  font-size: 11px; letter-spacing: .04em; text-transform: uppercase;
  color: #66727F; font-family: "IBM Plex Sans Thai", system-ui, sans-serif;
}
@media (max-width: 640px) {
  .export-shell { padding: 32px 22px 64px; }
  .export-footer { padding: 0 22px 40px; }
}
@media print {
  html, body { background: #fff !important; }
  .export-shell { max-width: none; padding: 0; }
  .export-footer { display: none; }
}
`;

export function buildStandaloneHtml({ title, bodyHtml, previewCss = '', katexCss = '' }) {
  const safeTitle = escapeHtml(title || 'Markdown document');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Natt&#39;s Markdown Desk">
<title>${safeTitle}</title>
<style>${EXPORT_BASE_CSS}</style>
<style>${previewCss}</style>
<style>${katexCss}</style>
</head>
<body class="export-page">
<div class="export-shell">
<article class="markdown-body">${bodyHtml}</article>
</div>
<footer class="export-footer">Made locally with Natt&#39;s Markdown Desk</footer>
</body>
</html>`;
}

const WORD_STYLES = `
@page { size: A4; margin: 2cm 2.2cm; }
body {
  font-family: Sarabun, Calibri, "Segoe UI", Arial, sans-serif;
  font-size: 11pt; line-height: 1.55; color: #1a1c1f;
}
h1, h2, h3, h4 { font-family: "IBM Plex Sans Thai Looped", "IBM Plex Sans Thai", Calibri, Arial, sans-serif; color: #2f3e52; }
h1 { font-size: 22pt; margin: 0 0 12pt; }
h2 { font-size: 16pt; margin: 20pt 0 8pt; }
h3 { font-size: 13pt; margin: 16pt 0 6pt; }
p { margin: 0 0 8pt; }
a { color: #0b7068; }
blockquote { margin: 10pt 0; padding: 6pt 12pt; border-left: 3pt solid #0f9488; color: #555; }
code, pre { font-family: Consolas, "SF Mono", Menlo, monospace; font-size: 9.5pt; background: #f4f1ea; }
pre { padding: 8pt; border: 1pt solid #e3dfd6; white-space: pre-wrap; }
table { border-collapse: collapse; width: 100%; margin: 10pt 0; }
th, td { border: 1pt solid #d8d2c7; padding: 4pt 7pt; text-align: left; vertical-align: top; }
th { background: #1d4f91; color: #ffffff; }
img { max-width: 100%; }
hr { border: 0; border-top: 1pt solid #ddd; margin: 14pt 0; }
del { color: #777; }
`;

export function buildWordDocument({ title, bodyHtml }) {
  const safeTitle = escapeHtml(title || 'Markdown document');
  return `<!doctype html>
<html xmlns:o="urn:schemas-microsoft-com:office:office"
      xmlns:w="urn:schemas-microsoft-com:office:word"
      xmlns="http://www.w3.org/TR/REC-html40">
<head>
<meta charset="utf-8">
<title>${safeTitle}</title>
<!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View><w:Zoom>100</w:Zoom></w:WordDocument></xml><![endif]-->
<style>${WORD_STYLES}</style>
</head>
<body>${bodyHtml}</body>
</html>`;
}

/**
 * Copy rich HTML plus a plain-text flavour to the clipboard.
 * Falls back to a textarea copy when the async API is unavailable.
 */
export async function copyRich(html, text) {
  try {
    if (navigator.clipboard && typeof ClipboardItem !== 'undefined') {
      const item = new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([text], { type: 'text/plain' }),
      });
      await navigator.clipboard.write([item]);
      return true;
    }
  } catch {
    /* fall through */
  }
  return copyPlain(text);
}

export async function copyPlain(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through */
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

/**
 * A copy of the rendered preview for sending elsewhere (HTML export, Word export, copy as
 * HTML): the working controls are removed, because they do nothing outside NMD.
 */
export function cleanRenderedHtml(html) {
  const host = document.createElement('div');
  host.innerHTML = html;
  host.querySelectorAll('.code-head .chip-btn, .diagram-head .chip-btn').forEach((button) => button.remove());
  host.querySelectorAll('.heading-anchor').forEach((anchor) => anchor.remove());
  host.querySelectorAll('input[type="checkbox"]').forEach((box) => {
    box.disabled = true;
    box.removeAttribute('title');
  });
  return host.innerHTML;
}
