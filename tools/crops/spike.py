"""Stage 1 spike: find crop regions for three papers and compare vector vs PNG output.

Usage (from the repo root):
    tools/.venv/bin/python tools/crops/spike.py <pack folder> <mapping.xlsx> <out folder>

Writes to <out folder> (never commit it):
    spike_crops.json       regions found, with audits
    spike_vector.pdf       every crop drawn as clipped vector page embeds + white masks
    png/*.png              the same crops rendered at 200 dpi (for size comparison)
    report.txt             audit summary and size comparison
"""
import json, os, sys
import openpyxl
import pikepdf
import pypdfium2 as pdfium
from PIL import Image, ImageDraw

sys.path.insert(0, os.path.dirname(__file__))
from cropkit import Docs, question_regions, mi_regions

PAPERS = ['2016', '2019', '2026']
EXTRA = ['2015-S2-Q01', '2015-S2-Q09']          # omitted-part cases
DPI = 200


def read_rows(xlsx):
    wb = openpyxl.load_workbook(xlsx, data_only=True)
    rows = []
    for ws in wb.worksheets:
        vals = list(ws.iter_rows(values_only=True))
        if not vals or 'Question ID' not in vals[0] or 'Paper file' not in vals[0]:
            continue
        h = vals[0]
        for r in vals[1:]:
            d = dict(zip(h, r))
            if d.get('Question ID'):
                d['_sheet'] = ws.title
                rows.append(d)
    return rows


def build(pack, rows):
    docs = Docs(pack)
    out = {}
    for d in rows:
        qid = d['Question ID']
        n = int(d['Question'])
        q, stem, notes, probs = question_regions(
            docs, d['Paper file'], n, int(d['Paper page from']), int(d['Paper page to']),
            omit=d.get('Omit parts'), stem_group=bool(d.get('Shared stem')))
        entry = dict(question=q, omit_notes=notes, status='pending', problems=probs)
        if stem:
            entry['stem'] = stem
        if d['Type'] == 'Written':
            mi, mprobs = mi_regions(docs, d['MI file'], n, int(d['MI page from']), int(d['MI page to']),
                                    omit=d.get('Omit parts'))
            entry['mi'] = mi
            entry['problems'] += mprobs
        else:
            entry['mcq_answer'] = d.get('MCQ answer')
        out[qid] = entry
    return out


# ---------------------------------------------------------------------------
# Vector output (what pdf-lib embedPage + drawRectangle would produce)
# ---------------------------------------------------------------------------

class VectorBook:
    W, H, M = 595.28, 841.89, 40

    def __init__(self, pack):
        self.pack = pack
        self.pdf = pikepdf.new()
        self.src = {}
        self.forms = {}
        self.font = self.pdf.make_indirect(pikepdf.Dictionary(
            Type=pikepdf.Name.Font, Subtype=pikepdf.Name.Type1, BaseFont=pikepdf.Name.Helvetica))
        self.new_page()

    def form(self, f, p):
        k = (f, p)
        if k not in self.forms:
            if f not in self.src:
                self.src[f] = pikepdf.open(os.path.join(self.pack, f))
            fx = pikepdf.Page(self.src[f].pages[p - 1]).as_form_xobject()
            self.forms[k] = (self.pdf.copy_foreign(fx), float(self.src[f].pages[p - 1].mediabox[3]))
        return self.forms[k]

    def new_page(self):
        self.ops, self.xobjs, self.y = [], {}, self.H - self.M

    def flush(self):
        if not self.ops:
            return
        res = pikepdf.Dictionary(Font=pikepdf.Dictionary(F1=self.font),
                                 XObject=pikepdf.Dictionary({'/' + k: v for k, v in self.xobjs.items()}))
        page = pikepdf.Dictionary(Type=pikepdf.Name.Page, MediaBox=[0, 0, self.W, self.H],
                                  Resources=res, Contents=self.pdf.make_stream('\n'.join(self.ops).encode('latin-1')))
        self.pdf.pages.append(pikepdf.Page(page))
        self.new_page()

    def text(self, s, size=11, gap=6):
        if self.y - size - gap < self.M:
            self.flush()
        self.y -= size
        s = s.replace('\\', '\\\\').replace('(', '\\(').replace(')', '\\)')
        self.ops.append(f'BT /F1 {size} Tf {self.M} {self.y:.2f} Td ({s}) Tj ET')
        self.y -= gap

    def region(self, r, gap=4):
        x0, top, x1, bottom = r['bbox']
        w, h = x1 - x0, bottom - top
        s = min(1.0, (self.W - 2 * self.M) / w)
        if self.y - h * s < self.M:
            self.flush()
        if h * s > self.H - 2 * self.M:
            s = (self.H - 2 * self.M) / h
        fx, PH = self.form(r['file'], r['page'])
        name = f'X{len(self.xobjs)}'
        self.xobjs[name] = fx
        dx, dy = self.M, self.y - h * s
        tx, ty = dx - s * x0, dy - s * (PH - bottom)
        ops = [f'q {s:.4f} 0 0 {s:.4f} {tx:.2f} {ty:.2f} cm',
               f'{x0:.2f} {PH - bottom:.2f} {w:.2f} {h:.2f} re W n',
               f'/{name} Do', '1 1 1 rg']
        for m in r['masks']:
            ops.append(f'{m[0]:.2f} {PH - m[3]:.2f} {m[2] - m[0]:.2f} {m[3] - m[1]:.2f} re f')
        ops.append('Q')
        self.ops += ops
        self.y = dy - gap

    def save(self, path):
        self.flush()
        self.pdf.save(path, compress_streams=True, object_stream_mode=pikepdf.ObjectStreamMode.generate)


