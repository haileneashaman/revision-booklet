// Teacher summary PDF, one per class run (brief section 10.6).
// It contains pupil names: it stays on the teacher's device and is their responsibility.
import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';

const W = 841.89, H = 595.28, M = 36;                   // A4 landscape
const CW = W - 2 * M;
const INK = rgb(0.11, 0.11, 0.1);
const MUTED = rgb(0.4, 0.4, 0.37);
const RULE = rgb(0.8, 0.8, 0.77);
const FILL = rgb(0.93, 0.93, 0.91);
const WHITE = rgb(1, 1, 1);
const hex = (h) => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);

// Red / amber / green bands (Brian's choice, 01/12/2026): green = few marks lost, red = needs addressing.
// Bands break at the 35% threshold. Every cell also prints its number, so the heatmap still reads
// in greyscale and for colour-blind readers.
export const BANDS = [
  { max: 0.20, fill: hex('#63be7b'), ink: INK, label: '0–19%' },
  { max: 0.35, fill: hex('#c6e6a8'), ink: INK, label: '20–34%' },
  { max: 0.50, fill: hex('#ffd966'), ink: INK, label: '35–49%' },
  { max: 0.75, fill: hex('#f4a259'), ink: INK, label: '50–74%' },
  { max: 1.01, fill: hex('#d9534f'), ink: WHITE, label: '75–100%' },
];
const NA = { fill: hex('#f0efec'), ink: MUTED };
export const band = (pct) => BANDS.find((b) => pct < b.max - 1e-9) || BANDS[BANDS.length - 1];

/**
 * Whole-class revision priorities. For each key area the prelim assessed:
 *   mean % lost (over pupils who answered), pupils at or over the threshold and their share of the class,
 *   pupils targeting it, and the prelim questions the class lost most marks on.
 * Priority: High when half the class or more is at the threshold, or the mean loss is 50%+;
 *           Medium when a quarter or more is, or the mean loss is at the threshold or above; otherwise Low.
 * Sorted High to Low, then by share of the class at the threshold, then mean % lost.
 */
export const PRIORITY = { High: 0, Medium: 1, Low: 2 };
export function classRanking(plans, keyAreas, threshold, prelim = []) {
  return keyAreas.map((k) => {
    const vals = plans.map((p) => p.diagnosis.scores[k.code]).filter((s) => s && s.available > 0);
    const mean = vals.length ? vals.reduce((a, s) => a + s.pctLost, 0) / vals.length : null;
    // weakness-based in every booklet focus: the key areas the development rules pick
    const targeting = plans.filter((p) => (p.diagnosis.development || p.booklet.sections.map((s) => s.ka)).includes(k.code)).length;
    const eligible = vals.filter((s) => s.pctLost >= threshold - 1e-9 && s.lost >= 1).length;
    const share = vals.length ? eligible / vals.length : 0;
    const priority = share >= 0.5 || mean >= 0.5 ? 'High' : share >= 0.25 || mean >= threshold - 1e-9 ? 'Medium' : 'Low';
    const questions = prelim.filter((r) => r.ka === k.code).map((r) => {
      let lost = 0, avail = 0;
      for (const p of plans) {
        const v = p.pupil?.scores?.[r.id];
        if (v === null || v === undefined) continue;
        lost += r.marks - v; avail += r.marks;
      }
      return { title: r.formKey || r.id, pct: avail ? lost / avail : null };
    }).filter((q) => q.pct !== null).sort((a, b) => b.pct - a.pct);
    return { code: k.code, name: k.name, mean, assessed: vals.length, targeting, eligible, share, priority, questions };
  }).filter((r) => r.mean !== null).sort((a, b) =>
    PRIORITY[a.priority] - PRIORITY[b.priority] || b.share - a.share || b.mean - a.mean);
}

const PRIORITY_STYLE = {
  High: { fill: hex('#d9534f'), ink: WHITE },
  Medium: { fill: hex('#ffd966'), ink: INK },
  Low: { fill: hex('#63be7b'), ink: INK },
};

