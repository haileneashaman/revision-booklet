// Booklet layout (brief section 10.5). Works out every page before anything is drawn,
// so contents entries and "Marking instructions: page X" footers are known in advance.
// Units are PDF points, measured from the top-left of an A4 page.

export const PAGE = { W: 595.28, H: 841.89, ML: 36, MR: 36, MT: 40, MB: 56 };
export const CW = PAGE.W - PAGE.ML - PAGE.MR;
export const CH = PAGE.H - PAGE.MT - PAGE.MB;

const H = { heading: 30, sub: 26, label: 20, note: 16, regionGap: 4, itemGap: 12, row: 18, empty: 24 };
export const SKILLS_HEADING = 'Skills in context';
/** Balanced booklets group their sections (brief 10.5). */
export const GROUP_LABEL = { development: 'Areas for development', strength: 'Strengths' };
/** The group label to print before section si, or null. */
export const groupStart = (booklet, si) => {
  if (!booklet.grouped) return null;
  const s = booklet.sections;
  return si === 0 || s[si].focus !== s[si - 1].focus ? GROUP_LABEL[s[si].focus || 'development'] : null;
};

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

/** Target checklist (brief 10.5): one table per key area, a row per question (MCQs share one row). */
export const CHECK = { firstTop: 88, nextTop: 38, glabel: 24, title: 24, header: 18, row: 18, group: 16, total: 22, gap: 16 };
const checkRowH = (r) => (r.k === 'group' ? CHECK.group : CHECK.row);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

export function checklistTables(sections, booklet = null) {
  const mark = (q) => q.marksUsed ?? q.marks ?? 0;
  return sections.map((sec, si) => {
    const rows = [];
    const add = (qs) => {
      const m = qs.filter((q) => q.type === 'MCQ');
      if (m.length) rows.push({ k: 'mcq', label: `Multiple choice (${plural(m.length, 'question')})`, max: m.length, q: m[0] });
      for (const q of qs.filter((x) => x.type !== 'MCQ')) rows.push({ k: 'q', label: questionLabel(q), max: mark(q), q });
    };
    add([...sec.mcq, ...sec.written]);
    if ((sec.skills || []).length) { rows.push({ k: 'group', label: SKILLS_HEADING }); add(sec.skills); }
    if (!rows.length) rows.push({ k: 'empty', label: 'No further past paper questions for this key area.' });
    return { si, name: sec.name, rows, total: rows.reduce((a, x) => a + (x.max || 0), 0), groupLabel: booklet ? groupStart(booklet, si) : null };
  });
}

/** Checklist tables placed on pages. A table that does not fit moves to a new page; a very long one splits by rows. */
export function paginateChecklist(tables) {
  const pages = [];
  let cur = [], top = PAGE.MT + CHECK.firstTop;
  const bottom = PAGE.MT + CH;
  const newPage = () => { pages.push(cur); cur = []; top = PAGE.MT + CHECK.nextTop; };
  for (const t of tables) {
    const gl = t.groupLabel ? CHECK.glabel : 0;
    const full = gl + CHECK.title + CHECK.header + t.rows.reduce((a, x) => a + checkRowH(x), 0) + CHECK.total;
    if (top + full > bottom && cur.length) newPage();
    let i = 0, first = true;
    for (;;) {
      const g = first ? gl : 0;
      const avail = bottom - top - g - CHECK.title - CHECK.header;
      let h = 0, j = i;
      while (j < t.rows.length && h + checkRowH(t.rows[j]) + (j === t.rows.length - 1 ? CHECK.total : 0) <= avail) { h += checkRowH(t.rows[j]); j++; }
      if (j === i) {
        if (cur.length) { newPage(); continue; }
        h = checkRowH(t.rows[i]); j = i + 1;                       // never stall
      }
      const last = j >= t.rows.length;
      const block = { si: t.si, name: t.name, rows: t.rows.slice(i, j), total: t.total, top, cont: !first, last,
        groupLabel: g ? t.groupLabel : null, h: g + CHECK.title + CHECK.header + h + (last ? CHECK.total : 0) };
      cur.push(block);
      top += block.h + CHECK.gap;
      if (last) break;
      newPage(); i = j; first = false;
    }
  }
  if (cur.length) pages.push(cur);
  return pages;
}

