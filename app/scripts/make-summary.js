// Build a teacher summary from the command line (testing only).
// Usage: node scripts/make-summary.js <pack.zip> <prelim.xlsx> <forms.xlsx> <out.pdf>
import fs from 'node:fs';
import { loadPack } from '../src/core/pack.js';
import { readWorkbook, readPrelim } from '../src/core/workbooks.js';
import { parseForms } from '../src/core/forms.js';
import { prepareRun, planPupil, DEFAULT_SETTINGS } from '../src/core/booklet.js';
import { notAssessable } from '../src/core/diagnose.js';
import { coverage } from '../src/core/select.js';
import { renderSummary } from '../src/core/summary.js';
import { FONTS } from './fonts.js';

const [packZip, prelimX, formsX, out] = process.argv.slice(2);
const pack = await loadPack(fs.readFileSync(packZip));
const prelim = readPrelim(readWorkbook(fs.readFileSync(prelimX))).rows;
const forms = parseForms(fs.readFileSync(formsX), prelim);
const run = prepareRun(pack, prelim);
const settings = { ...DEFAULT_SETTINGS, prelimName: 'N5 Biology Prelim 2025' };
const plans = forms.pupils.map((p) => planPupil(run, p, settings));
const bytes = await renderSummary({
  display: pack.meta.display_name, prelimName: settings.prelimName, date: Date.UTC(2026, 11, 1), settings,
  keyAreas: pack.meta.key_areas, notAssessable: notAssessable(prelim, pack.meta.key_areas), plans, prelim, weights: run.weights,
  issues: forms, failures: [],
  coverage: pack.meta.key_areas.map((k) => ({ code: k.code, name: k.name, ...coverage(pack.bank, k.code, pack.current, run.seen, settings.mcqPerKA, settings.writtenPerKA) })),
}, FONTS);
fs.writeFileSync(out, bytes);
console.log(`${out}: ${(bytes.length / 1e3).toFixed(0)} KB`);
