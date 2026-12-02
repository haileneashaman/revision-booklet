// Golden tests (brief section 15) against the real N5 Biology pack.
// The pack holds SQA papers so it is never in the repo: these tests skip when it is absent.
// Expected values were checked against the selection rules on 01/12/2026.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadPack } from '../src/core/pack.js';
import { readWorkbook, readPrelim } from '../src/core/workbooks.js';
import { parseForms } from '../src/core/forms.js';
import { prepareRun, planPupil, buildPdf, DEFAULT_SETTINGS } from '../src/core/booklet.js';
import { layoutBooklet } from '../src/core/layout.js';
import { checkLayout } from '../src/core/check.js';
import { SourceCache } from '../src/core/render.js';
import { FONTS } from '../scripts/fonts.js';

const PACK = process.env.PACK || '../work/packs/N5_Biology_pack.zip';
const PRELIM = process.env.PRELIM || '../packs/N5_Biology_Prelim_2025_Coding.xlsx';
const have = fs.existsSync(PACK) && fs.existsSync(PRELIM);
const opts = { skip: have ? false : 'real pack not on this computer' };

let run, golden, klass;
if (have) {
  const pack = await loadPack(fs.readFileSync(PACK));
  const prelim = readPrelim(readWorkbook(fs.readFileSync(PRELIM))).rows;
  run = prepareRun(pack, prelim);
  golden = parseForms(fs.readFileSync('../test-data/forms/forms_golden.xlsx'), prelim);
  klass = parseForms(fs.readFileSync('../test-data/forms/forms_class_30.xlsx'), prelim);
}
const pupil = (e) => golden.pupils.find((p) => p.email === `${e}@pupils.example`);
const ids = (plan) => plan.booklet.sections.map((s) => [s.ka, s.mcq.map((q) => q.id), s.written.map((q) => q.id)]);

test('golden: target key areas', opts, () => {
  const want = {
    golden01: [true, ['SK', 'MO2', 'MO6']],                 // all full marks: Extension
    golden02: [false, ['SK', 'MO2', 'MO6', 'CB2', 'MO4']],  // all zero: priority = lost x exam weight
    golden03: [false, ['MO2', 'CB4']],
    golden04: [false, ['SK', 'CB2']],                       // CB1 and MO4 at 33% are below 35%
    golden05: [true, ['SK', 'MO2', 'CB2']],                 // MO6 all blank: not assessed
  };
  for (const [e, [ext, targets]] of Object.entries(want)) {
    const d = planPupil(run, pupil(e), DEFAULT_SETTINGS).diagnosis;
    assert.equal(d.extension, ext, e);
    assert.deepEqual(d.targets, targets, e);
  }
});

test('golden: question IDs for sets 1 and 2', opts, () => {
  const p = pupil('golden03');
  assert.deepEqual(ids(planPupil(run, p, { ...DEFAULT_SETTINGS, set: 1 })), [
    // last written question in each key area is the extra extended response (only X question in the pool)
    ['MO2', ['2026-S1-Q08', '2025-S1-Q10', '2025-S1-Q11', '2024-S1-Q10', '2024-S1-Q11'], ['2026-S2-Q07', '2025-S2-Q06', '2024-S2-Q06', '2017-S2-Q09']],
    ['CB4', ['2026-S1-Q04', '2026-S1-Q06', '2025-S1-Q04', '2024-S1-Q05', '2023-S1-Q04'], ['2025-S2-Q03', '2024-S2-Q04', '2023-S2-Q04', '2018-S2-Q04']],
  ]);
  assert.deepEqual(ids(planPupil(run, p, { ...DEFAULT_SETTINGS, set: 2 })), [
    ['MO2', ['2023-S1-Q09', '2023-S1-Q10', '2022-S1-Q07', '2022-S1-Q08', '2022-S1-Q09'], ['2023-S2-Q09', '2022-S2-Q10', '2021-S2-Q08']],
    ['CB4', ['2021-S1-Q04', '2019-S1-Q05', '2018-S1-Q05', '2016-S1-Q05', '2015-S1-Q03'], ['2022-S2-Q03', '2021-S2-Q04', '2019-S2-Q03']],
  ]);
});

