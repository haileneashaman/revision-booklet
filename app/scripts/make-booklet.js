// Build booklets from the command line (testing only; staff use the web page).
// Usage: node scripts/make-booklet.js <pack.zip> <prelim.xlsx> <forms.xlsx> <out folder> [email ...]
import fs from 'node:fs';
import path from 'node:path';
import { loadPack } from '../src/core/pack.js';
import { readWorkbook, readPrelim } from '../src/core/workbooks.js';
import { parseForms } from '../src/core/forms.js';
import { prepareRun, planPupil, buildPdf, DEFAULT_SETTINGS } from '../src/core/booklet.js';
import { SourceCache } from '../src/core/render.js';
import { FONTS } from './fonts.js';


async function main() {
  const [packZip, prelimX, formsX, out, ...emails] = process.argv.slice(2);
  const pack = await loadPack(fs.readFileSync(packZip));
  const prelim = readPrelim(readWorkbook(fs.readFileSync(prelimX))).rows;
  const forms = parseForms(fs.readFileSync(formsX), prelim);
  const run = prepareRun(pack, prelim);
  const settings = { ...DEFAULT_SETTINGS, prelimName: 'N5 Biology Prelim 2025' };
  const sources = new SourceCache(pack.paper);
  fs.mkdirSync(out, { recursive: true });
  const pupils = emails.length ? forms.pupils.filter((p) => emails.includes(p.email)) : forms.pupils;
  for (const p of pupils) {
    const t0 = Date.now();
    const plan = planPupil(run, p, settings);
    const appendixBytes = {};
    for (const g of plan.guides || []) if (g.file) appendixBytes[g.file] = await pack.appendix(g.file);
    const { bytes, layout } = await buildPdf(pack.meta.display_name, plan, settings, FONTS, sources, { date: new Date(2026, 11, 1), appendixBytes });
    const f = path.join(out, p.email.split('@')[0] + '.pdf');
    fs.writeFileSync(f, bytes);
    console.log(`${p.name}: ${plan.diagnosis.extension ? 'Extension ' : ''}${plan.diagnosis.targets.join(', ')}; ` +
      `guides: ${(plan.guides || []).map((g) => g.name).join(', ') || 'none'}; ${layout.grandTotal} pages, ${(bytes.length / 1e6).toFixed(2)} MB, ${Date.now() - t0} ms`);
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
