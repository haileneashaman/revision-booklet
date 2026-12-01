"""Build crops.json for every question in the mapping workbook.

Usage (from the repo root):
    tools/.venv/bin/python tools/crops/build_manifest.py <pack folder> <mapping.xlsx> <crops.json>

Re-running keeps the review status ("approved" / "flagged") and comment of any
question whose regions have not changed, so Brian never re-checks an unchanged crop.
Questions on the Excluded sheet are never included.

crops.json format (one entry per bank Question ID):
    question: list of regions and notes, in print order
    stem:     regions for a shared-stem introduction (shared-stem groups only)
    mi:       marking-instruction regions and notes (written questions only)
    mcq_answer: answer letter(s) (MCQs only; the app builds the answer table)
    omit_notes: notes for omitted parts
    status:   pending / approved / flagged
    problems: anything the finder could not resolve (must be empty before approval)

A region is {file, page, bbox: [x0, top, x1, bottom], masks: [[x0, top, x1, bottom], ...], landscape}
in PDF points from the top-left of the page. Masks are painted white over the region.
A note is {note: "[Part (b) not included]"}.
"""
import json, logging, os, sys
import openpyxl
logging.disable(logging.WARNING)   # pdfminer colour warnings are harmless noise

sys.path.insert(0, os.path.dirname(__file__))
from cropkit import Docs, question_regions, mi_regions

AUDIT_KEYS = ('warn', 'audit_outside', 'audit_mask_clash')


def read_rows(xlsx):
    wb = openpyxl.load_workbook(xlsx, data_only=True)
    excluded = set()
    if 'Excluded' in wb.sheetnames:
        for r in list(wb['Excluded'].iter_rows(values_only=True))[1:]:
            if r and r[0]:
                excluded.add(str(r[0]).strip())
    rows = []
    for ws in wb.worksheets:
        vals = list(ws.iter_rows(values_only=True))
        if not vals or 'Question ID' not in vals[0] or 'Paper file' not in vals[0]:
            continue                                         # detect year sheets by header row
        h = vals[0]
        for r in vals[1:]:
            d = dict(zip(h, r))
            qid = str(d.get('Question ID') or '').strip()
            if qid and qid not in excluded:
                d['Question ID'] = qid
                d['_sheet'] = ws.title
                rows.append(d)
    return rows, excluded


def build_entry(docs, d):
    n = int(d['Question'])
    q, stem, notes, probs = question_regions(
        docs, d['Paper file'], n, int(d['Paper page from']), int(d['Paper page to']),
        omit=d.get('Omit parts'), stem_group=bool(d.get('Shared stem')))
    e = dict(sheet=d['_sheet'], type=d['Type'], marks=d['Marks'], question=q, omit_notes=notes,
             problems=probs)
    if d.get('Shared stem'):
        e['stem_group'] = d['Shared stem']
        e['stem'] = stem
    if d['Type'] == 'Written':
        mi, mprobs = mi_regions(docs, d['MI file'], n, int(d['MI page from']), int(d['MI page to']),
                                omit=d.get('Omit parts'))
        e['mi'] = mi
        e['problems'] += mprobs
        if not mi:
            e['problems'].append('no marking instruction regions found')
    else:
        e['mcq_answer'] = d.get('MCQ answer')
        if not e['mcq_answer']:
            e['problems'].append('no MCQ answer in workbook')
    if not q:
        e['problems'].append('no question regions found')
    # lift region audits into problems
    for r in e.get('stem', []) + q + e.get('mi', []):
        if 'bbox' not in r:
            continue
        if r['audit_outside']:
            e['problems'].append(f'{r["file"]} p{r["page"]}: content outside box {r["audit_outside"][:2]}')
        if r['audit_mask_clash']:
            e['problems'].append(f'{r["file"]} p{r["page"]}: mask touches content {r["audit_mask_clash"][:2]}')
    return e


def strip(e):
    """Regions without audit fields: what the app reads and what review status is tied to."""
    def clean(rs):
        return [{k: v for k, v in r.items() if k not in AUDIT_KEYS} for r in rs]
    out = {k: v for k, v in e.items() if k not in ('question', 'stem', 'mi')}
    for k in ('question', 'stem', 'mi'):
        if k in e:
            out[k] = clean(e[k])
    return out


def geometry(e):
    return json.dumps({k: e.get(k) for k in ('question', 'stem', 'mi')}, sort_keys=True)


def main(pack, xlsx, out):
    rows, excluded = read_rows(xlsx)
    old = json.load(open(out)) if os.path.exists(out) else {}
    docs = Docs(pack)
    res, kept = {}, 0
    for d in rows:
        e = strip(build_entry(docs, d))
        prev = old.get(d['Question ID'])
        if prev and geometry(prev) == geometry(e) and prev.get('status') in ('approved', 'flagged'):
            e['status'] = prev['status']
            e['comment'] = prev.get('comment', '')
            kept += 1
        else:
            e['status'] = 'pending'
            e['comment'] = ''
        res[d['Question ID']] = e
    json.dump(res, open(out, 'w'), indent=1)
    probs = {k: v['problems'] for k, v in res.items() if v['problems']}
    print(f'{len(res)} questions ({len(excluded)} excluded), review status kept for {kept}, '
          f'{len(probs)} with problems')
    for k, v in probs.items():
        print(f'  {k}: ' + ' | '.join(v))


if __name__ == '__main__':
    main(*sys.argv[1:4])
