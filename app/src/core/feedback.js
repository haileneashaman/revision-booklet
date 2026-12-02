// Feedback page (Forms mode) and instructions page (Manual mode), brief section 10.5.
// Text comes from fixed rules and templates on this device: no AI and no numbers.
// Lines that mention a part of the booklet are left out when that part is switched off.

const SKILL = {
  K: { good: 'remembering key facts' },
  C: { good: 'calculations', weak: 'do calculations',
    tip: 'In calculation questions, write down each step of your working and check your answer has the right units.' },
  D: { good: 'reading information from graphs and tables', weak: 'read information from graphs and tables',
    tip: 'When using a graph or table, quote the exact numbers and units from it in your answer.' },
  G: { good: 'drawing graphs and tables', weak: 'draw graphs and tables',
    tip: 'When drawing a graph, label both axes with units, use most of the grid and plot points carefully.' },
  E: { good: 'planning and evaluating experiments', weak: 'plan or evaluate experiments',
    tip: 'For experiment questions, say which variable to change, which to keep the same, and why repeats make results more reliable.' },
  X: { good: 'longer written answers', weak: 'write longer answers',
    tip: 'For longer answers, plan your points first. Each correct point usually earns one mark.' },
};
export const STRONG = 0.25;          // a key area or skill type is a strength at 25% lost or less
export const WEAK_SKILL = 0.4;       // a skill type needs work at 40% lost or more (and at least 2 marks)

const WORDS = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const list = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** Marks available and lost per skill tag, from the pupil's answered prelim rows. */
export function skillScores(pupil, prelim) {
  const out = {};
  for (const r of prelim) {
    const v = pupil.scores[r.id];
    if (v === null || v === undefined) continue;
    for (const t of r.skills || []) {
      const s = (out[t] ||= { available: 0, lost: 0 });
      s.available += r.marks;
      s.lost += r.marks - v;
    }
  }
  return out;
}

/**
 * The feedback page for one pupil.
 * diagnosis: {targets, development, consolidation, scores}; kaName(code) -> name; guides: [{name, title, file}];
 * include: {checklist, plan, mi, appendices}; sections: the booklet's sections ({ka, focus}), for the wording
 * Returns {title, blocks: [{heading, text | list}], parts: {strongKAs, strongSkills, weakSkills, notCovered}}
 */
