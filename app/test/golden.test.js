// Golden tests (brief section 15) against the real N5 Biology pack.
// The pack holds SQA papers so it is never in the repo: these tests skip when it is absent.
// Expected values were checked against the selection rules on 01/12/2026.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadPack } from '../src/core/pack.js';
import { readWorkbook, readPrelim } from '../src/core/workbooks.js';
import { parseForms } from '../src/core/forms.js';
import { prepareRun, planPupil, planManual, buildPdf, DEFAULT_SETTINGS } from '../src/core/booklet.js';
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
  const L0 = layoutBooklet(planPupil(run, p, { ...DEFAULT_SETTINGS, skillsPerKA: 0 }).booklet);   // no skills in context
  assert.deepEqual([L0.index.sectionPage, L0.index.miStart, L0.index.miSectionPage], [[4, 10], 19, [19, 21]]);
  assert.deepEqual(L0.index.qPages['2026-S2-Q07'], [6]);
  assert.equal(L0.index.miPage['2026-S2-Q07'], 19);
  assert.equal(L0.index.miPage['2024-S2-Q04'], 23);
  const L = layoutBooklet(planPupil(run, p, DEFAULT_SETTINGS).booklet);                             // 2 skills in context
  assert.deepEqual([L.index.sectionPage, L.index.miStart, L.index.miSectionPage], [[4, 13], 25, [25, 28]]);
  assert.equal(L.index.miPage['2024-S2-Q04'], 30);
  assert.equal(L.total, 32);
});

test('skills in context: secondary key area, sets, once per booklet', opts, () => {
  const sk = (plan) => plan.booklet.sections.map((s) => [s.ka, s.skills.map((q) => q.id)]);
  const p = pupil('golden03');
  assert.deepEqual(sk(planPupil(run, p, { ...DEFAULT_SETTINGS, set: 1 })),
    [['MO2', ['2025-S1-Q12', '2018-S2-Q09']], ['CB4', ['2021-S1-Q05', '2026-S2-Q04']]]);
  assert.deepEqual(sk(planPupil(run, p, { ...DEFAULT_SETTINGS, set: 2 })),
    [['MO2', ['2024-S1-Q12']], ['CB4', ['2025-S1-Q05', '2018-S2-Q06']]]);
  for (const pl of [planPupil(run, p, DEFAULT_SETTINGS), planPupil(run, p, { ...DEFAULT_SETTINGS, selectionMode: 'random' }, 'R-7K4Q')])
    for (const s of pl.booklet.sections) for (const q of s.skills) { assert.equal(q.ka, 'SK'); assert.equal(q.ka2, s.ka); }
  assert.ok(planPupil(run, p, { ...DEFAULT_SETTINGS, skillsPerKA: 0 }).booklet.sections.every((s) => !s.skills.length));
  // golden02 has Skills as a target as well as MO2, MO6, MO4: no question twice, no "Similar to" pair
  for (const set of [1, 2, 3]) {
    const all = planPupil(run, pupil('golden02'), { ...DEFAULT_SETTINGS, set }).booklet.sections
      .flatMap((s) => [...s.mcq, ...s.written, ...s.skills]);
    assert.equal(new Set(all.map((q) => q.id)).size, all.length, `set ${set}: a question appears twice`);
    for (const q of all) if (q.similarTo) assert.ok(!all.some((c) => c.id === q.similarTo), `set ${set}: ${q.id} and ${q.similarTo}`);
    assert.ok(planPupil(run, pupil('golden02'), { ...DEFAULT_SETTINGS, set }).booklet.sections.find((s) => s.ka === 'SK').skills.length === 0);
  }
});

test('manual skill types: every question carries a ticked tag; Forms mode ignores the setting', opts, () => {
  const x = planManual(run.pack, ['MO1', 'MO2', 'MO6'], { ...DEFAULT_SETTINGS, skillTypes: ['X'] });
  const qs = x.booklet.sections.flatMap((s) => [...s.mcq, ...s.written, ...s.skills]);
  assert.ok(qs.length >= 3);
  for (const q of qs) assert.ok(q.skills.includes('X'), q.id);
  const cd = planManual(run.pack, ['SK', 'CB6', 'LE2'], { ...DEFAULT_SETTINGS, skillTypes: ['C', 'D'] });
  for (const q of cd.booklet.sections.flatMap((s) => [...s.mcq, ...s.written, ...s.skills])) assert.ok(q.skills.some((t) => t === 'C' || t === 'D'), q.id);
  assert.deepEqual(checkLayout(layoutBooklet(cd.booklet), cd.booklet), []);
  const p = pupil('golden03');
  assert.deepEqual(ids(planPupil(run, p, { ...DEFAULT_SETTINGS, skillTypes: ['X'] })), ids(planPupil(run, p, DEFAULT_SETTINGS)));
});

