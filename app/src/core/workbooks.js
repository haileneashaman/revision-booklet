// Readers for the past paper mapping workbook (brief section 6) and the
// prelim coding workbook (section 7). Pure functions: they take workbook bytes.
import * as XLSX from 'xlsx';

export const TITLE_RE = /^(S[12]-Q\d{2}[a-z]*)\s*\[(\d+)\]/;

export function readWorkbook(bytes) {
  return XLSX.read(bytes, { type: 'array', cellDates: true });
}

function rows(ws) {
  return XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null, blankrows: false });
}

const clean = (v) => (v === null || v === undefined ? '' : String(v).trim());
const yes = (v) => /^y(es)?$/i.test(clean(v));
const int = (v) => (v === null || v === undefined || v === '' ? null : Math.round(Number(v)));

/** Find the header row (within the first 5 rows) that contains all the given names. */
function findHeader(table, names) {
  for (let i = 0; i < Math.min(5, table.length); i++) {
    const h = (table[i] || []).map(clean);
    if (names.every((n) => h.includes(n))) return i;
  }
  return -1;
}

function records(table, headerIdx) {
  const h = table[headerIdx].map(clean);
  return table.slice(headerIdx + 1).map((r) => Object.fromEntries(h.map((k, i) => [k, r[i] ?? null])));
}

/** Mapping workbook: every bank question on the year sheets, minus the Excluded sheet. */
export function readMapping(wb) {
  const excluded = new Set();
  if (wb.Sheets.Excluded) {
    const t = rows(wb.Sheets.Excluded);
    const hi = findHeader(t, ['Question ID']);
    if (hi >= 0) for (const r of records(t, hi)) if (clean(r['Question ID'])) excluded.add(clean(r['Question ID']));
  }
  const questions = [];
  for (const name of wb.SheetNames) {
    const t = rows(wb.Sheets[name]);
    const hi = findHeader(t, ['Question ID', 'Primary KA', 'Paper file']);
    if (hi < 0) continue;                                   // not a year sheet
    for (const r of records(t, hi)) {
      const id = clean(r['Question ID']);
      if (!id || excluded.has(id)) continue;
      questions.push({
        id,
        sheet: name,
        section: int(r.Section),
        number: int(r.Question),
        type: clean(r.Type) === 'MCQ' ? 'MCQ' : 'Written',
        marks: int(r.Marks),
        marksUsed: int(r['Marks used']),
        ka: clean(r['Primary KA']),
        ka2: clean(r['Secondary KA']),
        skills: clean(r.Skills).split(/[;,]/).map((s) => s.trim().toUpperCase()).filter(Boolean),
        outOfCourse: yes(r['Part out of course']),
        omit: clean(r['Omit parts']),
        similarTo: clean(r['Similar to']),
        sharedStem: clean(r['Shared stem']),
        mcqAnswer: clean(r['MCQ answer']),
        guides: clean(r['Skills guides']).split(';').map((g) => g.trim()).filter(Boolean),
      });
    }
  }
  return { questions, excluded };
}

/** Prelim coding workbook: one row per Form question (sheet "Prelim", or the first sheet with the right header). */
export function readPrelim(wb) {
  const need = ['Question ID', 'Marks', 'Primary KA', 'Form question title'];
  const names = wb.Sheets.Prelim ? ['Prelim', ...wb.SheetNames] : wb.SheetNames;
  for (const name of names) {
    const t = rows(wb.Sheets[name]);
    const hi = findHeader(t, need);
    if (hi < 0) continue;
    const out = [];
    for (const r of records(t, hi)) {
      const id = clean(r['Question ID']);
      const title = clean(r['Form question title']);
      if (!id || !title) continue;
      const m = TITLE_RE.exec(title);
      out.push({
        id,
        section: int(r.Section),
        number: int(r.Question),
        type: clean(r.Type),
        marks: int(r.Marks),
        ka: clean(r['Primary KA']),
        skills: clean(r.Skills).split(/[;,]/).map((s) => s.trim().toUpperCase()).filter(Boolean),
        formTitle: title,
        formKey: m ? m[1] : null,
        source: clean(r['Past paper source']),
      });
    }
    return { sheet: name, rows: out };
  }
  throw new Error('No sheet with the columns ' + need.join(', ') + ' was found in the prelim coding workbook.');
}
