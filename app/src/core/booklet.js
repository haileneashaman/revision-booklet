// Ties diagnosis, selection, layout, rendering and the page-reference check together.
import { examWeights, diagnose } from './diagnose.js';
import { selectBooklet, printOrder } from './select.js';
import { layoutBooklet } from './layout.js';
import { checkLayout } from './check.js';
import { renderBooklet } from './render.js';
import { buildStudyPlan, parseDate, parseHolidays } from './plan.js';
import { bookletGuides } from './guides.js';
import { buildFeedback, buildInstructions } from './feedback.js';
import { PDFDocument } from 'pdf-lib';

/** "Include in booklet" switches (brief 10.5): all on by default. The title page and questions are always in. */
export const INCLUDE = { feedback: true, checklist: true, plan: true, contents: true, mi: true, appendices: true };
export const included = (settings) => ({ ...INCLUDE, ...(settings.include || {}) });

export const DEFAULT_SETTINGS = {
  threshold: 0.35,
  prioritise: true,
  maxKAs: 5,
  mcqPerKA: 5,
  writtenPerKA: 3,
  skillsPerKA: 2,               // skills in context: SK questions whose secondary key area is this one
  skillTypes: [],               // Manual mode only: skill tags to keep (empty = no filter)
  set: 1,
  selectionMode: 'sets',        // 'sets' | 'random'
  randomCode: '',               // a typed code to regenerate a random booklet
  extraER: true,                // one extra extended-response question per key area
  nameDisplay: 'name',          // 'name' | 'blank'
  prelimName: '',
  focus: 'development',         // Forms mode: 'development' | 'strengths' | 'balanced' (brief 10.2)
  strengthThreshold: 0.25,      // a strength at this % lost or less (and at least 3 marks)
  balancedDev: 3,               // Balanced: development key areas, then
  balancedStrong: 2,            //           strength key areas
  bookletTitle: '',             // printed on the title page; blank = the pack's display name
  examDate: '',                 // completion deadline 'YYYY-MM-DD' (key kept from the exam-date setting); blank = generic plan
  holidays: '',                 // one range per line: 13/02/2027 - 21/02/2027 (deadline plans only)
  sessionsPerWeek: 3,
  planWeeks: 6,                 // generic plan length when there is no deadline
  guideMode: 'relevant',        // skills guides: 'relevant' (linked from a question in the booklet) | 'all'
  guidesOff: [],                // guide names the teacher has unticked
  include: { ...INCLUDE },      // parts of the booklet (not remembered between visits)
};

/** The revision plan for a booklet's sections, or null when switched off. No deadline = a generic plan. */
export function studyPlanFor(sections, scores, settings, today = new Date()) {
  if (!included(settings).plan) return null;
  const deadline = parseDate(settings.examDate);
  const { ranges } = parseHolidays(deadline ? settings.holidays : '');
  return buildStudyPlan(sections.map((s) => ({ ka: s.ka, name: s.name, lost: scores?.[s.ka]?.lost || 0 })),
    { deadline, holidays: ranges, sessionsPerWeek: settings.sessionsPerWeek, weeks: settings.planWeeks, today });
}

/** Everything the run needs once per pack + prelim (not per pupil). */
export function prepareRun(pack, prelim) {
  return {
    pack,
    prelim,
    weights: examWeights(pack.bank, pack.current),
    seen: new Set(prelim.map((r) => r.source).filter(Boolean)),
    kaName: new Map(pack.meta.key_areas.map((k) => [k.code, k.name])),
  };
}

/** A section's questions in print order: each group newest paper first (skills: MCQs, then written). */
const ordered = (s) => ({ ...s, mcq: printOrder(s.mcq), written: printOrder(s.written),
  skills: [...printOrder(s.skills.filter((q) => q.type === 'MCQ')), ...printOrder(s.skills.filter((q) => q.type !== 'MCQ'))] });

