/* Run one smoke script inside the real extension app page and print its JSON result.
 * Usage: node scripts/run-smoke.mjs scripts/smoke-features2.js [light|dark]   */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { launchChrome, openPage } from './cdp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = process.argv[2];
if (!file) {
  console.error('usage: node scripts/run-smoke.mjs <script.js> [light|dark]');
  process.exit(2);
}
const chrome = await launchChrome({ extensionDir: path.join(root, 'extension') });
const downloads = fs.mkdtempSync(path.join(os.tmpdir(), 'mdlive-smoke-'));
try {
  await chrome.browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads, eventsEnabled: true });
  const page = await openPage(
    chrome.browser,
    `chrome-extension://${chrome.extensionId}/app.html?selftest=features&theme=${process.argv[3] || 'light'}`,
    { width: 1440, height: 900 }
  );
  await page.waitFor(`window.__MDLIVE_TEST__ && document.querySelector('#preview h1')`);
  // NMD_FRONT=1 opens another tab in front first, as happens during the full verification run
  const front = process.env.NMD_FRONT ? await openPage(chrome.browser, 'about:blank') : null;
  // NMD_FIRST_BATCH=1 runs the earlier feature test in the same browser profile first, as the full run does
  if (process.env.NMD_FIRST_BATCH) {
    const first = await openPage(chrome.browser, `chrome-extension://${chrome.extensionId}/app.html?selftest=features`);
    await first.waitFor(`window.__MDLIVE_TEST__ && document.querySelector('#preview h1')`);
    await first.eval(fs.readFileSync(path.join(root, 'scripts', 'smoke-features.js'), 'utf8'));
    await first.close();
  }
  const result = await page.eval(fs.readFileSync(path.resolve(root, file), 'utf8'));
  result.__downloads = fs.readdirSync(downloads);
  result.__errors = page.logs
    .filter((l) => l.level === 'exception' || (l.level.includes('error') && !/\/x$/.test(l.url || '') && !/inline event handler/.test(l.text)))
    .map((l) => l.text);
  console.log(JSON.stringify(result, null, 1));
  await page.close();
  if (front) await front.close();
} finally {
  await chrome.close();
  fs.rmSync(downloads, { recursive: true, force: true });
}
