// Revision Booklet Tool: page controller, a step-by-step interface (brief section 11).
// Pupil data (Forms results) is held in memory only and cleared when the page reloads.
import './styles.css';
import { loadPack } from './core/pack.js';
import { readWorkbook, readPrelim } from './core/workbooks.js';
import { parseForms } from './core/forms.js';
import { notAssessable } from './core/diagnose.js';
import { prepareRun, planPupil, planManual, buildPdf, bookletType, bookletLabel, DEFAULT_SETTINGS, INCLUDE, included } from './core/booklet.js';
import { SKILL_TYPES } from './core/select.js';
import { newCode, parseCode, coverage } from './core/select.js';
import { renderSummary } from './core/summary.js';
import { parseDate, parseHolidays } from './core/plan.js';
import { SourceCache } from './core/render.js';
import { loadFonts } from './ui/fonts.js';
import * as store from './ui/store.js';
import ClassWorker from './worker.js?worker&inline';
import { runClass, papersNeeded, focusTag } from './core/classrun.js';

const app = document.getElementById('app');
const S = {
  packs: [], packKey: null, pack: null, run: null, sources: null,
  prelim: null, prelimFile: '', formsBytes: null, formsFile: '', forms: null,
  settings: { ...store.loadSettings({ ...DEFAULT_SETTINGS, lastPack: null, manualKAs: [], manualTitle: '' }), include: { ...INCLUDE } },
  mode: 'forms',                  // 'forms' | 'manual'
  manualCode: null, manualPlan: null,
  crest: null, plans: null, busy: '', error: '', note: '', cls: null,
  codes: new Map(),               // random code per pupil email, this session only
};

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const readFile = (f) => f.arrayBuffer().then((b) => new Uint8Array(b));
const kaName = (c) => S.pack?.meta.key_areas.find((k) => k.code === c)?.name || c;

function setBusy(msg) { S.busy = msg; S.error = ''; render(); }
function fail(e) { S.busy = ''; S.error = e.message || String(e); render(); }

// ---------------------------------------------------------------- actions
async function refreshPacks() { S.packs = await store.listPacks(); }

async function selectPack(key) {
  setBusy('Opening the pack…');
  try {
    const rec = await store.getPack(key);
    if (!rec) throw new Error('That pack is no longer saved in this browser. Load it again.');
    S.pack = await loadPack(rec.bytes);
    S.packKey = key;
    S.sources = new SourceCache(S.pack.paper);
    S.settings.lastPack = key; store.saveSettings(S.settings);
    afterData();
  } catch (e) { return fail(e); }
  S.busy = ''; render();
}

async function onPackFile(file) {
  setBusy('Reading the pack…');
  try {
    const bytes = await readFile(file);
    const pack = await loadPack(bytes);
    const key = `${pack.meta.subject}|${pack.meta.level}`;
    try { await store.savePack(key, pack.meta, bytes); } catch { S.note = 'This browser would not save the pack, so you will need to load it again next time.'; }
    await refreshPacks();
    S.pack = pack; S.packKey = key; S.sources = new SourceCache(pack.paper);
    S.settings.lastPack = key; store.saveSettings(S.settings);
    afterData();
  } catch (e) { return fail(new Error(`That file is not a bank pack (${e.message})`)); }
  S.busy = ''; render();
}

async function removePack() {
  if (!S.packKey || !confirm(`Remove ${S.pack.meta.display_name} from this browser? You can load it again from Teams.`)) return;
  await store.deletePack(S.packKey);
  S.pack = null; S.packKey = null; S.plans = null;
  await refreshPacks(); render();
}

async function onPrelimFile(file) {
  try {
    S.prelim = readPrelim(readWorkbook(await readFile(file)));
    S.prelimFile = file.name;
    if (!S.settings.prelimName) S.settings.prelimName = file.name.replace(/\.xlsx?$/i, '').replace(/_/g, ' ').replace(/ Coding$/i, '');
    if (S.formsBytes) S.forms = parseForms(S.formsBytes, S.prelim.rows);
    afterData();
  } catch (e) { return fail(e); }
  render();
}

async function onFormsFile(file) {
  try {
    S.formsBytes = await readFile(file);
    S.formsFile = file.name;
    S.forms = S.prelim ? parseForms(S.formsBytes, S.prelim.rows) : null;
    afterData();
  } catch (e) { return fail(new Error(`Could not read the Forms export: ${e.message}`)); }
  render();
}

function applyMapping(form) {
  const v = (n) => Number(form.elements[n].value);
  S.forms = parseForms(S.formsBytes, S.prelim.rows, { email: v('email'), name: v('name'), time: v('time') });
  afterData(); render();
}

/** Bytes of every guide PDF these plans need that is in the pack. */
async function appendixBytes(plans) {
  const out = {};
  for (const p of plans) for (const g of p.guides || []) {
    if (g.file && !(g.file in out)) out[g.file] = await S.pack.appendix(g.file);
  }
  for (const k of Object.keys(out)) if (!out[k]) delete out[k];
  return out;
}

/** Guides some pupils qualify for but the pack has no PDF for yet. */
function missingGuides(plans) {
  const m = new Set();
  for (const p of plans) for (const g of p.guides || []) if (!g.file) m.add(g.name);
  return [...m];
}

function cryptoRandom() {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0] / 4294967296;
}

function newDraw() { S.codes.clear(); S.manualCode = null; S.settings.randomCode = ''; store.saveSettings(S.settings); afterData(); render(); }

function afterData() {
  S.plans = null;
  S.manualPlan = null;
  if (S.mode === 'manual') {
    if (S.pack && S.settings.manualKAs.length) {
      let code = null;
      if (S.settings.selectionMode === 'random') code = parseCode(S.settings.randomCode) || (S.manualCode ||= newCode(cryptoRandom));
      S.manualPlan = planManual(S.pack, S.settings.manualKAs, S.settings, code, S.settings.manualTitle);
    }
    return;
  }
  if (S.cls && !S.cls.running) S.cls = null;       // a finished run's ZIP and summary no longer match
  if (S.pack && S.prelim) S.run = prepareRun(S.pack, S.prelim.rows);
  if (S.run && S.forms && !S.forms.needsMapping) {
    const typed = parseCode(S.settings.randomCode);
    const codeFor = (p) => {
      if (S.settings.selectionMode !== 'random') return null;
      if (typed) return typed;                       // a typed code regenerates that booklet
      if (!S.codes.has(p.email)) S.codes.set(p.email, newCode(cryptoRandom));
      return S.codes.get(p.email);
    };
    S.plans = S.forms.pupils.map((p) => planPupil(S.run, p, S.settings, codeFor(p)));
  }
}

function onSetting(name, value) {
  S.settings[name] = value;
  store.saveSettings(S.settings);
  afterData(); render();
}

async function onCrest(file) {
  try {
    const bytes = await readFile(file);
    const type = /png$/i.test(file.type) ? 'png' : /jpe?g$/i.test(file.type) ? 'jpg' : null;
    if (!type) throw new Error('The crest must be a PNG or JPG image.');
    S.crest = { bytes, type };
    try { await store.saveCrest(S.crest); } catch { /* not saved; still used this session */ }
  } catch (e) { return fail(e); }
  render();
}
async function removeCrest() { S.crest = null; try { await store.deleteCrest(); } catch { /* ignore */ } render(); }

function download(bytes, name, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

const safeName = (s) => s.replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, ' ').trim();

