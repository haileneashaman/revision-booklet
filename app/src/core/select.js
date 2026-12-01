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
const isER = (q) => q.type === 'Written' && (q.skills || []).includes('X');

/** Take up to n questions from the front of list (removing them), skipping "Similar to" partners. */
function take(list, n, chosen, pick = () => true) {
  const got = [];
  for (let i = 0; i < list.length && got.length < n; ) {
    if (!pick(list[i]) || partners(list[i], chosen)) { i++; continue; }
    const q = list.splice(i, 1)[0];
    got.push(q);
    chosen.push(q);
  }
  return got;
}

/** One booklet's questions from ordered lists: MCQ quota, written quota, then one extra extended response. */
function block(left, nMcq, nWritten, extraER) {
  const chosen = [];
  const mcq = take(left.mcq, nMcq, chosen);
  const written = take(left.written, nWritten, chosen);
  const er = extraER ? take(left.written, 1, chosen, isER) : [];
  return { mcq, written, er };
}

function finish(b, nMcq, nWritten) {
  return {
    mcq: b.mcq,
    written: [...b.written, ...b.er],            // the extra extended response prints after the written quota
    extraER: b.er.length ? b.er[0].id : null,
    shortMcq: b.mcq.length < nMcq,
    shortWritten: b.written.length < nWritten,
  };
}

/**
 * Sets: set n takes the n-th block of each list. Earlier sets are simulated in order, so no
 * question (including the extra extended response) repeats across sets, and a question is
 * skipped (kept for a later set) when its "Similar to" partner is already in the same set.
 */
export function selectSet(mcqPool, writtenPool, nMcq, nWritten, setNumber, extraER = true) {
  const left = { mcq: [...mcqPool], written: [...writtenPool] };
  let b = null;
  for (let s = 1; s <= setNumber; s++) b = block(left, nMcq, nWritten, extraER);
  return finish(b, nMcq, nWritten);
}

// ---- random selection (brief 10.4) ----

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';   // Crockford base 32: no I, L, O, U

/** A new random code such as "R-7K4Q". */
export function newCode(rand = Math.random) {
  let c = '';
  for (let i = 0; i < 4; i++) c += ALPHABET[Math.floor(rand() * 32)];
  return `R-${c}`;
}

/** Tidy a typed code ("r 7k4q", "7K4O") into "R-7K40", or null if it is not a valid code. */
export function parseCode(text) {
  let t = String(text || '').toUpperCase().trim();
  if (/^R[\s_-]/.test(t)) t = t.slice(1);                   // "R-" or "R " prefix
  t = t.replace(/[\s_-]/g, '');
  if (t.startsWith('R') && t.length === 5) t = t.slice(1);  // "R7K4Q"
  t = t.replace(/O/g, '0').replace(/[IL]/g, '1');
  return /^[0-9A-HJKMNP-TV-Z]{4}$/.test(t) ? `R-${t}` : null;
}

function hashString(s) {
  let h = 2166136261;                                    // FNV-1a
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** mulberry32: small, fast, seeded random numbers in [0, 1). */
export function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(list, rand) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Random selection for one key area. Each key area has its own seed (code + key area), so the
 * same code always gives the same questions for that key area. Questions the pupil has seen in
 * the prelim, or with part out of course, are only drawn once the rest of the pool is used up.
 */
export function selectRandom(groups, code, ka, nMcq, nWritten, extraER = true) {
  const rand = seeded(hashString(`${code}|${ka}`));
  const order = (type) => [...shuffle(groups.normal.filter((q) => q.type === type), rand),
    ...shuffle(groups.pushed.filter((q) => q.type === type), rand)];
  const left = { mcq: order('MCQ'), written: order('Written') };
  return finish(block(left, nMcq, nWritten, extraER), nMcq, nWritten);
}

// ---- booklet ----

function groups(bank, ka, current, seenIds) {
  const pool = poolOrder(bank, ka, current, seenIds);
  const pushed = (q) => q.outOfCourse || seenIds.has(q.id);
  return { pool, normal: pool.filter((q) => !pushed(q)), pushed: pool.filter(pushed) };
}

/**
 * Questions for every target key area in one booklet.
 * settings: {mcqPerKA, writtenPerKA, set, selectionMode: 'sets' | 'random', extraER}; code for random mode.
 */
export function selectBooklet(bank, targets, current, seenIds, settings, code = null) {
  const extra = settings.extraER !== false;
  return targets.map((ka) => {
    const g = groups(bank, ka, current, seenIds);
    const sel = settings.selectionMode === 'random'
      ? selectRandom(g, code, ka, settings.mcqPerKA, settings.writtenPerKA, extra)
      : selectSet(g.pool.filter((q) => q.type === 'MCQ'), g.pool.filter((q) => q.type === 'Written'),
        settings.mcqPerKA, settings.writtenPerKA, settings.set, extra);
    return { ka, ...sel, empty: !sel.mcq.length && !sel.written.length };
  });
}

/** Coverage for one key area: pool sizes and how many full sets (both quotas met) it allows. */
export function coverage(bank, ka, current, seenIds, nMcq, nWritten, extraER = true) {
  const pool = poolOrder(bank, ka, current, seenIds);
  const left = { mcq: pool.filter((q) => q.type === 'MCQ'), written: pool.filter((q) => q.type === 'Written') };
  const counts = { mcq: left.mcq.length, written: left.written.length, er: left.written.filter(isER).length };
  let sets = 0;
  if (nMcq + nWritten > 0) {
    while (sets < 99) {
      const b = block(left, nMcq, nWritten, extraER);
      if (b.mcq.length < nMcq || b.written.length < nWritten) break;
      sets++;
    }
  }
  return { ...counts, sets };
}
