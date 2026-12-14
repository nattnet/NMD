import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/* Redraws src/assets/icons/*.png from src/assets/icon.svg. Run only after changing the logo:
 *   npm run icons
 * Needs macOS (the `sips` tool) and Google Chrome. The normal build only copies the PNGs. */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const r = (...p) => path.join(root, ...p);
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

function pngSize(file) {
  const b = fs.readFileSync(file);
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

const outDir = r('src', 'assets', 'icons');
const work = r('.cache', 'icons');
fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(work, { recursive: true });
const svg = fs.readFileSync(r('src', 'assets', 'icon.svg'), 'utf8');
const html = path.join(work, 'icon.html');
fs.writeFileSync(
  html,
  `<!doctype html><html><head><style>html,body{margin:0;background:transparent}svg{display:block;width:512px;height:512px}</style></head><body>${svg}</body></html>`
);
const big = path.join(work, 'icon-512.png');
execFileSync(
  CHROME,
  ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--default-background-color=00000000', `--screenshot=${big}`, '--window-size=512,512', `file://${html}`],
  { stdio: 'ignore', timeout: 60000 }
);
for (const s of [16, 32, 48, 128]) {
  const out = path.join(outDir, `icon-${s}.png`);
  execFileSync('sips', ['-z', String(s), String(s), big, '--out', out], { stdio: 'ignore' });
  const dim = pngSize(out);
  if (dim.width !== s || dim.height !== s) throw new Error(`icon ${s} has size ${dim.width}x${dim.height}`);
}
console.log(`icons redrawn from ${createHash('sha256').update(svg).digest('hex').slice(0, 12)} into src/assets/icons/`);
