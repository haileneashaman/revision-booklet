"""Crop-region finder for SQA past papers (stage 1 of the revision booklet tool).

Adapted from the figure-map method in Brian's ppq-generator skill. Instead of
saving cropped images, it records page regions for the crop manifest:

    {"file": ..., "page": n, "bbox": [x0, top, x1, bottom], "masks": [[...], ...]}

Coordinates are PDF points from the top-left of the page (pdfplumber style).
"masks" are rectangles of page furniture that fall inside the bbox and must be
painted white when the region is drawn (vector) or rendered (PNG).

Every region also carries an audit: content outside the bbox (should be empty)
and masks that touch real content (should be empty).
"""
import re
import pdfplumber

QNUM = re.compile(r'^(\d{1,2})\.$')
PART = re.compile(r'^\(([a-z])\)$')
HEAD_VOCAB = {'Question', 'Expected', 'Answer(s)', 'answer(s)', 'response', 'Max', 'Mark', 'mark',
              'Additional', 'Guidance', 'guidance'}
HEADER_WORDS = {'MARKS', 'MArKS', 'DO', 'NOT', 'WRITE', 'IN', 'THIS', 'MARGIN'}


def overlaps(a, b, tol=0.0):
    return not (a['x1'] < b['x0'] - tol or a['x0'] > b['x1'] + tol or
                a['bottom'] < b['top'] - tol or a['top'] > b['bottom'] + tol)


def darkness(col):
    """0 = white, 1 = black, for pdfplumber colour values (grey, RGB or CMYK)."""
    if col is None:
        return 1.0
    if isinstance(col, (int, float)):
        return 1 - float(col)
    col = [float(c) for c in col if isinstance(c, (int, float))]
    if len(col) == 1:
        return 1 - col[0]
    if len(col) == 3:
        return 1 - (0.3 * col[0] + 0.59 * col[1] + 0.11 * col[2])
    if len(col) == 4:
        return min(1.0, max(col[:3]) * 0.5 + col[3])
    return 1.0


def box(x0, top, x1, bottom):
    return dict(x0=x0, top=top, x1=x1, bottom=bottom)


