// Font bytes for Node scripts and tests (the web app bundles the same files).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../node_modules/dejavu-fonts-ttf/ttf');
const read = (f) => fs.readFileSync(path.join(dir, f));
export const FONTS = { regular: read('DejaVuSans.ttf'), bold: read('DejaVuSans-Bold.ttf'), italic: read('DejaVuSans-Oblique.ttf') };
