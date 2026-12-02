// Draws a laid-out booklet with pdf-lib (brief sections 8 and 10.5).
// Crops are vector: each source page is embedded once per booklet and clipped per crop,
// then the crop's masks are painted white over page furniture.
import { PDFDocument, rgb, pushGraphicsState, popGraphicsState, rectangle, clip, endPath } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { PAGE, CW, CH, refText, paginatePlan, planRowHeight, PLAN } from './layout.js';
import { ukShortDate } from './plan.js';

const INK = rgb(0.11, 0.11, 0.1);
const MUTED = rgb(0.4, 0.4, 0.37);
const RULE = rgb(0.75, 0.75, 0.72);
const FILL = rgb(0.92, 0.92, 0.9);
const WHITE = rgb(1, 1, 1);

/** Source PDFs loaded once and reused across booklets in a run. */
export class SourceCache {
  constructor(getBytes) { this.getBytes = getBytes; this.docs = new Map(); }
  async doc(file) {
    if (!this.docs.has(file)) this.docs.set(file, this.getBytes(file).then((b) => PDFDocument.load(b)));
    return this.docs.get(file);
  }
}

function ukDate(d) {
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}

/**
 * info: {display, prelimName, title, pupilLine: string|null, setLabel, extension, date: Date, crest: {bytes, type}|null,
 *        examDate: Date|null, sessionsPerWeek, appendixBytes: {file: Uint8Array}}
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
    centre(info.extension ? 'Extension revision booklet' : 'Revision booklet', top, 20); top += 34;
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
    centre(info.setLabel, top, 14); top += 26;
    centre(`Generated ${ukDate(info.date)}`, top, 11, F.r, MUTED);
    const n = booklet.sections.length;
    centre(`${n} key area${n === 1 ? '' : 's'} to revise. Marking instructions are at the back.`, PAGE.H - 120, 11, F.r, MUTED);
  }

  // ---- target checklist ----
  {
    const p = doc.addPage([PAGE.W, PAGE.H]);
    text(p, 'Target checklist', PAGE.ML, PAGE.MT, 20, F.b);
    text(p, 'Work through the sections in this order. Tick each column as you go.', PAGE.ML, PAGE.MT + 34, 11, F.r, MUTED);
    const cols = [{ t: 'Section', w: 58 }, { t: 'Key area', w: 197 }, { t: 'Questions done', w: 98 }, { t: 'Marked', w: 56 }, { t: 'Confidence (1–4)', w: CW - 58 - 197 - 98 - 56 }];
    let top = PAGE.MT + 66;
    const rowH = 30;
    const drawRow = (cells, header) => {
      let x = PAGE.ML;
      if (header) p.drawRectangle({ x, y: Y(top + rowH), width: CW, height: rowH, color: FILL });
      cells.forEach((c, i) => {
        const w = cols[i].w;
        p.drawRectangle({ x, y: Y(top + rowH), width: w, height: rowH, borderColor: RULE, borderWidth: 0.7 });
        if (c === 'BOX') p.drawRectangle({ x: x + w / 2 - 6, y: Y(top + rowH / 2 + 6), width: 12, height: 12, borderColor: INK, borderWidth: 0.8 });
        else if (c === 'CONF') ['1', '2', '3', '4'].forEach((d, j) => text(p, d, x + 16 + j * 20, top + 9, 11));
        else text(p, fit(c, header ? F.b : F.r, 10, w - 10), x + 5, top + 10, 10, header ? F.b : F.r);
        x += w;
      });
      top += rowH;
    };
    drawRow(cols.map((c) => c.t), true);
    booklet.sections.forEach((s, i) => drawRow([String(i + 1), s.name, 'BOX', 'BOX', 'CONF'], false));
    text(p, 'Confidence: circle 1 to 4. 1 = not confident, 4 = very confident.', PAGE.ML, top + 14, 10, F.r, MUTED);
  }

  // ---- revision plan ----
  if (layout.index.planPages) {
    const pages = paginatePlan(booklet.studyPlan.weeks);
    const cols = [{ t: 'Week beginning', w: 104 }, { t: 'What to revise', w: CW - 104 - 56 }, { t: 'Done', w: 56 }];
    pages.forEach((weeks, pi) => {
      const p = doc.addPage([PAGE.W, PAGE.H]);
      let top = PAGE.MT;
      if (pi === 0) {
        text(p, 'Revision plan', PAGE.ML, top, 20, F.b);
        const spw = info.sessionsPerWeek;
        text(p, fit(`Your exam is on ${ukShortDate(info.examDate)}. Aim for ${spw} revision session${spw === 1 ? '' : 's'} a week. Tick each week when it is done.`, F.r, 10.5, CW),
          PAGE.ML, top + 32, 10.5, F.r, MUTED);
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
        text(p, ukShortDate(w.start), PAGE.ML + 6, top + 6, 10, F.b);
        const wx = PAGE.ML + cols[0].w + 6, ww = cols[1].w - 12;
        if (w.holiday) text(p, 'Holiday', wx, top + 6, 10, F.i, MUTED);
        else if (w.practice) text(p, fit('Timed practice: a full past paper, then mark it.', F.r, 10, ww), wx, top + 6, 10);
        else if (!w.items.length) text(p, 'Catch up on anything not finished.', wx, top + 6, 10, F.i, MUTED);
        else w.items.forEach((it, k) => {
          const s = `Section ${it.section} — ${it.name}: ${it.sessions} session${it.sessions === 1 ? '' : 's'}${it.revisit ? ' (revisit)' : ''}`;
          text(p, fit(s, it.revisit ? F.i : F.r, 10, ww), wx, top + 6 + k * PLAN.rowLine, 10, it.revisit ? F.i : F.r);
        });
        if (!w.holiday) p.drawRectangle({ x: PAGE.ML + cols[0].w + cols[1].w + cols[2].w / 2 - 6, y: Y(top + 6 + 12), width: 12, height: 12, borderColor: INK, borderWidth: 0.8 });
        top += h;
      }
    });
  }

  // ---- contents ----
  {
    const p = doc.addPage([PAGE.W, PAGE.H]);
    text(p, 'Contents', PAGE.ML, PAGE.MT, 20, F.b);
    let top = PAGE.MT + 44;
    const apps = booklet.appendices || [];
    const nLines = 1 + (layout.index.planPages ? 1 : 0) + 2 * booklet.sections.length + 1 + (apps.length ? apps.length + 1 : 0);
    const lh = Math.min(20, (CH - 44 - 24) / nLines);          // squeeze when there are many key areas
    const fs = lh < 15 ? 9.5 : 11;
    const line = (s, n, indent = 0, font = F.r) => {
      text(p, fit(s, font, fs, CW - 60 - indent), PAGE.ML + indent, top, fs, font);
      textRight(p, String(n), PAGE.W - PAGE.MR, top, fs, font);
      top += lh;
    };
    line('Target checklist', 2);
    if (layout.index.planPages) line('Revision plan', layout.index.planStart);
    booklet.sections.forEach((s, i) => line(`Section ${i + 1} — ${s.name}`, layout.index.sectionPage[i]));
    top += Math.min(8, lh / 2);
    line('Marking instructions', layout.index.miStart, 0, F.b);
    booklet.sections.forEach((s, i) => line(`Section ${i + 1} — ${s.name}`, layout.index.miSectionPage[i], 14));
    if (apps.length) {
      top += Math.min(8, lh / 2);
      line('Appendices', layout.index.appendixStart[0], 0, F.b);
      apps.forEach((a, i) => line(a.title, layout.index.appendixStart[i], 14));
    }
  }

  // ---- questions and marking instructions ----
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
      } else if (op.t === 'label') text(p, op.text, op.x, op.y + 4, 11, F.b);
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
        for (const r of op.rows) row(r.label, r.answer, false);
      }
    }
    // footer
    const ref = refText(pg.refs);
    if (ref) text(p, ref, PAGE.ML, PAGE.H - 34, 9.5, F.b);
    textRight(p, `Page ${pg.n}`, PAGE.W - PAGE.MR, PAGE.H - 34, 9.5, F.r, MUTED);
  }
  // ---- appendix guides (the teacher's own PDFs, added as they are) ----
  for (const a of booklet.appendices || []) {
    const src = await PDFDocument.load(info.appendixBytes[a.file]);
    const pages = await doc.copyPages(src, src.getPageIndices());
    pages.forEach((pg) => doc.addPage(pg));
  }
  return doc.save();
}