/**
 * data: {display, prelimName, date, settings, keyAreas: [{code, name}], notAssessable: [codes], prelim: [rows], weights: {code: share},
 *        plans, issues: {duplicates, unmatchedColumns, unmatchedRows, warnings}, coverage: [{code, name, mcq, written, er, sets}],
 *        failures: [{name, error}], crest}
 */
export async function renderSummary(data, fonts) {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const F = {
    r: await doc.embedFont(fonts.regular, { subset: true }),
    b: await doc.embedFont(fonts.bold, { subset: true }),
    i: await doc.embedFont(fonts.italic, { subset: true }),
  };
  doc.setTitle(`${data.display} teacher summary`);
  doc.setCreator('Revision Booklet Tool');
  doc.setProducer('Revision Booklet Tool');

  let page, y;
  const Y = (top) => H - top;
  const newPage = () => { page = doc.addPage([W, H]); y = M; };
  const ensure = (h) => { if (y + h > H - M - 24) newPage(); };
  const text = (s, x, top, size, font = F.r, color = INK) => page.drawText(s, { x, y: Y(top + size), size, font, color });
  const textRight = (s, xr, top, size, font = F.r, color = INK) => text(s, xr - font.widthOfTextAtSize(s, size), top, size, font, color);
  const fit = (s, font, size, w) => {
    s = String(s);
    if (font.widthOfTextAtSize(s, size) <= w) return s;
    while (s.length > 1 && font.widthOfTextAtSize(s + '…', size) > w) s = s.slice(0, -1);
    return s + '…';
  };
  const wrap = (s, font, size, w) => {
    const out = [];
    let line = '';
    for (const word of String(s).split(/\s+/)) {
      const t = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(t, size) <= w || !line) line = t; else { out.push(line); line = word; }
    }
    if (line) out.push(line);
    return out;
  };
  const heading = (s) => { ensure(60); text(s, M, y, 15, F.b); y += 24; };
  const para = (s, size = 10, font = F.r, color = INK) => {
    for (const l of wrap(s, font, size, CW)) { ensure(size + 4); text(l, M, y, size, font, color); y += size + 4; }
  };

  /** Simple table with repeated header row; cols: [{t, w, align}] */
  function table(cols, rows, rowH = 16, size = 9) {
    const head = () => {
      let x = M;
      page.drawRectangle({ x: M, y: Y(y + rowH), width: cols.reduce((a, c) => a + c.w, 0), height: rowH, color: FILL });
      for (const c of cols) {
        const t = fit(c.t, F.b, size, c.w - 8);
        if (c.align === 'right') textRight(t, x + c.w - 4, y + (rowH - size) / 2 - 1, size, F.b);
        else text(t, x + 4, y + (rowH - size) / 2 - 1, size, F.b);
        x += c.w;
      }
      y += rowH;
    };
    ensure(rowH * 2); head();
    for (const r of rows) {
      if (y + rowH > H - M - 24) { newPage(); head(); }
      let x = M;
      r.forEach((cell, i) => {
        const c = cols[i];
        const styled = cell && typeof cell === 'object';
        if (styled) page.drawRectangle({ x: x + 2, y: Y(y + rowH - 2), width: c.w - 4, height: rowH - 4, color: cell.fill });
        const font = styled ? F.b : F.r, ink = styled ? cell.ink : INK;
        const s = fit(styled ? cell.text : cell ?? '', font, size, c.w - 8);
        if (c.align === 'right') textRight(s, x + c.w - 4, y + (rowH - size) / 2 - 1, size, font, ink);
        else text(s, x + 4, y + (rowH - size) / 2 - 1, size, font, ink);
        x += c.w;
      });
      page.drawLine({ start: { x: M, y: Y(y + rowH) }, end: { x: M + cols.reduce((a, c) => a + c.w, 0), y: Y(y + rowH) }, thickness: 0.5, color: RULE });
      y += rowH;
    }
    y += 10;
  }

  const s = data.settings;
  const mode = s.selectionMode === 'random' ? 'Random selection (each pupil\'s code is listed below)' : `Set ${s.set}`;
  const ka = new Map(data.keyAreas.map((k) => [k.code, k.name]));

  // ---- page 1: overview and class ranking ----
  newPage();
  if (data.crest) {
    const img = data.crest.type === 'png' ? await doc.embedPng(data.crest.bytes) : await doc.embedJpg(data.crest.bytes);
    const sc = Math.min(60 / img.width, 60 / img.height);
    page.drawImage(img, { x: W - M - img.width * sc, y: Y(M + img.height * sc), width: img.width * sc, height: img.height * sc });
  }
  text(`${data.display}: teacher summary`, M, y, 20, F.b); y += 30;
  const date = new Date(data.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  para(`${data.prelimName ? `${data.prelimName}. ` : ''}${data.plans.length} pupils. Generated ${date}.`, 11);
  const st = Math.round((s.strengthThreshold ?? 0.25) * 100);
  para({ development: 'Booklet focus: areas for development (each pupil\'s hardest key areas).',
    strengths: `Booklet focus: strengths (key areas where a pupil lost ${st}% or less; pupils with none get their 3 best, marked Consolidation).`,
    balanced: `Booklet focus: balanced (up to ${s.balancedDev ?? 3} development key areas, then up to ${s.balancedStrong ?? 2} strengths where ${st}% or less was lost).` }[s.focus || 'development'] +
    ' The heatmap and whole-class priorities below are based on weaknesses in every focus.', 10.5, F.b);
  para(`Booklets: ${mode}. Target when at least ${Math.round(s.threshold * 100)}% of marks are lost (and at least 1 mark); ` +
    `${s.prioritise ? 'prioritised by marks lost × exam weight' : 'in course order'}; up to ${s.maxKAs === 'all' ? 'all eligible' : s.maxKAs} key areas; ` +
    `${s.mcqPerKA} multiple-choice and ${s.writtenPerKA} written questions per key area${s.extraER !== false ? ', plus one extended response where available' : ''}` +
    `${s.skillsPerKA ? `, plus up to ${s.skillsPerKA} skills in context` : ''}.`, 10, F.r, MUTED);
  if (data.notAssessable.length) para(`Not assessed by this prelim: ${data.notAssessable.map((c) => `${c} ${ka.get(c) || ''}`).join(', ')}.`, 10, F.r, MUTED);
  y += 8;
  heading('Whole-class revision priorities');
  const th = Math.round(s.threshold * 100);
  para(`Use this to plan whole-class revision lessons: start at the top. High = half the class or more lost ${th}%+ of the marks, ` +
    `or the class lost 50%+ on average. Medium = a quarter of the class or more, or an average loss of ${th}%+. ` +
    'Weakest prelim questions shows where the class lost the most marks within each key area.', 9, F.r, MUTED);
  y += 4;
  const rank = classRanking(data.plans, data.keyAreas, s.threshold, data.prelim || []);
  const w = data.weights || {};
  table([{ t: 'Priority', w: 66 }, { t: 'Code', w: 40 }, { t: 'Key area', w: 196 }, { t: `Pupils at ${th}%+`, w: 96, align: 'right' },
    { t: 'Mean % lost', w: 74, align: 'right' }, { t: 'Exam weight', w: 74, align: 'right' }, { t: 'Weakest prelim questions (class % lost)', w: 224 }],
  rank.map((r) => [{ text: r.priority, ...PRIORITY_STYLE[r.priority] }, r.code, r.name,
    `${r.eligible} of ${r.assessed} (${Math.round(r.share * 100)}%)`, `${Math.round(r.mean * 100)}%`,
    w[r.code] ? `${Math.round(w[r.code] * 100)}%` : '–',
    r.questions.slice(0, 3).map((q) => `${q.title} ${Math.round(q.pct * 100)}%`).join(', ')]), 18);

  // ---- heatmap ----
  newPage();
  heading('Marks lost by key area (%)');
  para('Green = few marks lost, red = needs addressing. Outlined = in the pupil\'s booklet. n/a = not assessed (no prelim question, or all answers missing).', 9, F.r, MUTED);
  y += 4;
  const nameW = 150, cols = data.keyAreas.length, cw = Math.min(34, (CW - nameW) / cols), rh = 13.5;
  const drawHead = () => {
    data.keyAreas.forEach((k, i) => {
      const x = M + nameW + i * cw;
      text(k.code, x + (cw - F.b.widthOfTextAtSize(k.code, 7.5)) / 2, y + 3, 7.5, F.b, data.notAssessable.includes(k.code) ? MUTED : INK);
    });
    y += rh;
  };
  ensure(rh * 3); drawHead();
  for (const p of data.plans) {
    if (y + rh > H - M - 36) { newPage(); drawHead(); }
    text(fit(p.pupil.name, F.r, 8.5, nameW - 8), M, y + 2.8, 8.5);
    const targets = new Set(p.booklet.sections.map((sec) => sec.ka));
    data.keyAreas.forEach((k, i) => {
      const x = M + nameW + i * cw;
      const sc = p.diagnosis.scores[k.code];
      const has = sc && sc.available > 0;
      const b = has ? band(sc.pctLost) : NA;
      page.drawRectangle({ x: x + 1, y: Y(y + rh - 1), width: cw - 2, height: rh - 2, color: b.fill });
      const label = has ? String(Math.round(sc.pctLost * 100)) : 'n/a';
      text(label, x + (cw - F.r.widthOfTextAtSize(label, 7.5)) / 2, y + 3.2, 7.5, F.r, b.ink);
      if (targets.has(k.code)) page.drawRectangle({ x: x + 1, y: Y(y + rh - 1), width: cw - 2, height: rh - 2, borderColor: INK, borderWidth: 1.4 });
    });
    y += rh;
  }
  // legend
  y += 10; ensure(20);
  let lx = M;
  for (const b of [...BANDS, { ...NA, label: 'not assessed' }]) {
    page.drawRectangle({ x: lx, y: Y(y + 11), width: 16, height: 11, color: b.fill });
    text(b.label, lx + 20, y + 1.5, 8.5, F.r, MUTED);
    lx += 26 + F.r.widthOfTextAtSize(b.label, 8.5) + 14;
  }
  page.drawRectangle({ x: lx, y: Y(y + 11), width: 16, height: 11, borderColor: INK, borderWidth: 1.4 });
  text('in the booklet', lx + 20, y + 1.5, 8.5, F.r, MUTED);
  y += 24;

  // ---- per pupil ----
  newPage();
  heading('Booklets by pupil');
  const keyHead = { development: 'Target key areas, in booklet order', strengths: 'Strength key areas, in booklet order',
    balanced: 'Key areas in booklet order (S = strength)' }[s.focus || 'development'];
  table([{ t: 'Pupil', w: 150 }, { t: 'Booklet', w: 90 }, { t: keyHead, w: 360 }, { t: 'Questions', w: 70, align: 'right' }, { t: 'Missing answers', w: 100, align: 'right' }],
    data.plans.map((p) => {
      const secs = p.booklet.sections;
      const q = secs.reduce((a, sec) => a + sec.mcq.length + sec.written.length + (sec.skills || []).length, 0);
      const label = (p.code || `Set ${s.set}`) + (p.diagnosis.extension ? ', Extension' : '') + (p.diagnosis.consolidation ? ', Consolidation' : '');
      const kas = secs.map((sec) => (s.focus === 'balanced' && sec.focus === 'strength' ? `${sec.ka} (S)` : sec.ka));
      return [p.pupil.name, label, kas.join(', ') || 'none', String(q), String(p.pupil.missing.length || '')];
    }));

  // ---- data issues ----
  heading('Data issues');
  const iss = data.issues;
  const bullets = [];
  if (iss.duplicates.length) bullets.push(`Submitted more than once (latest used): ${iss.duplicates.map((d) => `${d.name} (${d.count})`).join(', ')}.`);
  const bad = data.plans.filter((p) => p.pupil.issues.length);
  for (const p of bad) bullets.push(`${p.pupil.name}: ${p.pupil.issues.map((x) => `${x.title} = "${x.value}" (${x.problem})`).join('; ')}. Treated as missing.`);
  const miss = data.plans.filter((p) => p.pupil.missing.length);
  if (miss.length) bullets.push(`Missing answers (left out of key area totals): ${miss.map((p) => `${p.pupil.name} ${p.pupil.missing.length}`).join(', ')}.`);
  if (iss.unmatchedColumns.length) bullets.push(`Columns matching no prelim question: ${iss.unmatchedColumns.join(', ')}.`);
  if (iss.unmatchedRows.length) bullets.push(`Prelim questions with no column in the export: ${iss.unmatchedRows.join(', ')}.`);
  for (const w of iss.warnings) bullets.push(w);
  for (const f of data.failures || []) bullets.push(`Booklet not made for ${f.name}: ${f.error}`);
  for (const m of data.missingAppendices || []) bullets.push(`Skills guide "${m}" is linked in the mapping workbook but missing from the pack. Booklets were made without it.`);
  if (!bullets.length) para('None.', 10, F.r, MUTED);
  for (const b of bullets) { para(`•  ${b}`, 9.5); y += 2; }
  y += 10;

  // ---- coverage ----
  heading('Question pool coverage');
  const used = new Set(data.plans.flatMap((p) => p.booklet.sections.map((sec) => sec.ka)));
  const shortBy = new Map();
  for (const p of data.plans) for (const sec of p.booklet.sections) {
    if (sec.shortMcq || sec.shortWritten) {
      const e = shortBy.get(sec.ka) || { short: 0, empty: 0 };
      if (sec.empty) e.empty++; else e.short++;
      shortBy.set(sec.ka, e);
    }
  }
  if (shortBy.size) {
    for (const [code, e] of shortBy) {
      para(`•  ${code} ${ka.get(code) || ''}: ${e.empty ? `${e.empty} booklet${e.empty === 1 ? '' : 's'} had no questions left` : ''}${e.empty && e.short ? '; ' : ''}${e.short ? `${e.short} booklet${e.short === 1 ? '' : 's'} had fewer questions than set` : ''}.`, 9.5);
    }
    y += 6;
  } else para('Every booklet had its full number of questions.', 10, F.r, MUTED);
  table([{ t: 'Code', w: 50 }, { t: 'Key area', w: 210 }, { t: 'MCQs', w: 60, align: 'right' }, { t: 'Written', w: 60, align: 'right' },
    { t: 'Extended response', w: 110, align: 'right' }, { t: 'Full sets', w: 70, align: 'right' }, { t: 'Skills in context', w: 120, align: 'right' }],
  data.coverage.filter((c) => used.has(c.code)).map((c) => [c.code, c.name, String(c.mcq), String(c.written), String(c.er), String(c.sets), String(c.skills ?? 0)]));

  // ---- footers ----
  const pages = doc.getPages();
  pages.forEach((pg, i) => {
    pg.drawText('Contains pupil names. Keep within the school\'s Microsoft 365 account.', { x: M, y: 20, size: 8, font: F.r, color: MUTED });
    const t = `Page ${i + 1} of ${pages.length}`;
    pg.drawText(t, { x: W - M - F.r.widthOfTextAtSize(t, 8), y: 20, size: 8, font: F.r, color: MUTED });
  });
  return doc.save();
}