export function buildFeedback(pupil, prelim, diagnosis, kaName, guides, include, sections = null) {
  const scores = Object.entries(diagnosis.scores || {});
  const secs = sections || (diagnosis.targets || []).map((ka) => ({ ka, focus: 'development' }));
  const bookStrong = secs.filter((s) => s.focus === 'strength').map((s) => s.ka);
  const bookDev = secs.filter((s) => s.focus !== 'strength').map((s) => s.ka);
  // areas for development: what the development rules pick, never a key area this booklet treats as a strength
  const targets = (diagnosis.development || diagnosis.targets || []).filter((c) => !bookStrong.includes(c));
  const notCovered = targets.filter((c) => !bookDev.includes(c));
  const skills = skillScores(pupil, prelim);
  const blanks = (pupil.missing || []).length;

  const strongKAs = bookStrong.length ? bookStrong.slice(0, 3) : scores
    .filter(([c, s]) => !targets.includes(c) && s.available >= 3 && s.pctLost <= STRONG)
    .sort((a, b) => a[1].pctLost - b[1].pctLost || b[1].available - a[1].available)
    .slice(0, 3).map(([c]) => c);
  const strongSkills = Object.entries(skills)
    .filter(([t, s]) => SKILL[t] && s.available >= 4 && s.lost / s.available <= STRONG).map(([t]) => t).slice(0, 2);
  const weakSkills = Object.entries(skills)
    .filter(([t, s]) => t !== 'K' && SKILL[t]?.weak && s.lost >= 2 && s.lost / s.available >= WEAK_SKILL)
    .sort((a, b) => b[1].lost - a[1].lost).map(([t]) => t).slice(0, 2);

  const strengths = [];
  const these = strongKAs.length === 1 ? 'this topic' : 'these topics';
  if (bookStrong.length && diagnosis.consolidation) {
    strengths.push(`Your best ${strongKAs.length === 1 ? 'topic was' : 'topics were'} ${list(strongKAs.map(kaName))}. This booklet gives you more practice on ${these} so you can build on them.`);
  } else if (bookStrong.length) {
    strengths.push(`You did well in ${list(strongKAs.map(kaName))}. You answered most of these questions correctly, which shows you understand ${these}. This booklet helps you keep ${these} sharp.`);
  } else if (strongKAs.length) {
    strengths.push(`You did well in ${list(strongKAs.map(kaName))}. You answered most of these questions correctly, which shows you understand ${strongKAs.length === 1 ? 'this topic' : 'these topics'}.`);
  } else {
    const best = scores.filter(([, s]) => s.available >= 3).sort((a, b) => a[1].pctLost - b[1].pctLost)[0];
    if (best) strengths.push(`Your best topic was ${kaName(best[0])}, where you picked up more of the marks than anywhere else.`);
  }
  if (strongSkills.length) strengths.push(`You were also good at ${list(strongSkills.map((t) => SKILL[t].good))}.`);
  if (!blanks) strengths.push('You attempted every question, which is a good habit.');

  const development = [];
  const top = targets.slice(0, 3).map(kaName), more = targets.slice(3).map(kaName);
  if (top.length) {
    const covered = targets.filter((c) => bookDev.includes(c));
    const where = !covered.length ? ''
      : covered.length === targets.length ? ` Your booklet has a section for ${targets.length === 1 ? 'it' : 'each one'}.`
        : targets.slice(0, covered.length).every((c, i) => c === covered[i])          // the booklet covers the first few listed
          ? ` Your booklet has a section for ${covered.length === 1 ? 'the first' : `each of the first ${WORDS[covered.length] || covered.length}`} of these.`
          : ` Your booklet has ${covered.length === 1 ? 'a section' : 'sections'} for ${list(covered.map(kaName))}.`;
    development.push(`The topics where you lost the most marks were ${list(top)}.${more.length ? ` You also lost marks in ${list(more)}.` : ''}${where}`);
  }
  if (weakSkills.length) development.push(`Across the paper, you found it harder to ${list(weakSkills.map((t) => SKILL[t].weak))}.`);
  if (blanks) development.push(`You left ${blanks === 1 ? 'one question' : `${WORDS[blanks] || 'several'} questions`} blank.`);
  if (!development.length) development.push(`You did well across the whole paper.${bookStrong.length ? '' : ' This booklet will stretch you further.'}`);

  const actions = ['Work through the sections of this booklet in order, starting with Section 1.'];
  if (include.mi) {
    actions.push(`Mark your own answers with the marking instructions at the back. This helps you learn the answers examiners expect.${include.checklist ? ' Then write your score in the target checklist.' : ''}`);
  }
  for (const t of weakSkills) actions.push(SKILL[t].tip);
  if (include.appendices && (guides || []).some((g) => g.file)) actions.push('Where a question has a Skills support link, read that guide at the back of this booklet first.');
  if (blanks) actions.push('In the exam, answer every question, even if you are unsure. A partly correct answer can still get marks.');
  if (include.plan) actions.push(`Follow your revision plan.${include.checklist ? ' When a section is finished, rate your confidence again and go back to any section you rated 1 or 2.' : ''}`);
  else if (include.checklist) actions.push('When a section is finished, rate your confidence again and go back to any section you rated 1 or 2.');
  if (notCovered.length) actions.push(`Ask your teacher for practice on ${list(notCovered.map(kaName))}, as this booklet does not cover ${notCovered.length === 1 ? 'it' : 'them'}.`);
  actions.push('Talk to your teacher about anything you are unsure of, and ask them if you need more questions.');

  return {
    kind: 'feedback', title: 'Feedback',
    blocks: [
      { heading: 'Strengths', text: strengths.join(' ') },
      { heading: 'Areas for development', text: development.join(' ') },
      { heading: 'Action points', list: actions },
    ],
    parts: { strongKAs, strongSkills, weakSkills, notCovered },
  };
}

/** The Manual-mode instructions page. include: {checklist, plan, mi, appendices}; guides: the booklet has skills guides */
export function buildInstructions(include, guides = false) {
  const steps = [
    'Work through the sections in order, or start with the section your teacher tells you to.',
    'Answer each question fully, as you would in the exam. Show your working in calculations.',
  ];
  if (include.appendices && guides) steps.push('Where a question has a Skills support link, read that guide at the back of this booklet first.');
  if (include.mi) {
    steps.push('Mark your own answers with the marking instructions at the back. This helps you learn the answers examiners expect.');
    if (include.checklist) steps.push('Write your score for each question in the target checklist, and circle your confidence for each key area.');
    steps.push('For any question you got wrong, read the marking instructions again and work out where the marks come from.');
  }
  if (include.plan) steps.push(`Follow the revision plan${include.checklist ? ', and go back to any section you rated 1 or 2 for confidence' : ''}.`);
  steps.push('Talk to your teacher about anything you are unsure of, and ask them if you need more questions.');
  return {
    kind: 'instructions', title: 'How to use this booklet',
    blocks: [
      { heading: 'About this booklet', text: `This booklet has past paper questions for the key areas ${include.contents ? 'listed in the contents' : 'in its sections'}. Each section covers one key area. ` +
        'Multiple choice questions come first, then written questions, then skills questions set in the context of that key area.' +
        (include.mi ? ' The marking instructions are at the back.' : '') +
        (include.appendices && guides ? ' Skills guides are at the very end.' : '') },
      { heading: 'How to use it', list: steps },
      { heading: 'Exam technique', list: ['C', 'D', 'E', 'X'].map((t) => SKILL[t].tip) },
    ],
  };
}
