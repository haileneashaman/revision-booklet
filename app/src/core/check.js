// Automated page-reference check (brief section 10.5): every footer reference must
// land on the marking-instruction page that holds that question, and every contents
// entry must point at the page where its section starts.
import { PAGE, CH, sectionQuestions } from './layout.js';

export function checkLayout(layout, booklet) {
  const errors = [];
  const byN = new Map(layout.pages.map((p) => [p.n, p]));
  const hasLabel = (p, id) => p.ops.some((o) => (o.t === 'label' && o.qid === id) || (o.t === 'answers' && o.rows.some((r) => r.id === id)));

  const mi = layout.index.include?.mi !== false;
  booklet.sections.forEach((sec, si) => {
    const want = `Section ${si + 1} — ${sec.name}`;
    const sp = byN.get(layout.index.sectionPage[si]);
    if (!sp || sp.kind !== 'questions' || !sp.ops.some((o) => o.t === 'heading' && o.text === want))
      errors.push(`Contents: "${want}" does not point at its first question page.`);
    const mp = byN.get(layout.index.miSectionPage[si]);
    if (mi && (!mp || mp.kind !== 'mi' || !mp.ops.some((o) => o.t === 'heading' && o.text === want)))
      errors.push(`Contents: marking instructions for "${want}" do not point at the right page.`);
    if (!mi && layout.pages.some((p) => p.kind === 'mi' || p.refs.length)) errors.push('Marking instructions are switched off but still appear.');

    for (const q of sectionQuestions(sec)) {
      const qt = layout.index.qTop[q.id];
      if (!qt || qt.n !== (layout.index.qPages[q.id] || [])[0]) errors.push(`${q.id}: link target in the questions is wrong.`);
      if (!mi) { if (!(layout.index.qPages[q.id] || []).length) errors.push(`${q.id}: not placed in the questions.`); continue; }
      const target = layout.index.miPage[q.id];
      if (layout.index.miTop[q.id]?.n !== target) errors.push(`${q.id}: link target in the marking instructions is wrong.`);
      const tp = byN.get(target);
      if (!tp || tp.kind !== 'mi' || !hasLabel(tp, q.id)) errors.push(`${q.id}: marking instructions are not on page ${target}.`);
      const qpages = layout.index.qPages[q.id] || [];
      if (!qpages.length) errors.push(`${q.id}: not placed in the questions.`);
      for (const n of qpages) {
        const p = byN.get(n);
        if (!p || p.kind !== 'questions') errors.push(`${q.id}: page ${n} is not a question page.`);
        else if (!p.refs.includes(target)) errors.push(`${q.id}: footer on page ${n} does not mention page ${target}.`);
      }
      if (qpages.length && !hasLabel(byN.get(qpages[0]), q.id)) errors.push(`${q.id}: label missing on page ${qpages[0]}.`);
    }
  });
  // nothing runs past the bottom margin (region heights include a 4 pt gap)
  for (const p of layout.pages) {
    for (const o of p.ops) {
      if (o.y + o.h > PAGE.MT + CH + 4.5) errors.push(`Page ${p.n}: ${o.t} runs past the bottom margin.`);
    }
  }
  // every page number is used exactly once, in order
  layout.pages.forEach((p, i) => { if (p.n !== layout.frontPages + 1 + i) errors.push(`Page numbering breaks at page ${p.n}.`); });
  // skills guides: each starts after the last booklet page, and every "Back to your questions" entry has a target
  for (const [name, n] of Object.entries(layout.index.guideStart || {})) {
    if (!(n > layout.total && n <= layout.grandTotal)) errors.push(`Skills guide ${name}: start page ${n} is outside the guides.`);
    for (const q of layout.index.guideQs[name] || []) {
      if (!layout.index.qTop[q.id]) errors.push(`Skills guide ${name}: ${q.id} has no page to link back to.`);
    }
  }
  if (mi && layout.index.miStart !== layout.pages.find((p) => p.kind === 'mi')?.n) errors.push('Contents: marking instructions start page is wrong.');
  return errors;
}
