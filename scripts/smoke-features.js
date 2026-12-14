/* Evaluated in the app page (…/app.html?selftest=features) by verify.mjs.
 * Drives the real open → edit → ⌘S → external change → reload code paths with a real
 * FileSystemFileHandle from the origin-private file system (headless Chrome cannot click
 * native file pickers). Disk-level proof for a real Mac file is done separately by verify.mjs. */
(async () => {
  const T = window.__MDLIVE_TEST__;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (s) => document.querySelector(s);
  const ed = $('#editor');
  const out = {};

  const root = await navigator.storage.getDirectory();
  const handle = await root.getFileHandle('linked.md', { create: true });
  let w = await handle.createWritable();
  await w.write('# Linked\n\nOriginal text.\n');
  await w.close();

  await T.loadFile(await handle.getFile(), handle);
  await wait(200);
  out.badgeShown = !$('#file-link').hidden && $('.file-link-name').textContent === 'linked.md';
  out.badgeSynced = $('#file-link').dataset.state === 'synced';

  // edit, badge says "not saved to file", then ⌘S writes it back
  ed.value = '# Linked\n\nEdited in the app.\n';
  ed.dispatchEvent(new Event('input', { bubbles: true }));
  await wait(100);
  out.badgeEdited = $('#file-link').dataset.state === 'edited';
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 's', metaKey: true, bubbles: true, cancelable: true }));
  await wait(600);
  out.savedToFile = (await (await handle.getFile()).text()) === '# Linked\n\nEdited in the app.\n';
  out.badgeSyncedAfterSave = $('#file-link').dataset.state === 'synced';
  out.noDownloadFallback = ![...document.querySelectorAll('.toast')].some((t) => /downloaded/.test(t.textContent));

  // our own save must not look like an external change
  await T.checkLinkedFile();
  out.ownSaveNotFlagged = $('#file-bar').hidden;

  // external change, no local edits → quiet reload
  await wait(1100); // make sure lastModified moves on
  w = await handle.createWritable();
  await w.write('# Linked\n\nChanged by another program.\n');
  await w.close();
  await T.checkLinkedFile();
  await wait(200);
  out.quietReload = ed.value.includes('Changed by another program') && $('#file-bar').hidden;
  out.quietReloadPreview = $('#preview').textContent.includes('Changed by another program');

  // external change with local edits → bar, then "Reload from file"
  ed.value += '\nMy local edit.\n';
  ed.dispatchEvent(new Event('input', { bubbles: true }));
  await wait(1100);
  w = await handle.createWritable();
  await w.write('# Linked\n\nSecond outside change.\n');
  await w.close();
  await T.checkLinkedFile();
  await wait(150);
  out.barShown = !$('#file-bar').hidden;
  out.localKeptWhileBar = ed.value.includes('My local edit');
  $('#file-bar-reload').click();
  await wait(200);
  out.reloadButton = ed.value.includes('Second outside change') && $('#file-bar').hidden;

  // "Keep my version"
  ed.value += '\nAnother local edit.\n';
  ed.dispatchEvent(new Event('input', { bubbles: true }));
  await wait(1100);
  w = await handle.createWritable();
  await w.write('# Linked\n\nThird outside change.\n');
  await w.close();
  await T.checkLinkedFile();
  await wait(150);
  $('#file-bar-keep').click();
  await wait(100);
  out.keepMine = ed.value.includes('Another local edit') && $('#file-bar').hidden && $('#file-link').dataset.state === 'edited';

  // file link survives a reload of the page (IndexedDB)
  const { loadHandle } = { loadHandle: null };
  out.linkRemembered = await new Promise((resolve) => {
    const req = indexedDB.open('mdlive-files', 1);
    req.onsuccess = () => {
      const t = req.result.transaction('handles', 'readonly').objectStore('handles').getAll();
      t.onsuccess = () => resolve(t.result.some((h) => h && h.name === 'linked.md'));
      t.onerror = () => resolve(false);
    };
    req.onerror = () => resolve(false);
  });

  // ---- line-by-line sync ----
  const lines = ['# Sync test', ''];
  for (let i = 1; i <= 40; i += 1) {
    lines.push(`## Section ${i}`, '', `Paragraph ${i}. ` + 'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(i % 3 === 0 ? 6 : 1), '');
    if (i === 10) lines.push('```mermaid', 'flowchart TD', '  A-->B', '  B-->C', '  C-->D', '```', '');
    if (i === 20) lines.push('| a | b |', '|---|---|', ...Array.from({ length: 12 }, (_, k) => `| ${k} | x |`), '');
  }
  ed.value = lines.join('\n');
  ed.dispatchEvent(new Event('input', { bubbles: true }));
  await wait(2500); // render + mermaid
  const sync = T.lineSync();
  sync.refresh();
  const errs = [];
  for (const n of [5, 15, 25, 35]) {
    const lineNo = lines.indexOf(`## Section ${n}`);
    ed.scrollTop = sync.editorOffsetForLine(lineNo);
    ed.dispatchEvent(new Event('scroll'));
    await wait(120);
    const h = [...document.querySelectorAll('#preview h2')].find((x) => x.textContent.replace('#', '').trim() === `Section ${n}`);
    const delta = h.getBoundingClientRect().top - $('#preview-scroll').getBoundingClientRect().top;
    errs.push(Math.round(delta));
  }
  out.syncOffsets = errs;
  out.syncEditorToPreview = errs.every((d) => Math.abs(d) <= 24);

  // preview → editor
  const target = [...document.querySelectorAll('#preview h2')].find((x) => x.textContent.includes('Section 30'));
  // position inside the scroll container (offsetTop is relative to <body>, which includes the top bar)
  const ps = $('#preview-scroll');
  ps.scrollTop = target.getBoundingClientRect().top - ps.getBoundingClientRect().top + ps.scrollTop;
  $('#preview-scroll').dispatchEvent(new Event('scroll'));
  await wait(150);
  const topLine = sync.editorTopLine();
  const wantLine = lines.indexOf('## Section 30');
  out.previewToEditorLine = Math.round(topLine);
  out.syncPreviewToEditor = Math.abs(topLine - wantLine) <= 2;

  // click a preview paragraph → caret to its source line
  const para = [...document.querySelectorAll('#preview p')].find((x) => x.textContent.startsWith('Paragraph 12.'));
  para.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await wait(100);
  const caretLine = ed.value.slice(0, ed.selectionStart).split('\n').length - 1;
  out.clickJump = caretLine === lines.findIndex((l) => l.startsWith('Paragraph 12.'));

  return out;
})()