// ---- class run: all booklets in a worker, one ZIP ----
async function generateAll() {
  if (!S.plans?.length || S.cls?.running) return;
  const t0 = performance.now();
  S.cls = { running: true, done: 0, total: S.plans.length, name: '', result: null, cancel: null };
  S.error = ''; render();
  try {
    const fonts = await loadFonts();
    const papers = {};
    for (const f of papersNeeded(S.plans)) papers[f] = await S.pack.paper(f);
    const job = { display: S.pack.meta.display_name, plans: S.plans, settings: { ...S.settings }, fonts, papers,
      appendices: await appendixBytes(S.plans),
      crest: S.crest, date: Date.now(), summary: summaryData() };
    const progress = (done, total, name) => { if (S.cls) { S.cls.done = done; S.cls.name = name; renderProgress(); } };
    let res;
    let worker = null;
    try { worker = new ClassWorker(); } catch { worker = null; }       // fall back if workers are blocked
    if (worker) {
      res = await new Promise((resolve, reject) => {
        S.cls.cancel = () => worker.postMessage({ type: 'cancel' });
        worker.onmessage = (ev) => {
          const m = ev.data;
          if (m.type === 'progress') progress(m.done, m.total, m.name);
          else if (m.type === 'done') resolve(m);
          else if (m.type === 'error') reject(new Error(m.error));
        };
        worker.onerror = (e) => reject(new Error(e.message || 'The background builder stopped.'));
        worker.postMessage({ type: 'run', job });
      }).finally(() => worker.terminate());
    } else {
      let stop = false;
      S.cls.cancel = () => { stop = true; };
      res = await runClass(job, progress, () => stop);
    }
    const secs = Math.round((performance.now() - t0) / 1000);
    if (res.cancelled) { S.cls = null; S.note = 'Class run cancelled. No ZIP was made.'; return render(); }
    const zipName = safeName(`${S.pack.meta.display_name}${focusTag(S.settings)} - ${S.settings.selectionMode === 'random' ? 'Random' : `Set ${S.settings.set}`} - booklets.zip`);
    download(res.zip, zipName, 'application/zip');
    S.cls = { running: false, result: { made: res.made, failures: res.failures, secs, summary: res.summary, zip: res.zip, zipName } };
  } catch (e) {
    S.cls = null; return fail(e);
  }
  render();
}

/** Everything the teacher summary needs apart from the plans (which it gets with the run). */
function summaryData() {
  return {
    display: S.pack.meta.display_name, prelimName: S.settings.prelimName, date: Date.now(), settings: { ...S.settings },
    keyAreas: S.pack.meta.key_areas, notAssessable: notAssessable(S.prelim.rows, S.pack.meta.key_areas),
    prelim: S.prelim.rows, weights: S.run.weights,
    issues: { duplicates: S.forms.duplicates, unmatchedColumns: S.forms.unmatchedColumns, unmatchedRows: S.forms.unmatchedRows, warnings: S.forms.warnings },
    missingAppendices: missingGuides(S.plans),
    coverage: S.pack.meta.key_areas.map((k) => ({ code: k.code, name: k.name,
      ...coverage(S.pack.bank, k.code, S.pack.current, S.run.seen, S.settings.mcqPerKA, S.settings.writtenPerKA, S.settings.extraER !== false, S.settings.skillsPerKA) })),
  };
}

const summaryName = () => safeName(`${S.pack.meta.display_name}${focusTag(S.settings)} - teacher summary.pdf`);

async function downloadSummary() {
  const kept = S.cls?.result?.summary;
  if (kept) return download(kept, summaryName(), 'application/pdf');
  setBusy('Making the teacher summary…');
  try {
    const bytes = await renderSummary({ ...summaryData(), plans: S.plans, failures: [], crest: S.crest }, await loadFonts());
    download(bytes, summaryName(), 'application/pdf');
  } catch (e) { return fail(e); }
  S.busy = ''; render();
}

function renderProgress() {
  const el = document.getElementById('classprogress');
  if (!el || !S.cls) return render();
  el.querySelector('progress').value = S.cls.done;
  el.querySelector('.label').textContent = S.cls.name === 'Teacher summary' ? 'Making the teacher summary…'
    : S.cls.name ? `Making booklet ${S.cls.done + 1} of ${S.cls.total}: ${S.cls.name}` : 'Putting the ZIP together…';
}

async function generate(i) {
  const plan = S.plans[i];
  setBusy(`Making ${plan.pupil.name}'s booklet…`);
  try {
    const fonts = await loadFonts();
    const { bytes } = await buildPdf(S.pack.meta.display_name, plan, S.settings, fonts, S.sources,
      { crest: S.crest, appendixBytes: await appendixBytes([plan]) });
    download(bytes, safeName(`${plan.pupil.name}${focusTag(S.settings)} - ${S.pack.meta.display_name} - ${plan.code || `Set ${S.settings.set}`}.pdf`), 'application/pdf');
  } catch (e) { return fail(e); }
  S.busy = ''; render();
}

async function generateManual() {
  const plan = S.manualPlan;
  if (!plan) return;
  setBusy('Making the booklet…');
  try {
    const { bytes } = await buildPdf(S.pack.meta.display_name, plan, S.settings, await loadFonts(), S.sources,
      { crest: S.crest, appendixBytes: await appendixBytes([plan]) });
    const name = safeName(`${S.settings.manualTitle || 'Revision booklet'} - ${S.pack.meta.display_name} - ${plan.code || `Set ${S.settings.set}`}.pdf`);
    download(bytes, name, 'application/pdf');
    W.manualDone = { bytes, name };
  } catch (e) { return fail(e); }
  S.busy = ''; render();
}

// ---------------------------------------------------------------- steps (brief section 11)
// One decision, or a small group, per screen. Finished steps can be revisited from the list; no jumping ahead.
const FORMS_STEPS = ['pack', 'start', 'upload', 'check', 'focus', 'amount', 'selection', 'contents', 'title', 'plan', 'review', 'make'];
const MANUAL_STEPS = ['pack', 'start', 'kas', 'amount', 'selection', 'contents', 'title', 'plan', 'review', 'make'];
const STEP_NAMES = { pack: 'Subject and level', start: 'What to make', upload: 'Upload results', check: 'Check the data', focus: 'Booklet focus',
  kas: 'Key areas and skills', amount: 'How many questions', selection: 'Which questions', contents: "What's in the booklet", title: 'Title page',
  plan: 'Revision plan', review: 'Review', make: S.mode === 'manual' ? 'Make the booklet' : 'Make booklets' };
const PRESETS = [['short', 'Short', 3, 2, 1], ['standard', 'Standard', 5, 3, 2], ['long', 'Long', 8, 4, 3]];
const W = { step: 'pack', seen: new Set(['pack']), modeChosen: false, custom: false, open: new Set(), coverage: false, manualDone: null };

const stepList = () => (S.mode === 'manual' ? MANUAL_STEPS : FORMS_STEPS).filter((id) => id !== 'plan' || included(S.settings).plan);
const stepIndex = () => Math.max(0, stepList().indexOf(W.step));
function goTo(id) {
  const list = stepList();
  if (!list.includes(id)) id = list[Math.min(stepIndex(), list.length - 1)];
  W.step = id;
  W.seen.add(id);
  S.error = ''; S.note = '';
  render();
  window.scrollTo(0, 0);
}
function canContinue() {
  switch (W.step) {
    case 'pack': return !!S.pack;
    case 'start': return W.modeChosen;
    case 'upload': return !!(S.plans && S.plans.length);
    case 'check': return !!(S.plans && S.plans.length);
    case 'kas': return S.settings.manualKAs.length > 0 && !!S.manualPlan;
    default: return true;
  }
}
function next() {
  if (!canContinue()) return;
  const list = stepList();
  goTo(list[Math.min(stepIndex() + 1, list.length - 1)]);
}
function back() { const list = stepList(); goTo(list[Math.max(stepIndex() - 1, 0)]); }