class Page:
    """One page with its furniture identified and its real content listed."""

    def __init__(self, pdf, fname, pageno, mode):
        self.pg = pdf.pages[pageno - 1]
        self.file, self.page, self.mode = fname, pageno, mode
        self.W, self.H = float(self.pg.width), float(self.pg.height)
        self.landscape = self.W > self.H or (self.pg.rotation or 0) % 180 == 90
        self.cap = self._margin_cap() if mode == 'qp' else None
        self.junk = self._junk()
        self.content, self.furniture = self._split_objects()
        self.words = [w for w in self.pg.extract_words(keep_blank_chars=False)
                      if not self._is_junk(w)]

    # ---- furniture ----
    def _margin_cap(self):
        xs = [e['x0'] for e in self.pg.edges
              if e['orientation'] == 'v' and e['bottom'] - e['top'] > 400 and e['x0'] > 430]
        return min(xs) - 1 if xs else None

    def _junk(self):
        J = []
        H = self.H
        for w in self.pg.extract_words():
            t = w['text']
            if t.startswith('*') and t.endswith('*') and len(t) > 6:
                J.append(w)                                  # barcode text
            elif w['top'] > H - 60:
                J.append(w)                                  # page number / footer
            elif w['x0'] > 440 and w['top'] < 100 and t in HEADER_WORDS:
                J.append(w)                                  # MARKS / DO NOT WRITE header
            elif self.cap and w['x0'] >= self.cap:
                J.append(w)                                  # anything in the margin column
        for l in self.pg.extract_text_lines():
            t = l['text'].strip()
            if re.search(r'\[\s*Turn over', t) or re.match(r'^\[?\s*END OF ', t):
                J.append(l)
        return [box(j['x0'], j['top'], j['x1'], j['bottom']) for j in J]

    def _is_junk(self, o):
        return any(overlaps(o, j, 0.5) for j in self.junk)

    def _furniture_obj(self, o):
        W, H = self.W, self.H
        ow, oh = o['x1'] - o['x0'], o['bottom'] - o['top']
        if self.mode != 'qp':
            return False                                     # MI pages: only text furniture
        if (o['x1'] < 70 or o['x0'] > W - 70) and (o['bottom'] < 75 or o['top'] > H - 80):
            return True                                      # corner crop marks
        if self.mode == 'qp' and (oh > H * 0.8 or ow > W * 0.95):
            return True                                      # frames, binding strip, margin rules
        if o['x1'] < 30 or o['x0'] > W - 30:
            return True                                      # anything in the binding strip
        if id(o) in self._barcode:
            return True                                      # drawn barcode bars
        if self.cap and o['x0'] >= self.cap - 0.5:
            return True                                      # margin column graphics
        return False

    def _barcode_bars(self):
        """Drawn barcode: a run of 10+ thin vertical bars near the page bottom, each
        within 6 pt of the next. Table lines near the bottom are too far apart to match."""
        H = self.H
        cand = sorted([o for kind in ('lines', 'rects') for o in getattr(self.pg, kind)
                       if o['top'] > H - 80 and o['bottom'] - o['top'] < 30 and o['x1'] - o['x0'] < 5],
                      key=lambda o: o['x0'])
        out, run = set(), []
        for o in cand + [None]:
            if o is not None and run and o['x0'] - run[-1]['x0'] < 6:
                run.append(o)
                continue
            if len(run) >= 10:
                out.update(id(r) for r in run)
            run = [o] if o is not None else []
        return out

    def _split_objects(self):
        self._barcode = self._barcode_bars() if self.mode == 'qp' else set()
        content, furniture = [], []
        for c in self.pg.chars:
            if not c['text'].strip():
                continue
            (furniture if self._is_junk(c) else content).append(('char', c))
        for kind in ('lines', 'rects', 'curves', 'images'):
            for o in getattr(self.pg, kind):
                (furniture if self._furniture_obj(o) else content).append((kind, o))
        return content, furniture

    # ---- text helpers ----
    def lines(self):
        """Content words grouped into lines (top-sorted)."""
        out = []
        for w in sorted(self.words, key=lambda w: (round(w['top']), w['x0'])):
            if out and abs(out[-1][0]['top'] - w['top']) < 3:
                out[-1].append(w)
            else:
                out.append([w])
        return [sorted(l, key=lambda w: w['x0']) for l in out]

    def content_bottom(self, y0, y1):
        objs = [o for _, o in self.content if o['bottom'] > y0 and o['top'] < y1]
        return max(o['bottom'] for o in objs) if objs else None

    # ---- table rules (MI) ----
    def hrules(self):
        out = []
        for e in self.pg.edges:
            if e['orientation'] != 'h' or e['x1'] - e['x0'] < 20:
                continue
            col = e.get('non_stroking_color') if e.get('object_type') == 'rect_edge' else e.get('stroking_color')
            if isinstance(col, (tuple, list)) and len(col) == 3 and col[2] > 0.5 and col[0] < 0.3:
                continue                                     # blue link underline
            if darkness(col) < 0.5:
                continue                                     # grey/white fills are not rules
            out.append(e)
        return out

    def rule_above(self, y, rng=14):
        es = [e['top'] for e in self.hrules() if y - rng <= e['top'] <= y + 1]
        return max(es) if es else y - 4


# ---------------------------------------------------------------------------
# Region from a band
# ---------------------------------------------------------------------------

