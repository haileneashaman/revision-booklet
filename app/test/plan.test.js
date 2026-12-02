// Study plan and appendix guide tests (synthetic data).
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildStudyPlan, parseHolidays, parseDate } from '../src/core/plan.js';
import { bookletGuides, questionGuides } from '../src/core/guides.js';

const d = (s) => parseDate(s);
const iso = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;

test('Holidays: UK dates, ranges, single days and errors', () => {
  const r = parseHolidays('13/02/2027 - 21/02/2027\n01/04/27 to 16/04/27\n\n05/05/2027\n31/02/2027 - 01/03/2027\n10/03/2027 - 01/03/2027');
  assert.equal(r.ranges.length, 3);
  assert.equal(iso(r.ranges[1].start), '2027-04-01');
  assert.equal(iso(r.ranges[2].end), '2027-05-05');
  assert.equal(r.errors.length, 2, 'an impossible date and a backwards range');
});

test('Study plan with a deadline: weeks to the deadline, holidays, proportional sessions, revisits later', () => {
  const sections = [{ ka: 'MO2', name: 'Control', lost: 8 }, { ka: 'CB4', name: 'Proteins', lost: 4 }, { ka: 'SK', name: 'Skills', lost: 4 }];
  const p = buildStudyPlan(sections, {
    today: d('2027-01-20'),                       // a Wednesday: plan starts Monday 18 Jan
    deadline: d('2027-05-04'),
    holidays: parseHolidays('13/02/2027 - 21/02/2027\n03/04/2027 - 18/04/2027').ranges,
    sessionsPerWeek: 3,
  });
  assert.deepEqual(p.warnings, []);
  assert.equal(iso(p.deadline), '2027-05-04');
  const w = p.weeks;
  assert.equal(iso(w[0].start), '2027-01-18');
  assert.equal(iso(w.at(-1).start), '2027-05-03', 'the deadline week is included');
  assert.deepEqual(w.filter((x) => x.holiday).map((x) => iso(x.start)), ['2027-02-15', '2027-04-05', '2027-04-12']);
  const study = w.filter((x) => !x.holiday);
  assert.equal(study.length, 13, 'no practice weeks: every working week is used');
  for (const x of study) assert.equal(x.items.reduce((a, i) => a + i.sessions, 0), 3, 'three sessions every study week');
  const total = (ka, revisit) => study.flatMap((x) => x.items).filter((i) => i.ka === ka && i.revisit === revisit).reduce((a, i) => a + i.sessions, 0);
  assert.deepEqual([total('MO2', false), total('CB4', false), total('SK', false)], [18, 9, 9], '36 main sessions shared 8:4:4');
  for (const ka of ['MO2', 'CB4', 'SK']) {
    assert.equal(total(ka, true), 1, `${ka} revisited once`);
    const lastMain = Math.max(...study.map((x, i) => (x.items.some((it) => it.ka === ka && !it.revisit) ? i : -1)));
    const rev = study.findIndex((x) => x.items.some((it) => it.ka === ka && it.revisit));
    assert.ok(rev > lastMain, `${ka} revisit comes in a later week`);
  }
  assert.ok(w.filter((x) => x.holiday).every((x) => !x.items.length));
});

test('Study plan without a deadline: generic Week 1, Week 2, ... and no holidays', () => {
  const p = buildStudyPlan([{ ka: 'A', lost: 3 }, { ka: 'B', lost: 1 }], { deadline: null, weeks: 6, sessionsPerWeek: 2,
    holidays: parseHolidays('13/02/2027 - 21/02/2027').ranges, today: d('2027-02-10') });
  assert.equal(p.deadline, null);
  assert.deepEqual(p.weeks.map((w) => [w.n, w.start, w.holiday]), [1, 2, 3, 4, 5, 6].map((n) => [n, null, false]));
  assert.equal(p.weeks.reduce((a, w) => a + w.items.reduce((b, i) => b + i.sessions, 0), 0), 12);
  assert.equal(buildStudyPlan([{ ka: 'A', lost: 1 }], { weeks: -3 }).weeks.length, 1, 'at least one week');
});

test('Study plan: equal shares when nothing was lost, short runs and past deadlines', () => {
  const eq = buildStudyPlan([{ ka: 'A', lost: 0 }, { ka: 'B', lost: 0 }], { today: d('2027-03-01'), deadline: d('2027-04-26'), holidays: [], sessionsPerWeek: 2 });
  const s = (ka) => eq.weeks.flatMap((x) => x.items).filter((i) => i.ka === ka && !i.revisit).reduce((a, i) => a + i.sessions, 0);
  assert.equal(s('A'), s('B'));
  const short = buildStudyPlan([{ ka: 'A', lost: 3 }, { ka: 'B', lost: 1 }, { ka: 'C', lost: 1 }], { today: d('2027-04-19'), deadline: d('2027-04-28'), holidays: [], sessionsPerWeek: 2 });
  assert.equal(short.weeks.length, 2);
  assert.match(short.warnings.join(' '), /not enough time/);
  assert.match(buildStudyPlan([{ ka: 'A', lost: 1 }], { today: d('2027-05-10'), deadline: d('2027-05-04'), holidays: [] }).warnings[0], /before this week/);
});

const PACK_GUIDES = [
  { name: 'Average', title: 'Calculating an Average', file: 'a.pdf' },
  { name: 'Line graphs', title: 'Drawing Line Graphs', file: 'l.pdf' },
  { name: 'Ratios', title: 'Ratios', file: 'r.pdf' },
];
const SECTIONS = [
  { mcq: [{ id: 'm1', guides: ['Line graphs'] }], written: [{ id: 'w1', guides: ['Average', 'Pie charts'] }], skills: [] },
  { empty: true, mcq: [], written: [{ id: 'x', guides: ['Ratios'] }], skills: [] },     // empty sections print nothing
];

test('Guides: relevant to the booklet, pack order, unticked dropped, missing flagged', () => {
  assert.deepEqual(bookletGuides(SECTIONS, PACK_GUIDES, {}).map((g) => [g.name, g.file]),
    [['Average', 'a.pdf'], ['Line graphs', 'l.pdf'], ['Pie charts', null]]);
  assert.deepEqual(bookletGuides(SECTIONS, PACK_GUIDES, { guideMode: 'all', guidesOff: ['Line graphs', 'Pie charts'] }).map((g) => g.name),
    ['Average', 'Ratios']);
  const inBooklet = bookletGuides(SECTIONS, PACK_GUIDES, { guidesOff: ['Average'] });
  assert.deepEqual(questionGuides(SECTIONS[0].written[0], inBooklet).map((g) => g.name), ['Pie charts'], 'unticked: no link');
});