/** Targets and selected questions for one pupil (no PDF yet). code: random code in random mode. */
export function planPupil(run, pupil, settings, code = null, today = new Date()) {
  const d = diagnose(pupil, run.prelim, run.pack.meta.key_areas, run.weights, settings);
  const sel = selectBooklet(run.pack.bank, d.targets, run.pack.current, run.seen, settings, code);
  const sections = sel.map((s) => ordered({ ...s, name: run.kaName.get(s.ka) || s.ka, focus: d.focusOf[s.ka] || 'development' }));
  const inc = included(settings);
  const kinds = new Set(sections.map((s) => s.focus));
  const guides = inc.appendices ? bookletGuides(sections, run.pack.meta.guides, settings) : [];
  return {
    pupil, diagnosis: d, booklet: { sections, grouped: kinds.size > 1 }, code: settings.selectionMode === 'random' ? code : null,
    studyPlan: studyPlanFor(sections, d.scores, settings, today),
    guides,
    frontSheet: inc.feedback ? buildFeedback(pupil, run.prelim, d, (c) => run.kaName.get(c) || c, guides, inc, sections) : null,
  };
}

/**
 * Manual booklet (brief 10.9): chosen key areas, no pupil data. Sections follow course order.
 * No prelim is involved, so no question is pushed back as "seen".
 */
export function planManual(pack, kaCodes, settings, code = null, title = '', today = new Date()) {
  const chosen = new Set(kaCodes);
  const targets = pack.meta.key_areas.map((k) => k.code).filter((c) => chosen.has(c));
  const kaName = new Map(pack.meta.key_areas.map((k) => [k.code, k.name]));
  const sel = selectBooklet(pack.bank, targets, pack.current, new Set(), settings, code, settings.skillTypes);
  const sections = sel.map((s) => ordered({ ...s, name: kaName.get(s.ka) || s.ka }));
  const inc = included(settings);
  const guides = inc.appendices ? bookletGuides(sections, pack.meta.guides, settings) : [];
  return {
    studyPlan: studyPlanFor(sections, null, settings, today), guides,
    frontSheet: inc.feedback ? buildInstructions(inc, guides.some((g) => g.file)) : null,
    pupil: null, title, manual: true,
    diagnosis: { extension: false, targets, scores: {} },
    booklet: { sections },
    code: settings.selectionMode === 'random' ? code : null,
  };
}

/** The booklet type on the title page (brief 10.5). */
export function bookletType(plan) {
  if (plan.diagnosis?.extension) return 'Extension revision booklet';
  const kinds = new Set((plan.booklet?.sections || []).map((s) => s.focus || 'development'));
  if (kinds.has('strength') && kinds.has('development')) return 'Revision and consolidation booklet';
  if (kinds.has('strength')) return 'Consolidation booklet';
  return 'Revision booklet';
}

/** "Set 2" or "Random selection R-7K4Q": printed on the title page. */
export function bookletLabel(plan, settings) {
  return plan.code ? `Random selection ${plan.code}` : `Set ${settings.set}`;
}

/** Lay out, check and render one booklet. Throws if the page-reference check fails. */
export async function buildPdf(display, plan, settings, fonts, sources, extra = {}) {
  // appendix guides present in the pack, with their page counts (missing ones are skipped)
  const appendices = [];
  const inc = included(settings);
  for (const g of inc.appendices ? plan.guides || [] : []) {
    const bytes = g.file && extra.appendixBytes?.[g.file];
    if (!bytes) continue;
    const d = await PDFDocument.load(bytes);
    appendices.push({ name: g.name, title: g.title, file: g.file, pages: d.getPageCount() });
  }
  const booklet = { ...plan.booklet, studyPlan: inc.plan ? plan.studyPlan : null, appendices, include: inc,
    frontSheet: inc.feedback ? plan.frontSheet || null : null };
  const layout = layoutBooklet(booklet);
  const errors = checkLayout(layout, booklet);
  if (errors.length) throw new Error('Page-reference check failed:\n' + errors.join('\n'));
  const info = {
    display: String(settings.bookletTitle || '').trim() || display,
    prelimName: plan.manual ? '' : settings.prelimName,
    title: plan.title || '',
    pupilLine: settings.nameDisplay === 'name' && plan.pupil ? plan.pupil.name : null,
    setLabel: bookletLabel(plan, settings),
    bookletType: bookletType(plan),
    date: extra.date ? new Date(extra.date) : new Date(),
    crest: extra.crest || null,
    sessionsPerWeek: settings.sessionsPerWeek,
    appendixBytes: extra.appendixBytes || {},
  };
  const bytes = await renderBooklet(layout, booklet, info, fonts, sources);
  return { bytes, layout };
}