def region(P, y0, y1, kind):
    """Bounding box of real content between y0 and y1, extended for graphics
    that straddle the band edge, plus masks for furniture inside the box."""
    warn = []
    if kind == 'qp':
        changed = True
        while changed:
            changed = False
            for k, o in P.content:
                if k == 'char' or o['bottom'] - o['top'] > 500:
                    continue
                inside = o['bottom'] > y0 and o['top'] < y1
                if inside and (o['top'] < y0 - 1 or o['bottom'] > y1 + 1):
                    ny0, ny1 = min(y0, o['top']), max(y1, o['bottom'])
                    if (ny0, ny1) != (y0, y1):
                        warn.append(f'{k} straddled band edge; band {y0:.0f}-{y1:.0f} -> {ny0:.0f}-{ny1:.0f}')
                        y0, y1 = ny0, ny1
                        changed = True
    sel = [o for _, o in P.content if o['bottom'] > y0 + 0.5 and o['top'] < y1 - 0.5]
    if not sel:
        return None
    if kind == 'qp':
        L = min(min(o['x0'] for o in sel), 55) - 6
        R = (P.cap - 1) if P.cap else max(max(o['x1'] for o in sel), P.W - 55) + 6
        T = max(y0, min(o['top'] for o in sel)) - 6
        B = min(y1, max(o['bottom'] for o in sel)) + 8
    else:
        he = [e for e in P.hrules() if y0 - 2 <= e['top'] <= y1 + 2]
        L = min([e['x0'] for e in he] + [o['x0'] for o in sel]) - 2
        R = max([e['x1'] for e in he] + [o['x1'] for o in sel]) + 2
        T, B = y0 - 1.2, y1 + 0.4
    bb = box(L, T, R, B)
    # furniture inside the box becomes a mask
    masks = []
    for _, o in P.furniture:
        if overlaps(o, bb):
            m = box(max(o['x0'], L) - 1, max(o['top'], T) - 1, min(o['x1'], R) + 1, min(o['bottom'], B) + 1)
            masks.append(m)
    masks = merge_boxes(masks)
    # audits
    outside = [(k, o.get('text', ''), round(o['x0']), round(o['top'])) for k, o in P.content
               if o['bottom'] > T + 1 and o['top'] < B - 1 and
               (o['x0'] < L - 0.5 or o['x1'] > R + 0.5)]
    clash = [(k, o.get('text', ''), round(o['x0']), round(o['top'])) for k, o in P.content
             if any(min(o['x1'], m['x1']) - max(o['x0'], m['x0']) > 2 and
                    min(o['bottom'], m['bottom']) - max(o['top'], m['top']) > 2 for m in masks)]
    return dict(file=P.file, page=P.page,
                bbox=[round(L, 1), round(T, 1), round(R, 1), round(B, 1)],
                masks=[[round(m['x0'], 1), round(m['top'], 1), round(m['x1'], 1), round(m['bottom'], 1)] for m in masks],
                landscape=P.landscape, warn=warn, audit_outside=outside, audit_mask_clash=clash)


def merge_boxes(bs):
    bs = [dict(b) for b in bs]
    merged = True
    while merged:
        merged = False
        for i in range(len(bs)):
            for j in range(i + 1, len(bs)):
                if overlaps(bs[i], bs[j], 2):
                    a, b = bs[i], bs[j]
                    bs[i] = box(min(a['x0'], b['x0']), min(a['top'], b['top']),
                                max(a['x1'], b['x1']), max(a['bottom'], b['bottom']))
                    del bs[j]
                    merged = True
                    break
            if merged:
                break
    return bs


# ---------------------------------------------------------------------------
# Question paper
# ---------------------------------------------------------------------------

def qp_markers(P):
    """Question starts, stem intros and part labels on a question page."""
    starts, intros, parts, attrib = [], [], [], []
    for line in P.lines():
        w0 = line[0]
        txt = ' '.join(w['text'] for w in line)
        if re.match(r'^Questions?$', w0['text']) and len(line) > 1 and line[1]['text'].isdigit() and w0['x0'] < 100:
            intros.append(dict(top=w0['top'], text=txt))
            continue
        if re.match(r'^(Adapted from|Source:)', txt):
            attrib.append(w0['top'])
            continue
        if w0['x0'] < 75:
            m = QNUM.match(w0['text'])
            if m:
                cont = len(line) > 1 and line[1]['text'].startswith('(continued')
                starts.append(dict(n=int(m.group(1)), top=w0['top'], cont=cont))
                if len(line) > 1 and PART.match(line[1]['text']) and 78 < line[1]['x0'] < 100:
                    parts.append(dict(letter=PART.match(line[1]['text']).group(1), top=line[1]['top']))
                continue
        if 78 < w0['x0'] < 100 and PART.match(w0['text']):
            parts.append(dict(letter=PART.match(w0['text']).group(1), top=w0['top']))
    return starts, intros, parts, attrib


