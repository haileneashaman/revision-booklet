// Appendix skills guides (brief section 10.7).
// A pupil gets a guide when they lose 2 or more marks on prelim rows tagged with that skill.
// D and G share the data and graphs guide (a row tagged with both counts once).
// pack.json maps skill tags to PDFs in appendices/; a guide missing from the pack is skipped
// and reported in the teacher summary.

export const GUIDES = [
  { key: 'C', tags: ['C'], title: 'Calculations guide' },
  { key: 'E', tags: ['E'], title: 'Experimental design guide' },
  { key: 'DG', tags: ['D', 'G'], title: 'Data and graphs guide' },
  { key: 'X', tags: ['X'], title: 'Extended response guide' },
];

/** Marks lost per guide, from the pupil's answered prelim rows. */
export function guideLosses(pupil, prelim) {
  const out = {};
  for (const g of GUIDES) {
    let lost = 0;
    for (const r of prelim) {
      if (!r.skills.some((t) => g.tags.includes(t))) continue;
      const v = pupil.scores[r.id];
      if (v === null || v === undefined) continue;
      lost += r.marks - v;
    }
    out[g.key] = lost;
  }
  return out;
}

/** The pack's PDF for a guide, from pack.json "appendices" (tag -> file). */
export function guideFile(g, appendices = {}) {
  for (const t of g.tags) if (appendices[t]) return appendices[t];
  return null;
}

/**
 * Guides for one pupil: [{key, title, file|null}] in GUIDES order.
 * file is null when the pack has no PDF for it yet (the booklet skips it).
 */
export function pupilGuides(pupil, prelim, appendices, minLost = 2) {
  const lost = guideLosses(pupil, prelim);
  return GUIDES.filter((g) => lost[g.key] >= minLost).map((g) => ({ key: g.key, title: g.title, file: guideFile(g, appendices) }));
}