test('page-reference check passes for every class pupil, sets 1-6 and random, 5 and All key areas', opts, () => {
  const modes = [1, 2, 3, 4, 5, 6].map((set) => [{ set }, null]).concat([[{ selectionMode: 'random' }, 'R-7K4Q'], [{ selectionMode: 'random' }, 'R-0000']]);
  for (const p of klass.pupils) for (const [m, code] of modes) for (const maxKAs of [5, 'all']) for (const skillsPerKA of [2, 4]) {
    const plan = planPupil(run, p, { ...DEFAULT_SETTINGS, ...m, maxKAs, skillsPerKA }, code);
    assert.deepEqual(checkLayout(layoutBooklet(plan.booklet), plan.booklet), [], `${p.email} ${JSON.stringify(m)} ${maxKAs} ${skillsPerKA}`);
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
  const appendixBytes = { 'avg.pdf': await guidePdf(2), 'line.pdf': await guidePdf(1), 'ratio.pdf': await guidePdf(1) };
  // synthetic links: every written question uses Line graphs, every MCQ Average; Pie charts is not in the pack
  const bank = run.pack.bank.map((q) => ({ ...q, guides: q.type === 'MCQ' ? ['Average'] : ['Line graphs', 'Pie charts'] }));
  const guides = [{ name: 'Average', title: 'Calculating an Average', file: 'avg.pdf' },
    { name: 'Line graphs', title: 'Drawing Line Graphs', file: 'line.pdf' }, { name: 'Ratios', title: 'Ratios', file: 'ratio.pdf' }];
  const pack = { ...run.pack, bank, meta: { ...run.pack.meta, guides } };
  const r2 = { ...run, pack };
  const s = { ...DEFAULT_SETTINGS, examDate: '2027-05-04', holidays: '13/02/2027 - 21/02/2027\n03/04/2027 - 18/04/2027' };
  const plan = planPupil(r2, pupil('golden02'), s, null, new Date(2027, 0, 20));
  assert.deepEqual(plan.guides.map((g) => [g.name, g.file]),
    [['Average', 'avg.pdf'], ['Line graphs', 'line.pdf'], ['Pie charts', null]], 'relevant guides only; Ratios not linked');
  assert.equal(plan.studyPlan.weeks.length, 16);
  const { bytes, layout } = await buildPdf(pack.meta.display_name, plan, s, FONTS, new SourceCache(pack.paper), { appendixBytes });
  assert.equal(layout.index.frontSheetPage, 2, 'feedback straight after the title page');
  assert.equal(layout.index.checklistStart, 3);
  assert.equal(layout.index.planStart, 3 + layout.index.checklistPages, 'plan follows the checklist');
  assert.equal(layout.frontPages, 3 + layout.index.checklistPages + layout.index.planPages);
  assert.equal(layout.index.contentsPage, layout.frontPages);
  assert.deepEqual(layout.index.appendixStart, [layout.total + 1, layout.total + 3], 'guides follow the marking instructions');
  assert.deepEqual(layout.index.guideStart, { Average: layout.total + 1, 'Line graphs': layout.total + 3 });
  const nQ = plan.booklet.sections.flatMap((x) => [...x.mcq, ...x.written, ...x.skills]);
  assert.equal(layout.index.guideQs.Average.length, nQ.filter((q) => q.type === 'MCQ').length);
  const out = await PDFDocument.load(bytes);
  assert.equal(out.getPageCount(), layout.grandTotal);
  const { PDFName } = await import('pdf-lib');
  const pages = out.getPages();
  const dest = (a) => pages.findIndex((p) => p.ref.toString() === out.context.lookup(a).lookup(PDFName.of('Dest')).get(0).toString()) + 1;
  // every question page with a question links to a guide; guide pages link back to question pages
  const qLinks = pages[layout.index.sectionPage[0] - 1].node.Annots().asArray().map(dest);
  assert.ok(qLinks.includes(layout.total + 1) || qLinks.includes(layout.total + 3), 'Skills support link on the first question page');
  for (const n of [layout.total + 1, layout.total + 2, layout.total + 3]) {
    const back = pages[n - 1].node.Annots()?.asArray().map(dest) || [];
    assert.ok(back.length >= 1 && back.length <= 12, `back links on guide page ${n}`);
    assert.ok(back.every((b) => b > layout.frontPages && b <= layout.total), 'back links go to question pages');
  }
});

test('renders a booklet PDF', opts, async () => {
  const plan = planPupil(run, pupil('golden03'), DEFAULT_SETTINGS);
  const { bytes, layout } = await buildPdf(run.pack.meta.display_name, plan, DEFAULT_SETTINGS, FONTS, new SourceCache(run.pack.paper));
  assert.ok(bytes.length > 100000);
  assert.equal(layout.index.planPages, 1, 'a generic 6-week plan is on by default');
  assert.equal(layout.total, 34);
  const { PDFDocument, PDFName } = await import('pdf-lib');
  const pdf = await PDFDocument.load(bytes);
  const annots = pdf.getPages().map((p) => p.node.Annots()?.size() || 0);
  assert.ok(annots[layout.index.contentsPage - 1] >= 6, 'contents entries are links');
  assert.ok(annots[layout.index.sectionPage[0] - 1] >= 1, 'question footers are links');
  assert.ok(annots[layout.index.miStart - 1] >= 1, 'back-to-question links');
  // every link lands on a page in this document
  const refs = new Set(pdf.getPages().map((p) => p.ref.toString()));
  for (const p of pdf.getPages()) for (const a of p.node.Annots()?.asArray() || []) {
    const dest = pdf.context.lookup(a).lookup(PDFName.of('Dest'));
    assert.ok(refs.has(dest.get(0).toString()), 'link points outside the booklet');
  }
});

test('booklet title, include switches and no generated date', opts, async () => {
  const plan = planPupil(run, pupil('golden03'), DEFAULT_SETTINGS);
  const s = { ...DEFAULT_SETTINGS, bookletTitle: 'S4 Biology Easter revision', include: { feedback: false, checklist: false, plan: false, contents: false, mi: false, appendices: false } };
  const plain = planPupil(run, pupil('golden03'), s);
  assert.equal(plain.studyPlan, null);
  const { bytes, layout } = await buildPdf(run.pack.meta.display_name, plain, s, FONTS, new SourceCache(run.pack.paper));
  assert.equal(layout.frontPages, 1);
  assert.equal(layout.index.miStart, null);
  assert.ok(layout.pages.every((p) => p.kind === 'questions'));
  assert.ok(plan.booklet.sections.every((sec) => !/\(/.test(sec.name)));
  assert.ok(!run.pack.meta.key_areas.some((k) => /\(/.test(k.name)), 'bracketed notes dropped from key area names');
});

test('print order: each group newest paper first, specimen between 2018 and 2017', opts, () => {
  const year = (q) => (q.sheet === 'Specimen' ? 2017.5 : Number(q.sheet));
  for (const p of klass.pupils.slice(0, 10)) for (const set of [1, 3]) {
    for (const sec of planPupil(run, p, { ...DEFAULT_SETTINGS, set }).booklet.sections) {
      for (const g of [sec.mcq, sec.written, sec.skills.filter((q) => q.type === 'MCQ'), sec.skills.filter((q) => q.type !== 'MCQ')])
        for (let i = 1; i < g.length; i++) assert.ok(year(g[i - 1]) >= year(g[i]), `${sec.ka}: ${g[i - 1].id} before ${g[i].id}`);
    }
  }
});

test('feedback page: sections, no repeats between them, one page for every class pupil', opts, async () => {
  const { PDFDocument } = await import('pdf-lib');
  for (const p of klass.pupils) {
    const plan = planPupil(run, p, DEFAULT_SETTINGS);
    const f = plan.frontSheet;
    assert.equal(f.title, 'Feedback');
    assert.deepEqual(f.blocks.map((b) => b.heading), ['Strengths', 'Areas for development', 'Action points']);
    for (const c of f.parts.strongKAs) assert.ok(!plan.diagnosis.targets.includes(c), `${p.name}: ${c} is both a strength and a target`);
    const actions = f.blocks[2].list.join(' ');
    for (const c of plan.diagnosis.targets) assert.ok(!actions.includes(run.kaName.get(c)), `${p.name}: action points repeat ${c}`);
    assert.match(f.blocks[2].list.at(-1), /Talk to your teacher/);
    assert.ok(f.blocks[2].list.some((a) => /Mark your own answers/.test(a)));
    assert.ok(!/\d/.test(f.blocks[0].text + f.blocks[1].text), `${p.name}: no numbers in the prose: ${f.blocks[0].text} | ${f.blocks[1].text}`);
  }
  // the longest feedback still fits: lay out the page for every pupil and check the PDF has exactly one feedback page
  const p = klass.pupils.reduce((a, b) => {
    const len = (x) => JSON.stringify(planPupil(run, x, DEFAULT_SETTINGS).frontSheet).length;
    return len(b) > len(a) ? b : a;
  });
  const plan = planPupil(run, p, DEFAULT_SETTINGS);
  const { bytes, layout } = await buildPdf(run.pack.meta.display_name, plan, DEFAULT_SETTINGS, FONTS, new SourceCache(run.pack.paper));
  assert.equal((await PDFDocument.load(bytes)).getPageCount(), layout.grandTotal);
  assert.equal(layout.index.checklistStart, 3);
});

test('feedback switched off; parts left out when switched off; manual instructions', opts, () => {
  const p = pupil('golden02');
  const off = planPupil(run, p, { ...DEFAULT_SETTINGS, include: { feedback: false } });
  assert.equal(off.frontSheet, null);
  assert.equal(layoutBooklet({ ...off.booklet, frontSheet: off.frontSheet }).index.frontSheetPage, null);
  const bare = planPupil(run, p, { ...DEFAULT_SETTINGS, include: { mi: false, plan: false, checklist: false } }).frontSheet.blocks[2].list.join(' ');
  assert.ok(!/marking instructions|revision plan|checklist|rated 1 or 2/i.test(bare), bare);
  const m = planManual(run.pack, ['CB1'], DEFAULT_SETTINGS);
  assert.equal(m.frontSheet.title, 'How to use this booklet');
  assert.deepEqual(m.frontSheet.blocks.map((b) => b.heading), ['About this booklet', 'How to use it', 'Exam technique']);
  assert.match(m.frontSheet.blocks[1].list.at(-1), /Talk to your teacher/);
  const mOff = planManual(run.pack, ['CB1'], { ...DEFAULT_SETTINGS, include: { mi: false, checklist: false, plan: false } });
  assert.ok(!/marking instructions|checklist|revision plan/i.test(JSON.stringify(mOff.frontSheet.blocks.slice(0, 2))));
});

test('booklet focus: strengths, consolidation fallback, balanced split', opts, () => {
  const S = { ...DEFAULT_SETTINGS, focus: 'strengths' };
  for (const p of klass.pupils) {
    const pl = planPupil(run, p, S), d = pl.diagnosis;
    if (d.consolidation) { assert.equal(d.targets.length, 3, p.name); continue; }
    assert.ok(d.targets.length >= 1 && d.targets.length <= 5, p.name);
    for (const c of d.targets) {
      const s = d.scores[c];
      assert.ok(s.available >= 3 && s.pctLost <= 0.25 + 1e-9, `${p.name}: ${c} is not a strength`);
      assert.ok(!d.development.includes(c) || d.extension === false, p.name);
    }
    for (let i = 1; i < d.targets.length; i++) assert.ok(d.scores[d.targets[i - 1]].pctLost <= d.scores[d.targets[i]].pctLost, `${p.name}: best first`);
    assert.ok(pl.booklet.sections.every((s) => s.focus === 'strength'));
  }
  // all zero: no strengths, so the 3 best (all equal) and Consolidation
  const z = planPupil(run, pupil('golden02'), S);
  assert.equal(z.diagnosis.consolidation, true);
  assert.equal(z.booklet.sections.length, 3);
  // stricter threshold gives fewer strengths
  const p = klass.pupils.find((x) => x.name === 'Callum MacDonald');
  assert.ok(planPupil(run, p, { ...S, strengthThreshold: 0.05 }).diagnosis.strengths.length <= planPupil(run, p, S).diagnosis.strengths.length);

  const B = { ...DEFAULT_SETTINGS, focus: 'balanced' };
  for (const x of klass.pupils) {
    const pl = planPupil(run, x, B), secs = pl.booklet.sections;
    const dev = secs.filter((s) => s.focus === 'development'), str = secs.filter((s) => s.focus === 'strength');
    assert.ok(dev.length <= 3 && str.length <= 2, x.name);
    assert.equal(new Set(secs.map((s) => s.ka)).size, secs.length, `${x.name}: a key area twice`);
    assert.deepEqual(secs.map((s) => s.focus), [...dev.map(() => 'development'), ...str.map(() => 'strength')], `${x.name}: development first`);
    assert.deepEqual(checkLayout(layoutBooklet(pl.booklet), pl.booklet), [], x.name);
  }
  const callum = planPupil(run, p, B);
  assert.deepEqual(callum.booklet.sections.map((s) => [s.ka, s.focus]),
    [['SK', 'development'], ['CB4', 'development'], ['CB2', 'development'], ['CB1', 'strength'], ['CB6', 'strength']]);
  assert.equal(callum.booklet.grouped, true);
  // every Balanced booklet has a strength part; pupils with no strengths get their best remaining key areas (Consolidation)
  for (const x of klass.pupils) {
    const pl = planPupil(run, x, B);
    assert.ok(pl.booklet.sections.some((s) => s.focus === 'strength'), `${x.name}: no strength sections`);
  }
  const weak = klass.pupils.map((x) => planPupil(run, x, B)).filter((pl) => pl.diagnosis.consolidation);
  assert.ok(weak.length >= 1);
  for (const pl of weak) assert.match(pl.frontSheet.blocks[0].text, /Your best topics? (was|were)/);
  // no targets: strengths only
  const full = planPupil(run, pupil('golden01'), B);
  assert.ok(full.booklet.sections.every((s) => s.focus === 'strength'));
});

test('booklet focus: labels, grouping, feedback wording and file names', opts, async () => {
  const { bookletType } = await import('../src/core/booklet.js');
  const { bookletNames } = await import('../src/core/classrun.js');
  const p = klass.pupils.find((x) => x.name === 'Callum MacDonald');
  const dev = planPupil(run, p, DEFAULT_SETTINGS);
  const str = planPupil(run, p, { ...DEFAULT_SETTINGS, focus: 'strengths' });
  const bal = planPupil(run, p, { ...DEFAULT_SETTINGS, focus: 'balanced' });
  assert.deepEqual([bookletType(dev), bookletType(str), bookletType(bal)],
    ['Revision booklet', 'Consolidation booklet', 'Revision and consolidation booklet']);
  // balanced: group labels in the questions and the checklist; checks pass
  const L = layoutBooklet(bal.booklet);
  const groups = L.pages.flatMap((pg) => pg.ops.filter((o) => o.t === 'group').map((o) => o.text));
  assert.deepEqual(groups, ['Areas for development', 'Strengths']);
  assert.deepEqual(L.index.checklist.flat().filter((b) => b.groupLabel).map((b) => b.groupLabel), ['Areas for development', 'Strengths']);
  // feedback: strengths booklet says so and points the weak areas to the teacher
  const f = str.frontSheet.blocks;
  assert.match(f[0].text, /keep these topics sharp/);
  assert.doesNotMatch(f[1].text, /Your booklet has a section/);
  assert.match(f[2].list.at(-2), /Ask your teacher for practice on/);
  for (const c of str.diagnosis.targets) assert.ok(!f[1].text.includes(run.kaName.get(c)), `strength ${c} listed as a weakness`);
  // balanced: only the development key areas in the booklet are claimed
  const bf = bal.frontSheet.blocks;
  assert.match(bf[1].text, /Your booklet has a section for each of the first three of these\./);
  // development: unchanged wording, no extra point
  assert.ok(!dev.frontSheet.blocks[2].list.some((a) => /Ask your teacher for practice/.test(a)));
  assert.deepEqual(bookletNames([str], { set: 2, focus: 'strengths' }), ['Callum MacDonald - Strengths - Set 2.pdf']);
  assert.deepEqual(bookletNames([bal], { set: 1, focus: 'balanced' }), ['Callum MacDonald - Balanced - Set 1.pdf']);
  assert.deepEqual(bookletNames([dev], { set: 1, focus: 'development' }), ['Callum MacDonald - Set 1.pdf']);
  const { bytes } = await buildPdf(run.pack.meta.display_name, bal, DEFAULT_SETTINGS, FONTS, new SourceCache(run.pack.paper));
  assert.ok(bytes.length > 100000);
});
