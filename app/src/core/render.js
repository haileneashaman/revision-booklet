// Draws a laid-out booklet with pdf-lib (brief sections 8 and 10.5).
// Crops are vector: each source page is embedded once per booklet and clipped per crop,
// then the crop's masks are painted white over page furniture.
import { PDFDocument, PDFName, rgb, pushGraphicsState, popGraphicsState, rectangle, clip, endPath } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { PAGE, CW, CH, sectionQuestions, refParts, paginatePlan, planRowHeight, PLAN, CHECK, groupStart } from './layout.js';
import { ukShortDate } from './plan.js';

const INK = rgb(0.11, 0.11, 0.1);
const MUTED = rgb(0.4, 0.4, 0.37);
const RULE = rgb(0.75, 0.75, 0.72);
const FILL = rgb(0.92, 0.92, 0.9);
const WHITE = rgb(1, 1, 1);
const LINK = rgb(0.06, 0.27, 0.6);               // internal links (brief 10.5)

/** Source PDFs loaded once and reused across booklets in a run. */
export class SourceCache {
  constructor(getBytes) { this.getBytes = getBytes; this.docs = new Map(); }
  async doc(file) {
    if (!this.docs.has(file)) this.docs.set(file, this.getBytes(file).then((b) => PDFDocument.load(b)));
    return this.docs.get(file);
  }
}

/**
 * info: {display, prelimName, title, pupilLine: string|null, setLabel, extension, date: Date, crest: {bytes, type}|null,
 *        sessionsPerWeek, appendixBytes: {file: Uint8Array}}
 *   title: manual booklets' title (e.g. a class name), shown in place of the prelim line
 * fonts: {regular, bold, italic} TTF bytes
 */
