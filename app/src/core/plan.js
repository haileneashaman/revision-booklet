// Study plan (brief section 10.8).
// - with a completion deadline: one row per week from the week of generation to the deadline
// - without one: a generic plan, Week 1, Week 2, ... (opts.weeks rows, no holidays)
// - target key areas in booklet order share the weeks in proportion to marks lost
// - each target key area is revisited once in a later week
// - holiday weeks are shown but get no work
// Dates are handled as local calendar days (no times).

const DAY = 86400000;
const day = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const monday = (d) => addDays(day(d), -((d.getDay() + 6) % 7));

/** Parse "dd/mm/yyyy" (also "d/m/yy", "-" or "." separators). Returns a Date or null. */
export function parseUKDate(s) {
  const m = /^\s*(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})\s*$/.exec(String(s || ''));
  if (!m) return null;
  let [, dd, mm, yy] = m.map(Number);
  if (yy < 100) yy += 2000;
  const d = new Date(yy, mm - 1, dd);
  return d.getFullYear() === yy && d.getMonth() === mm - 1 && d.getDate() === dd ? d : null;
}

/** "2027-05-12" (from a date input) or "12/05/2027" -> Date */
export function parseDate(s) {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || '').trim());
  if (iso) return new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  return parseUKDate(s);
}

/** One holiday range per line: "13/02/2027 - 21/02/2027" (a single date is a one-day holiday). */
export function parseHolidays(text) {
  const ranges = [], errors = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const parts = line.split(/\s+(?:-|–|to)\s+|\s*–\s*/i);
    const a = parseUKDate(parts[0]), b = parts[1] ? parseUKDate(parts[1]) : a;
    if (!a || !b || parts.length > 2) errors.push(`"${line}" is not a date range like 13/02/2027 - 21/02/2027.`);
    else if (b < a) errors.push(`"${line}" ends before it starts.`);
    else ranges.push({ start: a, end: b });
  }
  return { ranges, errors };
}

/** A week counts as a holiday when holidays cover at least 3 of its weekdays. */
function holidayWeek(mon, ranges) {
  let n = 0;
  for (let i = 0; i < 5; i++) {
    const d = addDays(mon, i);
    if (ranges.some((r) => d >= r.start && d <= r.end)) n++;
  }
  return n >= 3;
}

/** Split total into parts proportional to weights (largest remainder), each part at least min. */
function apportion(total, weights, min = 1) {
  const n = weights.length;
  if (!n) return [];
  if (total < n * min) return weights.map((_, i) => (i < total ? 1 : 0));
  const ws = weights.every((w) => !w) ? weights.map(() => 1) : weights;   // no marks lost: share equally
  const sum = ws.reduce((a, b) => a + b, 0);
  const exact = ws.map((w) => (w / sum) * total);
  const out = exact.map(Math.floor);
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = exact.map((e, i) => [e - Math.floor(e), i]).sort((x, y) => y[0] - x[0] || x[1] - y[1]);
  for (const [, i] of order) { if (left <= 0) break; out[i]++; left--; }
  // every key area gets at least min: take from the largest share
  for (let i = 0; i < n; i++) {
    while (out[i] < min) {
      const j = out.indexOf(Math.max(...out));
      out[j]--; out[i]++;
    }
  }
  return out;
}

/**
 * sections: [{ka, name, lost}] in booklet order (lost = marks lost; equal weights when all 0)
 * opts: {deadline: Date|null, holidays: [{start, end}], sessionsPerWeek, weeks (generic plan length), today: Date}
 * Returns {deadline, weeks: [{start: Date|null, n, holiday, items: [{section, ka, name, sessions, revisit}]}], warnings}
 */
export function buildStudyPlan(sections, opts) {
  const warnings = [];
  const spw = Math.max(1, Math.min(14, Math.round(opts.sessionsPerWeek || 3)));
  const weeks = [];
  const deadline = opts.deadline ? day(opts.deadline) : null;
  if (deadline) {
    const first = monday(opts.today || new Date());
    if (!(deadline >= first)) return { deadline, weeks: [], warnings: ['The completion deadline is before this week, so there is no revision plan.'] };
    for (let m = first; m <= deadline; m = addDays(m, 7)) {
      weeks.push({ start: m, n: weeks.length + 1, holiday: holidayWeek(m, opts.holidays || []), items: [] });
      if (weeks.length > 104) break;
    }
  } else {
    const n = Math.max(1, Math.min(52, Math.round(opts.weeks || 6)));
    for (let i = 1; i <= n; i++) weeks.push({ start: null, n: i, holiday: false, items: [] });
  }
  const study = weeks.filter((w) => !w.holiday);
  if (!sections.length) return { deadline, weeks, warnings };
  if (!study.length) { warnings.push('Every week before the deadline is a holiday.'); return { deadline, weeks, warnings }; }

  // sessions: one revisit each, then the rest shared by marks lost
  const total = study.length * spw;
  const n = sections.length;
  let revisits = n;
  if (total < 2 * n) {
    revisits = Math.max(0, total - n);
    warnings.push('There is not enough time for every key area to be revisited.');
  }
  const main = apportion(total - revisits, sections.map((s) => Math.max(0, s.lost || 0)));
  const queue = [];
  sections.forEach((s, i) => { for (let k = 0; k < main[i]; k++) queue.push({ i, revisit: false }); });
  for (let i = 0; i < revisits; i++) queue.push({ i, revisit: true });

  // fill weeks in order, spw sessions each
  const slots = queue.map((q, k) => ({ ...q, week: Math.floor(k / spw) }));
  // a revisit must be in a later week than that key area's last main session: swap if needed
  const lastMain = new Map();
  for (const s of slots) if (!s.revisit) lastMain.set(s.i, Math.max(lastMain.get(s.i) ?? -1, s.week));
  for (const s of slots) {
    if (!s.revisit || s.week > lastMain.get(s.i)) continue;
    const swap = slots.find((t) => t.revisit && t.week > lastMain.get(s.i) && t.week !== s.week && s.week > lastMain.get(t.i));
    if (swap) [s.week, swap.week] = [swap.week, s.week];
  }
  for (const s of slots) {
    const w = study[Math.min(s.week, study.length - 1)];
    const sec = sections[s.i];
    let item = w.items.find((x) => x.section === s.i + 1 && x.revisit === s.revisit);
    if (!item) w.items.push(item = { section: s.i + 1, ka: sec.ka, name: sec.name, sessions: 0, revisit: s.revisit });
    item.sessions++;
  }
  for (const w of study) w.items.sort((a, b) => a.revisit - b.revisit || a.section - b.section);
  return { deadline, weeks, warnings };
}

export const ukShortDate = (d) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
export const daysBetween = (a, b) => Math.round((day(b) - day(a)) / DAY);
