// Revision Booklet Tool: page controller.
// Pupil data (Forms results) is held in memory only and cleared when the page reloads.
import './styles.css';
import { loadPack } from './core/pack.js';
import { readWorkbook, readPrelim } from './core/workbooks.js';
import { parseForms } from './core/forms.js';
import { notAssessable } from './core/diagnose.js';
import { prepareRun, planPupil, planManual, buildPdf, DEFAULT_SETTINGS, INCLUDE, included } from './core/booklet.js';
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
    download(res.zip, safeName(`${S.pack.meta.display_name}${focusTag(S.settings)} - ${S.settings.selectionMode === 'random' ? 'Random' : `Set ${S.settings.set}`} - booklets.zip`), 'application/zip');
    S.cls = { running: false, result: { made: res.made, failures: res.failures, secs, summary: res.summary } };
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

function classView() {
  const c = S.cls;
  if (c?.running) {
    return `<div id="classprogress" class="progress" role="status"><progress max="${c.total}" value="${c.done}"></progress>
      <span class="label">Preparing…</span> <button class="quiet" data-act="cancelall">Cancel</button></div>`;
  }
  const r = c?.result;
  const res = r ? `<p class="${r.failures.length ? 'warn' : 'ok'}">Made ${r.made} booklet${r.made === 1 ? '' : 's'} in ${r.secs} s. The ZIP, with the teacher summary inside, is in your Downloads folder.${
    r.failures.length ? ` ${r.failures.length} could not be made: ${esc(r.failures.map((f) => `${f.name} (${f.error})`).join('; '))}` : ''}</p>` : '';
  return `<div class="row"><button data-act="genall" ${S.busy ? 'disabled' : ''}>Download all ${S.plans.length} booklets (ZIP)</button>
    <button class="quiet" data-act="summary" ${S.busy ? 'disabled' : ''}>Download teacher summary</button>
    <span class="muted small">The ZIP and its booklets contain pupil names: keep them in your school Microsoft 365 account.</span></div>${res}`;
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

// ---------------------------------------------------------------- views
function stepPack() {
  const opts = S.packs.map((p) => `<option value="${esc(p.key)}" ${p.key === S.packKey ? 'selected' : ''}>${esc(p.meta.display_name)} (version ${esc(p.meta.version)})</option>`).join('');
  const info = S.pack ? `<p class="ok">${esc(S.pack.meta.display_name)}: ${S.pack.bank.length} past paper questions, version ${esc(S.pack.meta.version)}.</p>` : '';
  return `<section class="card"><h2><span class="num">1</span> Subject and level</h2>
    ${S.packs.length ? `<label class="field">Saved in this browser <select data-act="pack">${S.packKey ? '' : '<option value="">Choose…</option>'}${opts}</select></label>` : '<p>No bank pack is saved in this browser yet. Load the pack ZIP from Teams.</p>'}
    ${info}
    <div class="row">
      <label class="button">${S.pack ? 'Replace pack…' : 'Load pack…'}<input type="file" accept=".zip" data-act="packfile" hidden></label>
      ${S.pack ? '<button data-act="removepack" class="quiet">Remove from this browser</button>' : ''}
    </div></section>`;
}

function stepMode() {
  const m = S.mode;
  return `<section class="card"><h2><span class="num">2</span> Mode</h2>
    <div class="row"><label class="radio"><input type="radio" name="appmode" data-act="mode" value="forms" ${m === 'forms' ? 'checked' : ''}> From Forms results (a booklet per pupil)</label>
    <label class="radio"><input type="radio" name="appmode" data-act="mode" value="manual" ${m === 'manual' ? 'checked' : ''}> Manual (one booklet, no pupil data)</label></div>
    ${m === 'manual' ? '<p class="muted small">Choose key areas yourself, for whole-class revision or for key areas the prelim did not assess.</p>' : ''}</section>`;
}

function stepManual() {
  if (!S.pack) return '';
  const chosen = new Set(S.settings.manualKAs);
  const units = S.pack.meta.units || [{ name: 'Key areas', key_areas: S.pack.meta.key_areas.map((k) => k.code) }];
  const kaName = (c) => S.pack.meta.key_areas.find((k) => k.code === c)?.name || c;
  const groups = units.map((u) => {
    const all = u.key_areas.every((c) => chosen.has(c));
    return `<fieldset class="unit"><legend>${esc(u.name)} <button class="quiet small" data-act="unit" data-unit="${esc(u.name)}">${all ? 'Clear' : 'Select all'}</button></legend>
      ${u.key_areas.map((c) => `<label class="check"><input type="checkbox" data-act="ka" value="${esc(c)}" ${chosen.has(c) ? 'checked' : ''}> ${esc(c)} ${esc(kaName(c))}</label>`).join('')}</fieldset>`;
  }).join('');
  return `<section class="card"><h2><span class="num">3</span> Key areas and title</h2>
    <label class="field">Title on the booklet (for example a class name) <input type="text" value="${esc(S.settings.manualTitle)}" data-set="manualTitle" maxlength="80"></label>
    <p><strong>Key areas</strong> <span class="muted small">(${chosen.size} chosen; sections follow course order)</span></p>
    <div class="units">${groups}</div></section>`;
}

function issuesView(f) {
  const bad = f.pupils.filter((p) => p.issues.length);
  const miss = f.pupils.filter((p) => p.missing.length);
  const li = (a) => a.map((x) => `<li>${x}</li>`).join('');
  const parts = [];
  if (f.duplicates.length) parts.push(`<h4>Submitted more than once (the latest is used)</h4><ul>${li(f.duplicates.map((d) => `${esc(d.name)} (${esc(d.email)}): ${d.count} submissions`))}</ul>`);
  if (bad.length) parts.push(`<h4>Scores that could not be used (treated as missing)</h4><ul>${li(bad.flatMap((p) => p.issues.map((x) => `${esc(p.name)}: ${esc(x.title)} = "${esc(x.value)}" (${esc(x.problem)})`)))}</ul>`);
  if (miss.length) parts.push(`<h4>Missing answers (left out of that pupil's key area totals)</h4><ul>${li(miss.map((p) => `${esc(p.name)}: ${p.missing.length} missing <span class="muted">(${esc(p.missing.join(', '))})</span>`))}</ul>`);
  if (f.unmatchedColumns.length) parts.push(`<h4>Columns that match no prelim question</h4><ul>${li(f.unmatchedColumns.map(esc))}</ul>`);
  if (f.unmatchedRows.length) parts.push(`<h4>Prelim questions with no column in the export</h4><ul>${li(f.unmatchedRows.map(esc))}</ul>`);
  if (f.warnings.length) parts.push(`<h4>Warnings</h4><ul>${li(f.warnings.map(esc))}</ul>`);
  return parts.length ? `<details class="issues" open><summary>${parts.length} kind${parts.length === 1 ? '' : 's'} of data issue to check</summary>${parts.join('')}</details>` : '<p class="ok">No data issues found.</p>';
}

function mappingView(f) {
  const opt = (sel) => f.header.map((h, i) => `<option value="${i}" ${i === sel ? 'selected' : ''}>${esc(h || `Column ${i + 1}`)}</option>`).join('');
  return `<form class="mapping" data-act="mapping"><p>The tool could not find an email column. Choose which columns hold each item.</p>
    <label class="field">Email (identifies each pupil) <select name="email">${opt(f.guess.email)}</select></label>
    <label class="field">Name <select name="name"><option value="-1">None</option>${opt(f.guess.name)}</select></label>
    <label class="field">Submission time <select name="time"><option value="-1">None</option>${opt(f.guess.time)}</select></label>
    <button type="submit">Use these columns</button></form>`;
}

function stepData() {
  if (!S.pack) return '';
  const na = S.prelim ? notAssessable(S.prelim.rows, S.pack.meta.key_areas) : [];
  const f = S.forms;
  return `<section class="card"><h2><span class="num">3</span> Prelim coding and Forms results</h2>
    <div class="grid2">
      <div><p><strong>Prelim coding workbook</strong></p>
        <label class="button">${S.prelim ? 'Change…' : 'Choose…'}<input type="file" accept=".xlsx" data-act="prelim" hidden></label>
        ${S.prelim ? `<p class="ok">${esc(S.prelimFile)}: ${S.prelim.rows.length} Form questions.</p>` : ''}</div>
      <div><p><strong>Forms export</strong> (.xlsx or .csv)</p>
        <label class="button ${S.prelim ? '' : 'disabled'}">${S.formsFile ? 'Change…' : 'Choose…'}<input type="file" accept=".xlsx,.csv" data-act="forms" ${S.prelim ? '' : 'disabled'} hidden></label>
        ${f && !f.needsMapping ? `<p class="ok">${esc(S.formsFile)}: ${f.pupils.length} pupils.</p>` : ''}</div>
    </div>
    ${na.length ? `<p class="warn">This prelim cannot diagnose: ${esc(na.map((c) => `${c} ${kaName(c)}`).join(', '))}. Use Manual mode to make booklets for these.</p>` : ''}
    ${f ? (f.needsMapping ? mappingView(f) : issuesView(f)) : ''}
    <p class="muted small">Pupil results stay on this computer. Nothing is uploaded or saved, and they are cleared when you close or reload the page.</p>
  </section>`;
}

function stepSettings() {
  const manual = S.mode === 'manual';
  if (manual ? !S.pack : !S.plans) return '';
  const s = S.settings;
  const inc = included(s);
  const all = s.maxKAs === 'all';
  const focus = s.focus || 'development';
  const FOCUS = [
    ['development', 'Areas for development', 'Each pupil gets the key areas they found hardest. This is how booklets have always worked.'],
    ['strengths', 'Strengths (consolidation)', 'Each pupil gets the key areas they did best in, so they keep practising them.'],
    ['balanced', 'Balanced', 'Each pupil gets their hardest key areas first, then their strongest, in one booklet.'],
  ];
  const pupilOnly = manual ? '' : `
      <div class="field wide">Booklet focus
        ${FOCUS.map(([v, n, d]) => `<label class="radio"><input type="radio" name="focus" data-set="focus" value="${v}" ${focus === v ? 'checked' : ''}> <b>${n}</b> <span class="muted small">${d}</span></label>`).join('')}</div>
      ${focus !== 'strengths' ? `<label class="check"><input type="checkbox" data-set="prioritise" ${s.prioritise ? 'checked' : ''}> Prioritise key areas (marks lost × exam weight)</label>` : ''}
      ${focus === 'balanced' ? `
      <label class="field">Development key areas (hardest first) <input type="number" min="0" max="20" value="${esc(s.balancedDev ?? 3)}" data-set="balancedDev"></label>
      <label class="field">Strength key areas (best first) <input type="number" min="0" max="20" value="${esc(s.balancedStrong ?? 2)}" data-set="balancedStrong"></label>` : `
      <label class="field">Most key areas per booklet
        <span class="row"><input type="number" min="1" max="20" value="${all ? 5 : esc(s.maxKAs)}" data-set="maxKAs" ${all ? 'disabled' : ''}>
        <label class="check"><input type="checkbox" data-set="maxAll" ${all ? 'checked' : ''}> All</label></span></label>`}
      ${focus !== 'strengths' ? `<label class="field">Target when at least this % is lost <input type="number" min="1" max="100" value="${Math.round(s.threshold * 100)}" data-set="threshold"></label>` : ''}
      ${focus !== 'development' ? `<label class="field">Strength when no more than this % is lost <input type="number" min="0" max="100" value="${Math.round((s.strengthThreshold ?? 0.25) * 100)}" data-set="strengthThreshold">
        <span class="muted small">Key areas also need at least 3 marks in the prelim. ${focus === 'strengths' ? 'Pupils with no strengths get their 3 best key areas (Consolidation).' : 'Pupils with no strengths get their best remaining key areas (Consolidation); pupils with no targets get strengths only.'}</span></label>` : ''}`;
  return `<section class="card"><h2><span class="num">4</span> Settings</h2>
    <div class="grid3">${pupilOnly}
      <label class="field">Multiple-choice questions per key area <input type="number" min="0" max="30" value="${esc(s.mcqPerKA)}" data-set="mcqPerKA"></label>
      <label class="field">Written questions per key area <input type="number" min="0" max="20" value="${esc(s.writtenPerKA)}" data-set="writtenPerKA"></label>
      <label class="field">Skills in context questions per key area <input type="number" min="0" max="20" value="${esc(s.skillsPerKA ?? 2)}" data-set="skillsPerKA">
        <span class="muted small">Skills questions set in the context of that key area, any skill type.</span></label>
      ${manual ? `<div class="field">Skill types (optional)
        ${SKILL_TYPES.map(([c, n]) => `<label class="check"><input type="checkbox" data-set="skillType" value="${c}" ${(s.skillTypes || []).includes(c) ? 'checked' : ''}> ${esc(n)}</label>`).join('')}
        <span class="muted small">Tick to keep only questions that test these skills, in every section. Leave all unticked for no filter.</span></div>` : ''}
      <div class="field">Selection
        <label class="radio"><input type="radio" name="mode" data-set="mode" value="sets" ${s.selectionMode !== 'random' ? 'checked' : ''}> Sets</label>
        <label class="radio"><input type="radio" name="mode" data-set="mode" value="random" ${s.selectionMode === 'random' ? 'checked' : ''}> Random selection</label></div>
      ${s.selectionMode === 'random'
        ? `<label class="field">Random code (optional) <input type="text" placeholder="e.g. R-7K4Q" value="${esc(s.randomCode)}" data-set="randomCode" size="10"></label>
           <div class="field"><span class="muted small">Leave blank for a new code${manual ? '' : ' per pupil'}. Type the code from a booklet's title page to make that booklet again. The tool keeps no history, so random booklets may repeat questions from earlier booklets.</span>
           <span class="row"><button class="quiet" data-act="newdraw">New random draw</button></span></div>`
        : `<label class="field">Set number <input type="number" min="1" max="20" value="${esc(s.set)}" data-set="set"></label>`}
      <label class="check"><input type="checkbox" data-set="extraER" ${s.extraER !== false ? 'checked' : ''}> Add one extra extended-response question per key area</label>
      ${manual ? '' : `<label class="field">Name on the title page <select data-set="nameDisplay">
        <option value="name" ${s.nameDisplay === 'name' ? 'selected' : ''}>Pupil's name</option>
        <option value="blank" ${s.nameDisplay === 'blank' ? 'selected' : ''}>Blank "Name:" line</option></select></label>
      <label class="field">Prelim name on the title page <input type="text" value="${esc(s.prelimName)}" data-set="prelimName"></label>`}
      <label class="field">Booklet title <input type="text" value="${esc(s.bookletTitle || '')}" placeholder="${esc(S.pack.meta.display_name)}" data-set="bookletTitle">
        <span class="muted small">Printed on every title page. Leave blank for "${esc(S.pack.meta.display_name)}".</span></label>
      <label class="field">Completion deadline (optional) <input type="date" value="${esc(s.examDate)}" data-set="examDate" ${inc.plan ? '' : 'disabled'}>
        <span class="muted small">Leave blank for a plan of numbered weeks.</span></label>
      <label class="field">Weeks in plan <input type="number" min="1" max="52" value="${esc(s.planWeeks ?? 6)}" data-set="planWeeks" ${inc.plan && !s.examDate ? '' : 'disabled'}>
        <span class="muted small">Used only when there is no deadline.</span></label>
      <label class="field">Revision sessions per week <input type="number" min="1" max="14" value="${esc(s.sessionsPerWeek)}" data-set="sessionsPerWeek" ${inc.plan ? '' : 'disabled'}></label>
      <label class="field">Holidays to skip, one per line (dd/mm/yyyy - dd/mm/yyyy)
        <textarea rows="3" data-set="holidays" placeholder="13/02/2027 - 21/02/2027" ${inc.plan && s.examDate ? '' : 'disabled'}>${esc(s.holidays)}</textarea></label>
      <div class="field">Include in booklet
        ${[['feedback', manual ? 'Instructions page (how to use this booklet)' : 'Feedback page (strengths, areas for development, action points)'], ['checklist', 'Target checklist'], ['plan', 'Revision plan'], ['contents', 'Contents page'], ['mi', 'Marking instructions'],
          ['appendices', 'Skills guides']]
          .map(([k, n]) => `<label class="check"><input type="checkbox" data-set="include" value="${k}" ${inc[k] ? 'checked' : ''}> ${esc(n)}</label>`).join('')}
        <span class="muted small">The title page and questions are always included. These reset to all on when the page is reloaded.</span></div>
      ${guidesView(s, inc)}
      <div class="field">School crest (PNG or JPG)
        <span class="row"><label class="button">${S.crest ? 'Change…' : 'Upload…'}<input type="file" accept="image/png,image/jpeg" data-act="crest" hidden></label>
        ${S.crest ? '<button class="quiet" data-act="removecrest">Remove crest</button>' : '<span class="muted">None</span>'}</span></div>
    </div></section>`;
}

/** Skills guide settings (brief 10.7): which guides to add, and a tick list of the pack's guides. */
function guidesView(s, inc) {
  const gs = S.pack.meta.guides || [];
  if (!gs.length) return inc.appendices ? '<div class="field">Skills guides <span class="muted small">This pack has no skills guides.</span></div>' : '';
  const off = new Set(s.guidesOff || []);
  const dis = inc.appendices ? '' : 'disabled';
  return `<div class="field wide">Skills guides
    <label class="radio"><input type="radio" name="guideMode" data-set="guideMode" value="relevant" ${s.guideMode !== 'all' ? 'checked' : ''} ${dis}> Relevant: only guides linked from a question in the booklet</label>
    <label class="radio"><input type="radio" name="guideMode" data-set="guideMode" value="all" ${s.guideMode === 'all' ? 'checked' : ''} ${dis}> All ticked guides, in every booklet</label>
    <div class="guides">${gs.map((g) => `<label class="check"><input type="checkbox" data-set="guideOn" value="${esc(g.name)}" ${off.has(g.name) ? '' : 'checked'} ${dis}> ${esc(g.title)}</label>`).join('')}</div>
    <span class="muted small">Questions get a "Skills support" link to each ticked guide they use. Unticked guides are never added and get no links.</span></div>`;
}

function coverageView(plans, seen, countLabel = 'Pupils targeting') {
  const s = S.settings;
  const types = S.mode === 'manual' ? s.skillTypes : null;
  const nSk = s.skillsPerKA ?? 0;
  const targeted = new Map();
  for (const p of plans) for (const sec of p.booklet.sections) targeted.set(sec.ka, (targeted.get(sec.ka) || 0) + 1);
  let short = 0;
  const rows = S.pack.meta.key_areas.map((k) => {
    const c = coverage(S.pack.bank, k.code, S.pack.current, seen, s.mcqPerKA, s.writtenPerKA, s.extraER !== false, nSk, types);
    const n = targeted.get(k.code) || 0;
    const warn = n && s.selectionMode !== 'random' && c.sets < s.set;
    if (warn) short++;
    return `<tr${n ? '' : ' class="muted"'}><td>${esc(k.code)}</td><td>${esc(k.name)}</td><td>${c.mcq}</td><td>${c.written}</td><td>${c.er}</td>
      <td>${c.sets}</td><td>${c.skills}</td><td>${nSk ? c.skillSets : ''}</td><td>${n ? (countLabel === 'In booklet' ? 'Yes' : n) : ''}</td><td>${warn ? `<span class="warn">Set ${s.set} will be short or empty</span>` : ''}</td></tr>`;
  }).join('');
  return `<details class="coverage" ${short ? 'open' : ''}><summary>Question pool coverage${short ? ` <span class="warn">(${short} key area${short === 1 ? '' : 's'} short for set ${s.set})</span>` : ''}</summary>
    <p class="muted small">Full sets = how many sets of ${s.mcqPerKA} multiple-choice and ${s.writtenPerKA} written questions the pool allows. Extended-response questions (ER) are extra and do not count towards full sets. Skills in context have their own count: skills questions whose secondary key area is this one${nSk ? `, and how many sets of ${nSk} that allows` : ''}.${types && types.length ? ' Counts include only the ticked skill types.' : ''}</p>
    <div class="tablewrap"><table><thead><tr><th>Code</th><th>Key area</th><th>MCQs</th><th>Written</th><th>ER</th><th>Full sets</th><th>Skills in context</th><th>Skills sets</th><th>${countLabel}</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></details>`;
}

function planNotes(plans) {
  const out = [];
  const s = S.settings;
  const inc = included(s);
  if (inc.plan) {
    if (s.examDate) for (const e of parseHolidays(s.holidays).errors) out.push(`<p class="warn">${esc(e)} That line is ignored.</p>`);
    const w = new Set(plans.flatMap((p) => p.studyPlan?.warnings || []));
    for (const x of w) out.push(`<p class="warn">Revision plan: ${esc(x)}</p>`);
    const weeks = plans[0]?.studyPlan?.weeks.length || 0;
    if (weeks) out.push(`<p class="muted small">Each booklet includes a ${weeks}-week revision plan${s.examDate ? ' to the completion deadline' : ' (numbered weeks)'}.</p>`);
  }
  if (inc.appendices) {
    const miss = missingGuides(plans);
    if (miss.length) out.push(`<p class="muted small">Some questions link to guides that are not in the pack (${esc(miss.join(', '))}). Booklets are made without them${S.mode === 'manual' ? '' : '; the teacher summary lists this'}.</p>`);
    if (S.mode === 'manual' && plans[0]) {
      const g = plans[0].guides.filter((x) => x.file).map((x) => x.name);
      out.push(`<p class="muted small">${g.length ? `Skills guides at the back: ${esc(g.join(', '))}.` : 'No skills guides apply to this booklet.'}</p>`);
    }
  }
  return out.join('');
}

function stepManualPreview() {
  if (!S.pack) return '';
  const p = S.manualPlan;
  if (!p) return `<section class="card"><h2><span class="num">5</span> Preview and generate</h2><p class="muted">Tick at least one key area.</p></section>`;
  const rows = p.booklet.sections.map((sec, i) => `<tr><td>${i + 1}</td><td><span class="ka">${esc(sec.ka)}</span> ${esc(sec.name)}</td>
    <td>${sec.mcq.length}</td><td>${sec.written.length}${sec.extraER ? ' (incl. 1 ER)' : ''}</td><td>${sec.skills.length}${sec.shortSkills && !sec.empty ? ' <span class="muted small">(pool short)</span>' : ''}</td>
    <td>${sec.empty ? '<span class="warn">No questions left</span>' : sec.shortMcq || sec.shortWritten ? '<span class="warn">Pool short</span>' : ''}</td></tr>`).join('');
  return `<section class="card"><h2><span class="num">5</span> Preview and generate</h2>
    <div class="row"><button data-act="genmanual" ${S.busy ? 'disabled' : ''}>Download booklet</button>
    <span class="muted small">${esc(p.code ? `Random selection ${p.code}` : `Set ${S.settings.set}`)}. The title page has a blank "Name:" line for pupils.</span></div>
    ${planNotes([p])}
    ${coverageView([p], new Set(), 'In booklet')}
    <div class="tablewrap"><table><thead><tr><th>Section</th><th>Key area</th><th>MCQs</th><th>Written</th><th>Skills in context</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
}

async function generateManual() {
  const plan = S.manualPlan;
  if (!plan) return;
  setBusy('Making the booklet…');
  try {
    const { bytes } = await buildPdf(S.pack.meta.display_name, plan, S.settings, await loadFonts(), S.sources,
      { crest: S.crest, appendixBytes: await appendixBytes([plan]) });
    const name = `${S.settings.manualTitle || 'Revision booklet'} - ${S.pack.meta.display_name} - ${plan.code || `Set ${S.settings.set}`}.pdf`;
    download(bytes, safeName(name), 'application/pdf');
  } catch (e) { return fail(e); }
  S.busy = ''; render();
}

function stepPreview() {
  if (!S.plans) return '';
  const rows = S.plans.map((p, i) => {
    const secs = p.booklet.sections;
    const short = secs.filter((s) => s.shortMcq || s.shortWritten).map((s) => s.ka);
    const targets = secs.map((s) => `<span class="ka${s.focus === 'strength' ? ' strong' : ''}" title="${esc(kaName(s.ka))}${s.focus === 'strength' ? ' (strength)' : ''}">${esc(s.ka)}</span>`).join(' ');
    const counts = secs.map((s) => `${s.mcq.length}+${s.written.length}${s.skills.length ? `+${s.skills.length}` : ''}`).join(', ');
    const guides = (p.guides || []).filter((g) => g.file).map((g) => g.name);
    const notes = [p.diagnosis.extension ? '<span class="tag">Extension</span>' : '', p.diagnosis.consolidation ? '<span class="tag">Consolidation</span>' : '',
      guides.length ? `<span class="muted" title="Skills guides added at the back: ${esc(guides.join(', '))}">${guides.length} guide${guides.length === 1 ? '' : 's'}</span>` : '',
      p.pupil.missing.length ? `<span class="muted">${p.pupil.missing.length} missing</span>` : '',
      short.length ? `<span class="warn">Pool short: ${esc(short.join(', '))}</span>` : ''].filter(Boolean).join(' ');
    const er = secs.filter((s) => s.extraER).length;
    return `<tr><td>${esc(p.pupil.name)}</td><td>${targets || '<span class="muted">none</span>'}</td><td class="muted">${counts}${er ? ` <span title="includes ${er} extra extended response">(+${er} ER)</span>` : ''}</td>
      <td class="muted">${esc(p.code || `Set ${S.settings.set}`)}</td><td>${notes}</td>
      <td><button data-act="gen" data-i="${i}" ${S.busy || S.cls?.running ? 'disabled' : ''}>Download booklet</button></td></tr>`;
  }).join('');
  return `<section class="card"><h2><span class="num">5</span> Preview and generate</h2>
    ${classView()}
    <p class="muted small">Questions are shown as multiple-choice + written (+ skills in context) per key area, in booklet order. Some key areas have few or no skills in context questions; booklets print what is available.</p>
    ${planNotes(S.plans)}
    ${coverageView(S.plans, S.run.seen)}
    <div class="tablewrap"><table><thead><tr><th>Pupil</th><th>${{ strengths: 'Strength key areas', balanced: 'Key areas (strengths outlined)' }[S.settings.focus] || 'Target key areas'}</th><th>Questions</th><th>Set / code</th><th>Notes</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
  </section>`;
}

function render() {
  app.innerHTML = `
    <header><h1>Revision Booklet Tool</h1><p class="muted">Bespoke past paper booklets from prelim results. Everything happens on this computer.</p></header>
    ${S.error ? `<p class="error" role="alert">${esc(S.error)}</p>` : ''}
    ${S.note ? `<p class="warn">${esc(S.note)}</p>` : ''}
    ${S.busy ? `<p class="busy" role="status">${esc(S.busy)}</p>` : ''}
    ${stepPack()}${S.pack ? stepMode() : ''}${S.mode === 'manual' ? stepManual() + stepSettings() + stepManualPreview() : stepData() + stepSettings() + stepPreview()}`;
}

// ---------------------------------------------------------------- events
app.addEventListener('change', (ev) => {
  const t = ev.target;
  const act = t.dataset.act;
  if (act === 'pack' && t.value) selectPack(t.value);
  else if (act === 'packfile' && t.files[0]) onPackFile(t.files[0]);
  else if (act === 'prelim' && t.files[0]) onPrelimFile(t.files[0]);
  else if (act === 'forms' && t.files[0]) onFormsFile(t.files[0]);
  else if (act === 'crest' && t.files[0]) onCrest(t.files[0]);
  else if (act === 'mode') { S.mode = t.value === 'manual' ? 'manual' : 'forms'; S.error = ''; afterData(); render(); }
  else if (act === 'ka') {
    const set = new Set(S.settings.manualKAs);
    if (t.checked) set.add(t.value); else set.delete(t.value);
    onSetting('manualKAs', [...set]);
  }
  const set = t.dataset.set;
  if (!set) return;
  const num = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
  if (set === 'prioritise') onSetting('prioritise', t.checked);
  else if (set === 'maxAll') onSetting('maxKAs', t.checked ? 'all' : 5);
  else if (set === 'maxKAs') onSetting('maxKAs', num(t.value, 1, 20, 5));
  else if (set === 'focus') onSetting('focus', ['strengths', 'balanced'].includes(t.value) ? t.value : 'development');
  else if (set === 'strengthThreshold') onSetting('strengthThreshold', num(t.value, 0, 100, 25) / 100);
  else if (set === 'balancedDev') onSetting('balancedDev', num(t.value, 0, 20, 3));
  else if (set === 'balancedStrong') onSetting('balancedStrong', num(t.value, 0, 20, 2));
  else if (set === 'threshold') onSetting('threshold', num(t.value, 1, 100, 35) / 100);
  else if (set === 'mcqPerKA') onSetting('mcqPerKA', num(t.value, 0, 30, 5));
  else if (set === 'writtenPerKA') onSetting('writtenPerKA', num(t.value, 0, 20, 3));
  else if (set === 'skillsPerKA') onSetting('skillsPerKA', num(t.value, 0, 20, 2));
  else if (set === 'skillType') {
    const tags = new Set(Array.isArray(S.settings.skillTypes) ? S.settings.skillTypes : []);
    if (t.checked) tags.add(t.value); else tags.delete(t.value);
    onSetting('skillTypes', SKILL_TYPES.map(([c]) => c).filter((c) => tags.has(c)));
  }
  else if (set === 'set') onSetting('set', num(t.value, 1, 20, 1));
  else if (set === 'mode') onSetting('selectionMode', t.value === 'random' ? 'random' : 'sets');
  else if (set === 'extraER') onSetting('extraER', t.checked);
  else if (set === 'randomCode') {
    const v = t.value.trim();
    const c = parseCode(v);
    if (v && !c) { S.error = `"${v}" is not a valid code. Codes look like R-7K4Q.`; return render(); }
    S.error = '';
    onSetting('randomCode', c || '');
  }
  else if (set === 'nameDisplay') onSetting('nameDisplay', t.value);
  else if (set === 'prelimName') onSetting('prelimName', t.value.slice(0, 80));
  else if (set === 'manualTitle') onSetting('manualTitle', t.value.slice(0, 80));
  else if (set === 'examDate') onSetting('examDate', parseDate(t.value) ? t.value : '');
  else if (set === 'sessionsPerWeek') onSetting('sessionsPerWeek', num(t.value, 1, 14, 3));
  else if (set === 'holidays') onSetting('holidays', t.value.slice(0, 2000));
  else if (set === 'include') onSetting('include', { ...included(S.settings), [t.value]: t.checked });
  else if (set === 'guideMode') onSetting('guideMode', t.value === 'all' ? 'all' : 'relevant');
  else if (set === 'guideOn') {
    const off = new Set(S.settings.guidesOff || []);
    if (t.checked) off.delete(t.value); else off.add(t.value);
    onSetting('guidesOff', [...off]);
  }
  else if (set === 'planWeeks') onSetting('planWeeks', num(t.value, 1, 52, 6));
  else if (set === 'bookletTitle') onSetting('bookletTitle', t.value.slice(0, 80));
});
app.addEventListener('click', (ev) => {
  const t = ev.target.closest('[data-act]');
  if (!t) return;
  if (t.dataset.act === 'gen') generate(Number(t.dataset.i));
  else if (t.dataset.act === 'genall') generateAll();
  else if (t.dataset.act === 'cancelall') S.cls?.cancel?.();
  else if (t.dataset.act === 'newdraw') newDraw();
  else if (t.dataset.act === 'summary') downloadSummary();
  else if (t.dataset.act === 'genmanual') generateManual();
  else if (t.dataset.act === 'unit') {
    ev.preventDefault();
    const u = (S.pack.meta.units || []).find((x) => x.name === t.dataset.unit);
    if (!u) return;
    const set = new Set(S.settings.manualKAs);
    const all = u.key_areas.every((c) => set.has(c));
    for (const c of u.key_areas) { if (all) set.delete(c); else set.add(c); }
    onSetting('manualKAs', [...set]);
  }
  else if (t.dataset.act === 'removepack') removePack();
  else if (t.dataset.act === 'removecrest') removeCrest();
});
app.addEventListener('submit', (ev) => {
  if (ev.target.dataset.act === 'mapping') { ev.preventDefault(); applyMapping(ev.target); }
});

(async () => {
  render();
  await refreshPacks();
  try { S.crest = (await store.getCrest()) || null; } catch { S.crest = null; }
  const last = S.packs.find((p) => p.key === S.settings.lastPack) || (S.packs.length === 1 ? S.packs[0] : null);
  if (last) await selectPack(last.key); else render();
})();
