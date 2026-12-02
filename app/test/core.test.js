// Unit tests on synthetic data (no SQA content, no pupil data).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { parseForms } from '../src/core/forms.js';
import { diagnose, kaScores } from '../src/core/diagnose.js';
import { poolOrder, selectSet, selectRandom, parseCode, newCode, coverage } from '../src/core/select.js';
import { layoutBooklet, checklistTables, refText } from '../src/core/layout.js';
import { checkLayout } from '../src/core/check.js';
import { classRanking, band } from '../src/core/summary.js';

const KAS = ['CB1', 'CB2', 'MO1', 'SK'].map((code) => ({ code, name: `Area ${code}` }));
const PRELIM = [
  { id: 'P-S1-Q01', ka: 'CB1', marks: 1, formTitle: 'S1-Q01 [1]', formKey: 'S1-Q01' },
  { id: 'P-S2-Q01', ka: 'CB1', marks: 5, formTitle: 'S2-Q01 [5]', formKey: 'S2-Q01' },
  { id: 'P-S2-Q02', ka: 'CB2', marks: 6, formTitle: 'S2-Q02 [6]', formKey: 'S2-Q02' },
  { id: 'P-S2-Q03ab', ka: 'MO1', marks: 4, formTitle: 'S2-Q03ab [4]', formKey: 'S2-Q03ab' },
  { id: 'P-S2-Q03cd', ka: 'SK', marks: 4, formTitle: 'S2-Q03cd [4]', formKey: 'S2-Q03cd' },
];

function xlsx(rows) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Sheet1');
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
}

test('Forms: matching, blanks, bad values, duplicates', () => {
  const head = ['Id', 'Start time', 'Completion time', 'Email', 'Name', 'S1-Q01 [1]', 'S2-Q01 [5]', 'S2-Q02 [6]', 'S2-Q03ab [4]', 'Comments?'];
  const bytes = xlsx([
    head,
    [1, '2026-01-20 09:00', '2026-01-20 09:10', 'A@pupils.example', 'Ann', 1, 3, null, 9, ''],
    [2, '2026-01-20 09:00', '2026-01-20 09:12', 'b@pupils.example', 'Ben', 0, 2.5, 6, 'x', ''],
    [3, '2026-01-21 09:00', '2026-01-21 09:12', 'a@pupils.example', 'Ann', 1, 5, 6, 4, ''],
  ]);
  const r = parseForms(bytes, PRELIM);
  assert.equal(r.pupils.length, 2);
  assert.deepEqual(r.unmatchedColumns, ['Comments?']);
  assert.deepEqual(r.unmatchedRows, ['S2-Q03cd [4]']);
  assert.deepEqual(r.duplicates.map((d) => d.email), ['a@pupils.example']);
  const ann = r.pupils.find((p) => p.email === 'a@pupils.example');
  assert.equal(ann.scores['P-S2-Q01'], 5, 'latest submission wins');
  const ben = r.pupils.find((p) => p.name === 'Ben');
  assert.equal(ben.scores['P-S2-Q01'], null, 'decimal is flagged and treated as missing');
  assert.equal(ben.issues.length, 2);
});

test('Forms: asks for column mapping when there is no email column', () => {
  const r = parseForms(xlsx([['Pupil', 'S1-Q01 [1]'], ['x', 1]]), PRELIM);
  assert.equal(r.needsMapping, true);
});