def question_regions(docs, fname, n, p_from, p_to, omit=None, stem_group=False):
    """Regions for question n across pages p_from..p_to.

    Returns (question_regions, stem_regions, notes, problems)."""
    q, stem, notes, problems = [], [], [], []
    started = False
    omit_letters = parse_omit(omit) if omit else []
    if omit and omit_letters is None:
        problems.append(f'could not parse Omit parts "{omit}"')
        omit_letters = []
    for p in range(p_from, p_to + 1):
        P = docs.page(fname, p, 'qp')
        starts, intros, parts, attrib = qp_markers(P)
        top = 0
        mine = [s for s in starts if s['n'] == n and not s['cont']]
        if not started:
            if not mine:
                if stem_group and intros:
                    # stem introduction on an earlier page than the question
                    y0 = intros[0]['top'] - 3
                    r = region(P, y0, P.H - 36, 'qp')
                    if r: stem.append(r)
                continue
            top = mine[0]['top']
            # a source acknowledgement printed just above the question belongs to it
            prev = [s['top'] for s in starts if s['top'] < top] + [i['top'] for i in intros if i['top'] < top]
            ab = [a for a in attrib if top - 45 < a < top and all(a > x for x in prev)]
            if ab:
                top = min(ab)
            if stem_group:
                ins = [i for i in intros if i['top'] < top]
                if ins:
                    first_q = min(s['top'] for s in starts if s['top'] > ins[-1]['top'])
                    r = region(P, ins[-1]['top'] - 3, first_q - 3, 'qp')
                    if r: stem.append(r)
                elif not stem:
                    problems.append('shared stem introduction not found')
            started = True
        else:
            cont = [s for s in starts if s['n'] == n and s['cont']]
            if not cont and (any(s['n'] != n for s in starts if s['top'] < 120) or
                             any(a < 120 for a in attrib) or any(i['top'] < 120 for i in intros)):
                break                                        # question ended on the previous page
        # end of question on this page
        ends = [l['top'] for l in P.pg.extract_text_lines() if re.match(r'^\[?\s*END OF ', l['text'].strip())]
        later = [s['top'] for s in starts if s['top'] > top + 2 and s['n'] != n] + \
                [i['top'] for i in intros if i['top'] > top + 2] + [e for e in ends if e > top + 2]
        end = min(later) if later else P.H - 36
        y0 = top - 3 if top else 0
        y1 = end - 3
        # omitted parts: cut the band around them
        bands = [(y0, y1)]
        for letter in omit_letters:
            ps = sorted([x for x in parts if y0 < x['top'] < y1], key=lambda x: x['top'])
            hit = [x for x in ps if x['letter'] == letter]
            if not hit:
                continue
            a = hit[0]['top'] - 3
            nxt = [x['top'] for x in ps if x['top'] > hit[0]['top'] + 2 and x['letter'] > letter]
            b = (min(nxt) - 3) if nxt else y1
            new = []
            for (s, e) in bands:
                if e <= a or s >= b:
                    new.append((s, e))
                else:
                    if s < a: new.append((s, a))
                    new.append(('NOTE', letter))
                    if b < e: new.append((b, e))
            bands = new
            notes.append(f'[Part ({letter}) not included]')
        for item in bands:
            if item[0] == 'NOTE':
                q.append(dict(note=f'[Part ({item[1]}) not included]'))
                continue
            r = region(P, item[0], item[1], 'qp')
            if r: q.append(r)
        if later:
            break                                            # question ended on this page
    if not started:
        problems.append(f'start of Q{n} not found on pages {p_from}-{p_to}')
    # a note left at the very end means the omitted part was the last one: keep it
    return q, stem, sorted(set(notes)), problems


def parse_omit(s):
    letters = re.findall(r'\(([a-z])\)', s)
    if not letters or re.search(r'\([ivx]+\)', s):
        return None
    return letters


# ---------------------------------------------------------------------------
# Marking instructions
# ---------------------------------------------------------------------------

def mi_headers(P):
    """Header bands of the marking tables on a page: (top_rule, bottom_rule)."""
    out = []
    for line in P.lines():
        txt = ' '.join(w['text'] for w in line)
        if line[0]['text'] == 'Question' or (txt.startswith('Question') and 'Expected' in txt):
            q_top = line[0]['top']
            # two-line headers ("Max" above and "mark" below the main header line)
            q_bot = max(w['bottom'] for w in line)
            qx0 = line[0]['x0']
            rs_all = [e['top'] for e in P.hrules() if e['x0'] <= qx0 + 1 and e['x1'] >= qx0 + 5]
            rb = min([r for r in rs_all if q_bot - 0.5 <= r <= q_bot + 20] or [q_bot + 16])
            near = [w for w in P.words if q_top - 12 <= w['top'] and w['bottom'] <= rb + 0.5 and
                    w['text'] in HEAD_VOCAB] or line
            ht = min(w['top'] for w in near)
            hb = max(w['bottom'] for w in near)
            rs = [e['top'] for e in P.hrules()]
            above = [r for r in rs if ht - 20 <= r <= ht]
            below = [r for r in rs if hb <= r <= hb + 20]
            out.append(((max(above) if above else ht - 5), (min(below) if below else hb + 5)))
    # de-duplicate
    res = []
    for h in sorted(out):
        if not res or abs(res[-1][0] - h[0]) > 5:
            res.append(h)
    return res


