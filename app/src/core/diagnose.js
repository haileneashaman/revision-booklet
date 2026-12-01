// Key area diagnosis (brief sections 10.1 and 10.2).

/** Exam weight: each key area's share of marks across current-course papers in the bank. */
export function examWeights(bank, current) {
  const marks = {};
  let total = 0;
  for (const q of bank) {
    if (!current.has(q.sheet)) continue;
    marks[q.ka] = (marks[q.ka] || 0) + (q.marks || 0);
    total += q.marks || 0;
  }
  const w = {};
  for (const k of Object.keys(marks)) w[k] = total ? marks[k] / total : 0;
  return w;
}

/** Marks available, lost and % lost per key area. Blanks are missing, not zero. */
export function kaScores(pupil, prelim) {
  const s = {};
  for (const r of prelim) {
    const v = pupil.scores[r.id];
    if (v === null || v === undefined) continue;
    const k = (s[r.ka] ||= { available: 0, scored: 0 });
    k.available += r.marks;
    k.scored += v;
  }
  for (const k of Object.values(s)) {
    k.lost = k.available - k.scored;
    k.pctLost = k.available ? k.lost / k.available : 0;
  }
  return s;
}

/** Key areas the prelim cannot diagnose (no prelim row has them as Primary KA). */
export function notAssessable(prelim, keyAreas) {
  const has = new Set(prelim.map((r) => r.ka));
  return keyAreas.filter((k) => !has.has(k.code)).map((k) => k.code);
}

/**
 * Target key areas for one pupil.
 * settings: {threshold: 0.35, prioritise: true, maxKAs: 5 | 'all'}
 * Returns {targets: [codes], extension: bool, scores}
 */
export function diagnose(pupil, prelim, keyAreas, weights, settings) {
  const scores = kaScores(pupil, prelim);
  const order = new Map(keyAreas.map((k, i) => [k.code, i]));
  const assessed = keyAreas.map((k) => k.code).filter((c) => scores[c] && scores[c].available > 0);
  const eligible = assessed.filter((c) => scores[c].pctLost >= settings.threshold - 1e-9 && scores[c].lost >= 1);

  const byPriority = (a, b) =>
    scores[b].lost * (weights[b] || 0) - scores[a].lost * (weights[a] || 0) ||
    scores[b].pctLost - scores[a].pctLost ||
    order.get(a) - order.get(b);

  if (!eligible.length) {
    // Extension: the 3 key areas with the most marks lost
    const ext = [...assessed].sort((a, b) =>
      scores[b].lost - scores[a].lost ||
      scores[b].pctLost - scores[a].pctLost ||
      (weights[b] || 0) - (weights[a] || 0) ||
      order.get(a) - order.get(b)).slice(0, 3);
    return { targets: ext, extension: true, scores };
  }
  let list = settings.prioritise ? [...eligible].sort(byPriority) : [...eligible].sort((a, b) => order.get(a) - order.get(b));
  if (settings.maxKAs !== 'all') list = list.slice(0, Number(settings.maxKAs));
  return { targets: list, extension: false, scores };
}
