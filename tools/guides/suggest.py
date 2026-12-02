"""Suggest skills guides for each bank question (brief section 10.7), for Brian to review.

Usage (from the repo root):
    tools/.venv/bin/python tools/guides/suggest.py <papers folder> <mapping.xlsx> <crops.json> <out.xlsx>

Reads the text inside each question's approved crop (and its shared stem), applies keyword
rules and writes a review workbook. Nothing is changed in the mapping workbook: once Brian has
checked the "Approved guides" column, those values go into the new "Skills guides" column.

The review workbook quotes SQA question text: keep it in the git-ignored work folder.
"""
import json, logging, os, re, sys
logging.disable(logging.WARNING)
import openpyxl, pdfplumber
from openpyxl.styles import Font, PatternFill, Alignment
from openpyxl.worksheet.datavalidation import DataValidation

HERE = os.path.dirname(os.path.abspath(__file__))
GUIDES = json.load(open(os.path.join(HERE, 'guides.json')))
NAMES = [g['name'] for g in GUIDES]

DRAW = r'(construct|draw|plot|complete|present)'
# (guide, test(text, tags) -> matched words or None). Order is the order suggestions are listed in.
def find(pattern, t):
    m = re.search(pattern, t)
    return m.group(0) if m else None

RULES = [
    ('Percentage change', lambda t, k: find(r'percentage (increase|decrease|change|gain|loss)', t)),
    ('Average change', lambda t, k: find(r'average (rate of )?(increase|decrease|change|growth)', t)),
    ('Average', lambda t, k: None if re.search(r'average (rate of )?(increase|decrease|change|growth)', t)
        else find(r'\b(average|mean)\b', t)),
    ('Percentage of a quantity', lambda t, k: find(r'\d+(\.\d+)? ?% of\b', t)),
    ('Expressing as a percentage', lambda t, k: None if re.search(r'percentage (increase|decrease|change|gain|loss)', t)
        else find(r'(as a percentage|what percentage|calculate the percentage|percentage of (the )?(total|cells|plants|people|seeds|population|individuals|organisms))', t)),
    ('Ratios', lambda t, k: find(r'\bratios?\b', t)),
    ('Pie charts', lambda t, k: find(r'pie chart', t)),
    ('Line graphs', lambda t, k: find(DRAW + r'[^.?]{0,80}line graph', t) or ('G' in k and find(r'line graph', t))),
    ('Bar graphs', lambda t, k: find(DRAW + r'[^.?]{0,80}bar (graph|chart)', t) or ('G' in k and find(r'bar (graph|chart)', t))),
    ('Drawing tables', lambda t, k: find(r'(construct|draw|complete) (a|the) table', t) or ('G' in k and find(r'\btable\b', t)
        and not re.search(r'graph|chart', t) and 'table')),
    ('Reading tables', lambda t, k: 'D' in k and find(r'(information|data|results) (in|from|shown in) the table|(use|using) (the )?(information in the )?table|the table (shows|below)', t)),
    ('Describing relationships', lambda t, k: find(r'describe (the )?(relationship|trend|pattern)|relationship between|describe (how|the effect)[^.?]{0,60}(change|chang|affect|increas|decreas|vari)', t)),
    ('Experimental design', lambda t, k: ('E' in k or None) and find(r'\b(variables?|control(led)?|reliab\w*|valid\w*|repeat\w*|accura\w*|independent|dependent|investigation|experiment\w*|procedure|improve)', t)),
    ('Writing a conclusion', lambda t, k: find(r'\bconclu\w*', t)),
]


def crop_text(papers, regions, cache):
    out = []
    for r in regions:
        if 'bbox' not in r:
            continue
        key = r['file']
        if key not in cache:
            cache[key] = pdfplumber.open(os.path.join(papers, key))
        page = cache[key].pages[r['page'] - 1]
        x0, top, x1, bottom = r['bbox']
        try:
            out.append(page.crop((max(0, x0), max(0, top), min(page.width, x1), min(page.height, bottom))).extract_text() or '')
        except Exception:
            pass
    return ' '.join(out)


CALC = {'Percentage change', 'Average change', 'Average', 'Percentage of a quantity', 'Expressing as a percentage', 'Ratios'}


