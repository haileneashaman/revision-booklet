// Skills guides at the back of the booklet (brief section 10.7).
// The pack lists its guides in pack.json "guides": [{name, title, file}]. Questions link to them by
// name in the mapping workbook's "Skills guides" column (q.guides).
// - Relevant (default): a guide is included when a question in this booklet links to it
// - All: every guide in the pack
// Unticked guides (settings.guidesOff) are never included and get no links.
import { sectionQuestions } from './layout.js';

/** Every question in a booklet, in print order. */
export const bookletQuestions = (sections) => sections.flatMap((s) => (s.empty ? [] : sectionQuestions(s)));

/**
 * Guides for one booklet, in pack order: [{name, title, file|null}].
 * file is null when a question names a guide the pack does not have (the booklet skips it;
 * the teacher summary lists it).
 */
export function bookletGuides(sections, packGuides = [], settings = {}) {
  const off = new Set(settings.guidesOff || []);
  const linked = new Set(bookletQuestions(sections).flatMap((q) => q.guides || []));
  const pool = settings.guideMode === 'all' ? packGuides : packGuides.filter((g) => linked.has(g.name));
  const out = pool.filter((g) => !off.has(g.name)).map((g) => ({ name: g.name, title: g.title, file: g.file }));
  const known = new Set(packGuides.map((g) => g.name));
  for (const n of linked) if (!known.has(n) && !off.has(n)) out.push({ name: n, title: n, file: null });
  return out;
}

/** The guides a question links to that are in this booklet, in the booklet's guide order. */
export function questionGuides(q, appendices) {
  const own = new Set(q.guides || []);
  return appendices.filter((a) => own.has(a.name));
}
