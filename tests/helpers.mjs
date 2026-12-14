import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Install a jsdom window as globals so DOMPurify / KaTeX DOM code works in node. */
export function installDom() {
  if (globalThis.__mdliveDom) return globalThis.__mdliveDom;
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
  const g = globalThis;
  g.window = dom.window;
  g.document = dom.window.document;
  for (const key of ['Node', 'Element', 'HTMLElement', 'DocumentFragment', 'NodeFilter', 'DOMParser', 'CSS']) {
    if (dom.window[key]) g[key] = dom.window[key];
  }
  if (!g.CSS) g.CSS = { escape: (s) => String(s).replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`) };
  g.__mdliveDom = dom;
  return dom;
}

/** Bundle a src module (resolving .md/.css text imports) and import it. */
export async function loadModule(relPath) {
  installDom();
  const outfile = path.join(os.tmpdir(), `mdlive-test-${path.basename(relPath, '.js')}-${process.pid}.mjs`);
  await build({
    entryPoints: [path.join(root, relPath)],
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    mainFields: ['module', 'main'],
    outfile,
    loader: { '.md': 'text', '.css': 'text' },
    logLevel: 'silent',
    external: ['mermaid'],
  });
  const mod = await import(pathToFileURL(outfile).href);
  fs.unlinkSync(outfile); // module is loaded; don't leave bundles in the system temp folder
  return mod;
}

export const sample = (name) => fs.readFileSync(path.join(root, 'samples', name), 'utf8');
export const ROOT = root;