// ---------------------------------------------------------------- small pieces
const fold = (key, summary, body) => `<details data-fold="${key}" ${W.open.has(key) ? 'open' : ''}><summary>${summary}</summary><div class="foldbody">${body}</div></details>`;
const choice = (act, val, title, text, sel, extra = '') =>
  `<button class="choice ${sel ? 'sel' : ''}" data-act="${act}" data-val="${esc(val)}" aria-pressed="${sel}"><b>${title}${extra}</b><span>${text}</span></button>`;
const LIMITS = { maxKAs: [1, 20], balancedDev: [0, 20], balancedStrong: [0, 20], mcqPerKA: [0, 30], writtenPerKA: [0, 20], skillsPerKA: [0, 20],
  set: [1, 20], planWeeks: [1, 52], sessionsPerWeek: [1, 14] };
const stepper = (name, value, label) => `<span class="stepper" role="group" aria-label="${esc(label)}">
  <button data-act="dec" data-name="${name}" aria-label="Fewer">−</button><output>${esc(value)}</output><button data-act="inc" data-name="${name}" aria-label="More">+</button></span>`;
const toggle = (key, title, text, on) => `<label class="switch"><input type="checkbox" data-set="include" value="${key}" ${on ? 'checked' : ''}><span><b>${title}</b><span>${text}</span></span></label>`;
const presetOf = (s) => (PRESETS.find(([, , m, w, k]) => s.mcqPerKA === m && s.writtenPerKA === w && (s.skillsPerKA ?? 2) === k) || [null])[0];
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const plansNow = () => (S.mode === 'manual' ? (S.manualPlan ? [S.manualPlan] : []) : S.plans || []);
const questionCount = (p) => p.booklet.sections.reduce((a, sec) => a + (sec.empty ? 0 : sec.mcq.length + sec.written.length + (sec.skills || []).length), 0);

/** Coverage for the key areas these booklets use: per key area, and the ones short for the chosen set. */
function coverageInfo() {
  const s = S.settings;
  const seen = S.mode === 'manual' ? new Set() : S.run?.seen || new Set();
  const types = S.mode === 'manual' ? s.skillTypes : null;
  const used = new Set(plansNow().flatMap((p) => p.booklet.sections.map((x) => x.ka)));
  const rows = S.pack.meta.key_areas.map((k) => ({ k, used: used.has(k.code),
    c: coverage(S.pack.bank, k.code, S.pack.current, seen, s.mcqPerKA, s.writtenPerKA, s.extraER !== false, s.skillsPerKA ?? 0, types) }));
  const usedRows = rows.filter((r) => r.used);
  return { rows, short: usedRows.filter((r) => r.c.sets < s.set), smallest: usedRows.sort((a, b) => a.c.sets - b.c.sets)[0] || null };
}

