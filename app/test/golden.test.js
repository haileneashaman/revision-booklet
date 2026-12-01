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
    ['MO2', ['2026-S1-Q08', '2025-S1-Q10', '2025-S1-Q11', '2024-S1-Q10', '2024-S1-Q11'], ['2026-S2-Q07', '2025-S2-Q06', '2024-S2-Q06']],
    ['CB4', ['2026-S1-Q04', '2026-S1-Q06', '2025-S1-Q04', '2024-S1-Q05', '2023-S1-Q04'], ['2025-S2-Q03', '2024-S2-Q04', '2023-S2-Q04']],
  ]);
  assert.deepEqual(ids(planPupil(run, p, { ...DEFAULT_SETTINGS, set: 2 })), [
    ['MO2', ['2023-S1-Q09', '2023-S1-Q10', '2022-S1-Q07', '2022-S1-Q08', '2022-S1-Q09'], ['2023-S2-Q09', '2022-S2-Q10', '2021-S2-Q08']],
    ['CB4', ['2021-S1-Q04', '2019-S1-Q05', '2018-S1-Q05', '2016-S1-Q05', '2015-S1-Q03'], ['2022-S2-Q03', '2021-S2-Q04', '2019-S2-Q03']],
  ]);
});

test('golden: page references for golden pupils', opts, () => {
  const p = pupil('golden03');
  const L = layoutBooklet(planPupil(run, p, DEFAULT_SETTINGS).booklet);
  assert.deepEqual([L.index.sectionPage, L.index.miStart, L.index.miSectionPage], [[4, 9], 17, [17, 18]]);
  assert.deepEqual(L.index.qPages['2026-S2-Q07'], [6]);
  assert.equal(L.index.miPage['2026-S2-Q07'], 17);
  assert.equal(L.index.miPage['2024-S2-Q04'], 20);
});

test('page-reference check passes for every class pupil, sets 1-6, 5 and All key areas', opts, () => {
  for (const p of klass.pupils) for (const set of [1, 2, 3, 4, 5, 6]) for (const maxKAs of [5, 'all']) {
    const plan = planPupil(run, p, { ...DEFAULT_SETTINGS, set, maxKAs });
    assert.deepEqual(checkLayout(layoutBooklet(plan.booklet), plan.booklet), [], `${p.email} set ${set} ${maxKAs}`);
  }
});

test('class run: one PDF per pupil in the ZIP, unique names', opts, async () => {
  const JSZip = (await import('jszip')).default;
  const { runClass, papersNeeded } = await import('../src/core/classrun.js');
  const plans = golden.pupils.map((p) => planPupil(run, p, DEFAULT_SETTINGS));
  plans.push({ ...plans[0], pupil: { ...plans[0].pupil, email: 'other@pupils.example' } });   // same name twice
  const papers = {};
  for (const f of papersNeeded(plans)) papers[f] = await run.pack.paper(f);
  let last = null;
  const res = await runClass({ display: 'National 5 Biology', plans, settings: DEFAULT_SETTINGS, fonts: FONTS, papers,
    crest: null, date: Date.UTC(2026, 11, 1) }, (d, t) => { last = [d, t]; });
  assert.equal(res.made, 6);
  assert.deepEqual(res.failures, []);
  assert.deepEqual(last, [6, 6]);
  const names = Object.keys((await JSZip.loadAsync(res.zip)).files).sort();
  assert.deepEqual(names, ['Golden Allfull (golden01) - Set 1.pdf', 'Golden Allfull (other) - Set 1.pdf',
    'Golden Allzero - Set 1.pdf', 'Golden Borderline - Set 1.pdf', 'Golden Missing - Set 1.pdf', 'Golden Weak-MO2-CB4 - Set 1.pdf']);
});

test('renders a booklet PDF', opts, async () => {
  const plan = planPupil(run, pupil('golden03'), DEFAULT_SETTINGS);
  const { bytes, layout } = await buildPdf(run.pack.meta.display_name, plan, DEFAULT_SETTINGS, FONTS, new SourceCache(run.pack.paper));
  assert.ok(bytes.length > 100000);
  assert.equal(layout.total, 20);
});
