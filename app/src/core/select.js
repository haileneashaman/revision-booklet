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
  return orderBy(bank, (q) => q.ka === ka, current, seenIds);
}

/** Skills in context (decided 02/12/2026): SK questions whose secondary key area is ka, any skill type. */
export const inContext = (ka) => (q) => ka !== 'SK' && q.ka === 'SK' && q.ka2 === ka;

/** Skill types offered in the Manual-mode selector (Knowledge is deliberately left out). */
export const SKILL_TYPES = [['C', 'Calculation'], ['D', 'Data interpretation'], ['G', 'Graph/table construction'],
  ['E', 'Experimental design/evaluation'], ['X', 'Extended response']];

/** Manual mode skill filter: a question qualifies when it carries any ticked tag. No tags = no filter. */
export const skillFilter = (tags) => {
  const set = new Set(tags || []);
  return set.size ? (q) => (q.skills || []).some((t) => set.has(t)) : () => true;
};

function orderBy(bank, want, current, seenIds) {
  const qs = bank.filter(want);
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

/**
 * Print order within a group (brief 10.5): newest paper first, the specimen between 2018 and 2017,
 * then by section and question number. Selection order is not affected.
 */
export function printOrder(qs) {
  const year = (q) => (q.sheet === 'Specimen' ? 2017.5 : Number(q.sheet) || 0);
  return [...qs].sort((a, b) => year(b) - year(a) || a.section - b.section || a.number - b.number);
}

// ---- skills in context ----

const byType = (qs) => [...qs.filter((q) => q.type === 'MCQ'), ...qs.filter((q) => q.type !== 'MCQ')];

/** Sets: the n-th block of the ordered skills list (MCQs print before written). */
export function selectSkillsSet(pool, n, setNumber) {
  const left = [...pool];
  let got = [];
  for (let s = 1; s <= setNumber; s++) got = take(left, n, []);
  return byType(got);
}

export function selectSkillsRandom(g, code, ka, n) {
  const rand = seeded(hashString(`${code}|${ka}|skills`));
  return byType(take([...shuffle(g.normal, rand), ...shuffle(g.pushed, rand)], n, []));
}

// ---- booklet ----

function groups(bank, want, current, seenIds) {
  const pool = orderBy(bank, want, current, seenIds);
  const pushed = (q) => q.outOfCourse || seenIds.has(q.id);
  return { pool, normal: pool.filter((q) => !pushed(q)), pushed: pool.filter(pushed) };
}

/**
 * Questions for every target key area in one booklet.
 * settings: {mcqPerKA, writtenPerKA, skillsPerKA, set, selectionMode: 'sets' | 'random', extraER}; code for random mode.
 * skills: tags for the Manual-mode filter (empty or null = no filter).
 * Each question appears once per booklet: content key areas are worked out first, then the Skills (SK)
 * section skips any skills question already used in context or whose "Similar to" partner is used.
 */
export function selectBooklet(bank, targets, current, seenIds, settings, code = null, skills = null) {
  const extra = settings.extraER !== false;
  const ok = skillFilter(skills);
  const nSkills = Math.max(0, settings.skillsPerKA ?? 0);
  const random = settings.selectionMode === 'random';
  const used = [];
  const free = (q) => !used.some((c) => c.id === q.id) && !partners(q, used);
  const one = (ka) => {
    const g = groups(bank, (q) => q.ka === ka && ok(q) && (ka !== 'SK' || free(q)), current, seenIds);
    const sel = random
      ? selectRandom(g, code, ka, settings.mcqPerKA, settings.writtenPerKA, extra)
      : selectSet(g.pool.filter((q) => q.type === 'MCQ'), g.pool.filter((q) => q.type === 'Written'),
        settings.mcqPerKA, settings.writtenPerKA, settings.set, extra);
    let sk = [];
    if (nSkills && ka !== 'SK') {
      const gs = groups(bank, (q) => inContext(ka)(q) && ok(q) && free(q), current, seenIds);
      sk = random ? selectSkillsRandom(gs, code, ka, nSkills) : selectSkillsSet(gs.pool, nSkills, settings.set);
    }
    used.push(...sel.mcq, ...sel.written, ...sk);
    return { ka, ...sel, skills: sk, shortSkills: sk.length < nSkills,
      empty: !sel.mcq.length && !sel.written.length && !sk.length };
  };
  const out = new Map();
  for (const ka of targets) if (ka !== 'SK') out.set(ka, one(ka));
  if (targets.includes('SK')) out.set('SK', one('SK'));
  return targets.map((ka) => out.get(ka));
}

/** Coverage for one key area: pool sizes, full sets (MCQ and written quotas met), and the skills in context pool with its own full sets. */
export function coverage(bank, ka, current, seenIds, nMcq, nWritten, extraER = true, nSkills = 0, skills = null) {
  const ok = skillFilter(skills);
  const pool = orderBy(bank, (q) => q.ka === ka && ok(q), current, seenIds);
  const sk = bank.filter((q) => inContext(ka)(q) && ok(q)).length;
  const skillSets = nSkills > 0 ? Math.min(99, Math.floor(sk / nSkills)) : 0;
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
  return { ...counts, sets, skills: sk, skillSets };
}