/**
 * Front matter: title (1), then each part that is switched on: feedback or instructions page, target checklist,
 * revision plan, contents.
 * booklet.include: {checklist, plan, contents, mi} (default all on).
 * booklet.studyPlan: {weeks} or null; booklet.appendices: [{title, pages}] added at the end.
 */
export function layoutBooklet(booklet) {
  const inc = { checklist: true, plan: true, contents: true, mi: true, ...(booklet.include || {}) };
  const checklist = inc.checklist ? paginateChecklist(checklistTables(booklet.sections, booklet)) : [];
  const planPages = inc.plan && booklet.studyPlan && booklet.studyPlan.weeks.length ? paginatePlan(booklet.studyPlan.weeks).length : 0;
  let n = 2;
  const frontSheetPage = booklet.frontSheet ? n++ : null;       // feedback (Forms) or instructions (Manual)
  const checklistStart = checklist.length ? n : null; n += checklist.length;
  const planStart = planPages ? n : null; n += planPages;
  const contentsPage = inc.contents ? n : null; if (inc.contents) n++;
  const FRONT = n - 1;
  const index = { qPages: {}, miPage: {}, qTop: {}, miTop: {}, sectionPage: [], miSectionPage: [], miStart: null,
    frontSheetPage, checklistStart, checklistPages: checklist.length, checklist, planStart, planPages, contentsPage, appendixStart: [], include: inc };

  // ---- questions ----
  const qp = new Pager(FRONT + 1, 'questions');
  booklet.sections.forEach((sec, si) => {
    if (si > 0 || !qp.fresh) qp.newPage();
    index.sectionPage.push(qp.page.n);
    const heading = { t: 'heading', text: `Section ${si + 1} — ${sec.name}`, h: H.heading };
    const group = groupStart(booklet, si);
    let headingPending = group ? [{ t: 'group', text: group, h: 24 }, heading] : [heading];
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
  const mp = inc.mi ? new Pager(qp.next, 'mi') : null;
  if (mp) {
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

  }

  // footer references: every MI page needed by the questions on a question page
  if (mp) for (const sec of booklet.sections) {
    for (const q of sectionQuestions(sec)) {
      for (const n of index.qPages[q.id]) qp.pages.find((p) => p.n === n).refs.add(index.miPage[q.id]);
    }
  }
  const pages = [...qp.pages, ...(mp ? mp.pages : [])];
  // link targets: where each question's label sits, in the questions and in the marking instructions
  for (const p of pages) for (const o of p.ops) {
    const map = p.kind === 'questions' ? index.qTop : index.miTop;
    if (o.t === 'label' && o.qid && !(o.qid in map)) map[o.qid] = { n: p.n, y: o.y };
    if (o.t === 'answers') o.rows.forEach((r, i) => { if (!(r.id in index.miTop)) index.miTop[r.id] = { n: p.n, y: o.y + H.row * (i + 1) }; });
  }
  if (pages.some((p) => !p.ops.length)) throw new Error('Layout produced an empty page.');
  for (const p of pages) p.refs = [...p.refs].sort((a, b) => a - b);
  const total = pages.length ? pages[pages.length - 1].n : FRONT;
  let next = total + 1;
  // skills guides: where each starts, and the questions in this booklet that link to it (print order)
  index.guideStart = {};
  index.guideQs = {};
  for (const a of booklet.appendices || []) {
    index.appendixStart.push(next);
    if (a.name) {
      index.guideStart[a.name] = next;
      index.guideQs[a.name] = booklet.sections.flatMap((sec) => (sec.empty ? [] : sectionQuestions(sec)))
        .filter((q) => (q.guides || []).includes(a.name)).map((q) => ({ id: q.id, label: questionLabel(q) }));
    }
    next += a.pages;
  }
  return { frontPages: FRONT, pages, index, total, grandTotal: next - 1 };
}

/** Footer pieces: text, with each page number as its own piece so it can be a link. */
export function refParts(refs) {
  if (!refs.length) return [];
  if (refs.length === 1) return [{ s: 'Marking instructions: page ' }, { s: String(refs[0]), n: refs[0] }];
  const out = [{ s: 'Marking instructions: pages ' }];
  refs.forEach((n, i) => {
    if (i) out.push({ s: i === refs.length - 1 ? ' and ' : ', ' });
    out.push({ s: String(n), n });
  });
  return out;
}
export const refText = (refs) => refParts(refs).map((x) => x.s).join('');