export async function renderBooklet(layout, booklet, info, fonts, sources) {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const F = {
    r: await doc.embedFont(fonts.regular, { subset: true }),
    b: await doc.embedFont(fonts.bold, { subset: true }),
    i: await doc.embedFont(fonts.italic, { subset: true }),
  };
  doc.setTitle(`${info.display} revision booklet`);
  doc.setCreator('Revision Booklet Tool');
  doc.setProducer('Revision Booklet Tool');

  const Y = (top) => PAGE.H - top;                                  // top-left -> PDF y
  const text = (page, s, x, top, size, font = F.r, color = INK) =>
    page.drawText(s, { x, y: Y(top + size), size, font, color });
  const textRight = (page, s, xRight, top, size, font = F.r, color = INK) =>
    text(page, s, xRight - font.widthOfTextAtSize(s, size), top, size, font, color);
  // Internal links are collected while drawing and added once every page exists.
  const links = [];
  const link = (page, x, top, w, h, to) => { if (to && to.n) links.push({ page, x, top, w, h, to }); };
  const linkText = (page, s, x, top, size, font, to, underline = false) => {
    text(page, s, x, top, size, font, LINK);
    const w = font.widthOfTextAtSize(s, size);
    if (underline) page.drawLine({ start: { x, y: Y(top + size + 1.5) }, end: { x: x + w, y: Y(top + size + 1.5) }, thickness: 0.5, color: LINK });
    link(page, x - 1, top - 2, w + 2, size + 5, to);
    return w;
  };
  const ix = layout.index;
  const atPage = (n) => (n ? { n } : null);
  const fit = (s, font, size, width) => {
    if (font.widthOfTextAtSize(s, size) <= width) return s;
    while (s.length > 1 && font.widthOfTextAtSize(s + '…', size) > width) s = s.slice(0, -1);
    return s + '…';
  };

  // Embed every source page this booklet needs, one call per paper, so pages from the
  // same paper share their fonts and images (about half the size of embedding one by one).
  const embedded = new Map();
  {
    const need = new Map();
    for (const pg of layout.pages) for (const op of pg.ops) {
      if (op.t !== 'region') continue;
      if (!need.has(op.r.file)) need.set(op.r.file, new Set());
      need.get(op.r.file).add(op.r.page);
    }
    for (const [file, set] of need) {
      const src = await sources.doc(file);
      const nums = [...set].sort((a, b) => a - b);
      const embs = await doc.embedPages(nums.map((n) => src.getPage(n - 1)));
      nums.forEach((n, i) => embedded.set(`${file}#${n}`, { e: embs[i], h: src.getPage(n - 1).getHeight() }));
    }
  }
  const embedded_page = async (file, n) => embedded.get(`${file}#${n}`);

  async function drawRegion(page, op) {
    const { r, s } = op;
    const [x0, top, x1, bottom] = r.bbox;
    const w = (x1 - x0) * s, h = (bottom - top) * s;
    const { e, h: srcH } = await embedded_page(r.file, r.page);
    const dx = op.x, dyBottom = Y(op.y + h);
    page.pushOperators(pushGraphicsState(), rectangle(dx, dyBottom, w, h), clip(), endPath());
    page.drawPage(e, { x: dx - s * x0, y: dyBottom - s * (srcH - bottom), xScale: s, yScale: s });
    for (const m of r.masks || []) {
      page.drawRectangle({ x: dx + (m[0] - x0) * s, y: Y(op.y + (m[3] - top) * s), width: (m[2] - m[0]) * s,
        height: (m[3] - m[1]) * s, color: WHITE });
    }
    page.pushOperators(popGraphicsState());
  }

  // ---- title page ----
  {
    const p = doc.addPage([PAGE.W, PAGE.H]);
    let top = 70;
    if (info.crest) {
      const img = info.crest.type === 'png' ? await doc.embedPng(info.crest.bytes) : await doc.embedJpg(info.crest.bytes);
      const box = 110, sc = Math.min(box / img.width, box / img.height);
      p.drawImage(img, { x: (PAGE.W - img.width * sc) / 2, y: Y(top + img.height * sc), width: img.width * sc, height: img.height * sc });
      top += box + 30;
    } else top += 80;
    const centre = (s, t, size, font = F.r, color = INK) => text(p, s, (PAGE.W - font.widthOfTextAtSize(s, size)) / 2, t, size, font, color);
    centre(info.display, top, 28, F.b); top += 46;
    centre(info.bookletType || 'Revision booklet', top, 20); top += 34;
    if (info.title) { centre(fit(info.title, F.b, 16, CW), top, 16, F.b); top += 66; }
    else if (info.prelimName) { centre(`Based on: ${info.prelimName}`, top, 13, F.r, MUTED); top += 70; } else top += 50;
    if (info.pupilLine) centre(fit(info.pupilLine, F.b, 16, CW), top, 16, F.b);
    else {
      const label = 'Name: ';
      const lw = F.r.widthOfTextAtSize(label, 16), lineW = 280, x = (PAGE.W - lw - lineW) / 2;
      text(p, label, x, top, 16);
      p.drawLine({ start: { x: x + lw, y: Y(top + 18) }, end: { x: x + lw + lineW, y: Y(top + 18) }, thickness: 0.8, color: INK });
    }
    top += 44;
    centre(info.setLabel, top, 14);
    const n = booklet.sections.length;
    centre(`${n} key area${n === 1 ? '' : 's'} to revise.${ix.miStart ? ' Marking instructions are at the back.' : ''}`, PAGE.H - 120, 11, F.r, MUTED);
  }

  // ---- feedback (Forms) or instructions (Manual): always one page ----
  if (ix.frontSheetPage) {
    const sheet = booklet.frontSheet;
    const p = doc.addPage([PAGE.W, PAGE.H]);
    const ML = PAGE.ML + 14, W = CW - 28;
    const wrap = (s, size, width, font = F.r) => {
      const out = []; let line = '';
      for (const w of s.split(' ')) {
        const n = line ? `${line} ${w}` : w;
        if (line && font.widthOfTextAtSize(n, size) > width) { out.push(line); line = w; } else line = n;
      }
      if (line) out.push(line);
      return out;
    };
    // the largest text size (11.5 pt down to 8.5 pt) that keeps everything on this page
    const sub = info.pupilLine ? 20 : 0;
    const measure = (fs) => {
      let h = 34 + sub;
      for (const b of sheet.blocks) {
        h += 36;
        if (b.text) h += wrap(b.text, fs, W).length * fs * 1.45 + 4;
        for (const a of b.list || []) h += wrap(a, fs, W - 22).length * fs * 1.43 + 5;
      }
      return h;
    };
    let fs = 11.5;
    while (fs > 8.5 && measure(fs) > CH) fs -= 0.5;
    let top = PAGE.MT;
    text(p, sheet.title, ML, top, 24, F.b); top += 34;
    if (sub) { text(p, fit(info.pupilLine, F.r, 12, W), ML, top, 12, F.r, MUTED); top += sub; }
    for (const b of sheet.blocks) {
      top += 8;
      text(p, b.heading, ML, top, 14, F.b); top += 20;
      p.drawLine({ start: { x: ML, y: Y(top) }, end: { x: ML + W, y: Y(top) }, thickness: 0.6, color: RULE });
      top += 8;
      if (b.text) { for (const l of wrap(b.text, fs, W)) { text(p, l, ML, top, fs); top += fs * 1.45; } top += 4; }
      (b.list || []).forEach((a, i) => {
        text(p, `${i + 1}.`, ML, top, fs, F.b);
        for (const l of wrap(a, fs, W - 22)) { text(p, l, ML + 22, top, fs); top += fs * 1.43; }
        top += 5;
      });
    }
  }

  // ---- target checklist: a table per key area, a row per question ----
  {
    const cols = [{ t: 'Question', w: CW - 45 - 60 - 110 }, { t: 'Page', w: 45 }, { t: 'Marked', w: 60 }, { t: 'Score', w: 110 }];
    const cell = (p, x, top, w, h, fill) => p.drawRectangle({ x, y: Y(top + h), width: w, height: h, borderColor: RULE, borderWidth: 0.7, ...(fill ? { color: fill } : {}) });
    const score = (p, x, top, w, max, font) => {
      const s = `/ ${max}`, sw = font.widthOfTextAtSize(s, 10);
      p.drawLine({ start: { x: x + 10, y: Y(top + 14) }, end: { x: x + w - sw - 16, y: Y(top + 14) }, thickness: 0.6, color: INK });
      text(p, s, x + w - sw - 8, top + 4, 10, font);
    };
    ix.checklist.forEach((blocks, pi) => {
      const p = doc.addPage([PAGE.W, PAGE.H]);
      if (pi === 0) {
        text(p, 'Target checklist', PAGE.ML, PAGE.MT, 20, F.b);
        text(p, fit('Work through the sections in order. After marking each question, tick Marked and write your score.', F.r, 10.5, CW), PAGE.ML, PAGE.MT + 32, 10.5, F.r, MUTED);
        text(p, fit('Confidence: circle 1 to 4 for each key area. 1 = not confident, 4 = very confident.', F.r, 10.5, CW), PAGE.ML, PAGE.MT + 48, 10.5, F.r, MUTED);
      } else text(p, 'Target checklist (continued)', PAGE.ML, PAGE.MT, 15, F.b);
      for (const b of blocks) {
        let top = b.top;
        if (b.groupLabel) { text(p, b.groupLabel, PAGE.ML, top + 2, 13, F.b, MUTED); top += CHECK.glabel; }
        const title = `Section ${b.si + 1} — ${booklet.sections[b.si].name}${b.cont ? ' (continued)' : ''}`;
        linkText(p, fit(title, F.b, 12, CW), PAGE.ML, top + 4, 12, F.b, atPage(ix.sectionPage[b.si]));
        top += CHECK.title;
        let x = PAGE.ML;
        for (const c of cols) { cell(p, x, top, c.w, CHECK.header, FILL); text(p, c.t, x + 5, top + 4, 9.5, F.b); x += c.w; }
        top += CHECK.header;
        for (const row of b.rows) {
          if (row.k === 'group') {
            cell(p, PAGE.ML, top, CW, CHECK.group, FILL);
            text(p, row.label, PAGE.ML + 5, top + 3, 9, F.b, MUTED);
            top += CHECK.group; continue;
          }
          if (row.k === 'empty') {
            cell(p, PAGE.ML, top, CW, CHECK.row);
            text(p, row.label, PAGE.ML + 5, top + 4, 9.5, F.i, MUTED);
            top += CHECK.row; continue;
          }
          x = PAGE.ML;
          cols.forEach((c) => { cell(p, x, top, c.w, CHECK.row); x += c.w; });
          const qn = (ix.qPages[row.q.id] || [])[0];
          linkText(p, fit(row.label, F.r, 10, cols[0].w - 10), PAGE.ML + 5, top + 4, 10, F.r, ix.qTop[row.q.id]);
          x = PAGE.ML + cols[0].w;
          if (qn) linkText(p, String(qn), x + 5, top + 4, 10, F.r, ix.qTop[row.q.id]);
          x += cols[1].w;
          p.drawRectangle({ x: x + cols[2].w / 2 - 5, y: Y(top + 14), width: 10, height: 10, borderColor: INK, borderWidth: 0.8 });
          x += cols[2].w;
          score(p, x, top, cols[3].w, row.max, F.r);
          top += CHECK.row;
        }
        if (b.last) {
          const h = CHECK.total;
          cell(p, PAGE.ML, top, cols[0].w + cols[1].w + cols[2].w, h, FILL);
          cell(p, PAGE.ML + CW - cols[3].w, top, cols[3].w, h, FILL);
          text(p, 'Total', PAGE.ML + 5, top + 6, 10, F.b);
          const conf = 'Confidence (circle):';
          const cx = PAGE.ML + 60;
          text(p, conf, cx, top + 6, 10, F.r);
          ['1', '2', '3', '4'].forEach((d, j) => text(p, d, cx + F.r.widthOfTextAtSize(conf, 10) + 14 + j * 22, top + 6, 10, F.b));
          score(p, PAGE.ML + CW - cols[3].w, top + 2, cols[3].w, b.total, F.b);
        }
      }
    });
  }

  // ---- revision plan ----
  if (ix.planPages) {
    const plan = booklet.studyPlan;
    const pages = paginatePlan(plan.weeks);
    const dated = !!plan.deadline;
    const cols = [{ t: dated ? 'Week beginning' : 'Week', w: 104 }, { t: 'What to revise', w: CW - 104 - 56 }, { t: 'Done', w: 56 }];
    pages.forEach((weeks, pi) => {
      const p = doc.addPage([PAGE.W, PAGE.H]);
      let top = PAGE.MT;
      if (pi === 0) {
        text(p, 'Revision plan', PAGE.ML, top, 20, F.b);
        const spw = info.sessionsPerWeek;
        const aim = `Aim for ${spw} revision session${spw === 1 ? '' : 's'} a week. Tick each week when it is done.`;
        text(p, fit(dated ? `Complete this booklet by ${ukShortDate(plan.deadline)}. ${aim}` : aim, F.r, 10.5, CW), PAGE.ML, top + 32, 10.5, F.r, MUTED);
        text(p, fit('Each session uses questions from the section named. "Revisit" means go back over it once more.', F.r, 10.5, CW), PAGE.ML, top + 48, 10.5, F.r, MUTED);
        top += PLAN.firstTop - 20;
      } else { text(p, 'Revision plan (continued)', PAGE.ML, top, 15, F.b); top += PLAN.nextTop - 20; }
      // header
      let x = PAGE.ML;
      p.drawRectangle({ x, y: Y(top + 20), width: CW, height: 20, color: FILL });
      for (const c of cols) { text(p, c.t, x + 6, top + 5, 10, F.b); x += c.w; }
      top += 20;
      for (const w of weeks) {
        const h = planRowHeight(w);
        if (w.holiday) p.drawRectangle({ x: PAGE.ML, y: Y(top + h), width: CW, height: h, color: FILL });
        x = PAGE.ML;
        for (const c of cols) { p.drawRectangle({ x, y: Y(top + h), width: c.w, height: h, borderColor: RULE, borderWidth: 0.7 }); x += c.w; }
        text(p, w.start ? ukShortDate(w.start) : `Week ${w.n}`, PAGE.ML + 6, top + 6, 10, F.b);
        const wx = PAGE.ML + cols[0].w + 6, ww = cols[1].w - 12;
        if (w.holiday) text(p, 'Holiday', wx, top + 6, 10, F.i, MUTED);
        else if (!w.items.length) text(p, 'Catch up on anything not finished.', wx, top + 6, 10, F.i, MUTED);
        else w.items.forEach((it, k) => {
          const s = `Section ${it.section} — ${it.name}: ${it.sessions} session${it.sessions === 1 ? '' : 's'}${it.revisit ? ' (revisit)' : ''}`;
          const f = it.revisit ? F.i : F.r;
          linkText(p, fit(s, f, 10, ww), wx, top + 6 + k * PLAN.rowLine, 10, f, atPage(ix.sectionPage[it.section - 1]));
        });
        if (!w.holiday) p.drawRectangle({ x: PAGE.ML + cols[0].w + cols[1].w + cols[2].w / 2 - 6, y: Y(top + 6 + 12), width: 12, height: 12, borderColor: INK, borderWidth: 0.8 });
        top += h;
      }
    });
  }

  // ---- contents (each entry links to its page) ----
  if (ix.contentsPage) {
    const p = doc.addPage([PAGE.W, PAGE.H]);
    text(p, 'Contents', PAGE.ML, PAGE.MT, 20, F.b);
    let top = PAGE.MT + 44;
    const apps = booklet.appendices || [];
    const entries = [];
    if (ix.frontSheetPage) entries.push([booklet.frontSheet.title, ix.frontSheetPage]);
    if (ix.checklistStart) entries.push(['Target checklist', ix.checklistStart]);
    if (ix.planStart) entries.push(['Revision plan', ix.planStart]);
    booklet.sections.forEach((s, i) => {
      const g = groupStart(booklet, i);
      if (g) entries.push({ label: g });
      entries.push([`Section ${i + 1} — ${s.name}`, ix.sectionPage[i], g || booklet.grouped ? 14 : 0]);
    });
    if (ix.miStart) {
      entries.push('gap', ['Marking instructions', ix.miStart, 0, F.b]);
      booklet.sections.forEach((s, i) => entries.push([`Section ${i + 1} — ${s.name}`, ix.miSectionPage[i], 14]));
    }
    if (apps.length) {
      entries.push('gap', ['Appendices', ix.appendixStart[0], 0, F.b]);
      apps.forEach((a, i) => entries.push([a.title, ix.appendixStart[i], 14]));
    }
    const nLines = entries.filter((e) => e !== 'gap').length;
    const lh = Math.min(20, (CH - 44 - 24) / nLines);          // squeeze when there are many key areas
    const fs = lh < 15 ? 9.5 : 11;
    for (const e of entries) {
      if (e === 'gap') { top += Math.min(8, lh / 2); continue; }
      if (e.label) { text(p, e.label, PAGE.ML, top, fs, F.b, MUTED); top += lh; continue; }
      const [s, n, indent = 0, font = F.r] = e;
      const label = fit(s, font, fs, CW - 60 - indent);
      text(p, label, PAGE.ML + indent, top, fs, font, LINK);
      textRight(p, String(n), PAGE.W - PAGE.MR, top, fs, font, LINK);
      link(p, PAGE.ML + indent - 1, top - 2, CW - indent + 2, fs + 5, { n });
      top += lh;
    }
  }

  // "Back to your questions" box (brief 10.7): up to 12 linking questions in two columns, then the back-key tip.
  // Drawn in the guide page's own coordinates, 12 pt above its bottom edge.
  const BACK_MAX = 12;
  function backBox(page, qs) {
    const { width } = page.getSize();
    const bx = page.getMediaBox?.() || { x: 0, y: 0 };
    const rows = Math.ceil(Math.min(qs.length, BACK_MAX) / 2);
    const more = qs.length > BACK_MAX;
    const h = 20 + Math.max(rows, 1) * 12 + (more ? 12 : 0) + 16;
    const left = bx.x + PAGE.ML, w = width - PAGE.ML - PAGE.MR;
    const yBottom = bx.y + 12;
    const T = (top) => yBottom + h - top;                           // box-relative top -> page y
    page.drawRectangle({ x: left, y: yBottom, width: w, height: h, color: rgb(1, 1, 1), borderColor: LINK, borderWidth: 0.8 });
    const put = (s, x, top, size, font, color) => page.drawText(s, { x, y: T(top + size), size, font, color });
    put('Back to your questions', left + 8, 5, 10, F.b, INK);
    if (!qs.length) put('No question in this booklet links to this guide.', left + 8, 20, 8.5, F.i, MUTED);
    const colW = (w - 16) / 2;
    qs.slice(0, BACK_MAX).forEach((q, i) => {
      const to = ix.qTop[q.id];
      const x = left + 8 + (i % 2) * colW, top = 20 + Math.floor(i / 2) * 12;
      const s = fit(`${q.label} (page ${to?.n ?? '?'})`, F.r, 8.5, colW - 8);
      put(s, x, top, 8.5, F.r, LINK);
      const sw = F.r.widthOfTextAtSize(s, 8.5);
      page.drawLine({ start: { x, y: T(top + 10) }, end: { x: x + sw, y: T(top + 10) }, thickness: 0.4, color: LINK });
      if (to) links.push({ page, rect: [x - 1, T(top + 11), x + sw + 1, T(top - 2)], to });
    });
    if (more) put(`and ${qs.length - BACK_MAX} more`, left + 8, 20 + rows * 12, 8.5, F.i, MUTED);
    put('Or use your PDF viewer\'s back key: Alt + \u2190 on Windows, Cmd + [ on a Mac.', left + 8, h - 14, 8, F.i, MUTED);
  }

  // ---- questions and marking instructions ----
  const qById = new Map(booklet.sections.flatMap((sec) => (sec.empty ? [] : sectionQuestions(sec))).map((q) => [q.id, q]));
  const pageQs = (n) => Object.keys(ix.qPages).filter((id) => ix.qPages[id].includes(n));
  for (const pg of layout.pages) {
    const p = doc.addPage([PAGE.W, PAGE.H]);
    for (const op of pg.ops) {
      if (op.t === 'region') await drawRegion(p, op);
      else if (op.t === 'title') text(p, op.text, op.x, op.y, 20, F.b);
      else if (op.t === 'heading') {
        text(p, fit(op.text, F.b, 15, CW), op.x, op.y + 2, 15, F.b);
        p.drawLine({ start: { x: op.x, y: Y(op.y + 23) }, end: { x: op.x + CW, y: Y(op.y + 23) }, thickness: 1, color: INK });
      } else if (op.t === 'subheading') {
        text(p, op.text, op.x, op.y + 3, 12.5, F.b);
        p.drawLine({ start: { x: op.x, y: Y(op.y + 19) }, end: { x: op.x + CW, y: Y(op.y + 19) }, thickness: 0.6, color: RULE });
      } else if (op.t === 'group') text(p, op.text, op.x, op.y + 4, 13, F.b, MUTED);
      else if (op.t === 'label') {
        text(p, op.text, op.x, op.y + 4, 11, F.b);
        if (pg.kind === 'questions' && op.qid) {                   // skills support: links to its guides
          const gs = (qById.get(op.qid)?.guides || []).filter((n) => ix.guideStart?.[n]);
          if (gs.length) {
            const sep = ', ', fs = 9;
            const room = CW - F.b.widthOfTextAtSize(op.text, 11) - 24;
            const lead = 'Skills support: ';
            const wAll = F.r.widthOfTextAtSize(lead, fs) + gs.reduce((a, n, i) => a + F.r.widthOfTextAtSize((i ? sep : '') + n, fs), 0);
            let x = PAGE.W - PAGE.MR - Math.min(wAll, room);
            text(p, lead, x, op.y + 5, fs, F.r, MUTED);
            x += F.r.widthOfTextAtSize(lead, fs);
            gs.forEach((n, i) => {
              if (i) { text(p, sep, x, op.y + 5, fs, F.r, MUTED); x += F.r.widthOfTextAtSize(sep, fs); }
              x += linkText(p, n, x, op.y + 5, fs, F.r, { n: ix.guideStart[n] }, true);
            });
          }
        }
        if (pg.kind === 'mi' && op.qid) {                          // back to the question
          const s = 'Back to question', w = F.r.widthOfTextAtSize(s, 9);
          linkText(p, s, PAGE.W - PAGE.MR - w, op.y + 5, 9, F.r, ix.qTop[op.qid], true);
        }
      }
      else if (op.t === 'sublabel') text(p, op.text, op.x, op.y + 4, 10, F.b, MUTED);
      else if (op.t === 'note') text(p, fit(op.text, F.i, 9.5, CW), op.x + 8, op.y + 2, 9.5, F.i, MUTED);
      else if (op.t === 'empty') text(p, op.text, op.x, op.y + 4, 11, F.i, MUTED);
      else if (op.t === 'answers') {
        const w1 = 300, w2 = 90, rh = 18;
        let top = op.y;
        const row = (a, b, head) => {
          if (head) p.drawRectangle({ x: op.x, y: Y(top + rh), width: w1 + w2, height: rh, color: FILL });
          p.drawRectangle({ x: op.x, y: Y(top + rh), width: w1, height: rh, borderColor: RULE, borderWidth: 0.7 });
          p.drawRectangle({ x: op.x + w1, y: Y(top + rh), width: w2, height: rh, borderColor: RULE, borderWidth: 0.7 });
          text(p, a, op.x + 6, top + 4, 10, head ? F.b : F.r);
          text(p, b, op.x + w1 + 6, top + 4, 10, F.b);
          top += rh;
        };
        row('Question', 'Answer', true);
        for (const r of op.rows) {
          const t0 = top;
          row(r.label, r.answer, false);
          linkText(p, 'Back to question', op.x + w1 + w2 + 12, t0 + 5, 9, F.r, ix.qTop[r.id], true);
        }
      }
    }
    // footer: each page number links to the first marking instruction it holds for this page's questions
    let fx = PAGE.ML;
    for (const part of refParts(pg.refs)) {
      if (part.n) {
        const q = pageQs(pg.n).find((id) => ix.miPage[id] === part.n);
        fx += linkText(p, part.s, fx, PAGE.H - 34, 9.5, F.b, q ? ix.miTop[q] : { n: part.n }, true);
      } else { text(p, part.s, fx, PAGE.H - 34, 9.5, F.b); fx += F.b.widthOfTextAtSize(part.s, 9.5); }
    }
    textRight(p, `Page ${pg.n}`, PAGE.W - PAGE.MR, PAGE.H - 34, 9.5, F.r, MUTED);
  }
  // ---- appendix guides (the teacher's own PDFs, added as they are) ----
  // Each guide page gets a "Back to your questions" box in the blank space at the bottom.
  for (const a of booklet.appendices || []) {
    const src = await PDFDocument.load(info.appendixBytes[a.file]);
    const pages = await doc.copyPages(src, src.getPageIndices());
    for (const pg of pages) {
      doc.addPage(pg);
      backBox(pg, ix.guideQs?.[a.name] || []);
    }
  }
  // ---- links (every target page exists now) ----
  const pages = doc.getPages();
  for (const l of links) {
    const target = pages[l.to.n - 1];
    if (!target) continue;
    const yTo = l.to.y != null ? Y(l.to.y) + 6 : PAGE.H;
    const annot = doc.context.obj({
      Type: 'Annot', Subtype: 'Link', Border: [0, 0, 0],
      Rect: l.rect || [l.x, Y(l.top + l.h), l.x + l.w, Y(l.top)],
      Dest: [target.ref, PDFName.of('XYZ'), null, Math.min(PAGE.H, yTo), null],
    });
    l.page.node.addAnnot(doc.context.register(annot));
  }
  return doc.save();
}
