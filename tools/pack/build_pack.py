"""Build a bank pack ZIP (brief section 5) from the mapping workbook, crops.json and papers.

Usage (from the repo root):
    tools/.venv/bin/python tools/pack/build_pack.py <papers folder> <mapping.xlsx> <crops.json> <out.zip> \
        --subject Biology --level "National 5" --version 2026.1 [--appendices <guides folder>]

The pack holds SQA papers: share it through Teams only, never commit it.

pack.json is generated from the workbook:
    subject, level, display_name, version, built
    key_areas: [{code, name, unit}] in course order (Key Areas sheet order)
    units: [{name, key_areas: [codes]}]
    current_course_sheets: paper sheets marked "current course" on the Papers sheet
    papers: [{sheet, current, total_marks}]
    guides: [{name, title, file}]  skills guides (brief 10.7), from tools/guides/guides.json, only files that exist;
            questions link to them by name in the mapping workbook's "Skills guides" column
Only crops with status "approved" are put in the pack; the build stops if any
question in the workbook is not approved.
"""
import argparse, datetime, json, os, sys, zipfile
import openpyxl

GUIDES = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'guides', 'guides.json')))


def read_key_areas(wb):
    ws = wb['Key Areas']
    rows = list(ws.iter_rows(values_only=True))
    h = rows[0]
    kas = []
    for r in rows[1:]:
        d = dict(zip(h, r))
        if d.get('Code'):
            kas.append(dict(code=str(d['Code']).strip(), name=str(d['Key area']).strip(),
                            unit=str(d['Unit']).strip()))
    return kas


def read_papers(wb):
    ws = wb['Papers']
    rows = list(ws.iter_rows(values_only=True))
    h = rows[0]
    out = []
    for r in rows[1:]:
        d = dict(zip(h, r))
        if not d.get('Sheet'):
            continue
        version = str(d.get('Paper code / course version') or '')
        out.append(dict(sheet=str(d['Sheet']), current='current' in version.lower(),
                        total_marks=d.get('Paper total marks')))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('papers')
    ap.add_argument('mapping')
    ap.add_argument('crops')
    ap.add_argument('out')
    ap.add_argument('--subject', required=True)
    ap.add_argument('--level', required=True)
    ap.add_argument('--version', required=True)
    ap.add_argument('--appendices')
    a = ap.parse_args()

    wb = openpyxl.load_workbook(a.mapping, data_only=True)
    kas = read_key_areas(wb)
    papers = read_papers(wb)
    crops = json.load(open(a.crops))

    not_ok = [q for q, e in crops.items() if e.get('status') != 'approved' or e.get('problems')]
    if not_ok:
        sys.exit(f'{len(not_ok)} questions are not approved, e.g. {not_ok[:5]}. Review them first.')

    units = []
    for k in kas:
        if not units or units[-1]['name'] != k['unit']:
            units.append(dict(name=k['unit'], key_areas=[]))
        units[-1]['key_areas'].append(k['code'])

    guides = [g for g in GUIDES if a.appendices and os.path.exists(os.path.join(a.appendices, g['file']))]
    names = {g['name'] for g in GUIDES}
    unknown = set()
    for ws in wb.worksheets:
        h = [c.value for c in ws[1]]
        if 'Skills guides' not in h or 'Paper file' not in h:
            continue
        for row in ws.iter_rows(min_row=2, values_only=True):
            for n in str(row[h.index('Skills guides')] or '').split(';'):
                if n.strip() and n.strip() not in names:
                    unknown.add(n.strip())
    if unknown:
        sys.exit(f'Unknown names in the Skills guides column: {sorted(unknown)}. Use the names in tools/guides/guides.json.')

    pack = dict(subject=a.subject, level=a.level, display_name=f'{a.level} {a.subject}',
                version=a.version, built=datetime.date.today().isoformat(),
                key_areas=kas, units=units,
                current_course_sheets=[p['sheet'] for p in papers if p['current']],
                papers=papers, guides=guides)

    files = sorted({r['file'] for e in crops.values()
                    for r in e.get('stem', []) + e['question'] + e.get('mi', []) if 'file' in r})
    missing = [f for f in files if not os.path.exists(os.path.join(a.papers, f))]
    if missing:
        sys.exit(f'Missing paper files: {missing}')

    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    with zipfile.ZipFile(a.out, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('pack.json', json.dumps(pack, indent=1))
        z.write(a.mapping, 'mapping.xlsx')
        z.writestr('crops.json', json.dumps(crops))
        for f in files:
            z.write(os.path.join(a.papers, f), f'papers/{f}', compress_type=zipfile.ZIP_STORED)
        for g in guides:
            z.write(os.path.join(a.appendices, g['file']), f'appendices/{g["file"]}', compress_type=zipfile.ZIP_STORED)
    print(f'{a.out}: {len(crops)} questions, {len(files)} papers, {len(guides)} skills guides, '
          f'{os.path.getsize(a.out) / 1e6:.1f} MB')
    print(f'current-course papers: {pack["current_course_sheets"]}')


if __name__ == '__main__':
    main()