test('Diagnosis: blanks are missing, threshold, priority, extension', () => {
  const W = { CB1: 0.1, CB2: 0.3, MO1: 0.2, SK: 0.4 };
  const S = { threshold: 0.35, prioritise: true, maxKAs: 5 };
  // CB1 2/6 lost = 33% (not eligible); CB2 3/6 = 50%; MO1 blank (not assessed); SK 2/4 = 50%
  const p = { scores: { 'P-S1-Q01': 1, 'P-S2-Q01': 3, 'P-S2-Q02': 3, 'P-S2-Q03ab': null, 'P-S2-Q03cd': 2 } };
  const sc = kaScores(p, PRELIM);
  assert.equal(sc.MO1, undefined);
  const d = diagnose(p, PRELIM, KAS, W, S);
  assert.deepEqual(d.targets, ['CB2', 'SK'], 'CB2 3x0.3=0.9 beats SK 2x0.4=0.8');
  assert.deepEqual(diagnose(p, PRELIM, KAS, W, { ...S, prioritise: false }).targets, ['CB2', 'SK']);
  assert.deepEqual(diagnose(p, PRELIM, KAS, W, { ...S, maxKAs: 1 }).targets, ['CB2']);
  const full = { scores: { 'P-S1-Q01': 1, 'P-S2-Q01': 4, 'P-S2-Q02': 6, 'P-S2-Q03ab': 4, 'P-S2-Q03cd': 4 } };
  const e = diagnose(full, PRELIM, KAS, W, S);
  assert.equal(e.extension, true);
  assert.deepEqual(e.targets, ['CB1', 'SK', 'CB2'], 'most marks lost first, then % lost, then weight');
});

const bankQ = (sheet, section, number, extra = {}) => ({
  id: `${sheet}-S${section}-Q${String(number).padStart(2, '0')}`, sheet, section, number, ka: 'CB1',
  type: section === 1 ? 'MCQ' : 'Written', marks: section === 1 ? 1 : 4, ...extra,
});

test('Pool order: current newest first, specimen, old papers, pushed group last', () => {
  const current = new Set(['Specimen', '2018', '2026']);
  const bank = [bankQ('2014', 1, 3), bankQ('Specimen', 1, 2), bankQ('2018', 1, 9), bankQ('2026', 1, 4),
    bankQ('2026', 1, 1, { outOfCourse: true }), bankQ('2016', 1, 5), bankQ('2018', 1, 2, {})];
  const order = poolOrder(bank, 'CB1', current, new Set(['2018-S1-Q09'])).map((q) => q.id);
  assert.deepEqual(order, ['2026-S1-Q04', '2018-S1-Q02', 'Specimen-S1-Q02', '2016-S1-Q05', '2014-S1-Q03',
    '2026-S1-Q01', '2018-S1-Q09']);
});

test('Sets: blocks, no repeats, similar pairs kept apart, short pools', () => {
  const m = [1, 2, 3, 4, 5, 6, 7].map((n) => bankQ('2026', 1, n));
  m[1].similarTo = '2026-S1-Q01';                       // Q2 is near-identical to Q1
  const s1 = selectSet(m, [], 3, 0, 1).mcq.map((q) => q.number);
  const s2 = selectSet(m, [], 3, 0, 2).mcq.map((q) => q.number);
  const s3 = selectSet(m, [], 3, 0, 3);
  assert.deepEqual(s1, [1, 3, 4], 'Q2 skipped because Q1 is in the set');
  assert.deepEqual(s2, [2, 5, 6]);
  assert.deepEqual(s3.mcq.map((q) => q.number), [7]);
  assert.equal(s3.shortMcq, true);
});

test('Extra extended response: after the written quota, never repeated across sets', () => {
  const w = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => bankQ('2026', 2, n, { skills: n % 3 === 0 ? ['K', 'X'] : ['K'] }));
  // X questions: Q3 and Q6
  const s1 = selectSet([], w, 0, 2, 1);
  assert.deepEqual(s1.written.map((q) => q.number), [1, 2, 3]);
  assert.equal(s1.extraER, '2026-S2-Q03');
  const s2 = selectSet([], w, 0, 2, 2);
  assert.deepEqual(s2.written.map((q) => q.number), [4, 5, 6], 'set 2 gets the next X question');
  const s3 = selectSet([], w, 0, 2, 3);
  assert.deepEqual(s3.written.map((q) => q.number), [7, 8]);
  assert.equal(s3.extraER, null, 'no X question left: none added, quota still met');
  assert.equal(selectSet([], w, 0, 2, 1, false).written.length, 2, 'can be switched off');
});

