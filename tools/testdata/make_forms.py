"""Synthetic Microsoft Forms exports for testing (brief section 15). No real pupil data.

Usage (from the repo root):
    tools/.venv/bin/python tools/testdata/make_forms.py <prelim coding.xlsx> <out folder>

Writes:
    forms_class_30.xlsx   30 pupils with random scores plus awkward cases:
                          blanks, a duplicate submission (later one should win),
                          an out-of-range score, a decimal, a text answer,
                          an extra unmatched column and unusual names
    forms_golden.xlsx     fixed pupils with designed scores for golden tests
    forms_golden.json     the scores the golden pupils were given (for tests)

Column layout follows a Forms export: Id, Start time, Completion time, Email, Name,
then one column per question titled with the prelim's Form question title.
(To confirm against a real export header row; no pupil rows are needed for that.)
"""
import datetime, json, os, random, sys
import openpyxl

FIRST = ['Aoife', 'Callum', "Ruaridh", 'Zainab', 'Mei-Ling', 'Oluwaseun', 'Eilidh', 'Jakub', 'Saoirse',
         'Kacper', 'Amira', 'Fraser', 'Niamh', 'Rhys', 'Isla', 'Mohammed', 'Ellie-Mae', 'Lewis', 'Ffion',
         'Tomás', 'Hannah', 'Arjun', 'Skye', 'Dmitri', 'Leah', 'Conall', 'Ola', 'Euan', 'Precious', 'Zoë']
LAST = ["O'Neill", 'MacDonald', 'Smith-Jones', 'Nowak', 'Chen', 'Adeyemi', 'Mac an t-Saoir', 'Kowalski',
        'Byrne', 'Wiśniewski', 'Hussain', 'Grant', "D'Arcy", 'Evans', 'Ross', 'Ali', 'Thomson', 'Reid',
        'Pryce', 'García', 'Murray', 'Patel', 'Fleming', 'Ivanov', 'Kerr', 'Ó Briain', 'Okafor', 'Stewart',
        'Mensah', 'Brown']


def prelim_rows(path):
    wb = openpyxl.load_workbook(path, data_only=True)
    ws = wb['Prelim']
    vals = list(ws.iter_rows(values_only=True))
    h = vals[0]
    rows = []
    for r in vals[1:]:
        d = dict(zip(h, r))
        if d.get('Question ID') and d.get('Form question title'):
            rows.append(dict(id=d['Question ID'], ka=d['Primary KA'], marks=int(d['Marks']),
                             title=d['Form question title']))
    return rows


def write(path, header, records):
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = 'Sheet1'
    ws.append(header)
    for rec in records:
        ws.append(rec)
    wb.save(path)


def stamp(base, minutes):
    t = base + datetime.timedelta(minutes=minutes)
    return t, t + datetime.timedelta(minutes=random.randint(5, 25))


def main(prelim, out):
    os.makedirs(out, exist_ok=True)
    rows = prelim_rows(prelim)
    head = ['Id', 'Start time', 'Completion time', 'Email', 'Name'] + [r['title'] for r in rows]
    base = datetime.datetime(2026, 1, 20, 9, 0)

    # ---- class of 30 ----
    random.seed(2026)
    kas = sorted({r['ka'] for r in rows})
    recs, rid = [], 1
    for i in range(30):
        name = f'{FIRST[i]} {LAST[i]}'
        email = f'pupil{i + 1:02d}@pupils.example'
        ability = random.uniform(0.25, 0.95)
        weak = set(random.sample(kas, 2))
        scores = []
        for r in rows:
            p = ability * (0.45 if r['ka'] in weak else 1.0)
            s = sum(random.random() < p for _ in range(r['marks']))
            scores.append(None if random.random() < 0.03 else s)   # occasional blank = missing
        s0, s1 = stamp(base, i * 3)
        recs.append([rid, s0, s1, email, name] + scores)
        rid += 1
    # awkward cases
    recs[3][5 + 25] = rows[25]['marks'] + 2          # out of range
    recs[4][5 + 22] = 1.5                            # not a whole number
    recs[5][5 + 30] = 'two'                          # text
    dup = list(recs[7])                              # resubmission: later one should win
    dup[0] = rid
    dup[1], dup[2] = stamp(base, 200)
    dup[5:] = [r['marks'] for r in rows]             # full marks second time
    recs.append(dup)
    head_extra = head + ['Any comments?']            # unmatched column
    recs = [r + [''] for r in recs]
    write(os.path.join(out, 'forms_class_30.xlsx'), head_extra, recs)

    # ---- golden pupils ----
    def full(r): return r['marks']
    golden = {
        'golden01@pupils.example': ('Golden Allfull', {r['id']: full(r) for r in rows}),
        'golden02@pupils.example': ('Golden Allzero', {r['id']: 0 for r in rows}),
        'golden03@pupils.example': ('Golden Weak-MO2-CB4',
                                    {r['id']: (0 if r['ka'] in ('MO2', 'CB4') else full(r)) for r in rows}),
        'golden04@pupils.example': ('Golden Borderline',
                                    # loses exactly 35% of MO6 (7 marks: lose 2.45 -> not possible; lose 3 = 43%)
                                    # and 1 of 3 MO2-S2-Q03 style marks; see forms_golden.json for exact scores
                                    {}),
        'golden05@pupils.example': ('Golden Missing', {r['id']: (None if r['ka'] == 'MO6' else full(r)) for r in rows}),
    }
    # borderline pupil: CB1 (6 marks) lose 2 = 33% (not eligible), CB2 (6) lose 3 = 50%,
    # MO4 (6) lose 2 = 33%, SK (13) lose 5 = 38%
    lose = {'CB1': 2, 'CB2': 3, 'MO4': 2, 'SK': 5}
    sc = {}
    for r in rows:
        take = min(lose.get(r['ka'], 0), r['marks'])
        lose[r['ka']] = lose.get(r['ka'], 0) - take
        sc[r['id']] = r['marks'] - take
    golden['golden04@pupils.example'] = ('Golden Borderline', sc)

    recs = []
    for i, (email, (name, scores)) in enumerate(golden.items()):
        s0, s1 = stamp(base, i)
        recs.append([i + 1, s0, s1, email, name] + [scores[r['id']] for r in rows])
    write(os.path.join(out, 'forms_golden.xlsx'), head, recs)
    json.dump({e: dict(name=n, scores=s) for e, (n, s) in golden.items()},
              open(os.path.join(out, 'forms_golden.json'), 'w'), indent=1)
    print(f'wrote {out}/forms_class_30.xlsx (31 rows incl. 1 duplicate) and forms_golden.xlsx (5 pupils)')


if __name__ == '__main__':
    main(*sys.argv[1:3])
