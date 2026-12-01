// Microsoft Forms export reader (brief section 9).
// Pupil data from here is held in memory only and never stored or logged.
import * as XLSX from 'xlsx';
import { TITLE_RE } from './workbooks.js';

const clean = (v) => (v === null || v === undefined ? '' : String(v).trim());

function toTime(v) {
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'number') return Math.round((v - 25569) * 86400000);   // Excel serial date
  const t = Date.parse(clean(v));
  return Number.isNaN(t) ? null : t;
}

/** Guess which columns hold the email, name and completion time. */
export function guessColumns(header) {
  const h = header.map(clean);
  const find = (re) => h.findIndex((x) => re.test(x));
  return {
    email: find(/^e-?mail( address)?$/i),
    name: find(/^(full )?name$/i),
    time: (() => { const i = find(/^completion time$/i); return i >= 0 ? i : find(/^(last modified time|start time|timestamp)$/i); })(),
  };
}

/**
 * Parse a Forms export (or any sheet laid out the same way).
 * @param bytes   workbook or CSV bytes
 * @param prelim  rows from readPrelim()
 * @param cols    optional {email, name, time} column indexes (the column-mapping step)
 */
export function parseForms(bytes, prelim, cols = null) {
  const wb = XLSX.read(bytes, { type: 'array', cellDates: true });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const table = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null, blankrows: false });
  if (!table.length) throw new Error('The Forms export is empty.');
  const header = table[0].map(clean);
  const c = cols || guessColumns(header);
  if (c.email < 0) {
    return { needsMapping: true, header, guess: c };
  }

  // match question columns to prelim rows by the bracketed title
  const byKey = new Map(prelim.map((r) => [r.formKey, r]));
  const colRow = new Map();
  const unmatchedColumns = [];
  const warnings = [];
  header.forEach((title, i) => {
    if ([c.email, c.name, c.time].includes(i)) return;
    const m = TITLE_RE.exec(title);
    if (!m) {
      if (title && !/^(id|start time|completion time|last modified time|email|name)$/i.test(title)) unmatchedColumns.push(title);
      return;
    }
    const row = byKey.get(m[1]);
    if (!row) { unmatchedColumns.push(title); return; }
    if (Number(m[2]) !== row.marks) warnings.push(`Column "${title}" says ${m[2]} marks but the prelim coding says ${row.marks}. Using ${row.marks}.`);
    colRow.set(i, row);
  });
  const matchedIds = new Set([...colRow.values()].map((r) => r.id));
  const unmatchedRows = prelim.filter((r) => !matchedIds.has(r.id)).map((r) => r.formTitle);

  // read submissions
  const subs = [];
  table.slice(1).forEach((r, idx) => {
    const email = clean(r[c.email]).toLowerCase();
    if (!email) return;
    const scores = {};
    const issues = [];
    for (const [i, row] of colRow) {
      const v = r[i];
      if (v === null || clean(v) === '') { scores[row.id] = null; continue; }
      const n = typeof v === 'number' ? v : Number(clean(v));
      if (!Number.isFinite(n)) { scores[row.id] = null; issues.push({ title: row.formTitle, value: clean(v), problem: 'not a number' }); }
      else if (!Number.isInteger(n)) { scores[row.id] = null; issues.push({ title: row.formTitle, value: clean(v), problem: 'not a whole number' }); }
      else if (n < 0 || n > row.marks) { scores[row.id] = null; issues.push({ title: row.formTitle, value: clean(v), problem: `outside 0 to ${row.marks}` }); }
      else scores[row.id] = n;
    }
    subs.push({ email, name: c.name >= 0 ? clean(r[c.name]) : '', time: c.time >= 0 ? toTime(r[c.time]) : null, order: idx, scores, issues });
  });

  // latest submission per email wins
  const byEmail = new Map();
  const duplicates = [];
  for (const s of subs) {
    const prev = byEmail.get(s.email);
    if (!prev) { byEmail.set(s.email, s); continue; }
    const later = (s.time ?? s.order) >= (prev.time ?? prev.order) ? s : prev;
    byEmail.set(s.email, later);
    const d = duplicates.find((x) => x.email === s.email);
    if (d) d.count++; else duplicates.push({ email: s.email, name: s.name || prev.name, count: 2 });
  }
  const pupils = [...byEmail.values()].map((s) => ({
    email: s.email,
    name: s.name || s.email,
    scores: s.scores,
    issues: s.issues,
    missing: prelim.filter((r) => matchedIds.has(r.id) && s.scores[r.id] === null).map((r) => r.formTitle),
  }));
  pupils.sort((a, b) => a.name.localeCompare(b.name, 'en-GB'));
  return { needsMapping: false, header, columns: c, pupils, duplicates, unmatchedColumns, unmatchedRows, warnings };
}