test('Random selection: same code gives the same booklet, pushed group drawn last', () => {
  const normal = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => bankQ('2026', 1, n));
  const pushed = [bankQ('2014', 1, 1, { outOfCourse: true })];
  const g = { normal, pushed };
  const a = selectRandom(g, 'R-7K4Q', 'CB1', 5, 0).mcq.map((q) => q.id);
  const b = selectRandom(g, 'R-7K4Q', 'CB1', 5, 0).mcq.map((q) => q.id);
  const c = selectRandom(g, 'R-7K4R', 'CB1', 5, 0).mcq.map((q) => q.id);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  assert.ok(!a.includes('2014-S1-Q01'));
  assert.equal(selectRandom(g, 'R-0000', 'CB1', 11, 0).mcq.at(-1).id, '2014-S1-Q01', 'pushed question only once the rest are used');
});

test('Random codes: format and forgiving input', () => {
  assert.match(newCode(), /^R-[0-9A-HJKMNP-TV-Z]{4}$/);
  assert.equal(parseCode('r-7k4q'), 'R-7K4Q');
  assert.equal(parseCode('7K4O'), 'R-7K40', 'letter O read as zero');
  assert.equal(parseCode(' R 7KLQ '), 'R-7K1Q', 'letter L read as one');
  assert.equal(parseCode('R-7K4'), null);
  assert.equal(parseCode('hello'), null);
});

test('Coverage: full sets allowed by the pool', () => {
  const bank = [...[1, 2, 3, 4, 5, 6, 7].map((n) => bankQ('2026', 1, n)),
    ...[1, 2, 3, 4, 5].map((n) => bankQ('2026', 2, n, { skills: n === 5 ? ['X'] : ['K'] }))];
  const c = coverage(bank, 'CB1', new Set(['2026']), new Set(), 3, 2);
  assert.deepEqual(c, { mcq: 7, written: 5, er: 1, sets: 2, skills: 0, skillSets: 0 });
  const sk = [1, 2, 3].map((n) => bankQ('2025', 1, n, { ka: 'SK', ka2: 'CB1', skills: ['C'] }));
  const c2 = coverage([...bank, ...sk, bankQ('2025', 1, 9, { ka: 'SK', ka2: 'CB2' })], 'CB1', new Set(['2026', '2025']), new Set(), 3, 2, true, 2);
  assert.deepEqual([c2.mcq, c2.skills, c2.skillSets], [7, 3, 1], 'skills in context counted separately');
  assert.equal(coverage([...bank, ...sk], 'CB1', new Set(['2026', '2025']), new Set(), 3, 2, true, 2, ['X']).skills, 0, 'manual skill filter');
});

test('Summary: class ranking and heatmap bands', () => {
  const plan = (scores, targets) => ({ diagnosis: { scores }, booklet: { sections: targets.map((ka) => ({ ka })) } });
  const sc = (lost, available) => ({ lost, available, pctLost: lost / available });
  const plans = [plan({ CB1: sc(3, 6), CB2: sc(0, 6), MO1: sc(1, 4) }, ['CB1']), plan({ CB1: sc(1, 6), CB2: sc(6, 6), MO1: sc(0, 4) }, ['CB2']),
    plan({ CB2: sc(3, 6), MO1: sc(0, 4), SK: sc(1, 4) }, ['CB2']), plan({ SK: sc(0, 4) }, [])];
  plans[0].pupil = { scores: { 'P-S2-Q02': 6 } };
  plans[1].pupil = { scores: { 'P-S2-Q02': 0 } };
  const r = classRanking(plans, KAS, 0.35, PRELIM);
  assert.deepEqual(r.map((x) => [x.code, x.priority, Math.round(x.mean * 100), x.eligible, x.targeting, x.assessed]),
    [['CB2', 'High', 50, 2, 2, 3], ['CB1', 'High', 33, 1, 1, 2], ['SK', 'Low', 13, 0, 0, 2], ['MO1', 'Low', 8, 0, 0, 3]],
    'High before Low; not-assessed key areas are left out');
  assert.deepEqual(r[0].questions, [{ title: 'S2-Q02', pct: 0.5 }], 'class % lost per prelim question');
  assert.equal(band(0.34).label, '20–34%');
  assert.equal(band(0.35).label, '35–49%', 'the 35% threshold starts a new band');
  assert.equal(band(1).label, '75–100%');
});

const region = (h, page = 1) => ({ file: 'f.pdf', page, bbox: [50, 50, 500, 50 + h], masks: [] });
const q = (id, type, qh, mih = 100) => ({ id, sheet: '2026', section: type === 'MCQ' ? 1 : 2, number: 1, type,
  mcqAnswer: 'A', crop: { question: Array.isArray(qh) ? qh.map((h, i) => region(h, i + 1)) : [region(qh)], mi: [region(mih)] } });

