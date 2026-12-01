// Ties diagnosis, selection, layout, rendering and the page-reference check together.
import { examWeights, diagnose } from './diagnose.js';
import { selectBooklet } from './select.js';
import { layoutBooklet } from './layout.js';
import { checkLayout } from './check.js';
import { renderBooklet } from './render.js';

export const DEFAULT_SETTINGS = {
  threshold: 0.35,
  prioritise: true,
  maxKAs: 5,
  mcqPerKA: 5,
  writtenPerKA: 3,
  set: 1,
  selectionMode: 'sets',        // 'sets' | 'random'
  randomCode: '',               // a typed code to regenerate a random booklet
  extraER: true,                // one extra extended-response question per key area
  nameDisplay: 'name',          // 'name' | 'blank'
  prelimName: '',
};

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

/** Targets and selected questions for one pupil (no PDF yet). code: random code in random mode. */
export function planPupil(run, pupil, settings, code = null) {
  const d = diagnose(pupil, run.prelim, run.pack.meta.key_areas, run.weights, settings);
  const sel = selectBooklet(run.pack.bank, d.targets, run.pack.current, run.seen, settings, code);
  const sections = sel.map((s) => ({ ...s, name: run.kaName.get(s.ka) || s.ka }));
  return { pupil, diagnosis: d, booklet: { sections }, code: settings.selectionMode === 'random' ? code : null };
}

/**
 * Manual booklet (brief 10.9): chosen key areas, no pupil data. Sections follow course order.
 * No prelim is involved, so no question is pushed back as "seen".
 */
export function planManual(pack, kaCodes, settings, code = null, title = '') {
  const chosen = new Set(kaCodes);
  const targets = pack.meta.key_areas.map((k) => k.code).filter((c) => chosen.has(c));
  const kaName = new Map(pack.meta.key_areas.map((k) => [k.code, k.name]));
  const sel = selectBooklet(pack.bank, targets, pack.current, new Set(), settings, code);
  return {
    pupil: null, title, manual: true,
    diagnosis: { extension: false, targets, scores: {} },
    booklet: { sections: sel.map((s) => ({ ...s, name: kaName.get(s.ka) || s.ka })) },
    code: settings.selectionMode === 'random' ? code : null,
  };
}

/** "Set 2" or "Random selection R-7K4Q": printed on the title page. */
export function bookletLabel(plan, settings) {
  return plan.code ? `Random selection ${plan.code}` : `Set ${settings.set}`;
}

/** Lay out, check and render one booklet. Throws if the page-reference check fails. */
export async function buildPdf(display, plan, settings, fonts, sources, extra = {}) {
  const layout = layoutBooklet(plan.booklet);
  const errors = checkLayout(layout, plan.booklet);
  if (errors.length) throw new Error('Page-reference check failed:\n' + errors.join('\n'));
  const info = {
    display,
    prelimName: plan.manual ? '' : settings.prelimName,
    title: plan.title || '',
    pupilLine: settings.nameDisplay === 'name' && plan.pupil ? plan.pupil.name : null,
    setLabel: bookletLabel(plan, settings),
    extension: plan.diagnosis?.extension || false,
    date: extra.date ? new Date(extra.date) : new Date(),
    crest: extra.crest || null,
  };
  const bytes = await renderBooklet(layout, plan.booklet, info, fonts, sources);
  return { bytes, layout };
}
