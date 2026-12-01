"""Crop review page: a local contact sheet of every crop with approve / flag buttons.

Usage (from the repo root):
    tools/.venv/bin/python tools/crops/review.py <pack folder> <crops.json> [port]

Renders a preview of every region (exactly as the booklet will draw it: the box,
with masks painted white) into a folder next to crops.json, then serves the review
page at http://127.0.0.1:<port>/ (default 8770). Each click writes the status
straight back to crops.json. Only this computer can reach the page.

Previews are SQA content: they stay in the git-ignored work folder.
"""
import hashlib, json, logging, os, sys, threading, webbrowser
logging.disable(logging.WARNING)   # pdfminer colour warnings are harmless noise
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
import pypdfium2 as pdfium
from PIL import ImageDraw

SCALE = 1.6                  # preview resolution: 115 dpi
HERE = os.path.dirname(os.path.abspath(__file__))
LOCK = threading.Lock()


def region_key(r):
    return hashlib.sha1(json.dumps({k: r[k] for k in ('file', 'page', 'bbox', 'masks')}, sort_keys=True)
                        .encode()).hexdigest()[:16]


def render_previews(pack, crops, imgdir):
    os.makedirs(imgdir, exist_ok=True)
    docs, pages, made = {}, {}, 0
    for e in crops.values():
        for r in e.get('stem', []) + e['question'] + e.get('mi', []):
            if 'bbox' not in r:
                continue
            out = os.path.join(imgdir, region_key(r) + '.png')
            if os.path.exists(out):
                continue
            k = (r['file'], r['page'])
            if k not in pages:
                if r['file'] not in docs:
                    docs[r['file']] = pdfium.PdfDocument(os.path.join(pack, r['file']))
                pages[k] = docs[r['file']][r['page'] - 1].render(scale=SCALE).to_pil().convert('RGB')
            x0, t, x1, b = r['bbox']
            im = pages[k].crop((round(x0 * SCALE), round(t * SCALE), round(x1 * SCALE), round(b * SCALE)))
            dr = ImageDraw.Draw(im)
            for m in r['masks']:
                dr.rectangle([(m[0] - x0) * SCALE, (m[1] - t) * SCALE, (m[2] - x0) * SCALE, (m[3] - t) * SCALE],
                             fill='white')
            im.save(out, optimize=True)
            made += 1
    return made


def main(pack, crops_path, port=8770):
    crops_path = os.path.abspath(crops_path)
    imgdir = os.path.join(os.path.dirname(crops_path), 'review_img')
    crops = json.load(open(crops_path))
    print(f'Rendering previews ({len(crops)} questions)...', flush=True)
    print(f'{render_previews(pack, crops, imgdir)} new previews', flush=True)

    class Handler(SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def send_json(self, obj, code=200):
            body = json.dumps(obj).encode()
            self.send_response(code)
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
            elif self.path == '/api/crops':
                with LOCK:
                    data = json.load(open(crops_path))
                for e in data.values():
                    for r in e.get('stem', []) + e['question'] + e.get('mi', []):
                        if 'bbox' in r:
                            r['img'] = '/img/' + region_key(r) + '.png'
                self.send_json(data)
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
            if self.path != '/api/status':
                return self.send_error(404)
            req = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
            with LOCK:
                data = json.load(open(crops_path))
                for qid in req['ids']:
                    if qid in data:
                        if 'status' in req:
                            data[qid]['status'] = req['status']
                        if 'comment' in req:
                            data[qid]['comment'] = req['comment']
                tmp = crops_path + '.tmp'
                json.dump(data, open(tmp, 'w'), indent=1)
                os.replace(tmp, crops_path)
            self.send_json({'ok': True})

    srv = ThreadingHTTPServer(('127.0.0.1', int(port)), Handler)
    url = f'http://127.0.0.1:{port}/'
    print(f'Review page: {url}  (press Ctrl+C to stop)', flush=True)
    if os.environ.get('NO_BROWSER') != '1':
        webbrowser.open(url)
    srv.serve_forever()


if __name__ == '__main__':
    main(*sys.argv[1:4])