test('golden: page references for golden pupils', opts, () => {
  const p = pupil('golden03');
  const L = layoutBooklet(planPupil(run, p, DEFAULT_SETTINGS).booklet);
  assert.deepEqual([L.index.sectionPage, L.index.miStart, L.index.miSectionPage], [[4, 10], 19, [19, 21]]);
  assert.deepEqual(L.index.qPages['2026-S2-Q07'], [6]);
  assert.equal(L.index.miPage['2026-S2-Q07'], 19);
  assert.equal(L.index.miPage['2024-S2-Q04'], 23);
});

test('page-reference check passes for every class pupil, sets 1-6 and random, 5 and All key areas', opts, () => {
  const modes = [1, 2, 3, 4, 5, 6].map((set) => [{ set }, null]).concat([[{ selectionMode: 'random' }, 'R-7K4Q'], [{ selectionMode: 'random' }, 'R-0000']]);
  for (const p of klass.pupils) for (const [m, code] of modes) for (const maxKAs of [5, 'all']) {
    const plan = planPupil(run, p, { ...DEFAULT_SETTINGS, ...m, maxKAs }, code);
    assert.deepEqual(checkLayout(layoutBooklet(plan.booklet), plan.booklet), [], `${p.email} ${JSON.stringify(m)} ${maxKAs}`);
  }
});

test('random mode: same code, same booklet; questions only from the pupil\'s target pools', opts, () => {
  const p = pupil('golden03');
  const s = { ...DEFAULT_SETTINGS, selectionMode: 'random' };
  const a = planPupil(run, p, s, 'R-7K4Q'), b = planPupil(run, p, s, 'R-7K4Q');
  assert.deepEqual(ids(a), ids(b));
  assert.equal(a.code, 'R-7K4Q');
  for (const sec of a.booklet.sections) for (const q of [...sec.mcq, ...sec.written]) assert.equal(q.ka, sec.ka);
});

test('class run: one PDF per pupil in the ZIP, unique names', opts, async () => {
  const JSZip = (await import('jszip')).default;
  const { runClass, papersNeeded } = await import('../src/core/classrun.js');
  const plans = golden.pupils.map((p) => planPupil(run, p, DEFAULT_SETTINGS));
  plans.push({ ...plans[0], pupil: { ...plans[0].pupil, email: 'other@pupils.example' } });   // same name twice
  const papers = {};
  for (const f of papersNeeded(plans)) papers[f] = await run.pack.paper(f);
  let last = null;
  const summary = { display: 'National 5 Biology', prelimName: 'Prelim', date: Date.UTC(2026, 11, 1), settings: DEFAULT_SETTINGS,
    keyAreas: run.pack.meta.key_areas, notAssessable: [], issues: golden, coverage: [] };
  const res = await runClass({ display: 'National 5 Biology', plans, settings: DEFAULT_SETTINGS, fonts: FONTS, papers,
    crest: null, date: Date.UTC(2026, 11, 1), summary }, (d, t) => { last = [d, t]; });
  assert.equal(res.made, 6);
  assert.deepEqual(res.failures, []);
  assert.deepEqual(last, [6, 6]);
  const names = Object.keys((await JSZip.loadAsync(res.zip)).files).sort();
  assert.deepEqual(names, ['Golden Allfull (golden01) - Set 1.pdf', 'Golden Allfull (other) - Set 1.pdf',
    'Golden Allzero - Set 1.pdf', 'Golden Borderline - Set 1.pdf', 'Golden Missing - Set 1.pdf', 'Golden Weak-MO2-CB4 - Set 1.pdf',
    'Teacher summary.pdf']);
  assert.ok(res.summary.length > 10000);
});

