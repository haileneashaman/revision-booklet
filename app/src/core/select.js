// Question pools and set selection (brief sections 10.3 and 10.4).

/** Rank of a paper sheet: current-course years newest first, then the specimen, then older years newest first. */
function paperRank(sheet, current) {
  const year = /^\d{4}$/.test(sheet) ? Number(sheet) : null;
  if (current.has(sheet)) return year ? 10000 - year : 10000 - 2017.5;   // specimen sits after current years
  return year ? 20000 - year : 30000;
}

/**
 * Fixed pool order for one key area: current-course papers newest first, then older papers,
 * each by section and question number; then the pushed-back group (part out of course,
 * or the source of a prelim question the pupil has already seen) in the same order.
 */
export function poolOrder(bank, ka, current, seenIds) {
  const qs = bank.filter((q) => q.ka === ka);
  const key = (q) => [paperRank(q.sheet, current), q.section, q.number];
  const cmp = (a, b) => {
    const x = key(a), y = key(b);
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i];
    return 0;
  };
  qs.sort(cmp);
  const pushed = (q) => q.outOfCourse || seenIds.has(q.id);
  return [...qs.filter((q) => !pushed(q)), ...qs.filter(pushed)];
}

const partners = (q, chosen) =>
  chosen.some((c) => (q.similarTo && c.id === q.similarTo) || (c.similarTo && c.similarTo === q.id));

/**
 * Sets: set n takes the n-th block of each list. Earlier sets are simulated in order so no
 * question repeats across sets, and a question is skipped (kept for a later set) when its
 * "Similar to" partner is already in the same set.
 */
export function selectSet(mcqPool, writtenPool, nMcq, nWritten, setNumber) {
  const left = { mcq: [...mcqPool], written: [...writtenPool] };
  let result = null;
  for (let s = 1; s <= setNumber; s++) {
    const chosen = [];
    const take = (list, n) => {
      const got = [];
      for (let i = 0; i < list.length && got.length < n; ) {
        if (partners(list[i], chosen)) { i++; continue; }
        const q = list.splice(i, 1)[0];
        got.push(q);
        chosen.push(q);
      }
      return got;
    };
    const mcq = take(left.mcq, nMcq);
    const written = take(left.written, nWritten);
    result = { mcq, written };
  }
  return {
    mcq: result.mcq,
    written: result.written,
    shortMcq: result.mcq.length < nMcq,
    shortWritten: result.written.length < nWritten,
  };
}

/** Questions for every target key area in one booklet. */
export function selectBooklet(bank, targets, current, seenIds, settings) {
  return targets.map((ka) => {
    const pool = poolOrder(bank, ka, current, seenIds);
    const sel = selectSet(pool.filter((q) => q.type === 'MCQ'), pool.filter((q) => q.type === 'Written'),
      settings.mcqPerKA, settings.writtenPerKA, settings.set);
    return { ka, ...sel, empty: !sel.mcq.length && !sel.written.length };
  });
}

/** How many full sets each key area's pool allows (coverage table). */
export function fullSets(bank, ka, current, seenIds, nMcq, nWritten) {
  const pool = poolOrder(bank, ka, current, seenIds);
  const m = pool.filter((q) => q.type === 'MCQ').length;
  const w = pool.filter((q) => q.type === 'Written').length;
  const a = nMcq ? Math.floor(m / nMcq) : Infinity;
  const b = nWritten ? Math.floor(w / nWritten) : Infinity;
  return { mcq: m, written: w, sets: Math.min(a, b) };
}
