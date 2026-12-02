// Booklet layout (brief section 10.5). Works out every page before anything is drawn,
// so contents entries and "Marking instructions: page X" footers are known in advance.
// Units are PDF points, measured from the top-left of an A4 page.

export const PAGE = { W: 595.28, H: 841.89, ML: 36, MR: 36, MT: 40, MB: 56 };
export const CW = PAGE.W - PAGE.ML - PAGE.MR;
export const CH = PAGE.H - PAGE.MT - PAGE.MB;

const H = { heading: 30, sub: 26, label: 20, note: 16, regionGap: 4, itemGap: 12, row: 18, empty: 24 };
export const SKILLS_HEADING = 'Skills in context';

/** Every question in a section, in print order. */
export const sectionQuestions = (sec) => [...sec.mcq, ...sec.written, ...(sec.skills || [])];

export function questionLabel(q) {
  const paper = q.sheet === 'Specimen' ? 'Specimen paper' : q.sheet;
  return `${paper} Section ${q.section} Question ${q.number}`;
}

function regionOps(list) {
  // list of crop regions / notes -> ops with heights (x, y filled in when placed)
  return list.map((r) => {
    if (r.note) return { t: 'note', text: r.note, h: H.note };
    const w = r.bbox[2] - r.bbox[0], h = r.bbox[3] - r.bbox[1];
    let s = Math.min(1, CW / w);
    const room = CH - H.label - H.heading - H.note;              // fits under a heading and label
    if (h * s + H.regionGap > room) s = (room - H.regionGap) / h;
    return { t: 'region', r, s, h: h * s + H.regionGap };
  });
}

/** Item = a label plus its parts. Returns chunks that must each stay on one page. */
// reserve: height of a section heading that must sit above the first chunk
function chunks(label, parts, extra = [], qid = null, reserve = 0) {
  const head = [{ t: 'label', text: label, h: H.label, qid }, ...extra];
  const all = [...head, ...parts];
  const total = all.reduce((a, o) => a + o.h, 0);
  if (total <= CH - reserve) return [all];
  // too tall for one page: break only between source regions, label stays with the first one
  const out = [];
  let cur = [];
  let hcur = 0;
  for (const o of all) {
    const limit = out.length ? CH : CH - reserve;
    const onlyHead = !out.length && cur.length <= head.length;
    if (cur.length && hcur + o.h > limit && !onlyHead) {
      out.push(cur);
      cur = [];
      hcur = 0;
    }
    cur.push(o);
    hcur += o.h;
  }
  if (cur.length) out.push(cur);
  return out;
}

class Pager {
  constructor(startNumber, kind) {
    this.pages = [];
    this.kind = kind;
    this.next = startNumber;
    this.newPage();
  }
  newPage() {
    this.page = { n: this.next++, kind: this.kind, ops: [], refs: new Set() };
    this.pages.push(this.page);
    this.y = PAGE.MT;
  }
  get left() { return PAGE.MT + CH - this.y; }
  get fresh() { return this.page.ops.length === 0; }
  place(ops) {
    for (const o of ops) {
      this.page.ops.push({ ...o, x: PAGE.ML, y: this.y });
      this.y += o.h;
    }
  }
  /** Place a group of chunks: the first chunk goes here if it fits, otherwise on a new page. */
  placeItem(chs, keepWith = []) {
    const pages = [];
    chs.forEach((ch, i) => {
      const need = ch.reduce((a, o) => a + o.h, 0) + (i === 0 ? keepWith.reduce((a, o) => a + o.h, 0) : 0);
      if (i > 0 || need > this.left) { if (!this.fresh) this.newPage(); }
      if (i === 0 && keepWith.length) this.place(keepWith);
      this.place(ch);
      pages.push(this.page.n);
    });
    this.y += H.itemGap;
    return pages;
  }
}

/**
 * booklet: {sections: [{ka, name, mcq: [q], written: [q], empty}], ...}
 * Front matter takes pages 1-3 (title, target checklist, contents).
 */
/** Revision plan rows split into pages. Row height grows with the number of key areas in a week. */
export const PLAN = { rowBase: 12, rowLine: 13, firstTop: 92, nextTop: 50 };
export function planRowHeight(w) { return PLAN.rowBase + PLAN.rowLine * Math.max(1, w.items.length); }
export function paginatePlan(weeks) {
  const pages = [];
  let cur = [], room = CH - PLAN.firstTop + PAGE.MT - 24;
  for (const w of weeks) {
    const h = planRowHeight(w);
    if (cur.length && h > room) { pages.push(cur); cur = []; room = CH - PLAN.nextTop + PAGE.MT - 24; }
    cur.push(w); room -= h;
  }
  if (cur.length) pages.push(cur);
  return pages;
}

/**
 * Front matter: title (1), target checklist (2), revision plan (only with an exam date), contents.
 * booklet.studyPlan: {weeks} or null; booklet.appendices: [{title, pages}] added after the marking instructions.
 */
