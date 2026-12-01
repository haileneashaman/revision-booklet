// Fonts are bundled into the page (no network requests). In the built page they are
// data: URLs decoded here; in development they are served by Vite from the same origin.
import regularUrl from 'dejavu-fonts-ttf/ttf/DejaVuSans.ttf';
import boldUrl from 'dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf';
import italicUrl from 'dejavu-fonts-ttf/ttf/DejaVuSans-Oblique.ttf';

async function bytes(url) {
  if (url.startsWith('data:')) {
    const b64 = url.slice(url.indexOf(',') + 1);
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new Uint8Array(await (await fetch(url)).arrayBuffer());
}

let cache = null;
export function loadFonts() {
  cache ||= Promise.all([bytes(regularUrl), bytes(boldUrl), bytes(italicUrl)])
    .then(([regular, bold, italic]) => ({ regular, bold, italic }));
  return cache;
}
