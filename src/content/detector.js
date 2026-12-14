/* Tiny always-on content script for file:// pages.
 * Loads the full reader (markdown pipeline, KaTeX, Mermaid) only for Markdown files. */
(() => {
  try {
    const type = (document.contentType || '').toLowerCase();
    if (type.includes('html') || type.includes('xml')) return;
    let path = location.pathname || '';
    try {
      path = decodeURIComponent(path);
    } catch {
      /* keep raw */
    }
    const looksMarkdown = type.includes('markdown') || /\.(md|markdown|mdx|mdown|mkd)$/i.test(path);
    if (!looksMarkdown || !document.body) return;
    const kids = document.body.children;
    if (!type.includes('markdown') && !(kids.length === 1 && kids[0].tagName === 'PRE')) return;
    if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.getURL) return;
    import(chrome.runtime.getURL('reader.js'))
      .then((mod) => mod.start())
      .catch((error) => console.warn('[NMD] could not load reader', error));
  } catch (error) {
    console.warn('[NMD] detector skipped', error);
  }
})();
