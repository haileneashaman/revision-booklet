// Class run (brief stage 3): build every pupil's booklet and put them in one ZIP.
// Used inside the Web Worker, and on the main thread if a browser refuses workers.
import JSZip from 'jszip';
import { buildPdf } from './booklet.js';
import { SourceCache } from './render.js';
import { renderSummary } from './summary.js';
import { sectionQuestions } from './layout.js';

const safe = (s) => String(s).replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, ' ').trim() || 'Pupil';

/** " - Strengths" or " - Balanced" for those booklet focuses; nothing for areas for development (brief 11). */
export const focusTag = (settings) => ({ strengths: ' - Strengths', balanced: ' - Balanced' }[settings?.focus] || '');

/**
 * Unique, readable file names: "Name - Set 1.pdf", "Name - Strengths - Set 1.pdf" or "Name - R-7K4Q.pdf",
 * with the email added when two pupils share a name. settings: {set, focus} (a set number alone also works).
 */
export function bookletNames(plans, settings) {
  const set = typeof settings === 'object' ? settings.set : settings;
  const tag = typeof settings === 'object' ? focusTag(settings) : '';
  const count = new Map();
  for (const p of plans) count.set(p.pupil.name, (count.get(p.pupil.name) || 0) + 1);
  return plans.map((p) => {
    const base = count.get(p.pupil.name) > 1 ? `${p.pupil.name} (${p.pupil.email.split('@')[0]})` : p.pupil.name;
    return `${safe(base)}${tag} - ${p.code || `Set ${set}`}.pdf`;
  });
}

/** Paper files needed by a set of plans. */
export function papersNeeded(plans) {
  const files = new Set();
  for (const p of plans) for (const s of p.booklet.sections) for (const q of sectionQuestions(s))
    for (const r of [...(q.crop.stem || []), ...q.crop.question, ...(q.crop.mi || [])]) if (r.file) files.add(r.file);
  return [...files];
}

/**
 * job: {display, plans, settings, fonts, papers: {file: Uint8Array}, appendices: {file: Uint8Array}, crest, date, summary?}
 *   summary: the teacher-summary data except plans and failures; when present the summary PDF is added to the ZIP
 * onProgress(done, total, name); isCancelled() -> bool
 * Returns {zip: Uint8Array|null, summary: Uint8Array|null, made, failures: [{name, error}], cancelled}
 */
export async function runClass(job, onProgress = () => {}, isCancelled = () => false) {
  const sources = new SourceCache(async (f) => {
    const b = job.papers[f];
    if (!b) throw new Error(`Paper ${f} was not sent to the builder.`);
    return b;
  });
  const names = bookletNames(job.plans, job.settings);
  const zip = new JSZip();
  const failures = [];
  let made = 0;
  for (let i = 0; i < job.plans.length; i++) {
    if (isCancelled()) return { zip: null, summary: null, made, failures, cancelled: true };
    onProgress(i, job.plans.length, job.plans[i].pupil.name);
    try {
      const { bytes } = await buildPdf(job.display, job.plans[i], job.settings, job.fonts, sources,
        { crest: job.crest, date: job.date, appendixBytes: job.appendices || {} });
      zip.file(names[i], bytes, { binary: true, compression: 'STORE' });
      made++;
    } catch (e) {
      failures.push({ name: job.plans[i].pupil.name, error: e.message || String(e) });
    }
    await new Promise((r) => setTimeout(r, 0));              // let progress messages and cancel through
  }
  onProgress(job.plans.length, job.plans.length, '');
  if (failures.length) {
    zip.file('Booklets not made.txt', failures.map((f) => `${f.name}: ${f.error}`).join('\r\n'));
  }
  let summary = null;
  if (job.summary) {
    onProgress(job.plans.length, job.plans.length, 'Teacher summary');
    summary = await renderSummary({ ...job.summary, plans: job.plans, failures, crest: job.crest }, job.fonts);
    zip.file('Teacher summary.pdf', summary, { binary: true, compression: 'STORE' });
  }
  const out = await zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
  return { zip: out, summary, made, failures, cancelled: false };
}
