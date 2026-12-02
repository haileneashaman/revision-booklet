"""Skills guide review page: every question with its crops and the proposed "Skills support" links.

Usage (from the repo root):
    tools/.venv/bin/python tools/guides/review.py <papers folder> <mapping.xlsx> <crops.json> <suggestions.xlsx> <review.json> [port]

<suggestions.xlsx> is the workbook from suggest.py; its "Approved guides" column is the starting point.
<review.json> holds Brian's decisions. It is created on the first run and every click writes straight back
to it, so stopping and restarting the script keeps his work. Column I of the suggestions workbook is
only read when a question is not in review.json yet.

The page is served at http://127.0.0.1:<port>/ (default 8772). Only this computer can reach it.
Previews and the review file quote SQA content: keep them in the git-ignored work folder.
"""
import json, os, re, sys, threading, webbrowser
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
import openpyxl

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'crops'))
from review import render_previews, region_key   # noqa: E402  (same preview images as the crop review)

GUIDES = json.load(open(os.path.join(HERE, 'guides.json')))
NAMES = [g['name'] for g in GUIDES]
LOCK = threading.Lock()


def split(v):
    return [x.strip() for x in str(v or '').split(';') if x.strip()]


def load_rows(mapping, crops, suggestions):
    """Every approved bank question: paper, type, marks, key areas, skills tags and the suggestion."""
    sug = {}
    ws = openpyxl.load_workbook(suggestions, data_only=True)['Check']
    h = [c.value for c in ws[1]]
    for r in ws.iter_rows(min_row=2, values_only=True):
        if r[1]:
            sug[r[1]] = dict(suggested=split(r[h.index('Suggested guides')]), why=r[h.index('Why (words found)')] or '',
                             approved=split(r[h.index('Approved guides (edit this column)')]))
    rows = {}
    wb = openpyxl.load_workbook(mapping, data_only=True)
    for ws in wb.worksheets:
        h = [c.value for c in ws[1]]
        if 'Question ID' not in h or 'Paper file' not in h:
            continue
        ix = {k: h.index(k) for k in h if k}
        for r in ws.iter_rows(min_row=2, values_only=True):
            qid = r[ix['Question ID']]
            if not qid or qid not in crops:
                continue
            tags = [t.strip().upper() for t in re.split(r'[;,]', str(r[ix['Skills']] or '')) if t.strip()]
            s = sug.get(qid, {})
            rows[qid] = dict(sheet=ws.title, type=r[ix['Type']], marks=r[ix['Marks']], ka=r[ix['Primary KA']],
                             ka2=r[ix.get('Secondary KA')] if 'Secondary KA' in ix else None, skills=tags,
                             listed=qid in sug, suggested=s.get('suggested', []), why=s.get('why', ''),
                             start=s.get('approved', []))
    return rows


def main(papers, mapping, crops_path, suggestions, review_path, port=8772):
    crops = json.load(open(crops_path))
    imgdir = os.path.join(os.path.dirname(os.path.abspath(crops_path)), 'review_img')
    print(f'{render_previews(papers, crops, imgdir)} new previews', flush=True)
    rows = load_rows(mapping, crops, suggestions)
    review_path = os.path.abspath(review_path)
    with LOCK:
        state = json.load(open(review_path)) if os.path.exists(review_path) else {}
        for qid, r in rows.items():
            state.setdefault(qid, dict(guides=r['start'], status='pending', comment=''))
        json.dump(state, open(review_path, 'w'), indent=1)

    class Handler(SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def send_json(self, obj):
            body = json.dumps(obj).encode()
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            if self.path in ('/', '/index.html'):
                body = open(os.path.join(HERE, 'review.html'), 'rb').read()
                self.send_response(200)
                self.send_header('Content-Type', 'text/html; charset=utf-8')
                self.end_headers()
                self.wfile.write(body)
            elif self.path == '/api/data':
                with LOCK:
                    st = json.load(open(review_path))
                out = {}
                for qid, r in rows.items():
                    c = crops[qid]
                    regs = lambda lst: [dict(x, img='/img/' + region_key(x) + '.png') if 'bbox' in x else x for x in lst]
                    out[qid] = dict(r, **st[qid], stem=regs(c.get('stem', [])), question=regs(c['question']),
                                    mi=regs(c.get('mi', [])), mcq_answer=c.get('mcq_answer'))
                self.send_json(dict(guides=GUIDES, questions=out))
            elif self.path.startswith('/img/') and '..' not in self.path:
                p = os.path.join(imgdir, os.path.basename(self.path))
                if not os.path.exists(p):
                    return self.send_error(404)
                self.send_response(200)
                self.send_header('Content-Type', 'image/png')
                self.send_header('Cache-Control', 'max-age=86400')
                self.end_headers()
                self.wfile.write(open(p, 'rb').read())
            else:
                self.send_error(404)

        def do_POST(self):
            if self.path != '/api/save':
                return self.send_error(404)
            req = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
            with LOCK:
                st = json.load(open(review_path))
                for qid in req['ids']:
                    if qid not in st:
                        continue
                    if 'guides' in req:
                        st[qid]['guides'] = [n for n in NAMES if n in req['guides']]     # keep guide-list order
                    for k in ('status', 'comment'):
                        if k in req:
                            st[qid][k] = req[k]
                tmp = review_path + '.tmp'
                json.dump(st, open(tmp, 'w'), indent=1)
                os.replace(tmp, review_path)
            self.send_json({'ok': True})

    srv = ThreadingHTTPServer(('127.0.0.1', int(port)), Handler)
    url = f'http://127.0.0.1:{port}/'
    print(f'Skills guide review: {url}  (press Ctrl+C to stop)', flush=True)
    if os.environ.get('NO_BROWSER') != '1':
        webbrowser.open(url)
    srv.serve_forever()


if __name__ == '__main__':
    main(*sys.argv[1:7])