test('manual booklet: chosen key areas in course order, no pupil data, checks pass', opts, async () => {
  const { planManual } = await import('../src/core/booklet.js');
  const plan = planManual(run.pack, ['LE3', 'CB1', 'LE1', 'XX9'], DEFAULT_SETTINGS, null, 'S4 Biology 4B');
  assert.deepEqual(plan.booklet.sections.map((s) => s.ka), ['CB1', 'LE1', 'LE3'], 'course order; unknown codes ignored');
  assert.equal(plan.pupil, null);
  assert.equal(plan.title, 'S4 Biology 4B');
  for (const s of plan.booklet.sections) assert.equal(s.mcq.length, 5);
  assert.deepEqual(checkLayout(layoutBooklet(plan.booklet), plan.booklet), []);
  const all = planManual(run.pack, run.pack.meta.key_areas.map((k) => k.code), { ...DEFAULT_SETTINGS, set: 3 });
  assert.equal(all.booklet.sections.length, 20);
  assert.deepEqual(checkLayout(layoutBooklet(all.booklet), all.booklet), [], 'all 20 key areas, set 3 (some pools empty)');
  assert.ok(all.booklet.sections.some((s) => s.empty || s.shortMcq), 'set 3 runs out somewhere');
  const r = planManual(run.pack, ['LE5'], { ...DEFAULT_SETTINGS, selectionMode: 'random' }, 'R-7K4Q');
  assert.deepEqual(ids(r), ids(planManual(run.pack, ['LE5'], { ...DEFAULT_SETTINGS, selectionMode: 'random' }, 'R-7K4Q')));
  const { bytes } = await buildPdf(run.pack.meta.display_name, plan, DEFAULT_SETTINGS, FONTS, new SourceCache(run.pack.paper));
  assert.ok(bytes.length > 100000);
});

test('revision plan and appendix guides: pages, contents and checks', opts, async () => {
  const { PDFDocument } = await import('pdf-lib');
  const guidePdf = async (n) => { const d = await PDFDocument.create(); for (let i = 0; i < n; i++) d.addPage([595.28, 841.89]); return d.save(); };
  const appendixBytes = { 'calculations.pdf': await guidePdf(2), 'data_and_graphs.pdf': await guidePdf(1) };
  const pack = { ...run.pack, meta: { ...run.pack.meta, appendices: { C: 'calculations.pdf', D: 'data_and_graphs.pdf', G: 'data_and_graphs.pdf' } } };
  const r2 = { ...run, pack };
  const s = { ...DEFAULT_SETTINGS, examDate: '2027-05-04', holidays: '13/02/2027 - 21/02/2027\n03/04/2027 - 18/04/2027' };
  const plan = planPupil(r2, pupil('golden02'), s, null, new Date(2027, 0, 20));     // all zero: every guide applies
  assert.deepEqual(plan.guides.map((g) => [g.key, g.file]),
    [['C', 'calculations.pdf'], ['E', null], ['DG', 'data_and_graphs.pdf'], ['X', null]]);
  assert.equal(plan.studyPlan.weeks.length, 16);
  const { bytes, layout } = await buildPdf(pack.meta.display_name, plan, s, FONTS, new SourceCache(pack.paper), { appendixBytes });
  assert.equal(layout.index.planStart, 3);
  assert.equal(layout.frontPages, 3 + layout.index.planPages);
  assert.equal(layout.index.contentsPage, layout.frontPages);
  assert.deepEqual(layout.index.appendixStart, [layout.total + 1, layout.total + 3], 'guides follow the marking instructions');
  const out = await PDFDocument.load(bytes);
  assert.equal(out.getPageCount(), layout.grandTotal);
});

test('renders a booklet PDF', opts, async () => {
  const plan = planPupil(run, pupil('golden03'), DEFAULT_SETTINGS);
  const { bytes, layout } = await buildPdf(run.pack.meta.display_name, plan, DEFAULT_SETTINGS, FONTS, new SourceCache(run.pack.paper));
  assert.ok(bytes.length > 100000);
  assert.equal(layout.total, 24);
});