def label(qid):
    y, s, q = qid.split('-')
    return f'{y} Section {s[1:]} Question {int(q[1:])}'


def main(pack, xlsx, outdir):
    os.makedirs(f'{outdir}/png', exist_ok=True)
    rows = [d for d in read_rows(xlsx) if d['_sheet'] in PAPERS or d['Question ID'] in EXTRA]
    crops = build(pack, rows)
    json.dump(crops, open(f'{outdir}/spike_crops.json', 'w'), indent=1)

    # vector booklet
    vb = VectorBook(pack)
    for qid, e in crops.items():
        vb.text(label(qid) + (f'   [answer {e["mcq_answer"]}]' if e.get('mcq_answer') else ''), 11)
        for r in e.get('stem', []) + e['question']:
            if 'note' in r: vb.text(r['note'], 9)
            else: vb.region(r)
        if e.get('mi'):
            vb.text('Marking instructions', 9)
            for r in e['mi']:
                if 'note' in r: vb.text(r['note'], 9)
                else: vb.region(r)
        vb.flush()
    vb.save(f'{outdir}/spike_vector.pdf')

    # PNG crops at 200 dpi
    docs = {}
    png_bytes = 0
    for qid, e in crops.items():
        regs = [r for r in e.get('stem', []) + e['question'] + e.get('mi', []) if 'bbox' in r]
        for i, r in enumerate(regs):
            k = (r['file'], r['page'])
            if k not in docs:
                docs[k] = pdfium.PdfDocument(os.path.join(pack, r['file']))[r['page'] - 1].render(scale=DPI / 72).to_pil().convert('RGB')
            S = DPI / 72
            x0, t, x1, b = r['bbox']
            im = docs[k].crop((int(x0 * S), int(t * S), int(x1 * S), int(b * S)))
            dr = ImageDraw.Draw(im)
            for m in r['masks']:
                dr.rectangle([(m[0] - x0) * S, (m[1] - t) * S, (m[2] - x0) * S, (m[3] - t) * S], fill='white')
            p = f'{outdir}/png/{qid}_{i}.png'
            im.save(p, optimize=True)
            png_bytes += os.path.getsize(p)

    # report
    nreg = sum(1 for e in crops.values() for r in e.get('stem', []) + e['question'] + e.get('mi', []) if 'bbox' in r)
    masked = sum(1 for e in crops.values() for r in e.get('stem', []) + e['question'] + e.get('mi', []) if r.get('masks'))
    lines = [f'questions: {len(crops)}   regions: {nreg}   regions needing masks: {masked}', '']
    for qid, e in crops.items():
        issues = list(e['problems'])
        for r in e.get('stem', []) + e['question'] + e.get('mi', []):
            if 'bbox' not in r: continue
            if r['audit_outside']: issues.append(f'p{r["page"]} content outside box: {r["audit_outside"][:3]}')
            if r['audit_mask_clash']: issues.append(f'p{r["page"]} mask touches content: {r["audit_mask_clash"][:3]}')
            if r['warn']: issues.append(f'p{r["page"]} ' + '; '.join(r['warn']))
        if issues:
            lines.append(qid + ': ' + ' | '.join(issues))
    src_bytes = sum(os.path.getsize(os.path.join(pack, f)) for f in {r['file'] for e in crops.values()
                    for r in e.get('stem', []) + e['question'] + e.get('mi', []) if 'bbox' in r})
    lines += ['', f'source PDFs used (vector pack size): {src_bytes / 1e6:.1f} MB',
              f'PNG crops at {DPI} dpi (PNG pack size): {png_bytes / 1e6:.1f} MB',
              f'vector test booklet (all spike crops): {os.path.getsize(f"{outdir}/spike_vector.pdf") / 1e6:.1f} MB']
    open(f'{outdir}/report.txt', 'w').write('\n'.join(lines))
    print('\n'.join(lines))


if __name__ == '__main__':
    main(*sys.argv[1:4])
