import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { launchChrome, openPage, sleep } from './cdp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXT = path.join(root, 'extension');
const PORTABLE = path.join(root, 'dist', 'natts-markdown-desk.html');
const SHOTS = path.join(root, 'docs', 'screenshots');

const results = [];
let failed = 0;
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail });
  if (!ok) failed += 1;
  console.log(`${ok ? '✔' : '✖'} ${name}${detail ? `  — ${detail}` : ''}`);
}

/* ------------------------------------------------------------------ */
/* 1. static checks                                                    */
/* ------------------------------------------------------------------ */

function staticChecks() {
  console.log('\n# Static checks');
  const manifest = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));
  check('manifest is MV3', manifest.manifest_version === 3);
  check('manifest has name/version', !!manifest.name && /^\d+\.\d+\.\d+$/.test(manifest.version));

  const referenced = new Set([
    manifest.background.service_worker,
    ...Object.values(manifest.icons),
    ...Object.values(manifest.action.default_icon),
    ...manifest.content_scripts.flatMap((c) => c.js),
    'app.html',
  ]);
  const missing = [...referenced].filter((f) => !fs.existsSync(path.join(EXT, f)));
  check('all manifest-referenced files exist', !missing.length, missing.join(', '));

  for (const [size, file] of Object.entries(manifest.icons)) {
    const buf = fs.readFileSync(path.join(EXT, file));
    const w = buf.readUInt32BE(16);
    const h = buf.readUInt32BE(20);
    check(`icon ${size}px is a real ${size}×${size} PNG`, buf.slice(1, 4).toString() === 'PNG' && w === +size && h === +size, `${w}×${h}, ${buf.length} bytes`);
  }

  const csp = manifest.content_security_policy.extension_pages;
  check("CSP blocks network connections (connect-src 'none')", /connect-src 'none'/.test(csp));
  check("CSP script-src is 'self' only", /script-src 'self';/.test(csp) && !/unsafe-eval|unsafe-inline'?;?\s*$/.test(csp.split('script-src')[1].split(';')[0]));

  const appHtml = fs.readFileSync(path.join(EXT, 'app.html'), 'utf8');
  check('app.html has no inline scripts', !/<script(?![^>]*\bsrc=)[^>]*>/i.test(appHtml));

  const files = [];
  const walk = (d) => fs.readdirSync(d).forEach((f) => {
    const p = path.join(d, f);
    fs.statSync(p).isDirectory() ? walk(p) : files.push(p);
  });
  walk(EXT);
  const remoteAssets = [];
  for (const f of files.filter((f) => /\.(html|css)$/.test(f))) {
    const s = fs.readFileSync(f, 'utf8');
    const hits = s.match(/(?:src|href)=["']https?:\/\/[^"']+|url\(\s*["']?https?:\/\/[^)]+|@import\s+["']?https?:/gi);
    if (hits) remoteAssets.push(`${path.relative(EXT, f)}: ${hits[0]}`);
  }
  check('no remote scripts/styles/fonts in extension HTML/CSS', !remoteAssets.length, remoteAssets.slice(0, 3).join(' | '));

  const jsFiles = files.filter((f) => f.endsWith('.js'));
  const evalHits = jsFiles.filter((f) => /\bnew Function\s*\(|[^.\w]eval\s*\(/.test(fs.readFileSync(f, 'utf8')));
  check('no eval/new Function in bundled JS', !evalHits.length, evalHits.map((f) => path.relative(EXT, f)).join(', '));

  const katex = fs.readFileSync(path.join(EXT, 'katex.css'), 'utf8');
  check('KaTeX fonts are inlined (no external font files needed)', !/url\(fonts\//.test(katex) && /data:font\/woff2;base64/.test(katex));

  const portable = fs.readFileSync(PORTABLE, 'utf8');
  const mb = fs.statSync(PORTABLE).size / 1048576;
  check('portable build is self-contained (<12 MB)', mb < 12, `${mb.toFixed(2)} MB`);
  check('portable build has no external script/link tags', !/<script[^>]+src=|<link[^>]+rel="stylesheet"/i.test(portable));
}

/* ------------------------------------------------------------------ */
/* 2. browser checks                                                   */
/* ------------------------------------------------------------------ */

function nonLocalRequests(logs) {
  return logs
    .filter((l) => l.level === 'request')
    .map((l) => l.text)
    .filter((u) => !/^(chrome-extension|file|data|blob|about):/.test(u));
}

/* The selftest fixture deliberately contains `<img src="x" onerror=...>`. DOMPurify parses it in an
 * inert DOMParser document, which makes Chrome log a *blocked* inline-handler CSP message; the
 * sanitised <img src="x"> then 404s. Both are expected only on fixture pages (proven harmless by
 * the noXss selftest check). Normal documents are checked with strict = true. */
function seriousLogs(logs, { fixture = false } = {}) {
  return logs.filter((l) => !(fixture && (/inline event handler/.test(l.text) || /\/x$/.test(l.url || '')))).filter(
    (l) =>
      l.level === 'exception' ||
      ((l.level === 'error' || l.level === 'log-error') && !/favicon/i.test(l.text))
  );
}

async function selftest(page, label) {
  await page.waitFor(`document.title === 'SELFTEST_OK' || document.title === 'SELFTEST_FAIL'`, 30000);
  const result = await page.eval(`window.__MDLIVE_SELFTEST__`);
  const failedChecks = Object.entries(result.checks).filter(([, v]) => !v).map(([k]) => k);
  check(`${label}: selftest ok`, result.ok, failedChecks.length ? `failed: ${failedChecks.join(', ')}` : JSON.stringify(result.counts));
  return result;
}

async function findWorker(browser, extId) {
  for (let i = 0; i < 60; i += 1) {
    const { targetInfos } = await browser.send('Target.getTargets');
    if (targetInfos.some((t) => t.type === 'service_worker' && t.url === `chrome-extension://${extId}/background.js`)) return true;
    await sleep(250);
  }
  return false;
}

async function browserChecks() {
  console.log('\n# Browser checks (headless Chrome)');
  const chrome = await launchChrome({ extensionDir: EXT });
  const summary = {};
  try {
    const extId = chrome.extensionId;
    check('extension loads unpacked (CDP Extensions.loadUnpacked)', !!extId, extId || 'not loaded');
    const swUp = extId ? await findWorker(chrome.browser, extId) : false;
    check('extension service worker starts', swUp);

    /* --- extension app selftest --- */
    if (extId) {
      const base = `chrome-extension://${extId}/app.html`;
      const page = await openPage(chrome.browser, `${base}?selftest=1&theme=light`);
      summary.extension = await selftest(page, 'extension app');
      const bad = seriousLogs(page.logs, { fixture: true });
      check('extension app (XSS fixture): no unexpected console errors', !bad.length, bad.slice(0, 3).map((l) => l.text).join(' | '));
      const net = nonLocalRequests(page.logs);
      check('extension app: zero network requests', !net.length, net.slice(0, 3).join(', '));
      await page.close();

      /* persistence round-trip through chrome.storage.local */
      const p2 = await openPage(chrome.browser, `${base}?theme=light`);
      await p2.waitFor(`document.querySelector('#preview h1')`);
      await p2.waitFor(`document.querySelector('.mermaid-diagram svg')`, 20000).catch(() => {});
      await sleep(500);
      const strict = seriousLogs(p2.logs);
      check('extension app (welcome doc): zero console errors / CSP violations', !strict.length, strict.slice(0, 2).map((l) => l.text.slice(0, 140)).join(' | '));
      await p2.eval(`(() => { const e = document.getElementById('editor'); e.value = '# Persisted note\\n\\nhello'; e.dispatchEvent(new Event('input', {bubbles:true})); })()`);
      await sleep(900);
      await p2.send('Page.reload');
      await sleep(500);
      const persisted = await p2.waitFor(`document.getElementById('editor') && document.getElementById('editor').value.startsWith('# Persisted note') && document.getElementById('editor').value`, 10000).catch(() => null);
      check('extension app: autosave persists across reload (chrome.storage.local)', !!persisted);
      await p2.close();

      /* new features: file link + save back + watch, line sync, call-outs */
      const fx = await openPage(chrome.browser, `${base}?selftest=features&theme=light`, { width: 1440, height: 900 });
      await fx.waitFor(`window.__MDLIVE_TEST__ && document.querySelector('#preview h1')`);
      const feat = await fx.eval(fs.readFileSync(path.join(root, 'scripts', 'smoke-features.js'), 'utf8'));
      const group = (keys) => keys.filter((k) => feat[k] !== true);
      const fileKeys = ['badgeShown', 'badgeSynced', 'badgeEdited', 'savedToFile', 'badgeSyncedAfterSave', 'noDownloadFallback', 'ownSaveNotFlagged', 'linkRemembered'];
      const watchKeys = ['quietReload', 'quietReloadPreview', 'barShown', 'localKeptWhileBar', 'reloadButton', 'keepMine'];
      let badF = group(fileKeys);
      check('⌘S saves back into the linked file; badge shows saved / not saved; link remembered', !badF.length, badF.length ? `failed: ${badF.join(', ')}` : '');
      badF = group(watchKeys);
      check('file changed on disk: quiet reload without local edits, bar with them (Reload / Keep mine)', !badF.length, badF.length ? `failed: ${badF.join(', ')}` : '');
      check('line sync: editor → preview puts the same heading at the top', feat.syncEditorToPreview, `offsets px: ${JSON.stringify(feat.syncOffsets)}`);
      check('line sync: preview → editor lands on the same source line', feat.syncPreviewToEditor, `got line ${feat.previewToEditorLine}`);
      check('click a preview paragraph → editor caret moves to its line', feat.clickJump);
      const fxErr = seriousLogs(fx.logs);
      check('features page: no console errors', !fxErr.length, fxErr.slice(0, 2).map((l) => l.text.slice(0, 160)).join(' | '));
      await fx.close();

      /* disk-level proof with a real file on this Mac: open it via the hidden file input path,
       * and confirm the drop path asks the browser for a writable handle (getAsFileSystemHandle). */
      const diskDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdlive-disk-'));
      process.on('exit', () => fs.rmSync(diskDir, { recursive: true, force: true }));
      const diskFile = path.join(diskDir, 'callouts.md');
      fs.writeFileSync(diskFile, '# Call-outs\n\n> [!NOTE]\n> Note body.\n\n> [!TIP]\n> Tip body.\n\n> [!IMPORTANT]\n> Important body.\n\n> [!WARNING]\n> Warning body.\n\n> [!CAUTION]\n> Caution body.\n\n> A plain quote.\n');
      const dp = await openPage(chrome.browser, `${base}?theme=light&mode=read`, { width: 1200, height: 1100 });
      await dp.waitFor(`document.querySelector('#preview h1')`);
      await dp.send('DOM.enable');
      const { root: docRoot } = await dp.send('DOM.getDocument');
      const { nodeId } = await dp.send('DOM.querySelector', { nodeId: docRoot.nodeId, selector: '#file-input' });
      await dp.send('DOM.setFileInputFiles', { nodeId, files: [diskFile] });
      await dp.waitFor(`document.querySelectorAll('#preview .callout').length === 5`, 8000).catch(() => {});
      const callouts = await dp.eval(`({
        kinds: [...document.querySelectorAll('#preview blockquote.callout')].map((b) => [...b.classList].find((c) => c.startsWith('callout-'))),
        titles: [...document.querySelectorAll('#preview .callout-title')].map((t) => t.textContent.trim()),
        markerLeft: /\\[!/.test(document.getElementById('preview').textContent),
        plain: document.querySelectorAll('#preview blockquote:not(.callout)').length,
        badgeHidden: document.getElementById('file-link').hidden,
        dropAsksForHandle: typeof DataTransferItem.prototype.getAsFileSystemHandle === 'function',
      })`);
      check('call-outs: all five render with titles, marker text removed, plain quote untouched',
        JSON.stringify(callouts.kinds) === JSON.stringify(['callout-note', 'callout-tip', 'callout-important', 'callout-warning', 'callout-caution']) && !callouts.markerLeft && callouts.plain === 1,
        callouts.titles.join(' · '));
      check('file opened without a handle is not shown as linked (no false "saved to file")', callouts.badgeHidden);
      check('drop path: this Chrome offers writable handles for dropped files', callouts.dropAsksForHandle);
      await dp.screenshot(path.join(SHOTS, 'callouts.png'));
      await dp.close();

      /* line-break style, task boxes, diagram pictures */
      const d2 = fs.mkdtempSync(path.join(os.tmpdir(), 'mdlive-f2-'));
      process.on('exit', () => fs.rmSync(d2, { recursive: true, force: true }));
      await chrome.browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: d2, eventsEnabled: true });
      const f2 = await openPage(chrome.browser, `${base}?selftest=features&theme=light`);
      await f2.waitFor(`window.__MDLIVE_TEST__ && document.querySelector('#preview h1')`);
      const r2 = await f2.eval(fs.readFileSync(path.join(root, 'scripts', 'smoke-features2.js'), 'utf8'));
      const scriptErrors2 = ['lineEndingsError', 'tasksError', 'diagramError'].filter((k) => r2[k]).map((k) => `${k}: ${r2[k]}`);
      check('new-feature test script ran without errors', !scriptErrors2.length, scriptErrors2.join(' | '));
      check(
        'line breaks: a Windows-style file keeps its line breaks and start marker through ⌘S, and follows later outside changes',
        r2.lineEndingsKept === true && r2.followsNewStyle === true,
        `saved ${JSON.stringify(r2.saved)} · indicator "${r2.formatLabel}" → "${r2.formatAfterOutsideChange}"`
      );
      const taskBadMode = r2.modeForTaskChecks !== 'split';
      const taskKeys = ['boxesEnabled', 'secondTicked', 'caretUnmoved', 'mouseClickReturnsToTyping', 'previewShowsTick', 'nestedUnticked', 'keyboardKeepsFocusOnBox', 'secondUnticked', 'othersUntouched', 'newDocClearsFile'];
      const taskBad = taskBadMode ? ['modeForTaskChecks'] : taskKeys.filter((k) => r2[k] !== true);
      check('task boxes: tick on the formatted side with mouse and keyboard; other items and the typing position untouched', !taskBad.length, taskBad.length ? `failed: ${taskBad.join(', ')} · focus: ${r2.focusBeforeFocusCall} → ${r2.focusAfterFocusCall} → click ${r2.focusRightAfterClick} · ${r2.focusBeforeClick} · log ${r2.focusLog} · by hand: ${r2.focusByHandAfterwards}` : '');
      const pngFile = fs.readdirSync(d2).find((f) => f.endsWith('.png'));
      let pngOk = false;
      let pngDetail = 'no file downloaded';
      if (pngFile) {
        const buf = fs.readFileSync(path.join(d2, pngFile));
        const isPng = buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
        const width = buf.readUInt32BE(16);
        const height = buf.readUInt32BE(20);
        pngOk = isPng && r2.pngNotBlank === true && width === r2.png.width && height === r2.png.height;
        pngDetail = `${pngFile}: ${width}×${height}, ${Math.round(buf.length / 1024)} KB, ${r2.png && r2.png.opaquePercent}% drawn`;
      }
      check('diagrams: Save PNG downloads a real, non-blank picture', pngOk, pngDetail);
      const f2Errors = seriousLogs(f2.logs);
      check('new features: no console errors', !f2Errors.length, f2Errors.slice(0, 2).map((l) => l.text.slice(0, 160)).join(' | '));
      summary.features2 = r2;
      await f2.close();

      /* defects found in the bug hunt (14 Dec 2026): each stays fixed */
      const db = fs.mkdtempSync(path.join(os.tmpdir(), 'mdlive-bugs-'));
      process.on('exit', () => fs.rmSync(db, { recursive: true, force: true }));
      await chrome.browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: db, eventsEnabled: true });
      const bp = await openPage(chrome.browser, `${base}?selftest=features&theme=light`);
      await bp.waitFor(`window.__MDLIVE_TEST__ && document.querySelector('#preview h1')`);
      const bug = await bp.eval(fs.readFileSync(path.join(root, 'scripts', 'smoke-bugs.js'), 'utf8'));
      summary.bugHunt = bug;
      const bugErrors = Object.keys(bug).filter((k) => k.endsWith('Error')).map((k) => `${k}: ${bug[k]}`);
      check('bug-hunt checks ran without errors', !bugErrors.length, bugErrors.join(' | '));
      const expect = [
        ['ticking a task box can be undone with ⌘Z', 'tickCanBeUndone'],
        ['a UTF-16 file opens correctly and is labelled UTF-16', 'utf16ReadsCorrectly'],
        ['Thai words are shown as an estimate, with an exact character count', 'thaiWordsAreEstimated'],
        ['characters are counted', 'charactersAreCounted'],
        ['English words are counted exactly', 'englishWordsExact'],
        ['an empty document shows 0 words and 0 min read', 'emptyDocument'],
        ['a blank title shows as "Untitled" everywhere', 'blankTitleBecomesUntitled'],
        ['diagrams do not blink while typing', 'diagramsDoNotBlinkWhileTyping'],
        ['Edit pressed twice for the same file makes one document', 'editTwiceMakesOneCopy'],
        ['a link written as raw HTML keeps NMD in its tab', 'rawLinkStaysInNmd'],
        ['a link written as raw HTML opens in a safe new tab', 'rawLinkOpensSafely'],
      ];
      const bugBad = expect.filter(([, key]) => bug[key] !== true).map(([label]) => label);
      check('bug hunt: 11 fixed defects stay fixed', !bugBad.length, bugBad.length ? `failed: ${bugBad.join('; ')}` : '11 of 11');

      /* the toolbar button brings the open editor forward and never reloads it */
      const editorTabs = async () => (await chrome.browser.send('Target.getTargets')).targetInfos.filter((t) => t.type === 'page' && t.url.startsWith(base)).length;
      await bp.eval('window.__stillHere = true');
      const tabsBefore = await editorTabs();
      await bp.eval('chrome.runtime.sendMessage({ type: "mdlive:open-editor" })');
      await sleep(1200);
      const tabsAfterFirst = await editorTabs();
      await bp.eval("chrome.runtime.sendMessage({ type: \"mdlive:open-editor\" })");
      await sleep(1200);
      check(
        'toolbar button: opens the editor once, then reuses that tab without reloading it',
        tabsAfterFirst === tabsBefore + 1 && (await editorTabs()) === tabsAfterFirst && (await bp.eval('window.__stillHere === true')),
        `editor tabs: ${tabsBefore} → ${tabsAfterFirst} → ${await editorTabs()}`
      );
      const bugLogs = seriousLogs(bp.logs, { fixture: true });
      check('bug-hunt page: no unexpected console errors', !bugLogs.length, bugLogs.slice(0, 2).map((l) => l.text.slice(0, 160)).join(' | '));
      await bp.close();

      /* the remembered view mode is set before the app's own code runs (no flash of the wrong layout) */
      const mk = await openPage(chrome.browser, `${base}?boot-probe`);
      await mk.waitFor(`document.readyState === 'complete'`);
      await mk.eval(`localStorage.setItem('mdlive.prefs', JSON.stringify({ theme: 'light', mode: 'read' }))`);
      await mk.close();
      const blocked = await openPage(chrome.browser, 'about:blank');
      await blocked.send('Network.enable');
      await blocked.send('Network.setBlockedURLs', { urls: ['*app.js*', '*chunks/*'] });
      await blocked.send('Page.navigate', { url: `${base}?boot-probe` });
      await sleep(1500);
      const boot = await blocked.eval('({ mode: document.documentElement.dataset.mode, appRan: document.querySelectorAll("#preview *").length > 0 })');
      check('start-up: the remembered view mode is applied before the app code runs', boot.mode === 'read' && !boot.appRan, JSON.stringify(boot));
      await blocked.close();

      /* layout: status bar pinned to the bottom at several window sizes (regression: hidden file bar) */
      const layoutBad = [];
      for (const [w, h] of [[1440, 900], [1200, 1100], [420, 860]]) {
        const lp = await openPage(chrome.browser, `${base}?theme=light`, { width: w, height: h });
        await lp.waitFor(`document.querySelector('#preview h1')`);
        const m = await lp.eval(`(() => { const el = document.querySelector('.statusbar'); const s = el.getBoundingClientRect(); return { bottom: Math.round(s.bottom), h: Math.round(s.height), vh: innerHeight, overflow: el.scrollWidth - el.clientWidth }; })()`);
        if (m.bottom !== m.vh || m.h > 30) layoutBad.push(`${w}×${h}: bottom ${m.bottom}/${m.vh}, height ${m.h}`);
        if (m.overflow > 1) layoutBad.push(`${w}×${h}: status bar overflows by ${m.overflow}px`);
        await lp.close();
      }
      check('layout: status bar sits at the bottom and does not overflow at 3 sizes', !layoutBad.length, layoutBad.join('; '));

      /* font check: a measurement, not an assumption */
      const fp = await openPage(chrome.browser, `${base}?theme=light`);
      await fp.waitFor(`document.querySelector('#preview h1')`);
      const fonts = await fp.eval(fs.readFileSync(path.join(root, 'scripts', 'font-check.js'), 'utf8'));
      for (const row of fonts.rows) check(`font: ${row.role}`, row.used, `${row.named}px vs ${row.without}px`);
      const fontReq = fp.logs.filter((l) => l.level === 'request' && /fonts\.(googleapis|gstatic)|\.woff2?($|\?)/.test(l.text) && !/^(chrome-extension|data):/.test(l.text));
      check('fonts: none loaded from the web', !fontReq.length, fontReq.map((l) => l.text).join(', '));
      await fp.close();

      /* interaction smoke test: every toolbar button, menus, panels, docs, exports */
      const dl = fs.mkdtempSync(path.join(os.tmpdir(), 'mdlive-dl-'));
      await chrome.browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dl, eventsEnabled: true });
      const ui = await openPage(chrome.browser, `${base}?theme=light`);
      await ui.waitFor(`document.querySelector('#preview h1')`);
      const interaction = await ui.eval(fs.readFileSync(path.join(root, 'scripts', 'smoke-ui.js'), 'utf8'));
      await sleep(1500);
      const flat = { ...interaction, ...Object.fromEntries(Object.entries(interaction.toolbar).map(([k, v]) => [`toolbar_${k}`, v])), ...Object.fromEntries(Object.entries(interaction.menus).map(([k, v]) => [k, v])) };
      delete flat.toolbar; delete flat.menus;
      const badUi = Object.entries(flat).filter(([k, v]) => v === false).map(([k]) => k);
      check('interaction: toolbar, shortcuts, menus, modes, theme, outline, docs CRUD, modals', !badUi.length, badUi.length ? `failed: ${badUi.join(', ')}` : `${Object.keys(flat).length} assertions`);
      const files = fs.readdirSync(dl);
      const want = ['.md', '.html', '.doc', '.txt'];
      process.on('exit', () => fs.rmSync(dl, { recursive: true, force: true }));
      check('exports download .md/.html/.doc/.txt', want.every((e) => files.some((f) => f.endsWith(e))), files.join(', '));
      const htmlExport = files.find((f) => f.endsWith('.html'));
      if (htmlExport) {
        const s = fs.readFileSync(path.join(dl, htmlExport), 'utf8');
        const controls = (text) => ({
          buttons: (text.match(/<button/g) || []).length,
          anchorLinks: (text.match(/<a class="heading-anchor"/g) || []).length,
          liveBoxes: (text.match(/<input(?![^>]*disabled)[^>]*checkbox/g) || []).length,
        });
        const wordExport = files.find((f) => f.endsWith('.doc'));
        const htmlControls = controls(s);
        const wordControls = wordExport ? controls(fs.readFileSync(path.join(dl, wordExport), 'utf8')) : null;
        check(
          'exports carry no dead controls (no Copy / Save PNG buttons, no tick boxes that do nothing)',
          !!wordControls && !htmlControls.buttons && !htmlControls.anchorLinks && !htmlControls.liveBoxes && !wordControls.buttons && !wordControls.anchorLinks && !wordControls.liveBoxes,
          `html ${JSON.stringify(htmlControls)} · word ${JSON.stringify(wordControls)}`
        );
        check('HTML export is standalone (inline KaTeX fonts, no scripts, no remote assets)', /data:font\/woff2/.test(s) && !/<script/i.test(s) && !/(src|href)="https?:/.test(s), `${(s.length / 1024).toFixed(0)} KB`);
      }
      const uiErrors = seriousLogs(ui.logs);
      check('interaction: no console errors', !uiErrors.length, uiErrors.slice(0, 2).map((l) => l.text.slice(0, 140)).join(' | '));
      await ui.close();
      fs.rmSync(dl, { recursive: true, force: true });

      /* screenshots of the real extension UI with the welcome doc */
      const shots = [
        ['app-light.png', 'light', 'split', 1440, 900],
        ['app-dark.png', 'dark', 'split', 1440, 900],
        ['read-mode.png', 'light', 'read', 1440, 900],
        ['narrow.png', 'light', 'split', 420, 860],
      ];
      // reset to the welcome document for screenshots
      const reset = await openPage(chrome.browser, `${base}`);
      await reset.waitFor(`document.getElementById('editor')`);
      await reset.eval(`chrome.storage.local.clear().then(() => localStorage.clear())`);
      await reset.close();
      for (const [file, theme, mode, width, height] of shots) {
        const sp = await openPage(chrome.browser, `${base}?theme=${theme}&mode=${mode}`, { width, height });
        await sp.waitFor(`document.querySelector('.mermaid-diagram svg') || document.querySelector('.diagram-error')`, 20000).catch(() => {});
        await sp.eval(`document.activeElement && document.activeElement.blur()`);
        await sleep(400);
        await sp.screenshot(path.join(SHOTS, file));
        await sp.close();
      }
      check('screenshots captured', shots.every(([f]) => fs.existsSync(path.join(SHOTS, f))), shots.map(([f]) => f).join(', '));

      /* --- local .md reader via content script --- */
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdlive-reader-'));
      const mdFile = path.join(tmp, 'README.md');
      fs.copyFileSync(path.join(root, 'samples', 'welcome.md'), mdFile);
      const htmlFile = path.join(tmp, 'page.html');
      fs.writeFileSync(htmlFile, '<!doctype html><title>plain</title><p>untouched page</p>');

      // file:// access for unpacked extensions must be enabled by the user; flip it in the test profile.
      const prefsPath = path.join(chrome.profile, 'Default', 'Preferences');
      const allowed = await enableFileAccess(chrome, extId, prefsPath);

      const rp = await openPage(chrome.browser, `file://${mdFile}`, { width: 1440, height: 900 });
      const mounted = await rp.waitFor(`document.documentElement.classList.contains('mdlr-active')`, 15000).catch(() => false);
      check('reader: activates on local .md files', !!mounted, allowed ? '' : 'file-URL access could not be enabled in test profile');
      if (mounted) {
        await rp.waitFor(`document.querySelector('.mdlr .mermaid-diagram svg')`, 20000).catch(() => {});
        const info = await rp.eval(`({
          katex: document.querySelectorAll('.mdlr .katex').length,
          svg: document.querySelectorAll('.mdlr .mermaid-diagram svg').length,
          code: document.querySelectorAll('.mdlr .code-block .hljs span').length,
          toc: document.querySelectorAll('.mdlr-toc-item').length,
          table: document.querySelectorAll('.mdlr table').length,
          katexFontLoaded: document.fonts.check('16px KaTeX_Main'),
        })`);
        check('reader: renders math, diagram, code, table, TOC', info.katex > 0 && info.svg > 0 && info.code > 0 && info.table > 0 && info.toc > 1, JSON.stringify(info));
        await sleep(300);
        await rp.screenshot(path.join(SHOTS, 'reader.png'));
        await rp.eval(`document.querySelector('[data-action="raw"]').click()`);
        const rawShown = await rp.eval(`!document.querySelector('.mdlr-raw').hidden && document.querySelector('.mdlr-raw').textContent.includes('# Welcome')`);
        check('reader: Raw toggle shows original Markdown', rawShown);
        const rdl = fs.mkdtempSync(path.join(os.tmpdir(), 'mdlive-rdl-'));
        await chrome.browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: rdl, eventsEnabled: true });
        await rp.eval(`document.querySelector('.mdlr [data-mermaid-png]').click()`);
        let readerPng = null;
        for (let i = 0; i < 30 && !readerPng; i += 1) {
          await sleep(200);
          readerPng = fs.readdirSync(rdl).find((f) => f.endsWith('.png')) || null;
        }
        let readerPngBytes = 0;
        if (readerPng) readerPngBytes = fs.statSync(path.join(rdl, readerPng)).size;
        fs.rmSync(rdl, { recursive: true, force: true });
        check('reader: Save PNG downloads a picture from a local .md file', !!readerPng && readerPngBytes > 1000, readerPng ? `${readerPng}, ${Math.round(readerPngBytes / 1024)} KB` : 'no file downloaded');
        const net = nonLocalRequests(rp.logs);
        check('reader: zero network requests', !net.length, net.slice(0, 3).join(', '));
        const bad = seriousLogs(rp.logs);
        check('reader: no console errors', !bad.length, bad.slice(0, 3).map((l) => l.text).join(' | '));
      }
      await rp.close();

      /* a file with a Thai name and spaces; links in a local file open away from it */
      const thaiFile = path.join(tmp, 'รายงาน ประจำปี.md');
      fs.writeFileSync(thaiFile, '# รายงาน\n\n[x](https://example.com/a)\n\n<a href="https://example.com/b">raw html link</a>\n');
      const tp = await openPage(chrome.browser, encodeURI(`file://${thaiFile}`));
      const thaiMounted = await tp.waitFor(`document.documentElement.classList.contains('mdlr-active')`, 15000).catch(() => false);
      const thaiHeading = thaiMounted ? await tp.waitFor(`document.querySelector('.mdlr h1') && document.querySelector('.mdlr h1').textContent`, 8000).catch(() => '') : '';
      check('reader: works on a file whose name is Thai and contains spaces', thaiMounted && /รายงาน/.test(thaiHeading), thaiHeading);
      if (thaiMounted) {
        // The reader's code runs in the extension's own isolated world, so how it opens the tab
        // cannot be observed from here. What can be: it takes over the click, so the file stays on screen.
        const links = await tp.eval(`[...document.querySelectorAll('.mdlr a[href^="http"]')].map((a) => {
          const ev = new MouseEvent('click', { bubbles: true, cancelable: true });
          a.dispatchEvent(ev);
          return ev.defaultPrevented;
        })`);
        check('reader: links to other sites are taken over, so the file stays on screen', links.length === 2 && links.every(Boolean), JSON.stringify(links));
      }
      await tp.close();

      const hp = await openPage(chrome.browser, `file://${htmlFile}`);
      await sleep(1500);
      const touched = await hp.eval(`document.documentElement.classList.contains('mdlr-active') || !!document.querySelector('.mdlr')`);
      check('reader: leaves normal HTML pages untouched', !touched);
      await hp.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }

    /* --- portable single file --- */
    const pp = await openPage(chrome.browser, `file://${PORTABLE}?selftest=1&theme=dark`);
    summary.portable = await selftest(pp, 'portable file');
    const bad = seriousLogs(pp.logs, { fixture: true });
    check('portable file: no unexpected console errors', !bad.length, bad.slice(0, 3).map((l) => l.text).join(' | '));
    const net = nonLocalRequests(pp.logs);
    check('portable file: zero network requests', !net.length, net.slice(0, 3).join(', '));
    await pp.close();
  } finally {
    await chrome.close();
  }
  return summary;
}

async function enableFileAccess(chrome, extId, prefsPath) {
  // Use the developer-mode extensions page API available to chrome://extensions.
  try {
    const page = await openPage(chrome.browser, `chrome://extensions/?id=${extId}`);
    await sleep(800);
    await page.eval(`new Promise((res) => chrome.developerPrivate.updateExtensionConfiguration({extensionId: '${extId}', fileAccess: true}, () => res(true)))`);
    await page.close();
    await sleep(1200);
    return true;
  } catch (error) {
    console.log(`  (could not enable file access automatically: ${error.message.split('\n')[0]})`);
    return false;
  }
}

/* ------------------------------------------------------------------ */

staticChecks();
const summary = await browserChecks().catch((error) => {
  check('browser checks ran', false, error.stack || error.message);
  return {};
});
fs.mkdirSync(SHOTS, { recursive: true });
fs.writeFileSync(path.join(root, 'docs', 'verify-report.json'), JSON.stringify({ at: new Date().toISOString(), results, summary }, null, 2));
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
