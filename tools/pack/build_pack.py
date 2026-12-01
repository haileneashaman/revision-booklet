"""Build a bank pack ZIP (brief section 5) from the mapping workbook, crops.json and papers.

Usage (from the repo root):
    tools/.venv/bin/python tools/pack/build_pack.py <papers folder> <mapping.xlsx> <crops.json> <out.zip> \
        --subject Biology --level "National 5" --version 2026.1 [--appendices <folder>]

The pack holds SQA papers: share it through Teams only, never commit it.

pack.json is generated from the workbook:
    subject, level, display_name, version, built
    key_areas: [{code, name, unit}] in course order (Key Areas sheet order)
    units: [{name, key_areas: [codes]}]
    current_course_sheets: paper sheets marked "current course" on the Papers sheet
    papers: [{sheet, current, total_marks}]
    appendices: {skill tag: file in appendices/}  (only files that exist)
Only crops with status "approved" are put in the pack; the build stops if any
question in the workbook is not approved.
"""
import argparse, datetime, json, os, sys, zipfile
import openpyxl

APPENDIX_TAGS = {
    'C': 'calculations.pdf',
    'E': 'experimental_design.pdf',
    'D': 'data_and_graphs.pdf',
    'G': 'data_and_graphs.pdf',
    'X': 'extended_response.pdf',
}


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

    appendices = {}
    if a.appendices:
        for tag, f in APPENDIX_TAGS.items():
            if os.path.exists(os.path.join(a.appendices, f)):
                appendices[tag] = f

    pack = dict(subject=a.subject, level=a.level, display_name=f'{a.level} {a.subject}',
                version=a.version, built=datetime.date.today().isoformat(),
                key_areas=kas, units=units,
                current_course_sheets=[p['sheet'] for p in papers if p['current']],
                papers=papers, appendices=appendices)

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
        for f in sorted(set(appendices.values())):
            z.write(os.path.join(a.appendices, f), f'appendices/{f}', compress_type=zipfile.ZIP_STORED)
    print(f'{a.out}: {len(crops)} questions, {len(files)} papers, {len(appendices)} appendix tags, '
          f'{os.path.getsize(a.out) / 1e6:.1f} MB')
    print(f'current-course papers: {pack["current_course_sheets"]}')


if __name__ == '__main__':
    main()
