/* Makes the two files for a GitHub release:
 *   release/natts-markdown-desk-extension-<version>.zip  (the extension, manifest.json at the top)
 *   release/natts-markdown-desk-<version>.html           (the single-file version)
 * Run `npm run build` first; `npm run package` does both. */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const out = path.join(root, 'release');
fs.mkdirSync(out, { recursive: true });

const zip = path.join(out, `natts-markdown-desk-extension-${version}.zip`);
const html = path.join(out, `natts-markdown-desk-${version}.html`);
fs.rmSync(zip, { force: true });
// `zip` is on macOS and Linux; Windows users can zip the extension folder by hand
execFileSync('zip', ['-qrX', zip, '.', '-x', '.DS_Store'], { cwd: path.join(root, 'extension') });
fs.copyFileSync(path.join(root, 'dist', 'natts-markdown-desk.html'), html);

const mb = (f) => `${(fs.statSync(f).size / 1048576).toFixed(2)} MB`;
console.log(`${path.relative(root, zip)}  ${mb(zip)}`);
console.log(`${path.relative(root, html)}  ${mb(html)}`);
