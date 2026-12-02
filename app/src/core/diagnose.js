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
 * Key areas for one pupil (brief 10.2).
 * settings: {threshold: 0.35, prioritise: true, maxKAs: 5 | 'all',
 *            focus: 'development' | 'strengths' | 'balanced', strengthThreshold: 0.25, balancedDev: 3, balancedStrong: 2}
 * Returns {targets: [codes in booklet order], focusOf: {code: 'development'|'strength'}, focus,
 *          extension, consolidation, development: [codes], strengths: [codes], scores}
 *   development: the key areas the development rules pick (used by the feedback page in every focus)
 *   strengths: every strength key area, best first
 */
export function diagnose(pupil, prelim, keyAreas, weights, settings) {
  const scores = kaScores(pupil, prelim);
  const order = new Map(keyAreas.map((k, i) => [k.code, i]));
  const assessed = keyAreas.map((k) => k.code).filter((c) => scores[c] && scores[c].available > 0);
  const eligible = assessed.filter((c) => scores[c].pctLost >= settings.threshold - 1e-9 && scores[c].lost >= 1);
  const cap = (list, n) => (n === 'all' ? list : list.slice(0, Number(n)));

  const byPriority = (a, b) =>
    scores[b].lost * (weights[b] || 0) - scores[a].lost * (weights[a] || 0) ||
    scores[b].pctLost - scores[a].pctLost ||
    order.get(a) - order.get(b);
  const ranked = settings.prioritise ? [...eligible].sort(byPriority) : [...eligible].sort((a, b) => order.get(a) - order.get(b));
  // Extension: the 3 key areas with the most marks lost
  const extension = () => [...assessed].sort((a, b) =>
    scores[b].lost - scores[a].lost ||
    scores[b].pctLost - scores[a].pctLost ||
    (weights[b] || 0) - (weights[a] || 0) ||
    order.get(a) - order.get(b)).slice(0, 3);
  const development = eligible.length ? cap(ranked, settings.maxKAs) : extension();

  // strengths: best first (lowest % lost, then most marks available), then course order
  const best = (a, b) => scores[a].pctLost - scores[b].pctLost || scores[b].available - scores[a].available || order.get(a) - order.get(b);
  const st = settings.strengthThreshold ?? 0.25;
  const strengths = assessed.filter((c) => scores[c].available >= 3 && scores[c].pctLost <= st + 1e-9).sort(best);
  const bestThree = () => [...assessed].sort(best).slice(0, 3);

  const out = (targets, focusOf, extra) => ({ targets, focusOf, focus: settings.focus || 'development',
    extension: false, consolidation: false, development, strengths, scores, ...extra });
  const all = (codes, f) => Object.fromEntries(codes.map((c) => [c, f]));
  const strengthsOnly = (n) => {
    const list = strengths.length ? cap(strengths, n) : bestThree();
    return out(list, all(list, 'strength'), { consolidation: !strengths.length });
  };

  if (settings.focus === 'strengths') return strengthsOnly(settings.maxKAs);
  if (settings.focus === 'balanced') {
    const dev = ranked.slice(0, Math.max(0, Number(settings.balancedDev ?? 3)));
    if (!dev.length) return strengthsOnly(Math.max(0, Number(settings.balancedStrong ?? 2)) || 1);
    const nStrong = Math.max(0, Number(settings.balancedStrong ?? 2));
    let strong = strengths.filter((c) => !dev.includes(c)).slice(0, nStrong);
    // no strengths at all: like Strengths mode, use the best remaining key areas (Consolidation)
    const fallback = !strong.length && nStrong > 0;
    if (fallback) strong = assessed.filter((c) => !dev.includes(c)).sort(best).slice(0, nStrong);
    return out([...dev, ...strong], { ...all(dev, 'development'), ...all(strong, 'strength') }, { consolidation: fallback && strong.length > 0 });
  }
  return out(development, all(development, 'development'), { extension: !eligible.length });
}