def calc_question(text, tags):
    """Calculation guides only where the pupil calculates: tagged C, or the text asks for a calculation."""
    return 'C' in tags or re.search(r'\b(calculate|work out|how many times)\b', text)


def main(papers, mapping, crops_path, out):
    crops = json.load(open(crops_path))
    wb = openpyxl.load_workbook(mapping, data_only=True)
    rows, cache = [], {}
    for ws in wb.worksheets:
        h = [c.value for c in ws[1]]
        if 'Question ID' not in h or 'Paper file' not in h:
            continue
        ix = {k: h.index(k) for k in h if k}
        for r in ws.iter_rows(min_row=2, values_only=True):
            qid = r[ix['Question ID']]
            if not qid or qid not in crops:
                continue
            c = crops[qid]
            tags = [t.strip().upper() for t in re.split(r'[;,]', str(r[ix['Skills']] or '')) if t.strip()]
            text = re.sub(r'\s+', ' ', crop_text(papers, c.get('stem', []) + c['question'], cache)).lower()
            hits = []
            for name, rule in RULES:
                if name in CALC and not calc_question(text, tags):
                    continue
                m = rule(text, tags)
                if m:
                    hits.append((name, m if isinstance(m, str) else name.lower()))
            if hits or any(t in tags for t in 'CDEG'):
                rows.append([ws.title, qid, r[ix['Type']], r[ix['Marks']], r[ix['Primary KA']], ';'.join(tags),
                             '; '.join(n for n, _ in hits), ' | '.join(f'{n}: "{m}"' for n, m in hits),
                             '; '.join(n for n, _ in hits)])
    for f in cache.values():
        f.close()

    out_wb = openpyxl.Workbook()
    ws = out_wb.active
    ws.title = 'Check'
    head = ['Paper', 'Question ID', 'Type', 'Marks', 'Primary KA', 'Skills tags', 'Suggested guides', 'Why (words found)',
            'Approved guides (edit this column)']
    ws.append(head)
    for c in ws[1]:
        c.font = Font(bold=True)
        c.fill = PatternFill('solid', fgColor='DDDDDD')
        c.alignment = Alignment(wrap_text=True, vertical='top')
    blank = PatternFill('solid', fgColor='FFF4D6')
    for r in rows:
        ws.append(r)
        if not r[6]:
            for c in ws[ws.max_row]:
                c.fill = blank
    for col, w in zip('ABCDEFGHI', [10, 16, 9, 7, 10, 10, 34, 60, 40]):
        ws.column_dimensions[col].width = w
    ws.freeze_panes = 'C2'
    ws.auto_filter.ref = ws.dimensions

    gl = out_wb.create_sheet('Guide names')
    gl.append(['Name to use', 'Guide title'])
    for c in gl[1]:
        c.font = Font(bold=True)
    for g in GUIDES:
        gl.append([g['name'], g['title']])
    gl.column_dimensions['A'].width = 28
    gl.column_dimensions['B'].width = 50

    rm = out_wb.create_sheet('How to check', 0)
    for line in [
        'Skills guides: check the suggested links',
        '',
        'Each row is a question that either has a suggested guide or is tagged C, D, E or G.',
        'Column I ("Approved guides") starts as a copy of the suggestion. Change it where it is wrong:',
        '  - delete a guide that does not help with that question',
        '  - add a missing guide, using the exact names on the "Guide names" sheet, separated by "; "',
        '  - leave it blank when no guide fits',
        'Yellow rows have no suggestion but are tagged C, D, E or G: add a guide if one fits.',
        'Column H shows the words that triggered each suggestion.',
        '',
        'When you have finished, send the file back. Column I then becomes the "Skills guides" column in the mapping workbook.',
    ]:
        rm.append([line])
    rm['A1'].font = Font(bold=True, size=14)
    rm.column_dimensions['A'].width = 110
    out_wb.save(out)
    n = sum(1 for r in rows if r[6])
    print(f'{len(rows)} rows: {n} with suggestions, {len(rows) - n} tagged C/D/E/G with none')
    counts = {}
    for r in rows:
        for g in filter(None, r[6].split('; ')):
            counts[g] = counts.get(g, 0) + 1
    for g in NAMES:
        print(f'  {g:28} {counts.get(g, 0)}')


if __name__ == '__main__':
    main(*sys.argv[1:5])