// ---------------------------------------------------------------- step views
const V = {
  pack() {
    const cards = S.packs.map((p) => choice('pack', p.key, esc(p.meta.display_name), `Pack ${esc(p.meta.version)}, saved in this browser`, p.key === S.packKey)).join('');
    return `<h2>Subject and level</h2><p class="lead">Which bank pack do you want to use?</p>
      ${S.packs.length ? `<div class="choices">${cards}</div>` : '<p>No bank pack is saved in this browser yet. Load the pack ZIP your department shares.</p>'}
      ${S.pack ? `<p class="ok small">${esc(S.pack.meta.display_name)}: ${S.pack.bank.length} past paper questions${(S.pack.meta.guides || []).length ? ` and ${S.pack.meta.guides.length} skills guides` : ''}.</p>` : ''}
      <div class="row mt"><label class="btn quiet">Load a pack…<input type="file" accept=".zip" data-act="packfile" hidden></label>
      ${S.pack ? '<button data-act="removepack" class="btn quiet">Remove from this browser</button>' : ''}</div>
      <p class="muted small">A pack only needs loading once: it is saved in this browser. Loading a newer pack for the same subject replaces the old one.</p>`;
  },
  start() {
    return `<h2>What would you like to make?</h2><p class="lead">Choose one. You can change any setting on the later steps.</p>
      <div class="choices">
        ${choice('mode', 'forms', 'Booklets for each pupil', 'From prelim results in Microsoft Forms. Each pupil gets a booklet on their own key areas, plus a teacher summary.', W.modeChosen && S.mode === 'forms')}
        ${choice('mode', 'manual', 'One booklet for chosen key areas', 'No pupil data. Pick the key areas yourself, for example for whole-class revision or key areas the prelim did not assess.', W.modeChosen && S.mode === 'manual')}
      </div>`;
  },
  upload() {
    const f = S.forms;
    const box = (act, n, title, help, accept, done, detail) => `<label class="drop ${done ? 'done' : ''}">
        <b>${done ? '✓ ' : `${n}. `}${esc(done ? done : title)}</b><span class="muted small">${done ? detail : help}</span>
        <span class="btn quiet">${done ? 'Change…' : 'Choose file…'}</span><input type="file" accept="${accept}" data-act="${act}" hidden></label>`;
    return `<h2>Upload the results</h2><p class="lead">Two files. They stay on this computer.</p>
      <div class="grid2">
        ${box('prelim', 1, 'Prelim coding workbook', 'The workbook that links each prelim question to a key area (.xlsx).', '.xlsx', S.prelim && S.prelimFile, S.prelim ? `${S.prelim.rows.length} prelim questions` : '')}
        ${box('forms', 2, 'Forms results', 'The export from Microsoft Forms (.xlsx), or a .csv.', '.xlsx,.csv', S.formsFile, f && !f.needsMapping ? (S.prelim ? `${plural(f.pupils.length, 'pupil')}` : 'Now choose the prelim coding workbook') : 'Choose the columns below')}
      </div>
      ${f && f.needsMapping ? mappingView(f) : ''}
      ${S.formsFile && !S.prelim ? '<p class="muted small">The results are read once the prelim coding workbook is chosen.</p>' : ''}
      <p class="muted small">Pupil results are not uploaded or saved anywhere. They are cleared when you close or reload the page.</p>`;
  },
  check() {
    const f = S.forms;
    const na = notAssessable(S.prelim.rows, S.pack.meta.key_areas);
    const blanks = f.pupils.reduce((a, p) => a + p.missing.length, 0);
    const bad = f.pupils.filter((p) => p.issues.length);
    const matched = S.prelim.rows.length - f.unmatchedRows.length;
    const problems = f.unmatchedRows.length || f.unmatchedColumns.length || bad.length || f.warnings.length;
    const li = (a) => `<ul>${a.map((x) => `<li>${x}</li>`).join('')}</ul>`;
    const details = [
      blanks && fold('blanks', `Blank answers (${blanks})`, `<p class="small">A blank is left out of that pupil's marks, not counted as zero.</p>${li(f.pupils.filter((p) => p.missing.length).map((p) => `${esc(p.name)}: ${p.missing.length} <span class="muted">(${esc(p.missing.join(', '))})</span>`))}`),
      f.duplicates.length && fold('dups', `Submitted more than once (${f.duplicates.length})`, `<p class="small">The latest submission is used.</p>${li(f.duplicates.map((d) => `${esc(d.name)} (${esc(d.email)}): ${d.count} submissions`))}`),
      bad.length && fold('bad', `Scores that could not be used (${bad.reduce((a, p) => a + p.issues.length, 0)})`, `<p class="small">These are treated as blank.</p>${li(bad.flatMap((p) => p.issues.map((x) => `${esc(p.name)}: ${esc(x.title)} = "${esc(x.value)}" (${esc(x.problem)})`)))}`),
      f.unmatchedColumns.length && fold('cols', `Columns that match no prelim question (${f.unmatchedColumns.length})`, li(f.unmatchedColumns.map(esc))),
      f.unmatchedRows.length && fold('rows', `Prelim questions with no column in the results (${f.unmatchedRows.length})`, li(f.unmatchedRows.map(esc))),
      f.warnings.length && fold('warn', `Warnings (${f.warnings.length})`, li(f.warnings.map(esc))),
    ].filter(Boolean).join('');
    return `<h2>Check the data</h2><p class="lead">This is what was found in your files.</p>
      <div class="stat"><div class="okc"><b>${f.pupils.length}</b>${f.pupils.length === 1 ? 'pupil' : 'pupils'}</div>
        <div class="${f.unmatchedRows.length ? 'warnc' : 'okc'}"><b>${matched}</b>of ${S.prelim.rows.length} questions matched</div>
        <div class="${blanks ? 'warnc' : 'okc'}"><b>${blanks}</b>blank answers</div>
        <div class="${f.duplicates.length ? 'warnc' : 'okc'}"><b>${f.duplicates.length}</b>${f.duplicates.length === 1 ? 'duplicate' : 'duplicates'}</div></div>
      ${f.pupils.length ? `<p class="callout ${problems ? 'warn' : 'ok'}">${problems ? 'The booklets can be made, but check the items below first.' : 'Everything needed to make the booklets is here.'}</p>`
        : '<p class="callout warn">No pupils were found in the results file. Go back and check the file.</p>'}
      ${na.length ? `<p class="callout info">This prelim has no questions on ${esc(na.map((c) => `${c} ${kaName(c)}`).join(', '))}, so it cannot find weaknesses there. Use "One booklet for chosen key areas" for these.</p>` : ''}
      ${details}`;
  },
  focus() {
    const s = S.settings, focus = s.focus || 'development';
    const more = [
      focus !== 'strengths' ? `<div class="field"><label>A key area needs work when the pupil lost at least</label><span><input type="number" min="1" max="100" value="${Math.round(s.threshold * 100)}" data-set="threshold"> % of its marks</span></div>` : '',
      focus !== 'development' ? `<div class="field"><label>A key area is a strength when the pupil lost no more than</label><span><input type="number" min="0" max="100" value="${Math.round((s.strengthThreshold ?? 0.25) * 100)}" data-set="strengthThreshold"> % of its marks</span>
        <span class="muted small">It also needs at least 3 marks in the prelim. ${focus === 'strengths' ? 'Pupils with no strengths get their 3 best key areas (Consolidation).' : 'Pupils with no strengths get their best remaining key areas (Consolidation); pupils with no areas for development get strengths only.'}</span></div>` : '',
      focus !== 'strengths' ? `<label class="switch"><input type="checkbox" data-set="prioritise" ${s.prioritise ? 'checked' : ''}><span><b>Put the most important key areas first</b><span>By marks lost and how often the key area comes up in exams. Off = course order.</span></span></label>` : '',
    ].join('');
    return `<h2>What should the booklets focus on?</h2><p class="lead">This decides which key areas each pupil gets.</p>
      <div class="choices">
        ${choice('focus', 'development', 'Areas for development', 'Each pupil gets the key areas they found hardest.', focus === 'development')}
        ${choice('focus', 'strengths', 'Strengths (consolidation)', 'Each pupil gets the key areas they did best in, to keep them sharp.', focus === 'strengths')}
        ${choice('focus', 'balanced', 'Balanced', 'Each pupil gets their hardest key areas first, then their strongest, in one booklet.', focus === 'balanced')}
      </div>
      ${focus === 'balanced' ? `<div class="grid2 mt">
        <div class="field"><span class="lab">Areas for development (hardest first)</span>${stepper('balancedDev', s.balancedDev ?? 3, 'Areas for development')}</div>
        <div class="field"><span class="lab">Strengths (best first)</span>${stepper('balancedStrong', s.balancedStrong ?? 2, 'Strengths')}</div></div>` : ''}
      ${fold('focusmore', 'More options', more)}`;
  },
  amount() {
    const s = S.settings, manual = S.mode === 'manual';
    const preset = W.custom ? null : presetOf(s);
    const all = s.maxKAs === 'all';
    const counts = plansNow().map(questionCount);
    const lo = Math.min(...counts), hi = Math.max(...counts), avg = Math.round(counts.reduce((a, b) => a + b, 0) / (counts.length || 1));
    const total = !counts.length ? '' : manual || lo === hi ? `This booklet will have <b>${lo}</b> questions.`.replace('This booklet', manual ? 'This booklet' : 'Each booklet')
      : `Booklets will have <b>${lo} to ${hi}</b> questions (about ${avg} on average), depending on each pupil's key areas.`;
    return `<h2>How many questions?</h2><p class="lead">Per key area. Each booklet prints what is available.</p>
      ${!manual && s.focus !== 'balanced' ? `<div class="field"><span class="lab">Key areas per booklet</span>
        <span class="row">${all ? '<b>All that qualify</b>' : stepper('maxKAs', s.maxKAs, 'Key areas per booklet')}
        <label class="check"><input type="checkbox" data-set="maxAll" ${all ? 'checked' : ''}> All that qualify</label></span></div>` : ''}
      <div class="choices four">
        ${PRESETS.map(([k, n, m, w, sk]) => choice('preset', k, n, `${m} multiple choice, ${w} written, ${sk} skills in context`, preset === k, k === 'standard' ? '<span class="rec">usual</span>' : '')).join('')}
        ${choice('preset', 'custom', 'Custom', 'Choose your own numbers', !preset)}
      </div>
      ${!preset ? `<div class="grid3 mt">
        <div class="field"><span class="lab">Multiple choice</span>${stepper('mcqPerKA', s.mcqPerKA, 'Multiple choice')}</div>
        <div class="field"><span class="lab">Written</span>${stepper('writtenPerKA', s.writtenPerKA, 'Written')}</div>
        <div class="field"><span class="lab">Skills in context</span>${stepper('skillsPerKA', s.skillsPerKA ?? 2, 'Skills in context')}<span class="muted small">Skills questions set in this key area's context</span></div></div>` : ''}
      <label class="switch mt"><input type="checkbox" data-set="extraER" ${s.extraER !== false ? 'checked' : ''}><span><b>Add one extended-response question per key area</b><span>On top of the written questions, when one is available.</span></span></label>
      ${total ? `<p class="callout info">${total}</p>` : ''}`;
  },
  selection() {
    const s = S.settings, manual = S.mode === 'manual';
    const cov = coverageInfo();
    let verdict;
    if (s.selectionMode === 'random') {
      verdict = cov.smallest ? `<p class="callout info">There are enough questions for about ${plural(Math.max(cov.smallest.c.sets, 0), 'different booklet')} before questions start to repeat (the smallest pool is ${esc(cov.smallest.k.code)} ${esc(cov.smallest.k.name)}).</p>` : '';
    } else {
      verdict = cov.short.length
        ? `<p class="callout warn">Set ${s.set}: ${plural(cov.short.length, 'key area')} will run short (${esc(cov.short.map((r) => r.k.code).join(', '))}). Those sections print what is left.</p>`
        : `<p class="callout ok">There are enough questions for set ${s.set} in every key area ${manual ? 'in this booklet' : 'these booklets use'}.</p>`;
    }
    return `<h2>Which questions?</h2><p class="lead">Questions are taken from the newest papers first.</p>
      <div class="choices">
        ${choice('selmode', 'sets', 'Sets', 'Set 1 is the first block of questions, set 2 the next, and so on. Use a new set number for each round of revision.', s.selectionMode !== 'random')}
        ${choice('selmode', 'random', 'Random', 'Questions drawn at random. Each booklet gets a code on its title page so it can be made again.', s.selectionMode === 'random')}
      </div>
      <div class="mt">${s.selectionMode === 'random'
        ? `<div class="field"><label for="rc">Random code (optional)</label><span class="row"><input id="rc" type="text" placeholder="e.g. R-7K4Q" value="${esc(s.randomCode)}" data-set="randomCode" size="10">
            <button class="btn quiet" data-act="newdraw">New random draw</button></span>
            <span class="muted small">Leave blank for new questions${manual ? '' : ' (a different code per pupil)'}. Type the code from a booklet's title page to make that booklet again. The tool keeps no history, so random booklets may repeat questions from earlier booklets.</span></div>`
        : `<div class="field"><span class="lab">Set number</span>${stepper('set', s.set, 'Set number')}</div>`}</div>
      ${verdict}
      <button class="link" data-act="coverage">See the questions available per key area</button>`;
  },
  contents() {
    const inc = included(S.settings), manual = S.mode === 'manual';
    return `<h2>What's in the booklet?</h2><p class="lead">The title page and the questions are always included. These all switch back on next time.</p>
      ${toggle('feedback', manual ? 'Instructions page' : 'Feedback page', manual ? 'How to use the booklet, and exam technique.' : "Each pupil's strengths, areas for development and action points.", inc.feedback)}
      ${toggle('checklist', 'Target checklist', 'A table per key area for pupils to record their scores and confidence.', inc.checklist)}
      ${toggle('plan', 'Revision plan', 'Weeks of revision, to a deadline or numbered. Set it up on a later step.', inc.plan)}
      ${toggle('contents', 'Contents page', 'Sections and page numbers, each a link.', inc.contents)}
      ${toggle('mi', 'Marking instructions', 'At the back, with links from each question and back again.', inc.mi)}
      ${toggle('appendices', 'Skills guides', 'At the very back. Questions link to the guides they use.', inc.appendices)}
      ${inc.appendices ? `<div class="indent">${guidesView(S.settings)}</div>` : ''}`;
  },
  title() {
    const s = S.settings, manual = S.mode === 'manual';
    const display = String(s.bookletTitle || '').trim() || S.pack.meta.display_name;
    const p = plansNow()[0];
    const type = p ? bookletType(p) : 'Revision booklet';
    const label = p ? bookletLabel(p, s) : `Set ${s.set}`;
    return `<h2>Title page</h2><p class="lead">What appears on the front of every booklet.</p>
      <div class="preview"><div>
        <div class="field"><label for="bt">Booklet title</label><input id="bt" type="text" value="${esc(s.bookletTitle || '')}" placeholder="${esc(S.pack.meta.display_name)}" data-set="bookletTitle" maxlength="80">
          <span class="muted small">Leave blank for "${esc(S.pack.meta.display_name)}".</span></div>
        ${manual ? `<div class="field"><label for="mt">Class or group (optional)</label><input id="mt" type="text" value="${esc(s.manualTitle)}" data-set="manualTitle" maxlength="80" placeholder="e.g. 4B1">
            <span class="muted small">Printed under the title, and used in the file name.</span></div>`
          : `<div class="field"><label for="pn">Prelim name</label><input id="pn" type="text" value="${esc(s.prelimName)}" data-set="prelimName" maxlength="80"></div>
        <div class="field"><span class="lab">Pupil's name</span>
          <label class="radio"><input type="radio" name="nd" data-set="nameDisplay" value="name" ${s.nameDisplay === 'name' ? 'checked' : ''}> Print each pupil's name</label>
          <label class="radio"><input type="radio" name="nd" data-set="nameDisplay" value="blank" ${s.nameDisplay === 'blank' ? 'checked' : ''}> A blank "Name:" line</label></div>`}
        <div class="field"><span class="lab">School crest</span>
          <span class="row"><label class="btn quiet">${S.crest ? 'Change…' : 'Upload crest…'}<input type="file" accept="image/png,image/jpeg" data-act="crest" hidden></label>
          ${S.crest ? '<button class="btn quiet" data-act="removecrest">Remove</button>' : ''}</span>
          <span class="muted small">PNG or JPG. Saved in this browser for next time.</span></div>
      </div>
      <div class="a4" aria-label="Title page preview">
        <div class="crest">${S.crest ? `<img src="${crestUrl()}" alt="School crest">` : ''}</div>
        <div class="t1">${esc(type)}</div><div class="t2">${esc(display)}</div>
        ${manual ? (s.manualTitle ? `<div class="t3">${esc(s.manualTitle)}</div>` : '') : (s.prelimName ? `<div class="t3">${esc(s.prelimName)}</div>` : '')}
        <div class="t3">${esc(label)}</div>
        <div class="nm">${!manual && s.nameDisplay === 'name' && p ? esc(p.pupil.name) : 'Name: ______________'}</div>
      </div></div>`;
  },
  plan() {
    const s = S.settings;
    return `<h2>Revision plan</h2><p class="lead">A week-by-week plan in each booklet.</p>
      <div class="field"><label for="dl">Completion deadline (optional)</label><input id="dl" type="date" value="${esc(s.examDate)}" data-set="examDate" class="narrow">
        <span class="muted small">Leave blank for a plan of numbered weeks.</span></div>
      ${s.examDate ? `<div class="field"><label for="hol">Holidays to skip, one per line (dd/mm/yyyy - dd/mm/yyyy)</label>
          <textarea id="hol" rows="3" data-set="holidays" placeholder="13/02/2027 - 21/02/2027">${esc(s.holidays)}</textarea></div>`
        : `<div class="field"><span class="lab">Weeks in the plan</span>${stepper('planWeeks', s.planWeeks ?? 6, 'Weeks in the plan')}</div>`}
      <div class="field"><span class="lab">Revision sessions per week</span>${stepper('sessionsPerWeek', s.sessionsPerWeek, 'Revision sessions per week')}</div>
      ${planNotes(plansNow())}`;
  },
  kas() {
    const chosen = new Set(S.settings.manualKAs);
    const units = S.pack.meta.units || [{ name: 'Key areas', key_areas: S.pack.meta.key_areas.map((k) => k.code) }];
    const types = S.settings.skillTypes || [];
    return `<h2>Key areas and skills</h2><p class="lead">Tick the key areas for the booklet. Each gets its own section, in course order.</p>
      <div class="units">${units.map((u) => {
        const all = u.key_areas.every((c) => chosen.has(c));
        return `<fieldset class="unit"><legend>${esc(u.name)}</legend><button class="link small unitbtn" data-act="unit" data-unit="${esc(u.name)}">${all ? 'Clear' : 'Select all'}</button>
          ${u.key_areas.map((c) => `<label class="check"><input type="checkbox" data-act="ka" value="${esc(c)}" ${chosen.has(c) ? 'checked' : ''}> <span><b>${esc(c)}</b> ${esc(kaName(c))}</span></label>`).join('')}</fieldset>`;
      }).join('')}</div>
      <p class="muted">${plural(chosen.size, 'key area')} chosen.</p>
      ${fold('skilltypes', `Select skills to include (optional)${types.length ? ` · ${types.length} ticked` : ''}`,
        `<p class="small muted">Keep only questions that test these skills, in every section of the booklet. Leave all unticked for no filter.</p>
        ${SKILL_TYPES.map(([c, n]) => `<label class="check"><input type="checkbox" data-set="skillType" value="${c}" ${types.includes(c) ? 'checked' : ''}> ${esc(n)}</label>`).join('')}`)}`;
  },
  review() {
    const s = S.settings, manual = S.mode === 'manual', inc = included(s);
    const change = (id) => `<button class="link" data-act="goto" data-step="${id}">Change</button>`;
    const FOCUS = { development: 'Areas for development', strengths: 'Strengths (consolidation)', balanced: `Balanced: ${s.balancedDev ?? 3} for development, then ${s.balancedStrong ?? 2} strengths` };
    const preset = presetOf(s);
    const items = manual
      ? [['Key areas', `${S.settings.manualKAs.join(', ')}${(s.skillTypes || []).length ? `; only ${SKILL_TYPES.filter(([c]) => s.skillTypes.includes(c)).map(([, n]) => n.toLowerCase()).join(', ')} questions` : ''}`, 'kas']]
      : [['Results', `${plural(S.forms.pupils.length, 'pupil')} from ${S.formsFile}`, 'upload'], ['Focus', FOCUS[s.focus || 'development'], 'focus']];
    items.push(['Questions', `${!manual && s.focus !== 'balanced' ? (s.maxKAs === 'all' ? 'all key areas that qualify; ' : `up to ${s.maxKAs} key areas; `) : ''}${preset ? PRESETS.find((x) => x[0] === preset)[1] + ': ' : ''}${s.mcqPerKA} multiple choice, ${s.writtenPerKA} written, ${s.skillsPerKA ?? 2} skills in context per key area${s.extraER !== false ? ', plus an extended response' : ''}`, 'amount']);
    items.push(['Selection', s.selectionMode === 'random' ? `Random${s.randomCode ? ` (code ${s.randomCode})` : ''}` : `Set ${s.set}`, 'selection']);
    items.push(['Includes', [['feedback', manual ? 'instructions page' : 'feedback page'], ['checklist', 'target checklist'], ['plan', 'revision plan'], ['contents', 'contents'], ['mi', 'marking instructions'], ['appendices', 'skills guides']].filter(([k]) => inc[k]).map(([, n]) => n).join(', ') || 'questions only', 'contents']);
    items.push(['Title page', [String(s.bookletTitle || '').trim() || S.pack.meta.display_name, manual ? s.manualTitle : s.prelimName].filter(Boolean).join(' · '), 'title']);
    if (inc.plan) items.push(['Revision plan', `${s.examDate ? `to ${s.examDate.split('-').reverse().join('/')}` : `${s.planWeeks ?? 6} numbered weeks`}, ${plural(s.sessionsPerWeek, 'session')} a week`, 'plan']);
    const cov = coverageInfo();
    return `<h2>Review</h2><p class="lead">Check everything, then make the ${manual ? 'booklet' : 'booklets'}.</p>
      <div class="sum">${items.map(([k, v, id]) => `<div class="item"><span class="k">${k}</span><span class="v">${esc(v)}</span>${change(id)}</div>`).join('')}</div>
      ${s.selectionMode !== 'random' && cov.short.length ? `<p class="callout warn">Set ${s.set}: ${plural(cov.short.length, 'key area')} will run short (${esc(cov.short.map((r) => r.k.code).join(', '))}).</p>` : ''}
      ${planNotes(plansNow())}
      ${manual ? manualSections() : fold('pupils', `See each pupil's booklet (${S.plans.length})`, pupilTable())}`;
  },
  make() {
    if (S.mode === 'manual') {
      if (S.busy) return `<h2>Making the booklet…</h2><p class="lead">This takes a few seconds.</p>`;
      if (!W.manualDone) return `<h2>Make the booklet</h2><p class="lead">Nothing has been made yet.</p>`;
      return `<h2>Done</h2><p class="callout ok">Your booklet is in your Downloads folder: ${esc(W.manualDone.name)}</p>
        <div class="row"><button class="btn quiet" data-act="again">Download it again</button></div>
        <h3>What next?</h3><div class="row"><button class="btn quiet" data-act="nextset">${S.settings.selectionMode === 'random' ? 'Make another random booklet' : `Make set ${S.settings.set + 1} of the same booklet`}</button>
        <button class="btn quiet" data-act="restart">Start again</button></div>`;
    }
    const c = S.cls;
    if (c?.running) {
      return `<h2>Making the booklets…</h2><p class="lead">About a minute for a class. You can keep using the computer.</p>
        <div id="classprogress" class="progress" role="status"><progress max="${c.total}" value="${c.done}"></progress><span class="label">Preparing…</span></div>
        <button class="btn quiet" data-act="cancelall">Cancel</button>`;
    }
    const r = c?.result;
    if (!r) return `<h2>Make booklets</h2><p class="lead">Nothing has been made yet.</p><button class="btn" data-act="genall">Make all ${S.plans.length} booklets</button>`;
    return `<h2>Done</h2><p class="callout ${r.failures.length ? 'warn' : 'ok'}">Made ${plural(r.made, 'booklet')} in ${r.secs} seconds. The ZIP, with the teacher summary inside, is in your Downloads folder.${
        r.failures.length ? ` ${r.failures.length} could not be made: ${esc(r.failures.map((f) => `${f.name} (${f.error})`).join('; '))}` : ''}</p>
      <p>The ZIP and the teacher summary contain pupil names: keep them in your school Microsoft 365 account.</p>
      <div class="row"><button class="btn quiet" data-act="again">Download the ZIP again</button><button class="btn quiet" data-act="summary">Download the teacher summary</button></div>
      <h3>What next?</h3><div class="row"><button class="btn quiet" data-act="nextset">${S.settings.selectionMode === 'random' ? 'Make new random booklets for the same pupils' : `Make set ${S.settings.set + 1} for the same pupils`}</button>
      <button class="btn quiet" data-act="restart">Start again</button></div>`;
  },
};

function mappingView(f) {
  const opt = (sel) => f.header.map((h, i) => `<option value="${i}" ${i === sel ? 'selected' : ''}>${esc(h || `Column ${i + 1}`)}</option>`).join('');
  return `<form class="mapping" data-act="mapping"><p class="callout warn">The tool could not find an email column in the results. Choose which columns hold each item.</p>
    <label class="field">Email (identifies each pupil) <select name="email">${opt(f.guess.email)}</select></label>
    <label class="field">Name <select name="name"><option value="-1">None</option>${opt(f.guess.name)}</select></label>
    <label class="field">Submission time <select name="time"><option value="-1">None</option>${opt(f.guess.time)}</select></label>
    <div><button class="btn" type="submit">Use these columns</button></div></form>`;
}

/** Skills guide choices (brief 10.7), folded under the Skills guides switch. */
function guidesView(s) {
  const gs = S.pack.meta.guides || [];
  if (!gs.length) return '<p class="muted small">This pack has no skills guides.</p>';
  const off = new Set(s.guidesOff || []);
  return fold('guides', `Choose skills guides (${gs.length - gs.filter((g) => off.has(g.name)).length} of ${gs.length} ticked)`, `
    <label class="radio"><input type="radio" name="guideMode" data-set="guideMode" value="relevant" ${s.guideMode !== 'all' ? 'checked' : ''}> Only guides a question in the booklet links to</label>
    <label class="radio"><input type="radio" name="guideMode" data-set="guideMode" value="all" ${s.guideMode === 'all' ? 'checked' : ''}> Every ticked guide, in every booklet</label>
    <div class="guides">${gs.map((g) => `<label class="check"><input type="checkbox" data-set="guideOn" value="${esc(g.name)}" ${off.has(g.name) ? '' : 'checked'}> ${esc(g.title)}</label>`).join('')}</div>
    <p class="muted small">Questions get a "Skills support" link to each ticked guide they use. Unticked guides are never added and get no links.</p>`);
}

function coverageTable() {
  const s = S.settings, nSk = s.skillsPerKA ?? 0;
  const { rows } = coverageInfo();
  const label = S.mode === 'manual' ? 'In booklet' : 'Used';
  return `<p class="muted small">Full sets = how many sets of ${s.mcqPerKA} multiple-choice and ${s.writtenPerKA} written questions each pool allows. Extended-response questions (ER) are extra. Skills in context have their own count${nSk ? `, and how many sets of ${nSk} that allows` : ''}.${S.mode === 'manual' && (s.skillTypes || []).length ? ' Counts include only the ticked skill types.' : ''}</p>
    <div class="tablewrap"><table><thead><tr><th>Key area</th><th>MCQs</th><th>Written</th><th>ER</th><th>Full sets</th><th>Skills in context</th><th>Skills sets</th><th>${label}</th></tr></thead><tbody>
    ${rows.map(({ k, c, used }) => `<tr${used ? '' : ' class="muted"'}><td><span class="ka">${esc(k.code)}</span> ${esc(k.name)}</td><td>${c.mcq}</td><td>${c.written}</td><td>${c.er}</td>
      <td>${s.selectionMode !== 'random' && used && c.sets < s.set ? `<span class="warn">${c.sets}</span>` : c.sets}</td><td>${c.skills}</td><td>${nSk ? c.skillSets : ''}</td><td>${used ? 'Yes' : ''}</td></tr>`).join('')}</tbody></table></div>`;
}

function planNotes(plans) {
  const out = [];
  const s = S.settings, inc = included(s);
  if (inc.plan) {
    if (s.examDate) for (const e of parseHolidays(s.holidays).errors) out.push(`<p class="callout warn">${esc(e)} That line is ignored.</p>`);
    for (const x of new Set(plans.flatMap((p) => p.studyPlan?.warnings || []))) out.push(`<p class="callout warn">Revision plan: ${esc(x)}</p>`);
  }
  if (inc.appendices) {
    const miss = missingGuides(plans);
    if (miss.length) out.push(`<p class="muted small">Some questions link to guides that are not in the pack (${esc(miss.join(', '))}). Booklets are made without them${S.mode === 'manual' ? '' : '; the teacher summary lists this'}.</p>`);
  }
  return out.join('');
}

function pupilTable() {
  const rows = S.plans.map((p, i) => {
    const secs = p.booklet.sections;
    const short = secs.filter((x) => x.shortMcq || x.shortWritten).map((x) => x.ka);
    const kas = secs.map((x) => `<span class="ka${x.focus === 'strength' ? ' strong' : ''}" title="${esc(kaName(x.ka))}${x.focus === 'strength' ? ' (strength)' : ''}">${esc(x.ka)}</span>`).join(' ');
    const guides = (p.guides || []).filter((g) => g.file).map((g) => g.name);
    const notes = [p.diagnosis.extension ? '<span class="tag">Extension</span>' : '', p.diagnosis.consolidation ? '<span class="tag">Consolidation</span>' : '',
      guides.length ? `<span class="muted" title="${esc(guides.join(', '))}">${plural(guides.length, 'guide')}</span>` : '',
      p.pupil.missing.length ? `<span class="muted">${p.pupil.missing.length} blank</span>` : '',
      short.length ? `<span class="warn">Short: ${esc(short.join(', '))}</span>` : ''].filter(Boolean).join(' ');
    return `<tr><td>${esc(p.pupil.name)}</td><td>${kas || '<span class="muted">none</span>'}</td><td class="muted">${questionCount(p)}</td><td>${notes}</td>
      <td><button class="btn quiet small" data-act="gen" data-i="${i}" ${S.busy || S.cls?.running ? 'disabled' : ''}>Download</button></td></tr>`;
  }).join('');
  const head = { strengths: 'Strength key areas', balanced: 'Key areas (strengths outlined)' }[S.settings.focus] || 'Key areas';
  return `<div class="tablewrap"><table><thead><tr><th>Pupil</th><th>${head}</th><th>Questions</th><th>Notes</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function manualSections() {
  const p = S.manualPlan;
  return `<div class="tablewrap mt"><table><thead><tr><th>Section</th><th>Key area</th><th>MCQs</th><th>Written</th><th>Skills in context</th><th></th></tr></thead><tbody>
    ${p.booklet.sections.map((sec, i) => `<tr><td>${i + 1}</td><td><span class="ka">${esc(sec.ka)}</span> ${esc(sec.name)}</td><td>${sec.mcq.length}</td><td>${sec.written.length}${sec.extraER ? ' (incl. 1 ER)' : ''}</td><td>${sec.skills.length}</td>
      <td>${sec.empty ? '<span class="warn">No questions left</span>' : sec.shortMcq || sec.shortWritten ? '<span class="warn">Pool short</span>' : ''}</td></tr>`).join('')}</tbody></table></div>`;
}

let crestCache = null;
function crestUrl() {
  if (crestCache?.crest !== S.crest) {
    if (crestCache) URL.revokeObjectURL(crestCache.url);
    crestCache = { crest: S.crest, url: URL.createObjectURL(new Blob([S.crest.bytes], { type: S.crest.type === 'png' ? 'image/png' : 'image/jpeg' })) };
  }
  return crestCache.url;
}

// ---------------------------------------------------------------- page
function render() {
  if (!stepList().includes(W.step)) W.step = stepList()[Math.min(stepIndex(), stepList().length - 1)];
  const list = stepList(), i = stepIndex();
  const nav = (id, k) => {
    const done = k < i && W.seen.has(id), reachable = W.seen.has(id) && k !== i && !(W.step === 'make' && (S.cls?.running || S.busy));
    return `<li class="${k === i ? 'now' : done ? 'done' : W.seen.has(id) ? 'seen' : ''}">${reachable
      ? `<button data-act="goto" data-step="${id}"><span class="dot">${done ? '✓' : k + 1}</span>${STEP_NAMES[id]}</button>`
      : `<span class="stepitem"><span class="dot">${done ? '✓' : k + 1}</span><span>${STEP_NAMES[id]}</span></span>`}</li>`;
  };
  STEP_NAMES.make = S.mode === 'manual' ? 'Make the booklet' : 'Make booklets';
  const last = W.step === 'make';
  const primary = W.step === 'review'
    ? `<button class="btn big" data-act="${S.mode === 'manual' ? 'genmanual' : 'genall'}" ${S.busy || S.cls?.running ? 'disabled' : ''}>${S.mode === 'manual' ? 'Make the booklet' : `Make all ${S.plans.length} booklets`}</button>`
    : last ? '' : `<button class="btn" data-act="next" ${canContinue() ? '' : 'disabled'}>Continue</button>`;
  app.innerHTML = `
    <header class="topbar"><h1>Revision Booklet Tool</h1><span class="muted small">${S.pack && W.step !== 'pack' ? esc(S.pack.meta.display_name) + ' · ' : ''}Everything happens on this computer.</span></header>
    <div class="wizard">
      <nav class="steps" aria-label="Steps"><ol>${list.map(nav).join('')}</ol></nav>
      <main>
        <div class="bar" aria-hidden="true"><div class="label">Step ${i + 1} of ${list.length}: ${STEP_NAMES[W.step]}</div><div class="track"><div class="fill" data-pct="${(100 * (i + 1)) / list.length}"></div></div></div>
        ${S.error ? `<p class="error" role="alert">${esc(S.error)}</p>` : ''}
        ${S.note ? `<p class="callout warn">${esc(S.note)}</p>` : ''}
        ${S.busy ? `<p class="busy" role="status">${esc(S.busy)}</p>` : ''}
        <section class="page">${V[W.step]()}</section>
      </main>
    </div>
    <footer class="navbar"><div class="inner">${i > 0 && !last ? '<button class="btn quiet" data-act="back">Back</button>' : ''}<span class="grow"></span>${primary}</div></footer>
    ${W.coverage ? `<div class="modal" data-act="closecov"><div class="box" role="dialog" aria-label="Questions available per key area"><h2>Questions available per key area</h2>${coverageTable()}<p><button class="btn quiet" data-act="closecov">Close</button></p></div></div>` : ''}`;
  // widths set through the DOM: the page's security policy blocks inline style attributes
  for (const el of app.querySelectorAll('[data-pct]')) el.style.width = `${el.dataset.pct}%`;
}

// ---------------------------------------------------------------- events
app.addEventListener('toggle', (ev) => {
  const k = ev.target.dataset?.fold;
  if (k) { if (ev.target.open) W.open.add(k); else W.open.delete(k); }
}, true);
app.addEventListener('change', (ev) => {
  const t = ev.target;
  const act = t.dataset.act;
  if (act === 'packfile' && t.files[0]) return onPackFile(t.files[0]);
  if (act === 'prelim' && t.files[0]) return onPrelimFile(t.files[0]);
  if (act === 'forms' && t.files[0]) return onFormsFile(t.files[0]);
  if (act === 'crest' && t.files[0]) return onCrest(t.files[0]);
  if (act === 'ka') {
    const set = new Set(S.settings.manualKAs);
    if (t.checked) set.add(t.value); else set.delete(t.value);
    return onSetting('manualKAs', S.pack.meta.key_areas.map((k) => k.code).filter((c) => set.has(c)));
  }
  const set = t.dataset.set;
  if (!set) return;
  const num = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
  if (set === 'prioritise') onSetting('prioritise', t.checked);
  else if (set === 'maxAll') onSetting('maxKAs', t.checked ? 'all' : 5);
  else if (set === 'strengthThreshold') onSetting('strengthThreshold', num(t.value, 0, 100, 25) / 100);
  else if (set === 'threshold') onSetting('threshold', num(t.value, 1, 100, 35) / 100);
  else if (set === 'skillType') {
    const tags = new Set(Array.isArray(S.settings.skillTypes) ? S.settings.skillTypes : []);
    if (t.checked) tags.add(t.value); else tags.delete(t.value);
    onSetting('skillTypes', SKILL_TYPES.map(([c]) => c).filter((c) => tags.has(c)));
  }
  else if (set === 'extraER') onSetting('extraER', t.checked);
  else if (set === 'randomCode') {
    const v = t.value.trim();
    const c = parseCode(v);
    if (v && !c) { S.error = `"${v}" is not a valid code. Codes look like R-7K4Q.`; return render(); }
    S.error = '';
    onSetting('randomCode', c || '');
  }
  else if (set === 'nameDisplay') onSetting('nameDisplay', t.value === 'blank' ? 'blank' : 'name');
  else if (set === 'prelimName') onSetting('prelimName', t.value.slice(0, 80));
  else if (set === 'manualTitle') onSetting('manualTitle', t.value.slice(0, 80));
  else if (set === 'bookletTitle') onSetting('bookletTitle', t.value.slice(0, 80));
  else if (set === 'examDate') onSetting('examDate', parseDate(t.value) ? t.value : '');
  else if (set === 'holidays') onSetting('holidays', t.value.slice(0, 2000));
  else if (set === 'include') onSetting('include', { ...included(S.settings), [t.value]: t.checked });
  else if (set === 'guideMode') onSetting('guideMode', t.value === 'all' ? 'all' : 'relevant');
  else if (set === 'guideOn') {
    const off = new Set(S.settings.guidesOff || []);
    if (t.checked) off.delete(t.value); else off.add(t.value);
    onSetting('guidesOff', [...off]);
  }
});
app.addEventListener('click', (ev) => {
  const t = ev.target.closest('[data-act]');
  if (!t || t.tagName === 'INPUT' || t.tagName === 'FORM') return;
  const a = t.dataset.act, v = t.dataset.val;
  if (a === 'next') next();
  else if (a === 'back') back();
  else if (a === 'goto') goTo(t.dataset.step);
  else if (a === 'pack') { if (v !== S.packKey) selectPack(v); }
  else if (a === 'mode') { S.mode = v === 'manual' ? 'manual' : 'forms'; W.modeChosen = true; W.seen = new Set(['pack', 'start']); S.error = ''; afterData(); render(); }
  else if (a === 'focus') onSetting('focus', ['strengths', 'balanced'].includes(v) ? v : 'development');
  else if (a === 'selmode') onSetting('selectionMode', v === 'random' ? 'random' : 'sets');
  else if (a === 'preset') {
    const p = PRESETS.find((x) => x[0] === v);
    W.custom = !p;
    if (p) { S.settings.mcqPerKA = p[2]; S.settings.writtenPerKA = p[3]; S.settings.skillsPerKA = p[4]; store.saveSettings(S.settings); afterData(); }
    render();
  }
  else if (a === 'inc' || a === 'dec') {
    const n = t.dataset.name, [lo, hi] = LIMITS[n];
    const cur = Number(S.settings[n] ?? DEFAULT_SETTINGS[n]) || lo;
    onSetting(n, Math.min(hi, Math.max(lo, cur + (a === 'inc' ? 1 : -1))));
  }
  else if (a === 'coverage') { W.coverage = true; render(); }
  else if (a === 'closecov') { if (ev.target === t || t.tagName === 'BUTTON') { W.coverage = false; render(); } }
  else if (a === 'gen') generate(Number(t.dataset.i));
  else if (a === 'genall') { goTo('make'); generateAll(); }
  else if (a === 'genmanual') { goTo('make'); generateManual(); }
  else if (a === 'cancelall') S.cls?.cancel?.();
  else if (a === 'newdraw') newDraw();
  else if (a === 'summary') downloadSummary();
  else if (a === 'again') {
    if (S.mode === 'manual' && W.manualDone) download(W.manualDone.bytes, W.manualDone.name, 'application/pdf');
    else if (S.cls?.result?.zip) download(S.cls.result.zip, S.cls.result.zipName, 'application/zip');
  }
  else if (a === 'nextset') {
    W.manualDone = null; S.cls = null;
    if (S.settings.selectionMode === 'random') newDraw(); else onSetting('set', Math.min(20, S.settings.set + 1));
    goTo('review');
  }
  else if (a === 'restart') {
    W.manualDone = null; S.cls = null; W.modeChosen = false;
    S.prelim = null; S.prelimFile = ''; S.formsBytes = null; S.formsFile = ''; S.forms = null; S.run = null;
    afterData(); W.seen = new Set(['pack', 'start']); goTo('start');
  }
  else if (a === 'unit') {
    ev.preventDefault();
    const u = (S.pack.meta.units || []).find((x) => x.name === t.dataset.unit);
    if (!u) return;
    const set = new Set(S.settings.manualKAs);
    const all = u.key_areas.every((c) => set.has(c));
    for (const c of u.key_areas) { if (all) set.delete(c); else set.add(c); }
    onSetting('manualKAs', S.pack.meta.key_areas.map((k) => k.code).filter((c) => set.has(c)));
  }
  else if (a === 'removepack') removePack();
  else if (a === 'removecrest') removeCrest();
});
app.addEventListener('submit', (ev) => {
  if (ev.target.dataset.act === 'mapping') { ev.preventDefault(); applyMapping(ev.target); }
});
document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && W.coverage) { W.coverage = false; render(); } });

(async () => {
  render();
  await refreshPacks();
  try { S.crest = (await store.getCrest()) || null; } catch { S.crest = null; }
  const last = S.packs.find((p) => p.key === S.settings.lastPack) || (S.packs.length === 1 ? S.packs[0] : null);
  if (last) await selectPack(last.key); else render();
})();