export function layoutBooklet(booklet) {
  const planPages = booklet.studyPlan && booklet.studyPlan.weeks.length ? paginatePlan(booklet.studyPlan.weeks).length : 0;
  const FRONT = 3 + planPages;
  const index = { qPages: {}, miPage: {}, sectionPage: [], miSectionPage: [], miStart: null,
    planStart: planPages ? 3 : null, planPages, contentsPage: 3 + planPages, appendixStart: [] };

  // ---- questions ----
  const qp = new Pager(FRONT + 1, 'questions');
  booklet.sections.forEach((sec, si) => {
    if (si > 0 || !qp.fresh) qp.newPage();
    index.sectionPage.push(qp.page.n);
    const heading = { t: 'heading', text: `Section ${si + 1} — ${sec.name}`, h: H.heading };
    let headingPending = [heading];
    if (sec.empty) {
      qp.place(headingPending);
      qp.place([{ t: 'empty', text: 'No further past paper questions for this key area.', h: H.empty }]);
      return;
    }
    const place = (q) => {
      const stem = q.crop.stem ? regionOps(q.crop.stem) : [];
      const parts = [...stem, ...regionOps(q.crop.question)];
      const reserve = headingPending.reduce((a, o) => a + o.h, 0);
      index.qPages[q.id] = qp.placeItem(chunks(questionLabel(q), parts, [], q.id, reserve), headingPending);
      headingPending = [];
    };
    [...sec.mcq, ...sec.written].forEach(place);
    if ((sec.skills || []).length) {
      headingPending.push({ t: 'subheading', text: SKILLS_HEADING, h: H.sub });
      sec.skills.forEach(place);
    }
  });

  // ---- marking instructions ----
  const mp = new Pager(qp.next, 'mi');
  index.miStart = mp.page.n;
  mp.place([{ t: 'title', text: 'Marking instructions', h: 34 }]);
  booklet.sections.forEach((sec, si) => {
    const heading = { t: 'heading', text: `Section ${si + 1} — ${sec.name}`, h: H.heading };
    if (sec.empty) {
      const p = mp.placeItem([[{ t: 'empty', text: 'No questions in this section.', h: H.empty }]], [heading]);
      index.miSectionPage.push(p[0]);
      return;
    }
    let keep = [heading];
    const reserve = () => keep.reduce((a, o) => a + o.h, 0);
    const placed = (p) => { if (keep.some((o) => o.t === 'heading')) index.miSectionPage.push(p); keep = []; };
    const mcqTable = (qs) => {
      const rows = qs.map((q) => ({ label: questionLabel(q), answer: q.mcqAnswer || '?', id: q.id }));
      const table = { t: 'answers', rows, h: H.row * (rows.length + 1) + 6 };
      const p = mp.placeItem([[{ t: 'sublabel', text: 'Multiple choice answers', h: H.label }, table]], keep);
      for (const q of qs) index.miPage[q.id] = p[0];
      placed(p[0]);
    };
    const writtenMI = (q) => {
      const extra = [];
      if (q.crop.omit_notes && q.crop.omit_notes.length) {
        const used = q.marksUsed ?? q.marks;
        extra.push({ t: 'note', text: `${q.crop.omit_notes.join(' ')} This question is worth ${used} mark${used === 1 ? '' : 's'} here.`, h: H.note });
      }
      const p = mp.placeItem(chunks(questionLabel(q), regionOps(q.crop.mi || []), extra, q.id, reserve()), keep);
      index.miPage[q.id] = p[0];
      placed(p[0]);
    };
    if (sec.mcq.length) mcqTable(sec.mcq);
    sec.written.forEach(writtenMI);
    const sk = sec.skills || [];
    if (sk.length) {
      keep.push({ t: 'subheading', text: SKILLS_HEADING, h: H.sub });
      const skm = sk.filter((q) => q.type === 'MCQ');
      if (skm.length) mcqTable(skm);
      sk.filter((q) => q.type !== 'MCQ').forEach(writtenMI);
    }
  });

  // footer references: every MI page needed by the questions on a question page
  for (const sec of booklet.sections) {
    for (const q of sectionQuestions(sec)) {
      for (const n of index.qPages[q.id]) qp.pages.find((p) => p.n === n).refs.add(index.miPage[q.id]);
    }
  }
  const pages = [...qp.pages, ...mp.pages];
  if (pages.some((p) => !p.ops.length)) throw new Error('Layout produced an empty page.');
  for (const p of pages) p.refs = [...p.refs].sort((a, b) => a - b);
  const total = pages.length ? pages[pages.length - 1].n : FRONT;
  let next = total + 1;
  for (const a of booklet.appendices || []) { index.appendixStart.push(next); next += a.pages; }
  return { frontPages: FRONT, pages, index, total, grandTotal: next - 1 };
}

export function refText(refs) {
  if (!refs.length) return '';
  if (refs.length === 1) return `Marking instructions: page ${refs[0]}`;
  const contiguous = refs[refs.length - 1] - refs[0] === refs.length - 1;
  if (contiguous) return `Marking instructions: pages ${refs[0]}–${refs[refs.length - 1]}`;
  return `Marking instructions: pages ${refs.slice(0, -1).join(', ')} and ${refs[refs.length - 1]}`;
}