test('Layout: packing, sections on new pages, long questions, page-reference check', () => {
  const booklet = { sections: [
    { ka: 'CB1', name: 'One', mcq: [q('a', 'MCQ', 200), q('b', 'MCQ', 200), q('c', 'MCQ', 200)],
      written: [q('d', 'Written', 300), q('e', 'Written', 300), q('f', 'Written', [700, 700, 400])] },
    { ka: 'CB2', name: 'Two', mcq: [], written: [q('g', 'Written', 500)] },
    { ka: 'MO1', name: 'Three', mcq: [], written: [], empty: true },
  ] };
  const L = layoutBooklet(booklet);
  assert.deepEqual(checkLayout(L, booklet), []);
  const qp = L.index.qPages;
  assert.deepEqual([qp.a, qp.b, qp.c], [[4], [4], [4]], 'three MCQs share a page');
  assert.deepEqual([qp.d, qp.e], [[5], [5]], 'two written questions share a page when both fit');
  assert.deepEqual(qp.f, [6, 7, 8], 'a three-page question breaks only between source pages');
  assert.equal(L.index.sectionPage[1], 9, 'each section starts on a new page');
  assert.equal(refText([12]), 'Marking instructions: page 12');
  assert.equal(refText([12, 13]), 'Marking instructions: pages 12 and 13');
  assert.equal(refText([12, 13, 15]), 'Marking instructions: pages 12, 13 and 15');
  assert.equal(L.index.checklistStart, 2);
  assert.equal(L.index.contentsPage, 3, 'a short checklist fits on one page');
  assert.deepEqual(L.index.qTop.f.n, 6, 'link target is the first page of the question');
  assert.equal(L.index.miTop.a.n, L.index.miPage.a, 'MCQ answer row is a link target');
});

test('Layout: include switches and the checklist rows', () => {
  const sections = [
    { ka: 'CB1', name: 'One', mcq: [q('a', 'MCQ', 200), q('b', 'MCQ', 200)], written: [{ ...q('d', 'Written', 300), marks: 5, marksUsed: 4 }],
      skills: [q('s1', 'MCQ', 100), { ...q('s2', 'Written', 200), marks: 3 }] },
    { ka: 'MO1', name: 'Three', mcq: [], written: [], skills: [], empty: true },
  ];
  const t = checklistTables(sections);
  assert.deepEqual(t[0].rows.map((r) => [r.k, r.max ?? null]), [['mcq', 2], ['q', 4], ['group', null], ['mcq', 1], ['q', 3]],
    'one MCQ row, marks used for omitted parts, skills in context grouped');
  assert.equal(t[0].total, 10);
  assert.equal(t[1].rows[0].k, 'empty');
  const none = layoutBooklet({ sections, include: { checklist: false, contents: false, mi: false } });
  assert.equal(none.frontPages, 1, 'title page only');
  assert.equal(none.index.sectionPage[0], 2);
  assert.ok(none.pages.every((p) => p.kind === 'questions' && !p.refs.length), 'no marking instructions and no footers');
  assert.deepEqual(checkLayout(none, { sections }), []);
  // a long checklist runs over several pages and pushes the questions back
  const many = Array.from({ length: 12 }, (_, i) => ({ ka: `K${i}`, name: `Area ${i}`, mcq: [q(`m${i}`, 'MCQ', 100)],
    written: Array.from({ length: 6 }, (_, j) => q(`w${i}-${j}`, 'Written', 100)), skills: [] }));
  const L = layoutBooklet({ sections: many });
  assert.ok(L.index.checklistPages >= 3);
  assert.equal(L.index.contentsPage, 2 + L.index.checklistPages);
  assert.equal(L.index.sectionPage[0], L.index.contentsPage + 1);
  for (const pg of L.index.checklist) for (const b of pg) assert.ok(b.top + b.h <= 40 + 745.89 + 0.01, 'checklist table runs past the margin');
  assert.deepEqual(checkLayout(L, { sections: many }), []);
});