def mi_qwords(P):
    rs = P.hrules()
    if not rs:
        return [], None
    left = min(e['x0'] for e in rs)
    qs = []
    for w in P.words:
        m = re.match(r'^(\d{1,2})\.?$', w['text'])
        if m and w['x0'] < left + 15:
            qs.append(dict(n=int(m.group(1)), top=w['top']))
    return qs, left


def table_bottom(P, after, before):
    rs = [e['top'] for e in P.hrules() if after < e['top'] < before]
    return max(rs) if rs else None


def mi_regions(docs, fname, n, p_from, p_to, omit=None):
    """Header + row regions for question n across MI pages. Returns (regions, problems)."""
    out, problems = [], []
    started = False
    omit_letters = (parse_omit(omit) or []) if omit else []
    for p in range(p_from, p_to + 1):
        P = docs.page(fname, p, 'mi')
        heads = mi_headers(P)
        qs, left = mi_qwords(P)
        if left is None:
            if started: break
            continue
        mine = [x for x in qs if x['n'] == n]
        if not started:
            if not mine:
                continue
            y0 = P.rule_above(mine[0]['top'])
            started = True
        else:
            if not heads:
                problems.append(f'MI page {p}: no table header')
                break
            y0 = heads[0][1]
            first_q = min([x['top'] for x in qs], default=None)
            if first_q is not None and abs(P.rule_above(first_q) - y0) < 2:
                break                                        # next question starts straight away
        later = [x['top'] for x in qs if x['top'] > y0 + 2 and x['n'] != n]
        if later:
            y1 = P.rule_above(min(later))
            # if another table's header sits in between, stop at the end of this table
            hs = [h for h in heads if y0 < h[0] < y1]
            if hs:
                y1 = table_bottom(P, y0, hs[0][0] - 2) or y1
        else:
            nxt_head = [h[0] for h in heads if h[0] > y0 + 2]
            y1 = table_bottom(P, y0, (min(nxt_head) - 2) if nxt_head else P.H)
            if y1 is None:
                problems.append(f'MI page {p}: no table bottom')
                break
        # header for this page's table
        hdr = [h for h in heads if h[1] <= y0 + 2]
        regs = []
        if hdr:
            h = hdr[-1]
            if abs(h[1] - y0) < 2:
                y0 = h[0]                                    # rows start under the header: one region
            else:
                r = region(P, h[0], h[1], 'mi')
                if r: regs.append(r)
        bands = [(y0, y1)]
        for letter in omit_letters:
            a_w = [w for w in P.words if w['text'] == f'({letter})' and y0 < w['top'] < y1 and w['x0'] < left + 60]
            if not a_w:
                continue
            a = P.rule_above(a_w[0]['top'])
            nxt = [w['top'] for w in P.words if PART.match(w['text']) and w['x0'] < left + 60 and
                   w['top'] > a_w[0]['top'] + 2 and w['top'] < y1 and PART.match(w['text']).group(1) > letter]
            b = P.rule_above(min(nxt)) if nxt else y1
            new = []
            for (s, e) in bands:
                if s == 'NOTE' or e <= a or s >= b:
                    new.append((s, e))
                else:
                    if s < a: new.append((s, a))
                    new.append(('NOTE', letter))
                    if b < e: new.append((b, e))
            bands = new
        for s, e in bands:
            if s == 'NOTE':
                regs.append(dict(note=f'[Part ({e}) not included]'))
            else:
                r = region(P, s, e, 'mi')
                if r: regs.append(r)
        out.extend(regs)
        if later:
            break
    if not started:
        problems.append(f'Q{n} not found in marking instructions pages {p_from}-{p_to}')
    return out, problems


class Docs:
    def __init__(self, folder):
        self.folder = folder
        self._pdf, self._pages = {}, {}

    def pdf(self, fname):
        if fname not in self._pdf:
            self._pdf[fname] = pdfplumber.open(f'{self.folder}/{fname}')
        return self._pdf[fname]

    def page(self, fname, p, mode):
        k = (fname, p, mode)
        if k not in self._pages:
            self._pages[k] = Page(self.pdf(fname), fname, p, mode)
        return self._pages[k]
