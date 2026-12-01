// After `vite build`: inline the script and stylesheet into dist/index.html and add a
// Content-Security-Policy that allows only those exact inline blocks (by SHA-256 hash).
// Inline blocks work from file:// where separate module files are blocked.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const dist = path.resolve('dist');
let html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
const hash = (s) => `'sha256-${crypto.createHash('sha256').update(s, 'utf8').digest('base64')}'`;

const scriptTag = html.match(/<script type="module" crossorigin src="\.\/(assets\/[^"]+\.js)"><\/script>/);
const styleTag = html.match(/<link rel="stylesheet" crossorigin href="\.\/(assets\/[^"]+\.css)">/);
if (!scriptTag || !styleTag) throw new Error('assemble: could not find the built script or stylesheet tag');

let js = fs.readFileSync(path.join(dist, scriptTag[1]), 'utf8').replace(/<\/script/gi, '<\\/script');
const css = fs.readFileSync(path.join(dist, styleTag[1]), 'utf8');

const csp = [
  "default-src 'self'",
  `script-src ${hash(js)}`,
  `style-src ${hash(css)}`,
  "img-src 'self' blob: data:",
  "worker-src 'self' blob:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

// function replacements: the bundle contains "$" sequences that string replacements would expand
html = html
  .replace(scriptTag[0], () => '')
  .replace(styleTag[0], () => `<style>${css}</style>`)
  .replace('<head>', () => `<head>\n<meta http-equiv="Content-Security-Policy" content="${csp}">`)
  .replace('</body>', () => `<script type="module">${js}</script>\n</body>`);
if (!html.includes(js) || !html.includes(css)) throw new Error('assemble: inlined code does not match its hash');

fs.writeFileSync(path.join(dist, 'index.html'), html);
fs.rmSync(path.join(dist, 'assets'), { recursive: true, force: true });
console.log(`assemble: dist/index.html ${(html.length / 1e6).toFixed(1)} MB, single file with CSP`);
