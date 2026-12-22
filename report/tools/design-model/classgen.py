"""UML class-diagram generator (TikZ) for the detailed package diagrams.

A diagram is a list of placed classes and a list of relationships. Box sizes are
computed from Helvetica metrics, so the generator knows every coordinate and can
check that no relationship crosses a class box and no label overlaps another
element. All attribute and operation text comes from catalogue.py, which also
feeds the class specification tables.
"""
import sys, os, re
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '..', 'sequence-diagrams'))
from sdgen import tw as _tw   # Helvetica metrics at 7.6pt * .92
import catalogue as cat

FS = 6.3                      # nominal font size (pt) inside class boxes
SCALE = FS / 7.6
LH = 0.262                    # line height (cm)
PADX = 0.09
PADY = 0.07
MAXW = 4.75                   # max text width before a signature is wrapped (cm)
INDENT = 0.32
CK = 7.2 / FS                 # font scale of names-only boxes (7.2 pt)


def tw(s, bold=False):
    return _tw(s, bold) * SCALE


def esc(s):
    out = []
    for ch in s:
        out.append({'_': r'\_', '{': r'\{', '}': r'\}', '#': r'\#', '&': r'\&', '%': r'\%',
                    '~': r'\textasciitilde{}', '$': r'\$', '<': r'\textless{}', '>': r'\textgreater{}',
                    '«': r'\guillemotleft{}', '»': r'\guillemotright{}'}.get(ch, ch))
    return ''.join(out)


# ------------------------------------------------------------ signatures
def attr_sig(a):
    s = f"{a['vis']} {a['name']}: {a['type']}"
    if a['props']:
        s += ' ' + a['props']
    return s


def op_sig(o):
    return f"{o['vis']} {o['name']}(" + ', '.join(f'{n}: {t}' for n, t in o['params']) + f"): {o['ret']}"


def wrap(sig, maxw):
    """Split a signature into lines no wider than maxw; continuation lines are indented."""
    if tw(sig) <= maxw:
        return [sig]
    # candidate break points: after '(' , after ', ' and before '): '
    parts = re.split(r'(?<=\()|(?<=, )|(?<=\): )|(?<=: )(?=[A-Z][A-Za-z]*<)', sig)
    lines, cur = [], ''
    for p in parts:
        lim = maxw if not lines else maxw - INDENT
        if cur and tw(cur + p) > lim:
            lines.append(cur.rstrip())
            cur = p
        else:
            cur += p
    lines.append(cur)
    return lines


# ------------------------------------------------------------ boxes
class Box:
    def __init__(self, cid, x, y, mode='full', width=None, fill=None, label=None, show=None, compact=False):
        # show: optional set of member names; other members are left out (pattern views)
        # compact: list members by visibility and name only, as in the Example Report's
        # package diagrams; the full signatures are in the class specifications (Section 4.2)
        self.cid, self.x, self.y, self.mode = cid, x, y, mode     # x = left, y = top
        self.compact = compact
        k = self.k = CK if compact else 1.0      # names-only boxes use a larger font
        lh = self.lh = LH * k
        c = cat.CLASSES.get(cid)
        self.c = c
        name = label or cid
        if c and c.get('tparam'):
            name = cid
        self.name = name
        self.stereo = (c or {}).get('stereo') if c else None
        if mode == 'ref':
            self.fill = fill or 'PaleGray'
        else:
            self.fill = fill or 'LaneBlue'
        self.attr_lines, self.op_lines = [], []
        if mode == 'full' and c:
            for a in c['attrs']:
                if show is not None and a['name'] not in show:
                    continue
                if compact:
                    self.attr_lines.append([f"{a['vis']} {a['name']}"])
                    continue
                sig = attr_sig(a)
                if tw(sig) > MAXW and a['props']:
                    base = sig[:-len(a['props'])].rstrip()
                    self.attr_lines.append([base, a['props']] if tw(base) <= MAXW else wrap(base, MAXW) + [a['props']])
                else:
                    self.attr_lines.append(wrap(sig, MAXW))
            for o in c['ops']:
                if show is not None and o['name'] not in show:
                    continue
                self.op_lines.append([f"{o['vis']} {o['name']}()"] if compact else wrap(op_sig(o), MAXW))
        widths = [k * tw(l) + (INDENT if i else 0) for g in self.attr_lines + self.op_lines for i, l in enumerate(g)]
        widths += [k * tw(name, True) + 0.1]
        if self.stereo:
            widths.append(k * tw('«' + self.stereo + '»'))
        self.w = width or (max(widths) + 2 * PADX + 0.02)
        nh = 1 + (1 if self.stereo else 0)
        self.hh = nh * lh + 2 * PADY + (0.16 if mode == 'ref' else 0)
        if mode == 'ref':
            self.w = width or (k * tw(name, True) + 0.5)
        na = sum(len(g) for g in self.attr_lines)
        no = sum(len(g) for g in self.op_lines)
        if mode == 'full':
            self.ha = max(na, 0) * lh + 2 * PADY if na else 2 * PADY + 0.06
            self.ho = max(no, 0) * lh + 2 * PADY if no else 2 * PADY + 0.06
        else:
            self.ha = self.ho = 0
        self.h = self.hh + self.ha + self.ho

    # geometry helpers (y grows downward in layout space; TikZ gets -y)
    @property
    def l(self): return self.x
    @property
    def r(self): return self.x + self.w
    @property
    def t(self): return self.y
    @property
    def b(self): return self.y + self.h

    def anchor(self, side, frac=0.5):
        if side == 'N': return (self.l + frac * self.w, self.t)
        if side == 'S': return (self.l + frac * self.w, self.b)
        if side == 'W': return (self.l, self.t + frac * self.h)
        if side == 'E': return (self.r, self.t + frac * self.h)
        raise ValueError(side)

    def tikz(self):
        X, Y = self.x, -self.y
        o = []
        cl = 'clinec' if self.compact else 'cline'
        bf = r'\cfontc\bfseries' if self.compact else r'\cfont\bfseries'
        o.append(rf"\draw[cbox,fill={self.fill}] ({X:.3f},{Y:.3f}) rectangle ({X + self.w:.3f},{Y - self.hh:.3f});")
        cy = Y - PADY - (0.08 if self.mode == 'ref' else 0)
        cx = X + self.w / 2
        if self.stereo:
            o.append(rf"\node[{cl},anchor=north] at ({cx:.3f},{cy:.3f}) {{\guillemotleft {esc(self.stereo)}\guillemotright}};")
            cy -= self.lh
        nm = esc(self.name)
        if self.stereo == 'interface' or (self.c and self.c.get('abstract')):
            nm = r'\textit{' + nm + '}'
        o.append(rf"\node[{cl},anchor=north,font={bf}] at ({cx:.3f},{cy:.3f}) {{{nm}}};")
        if self.c and self.c.get('tparam') and self.mode == 'full':
            tx = X + self.w
            o.append(rf"\node[cline,draw=lineC,dashed,fill=white,anchor=south east,inner sep=1.2pt] at ({tx + 0.18:.3f},{Y - 0.12:.3f}) {{{esc(self.c['tparam'])}}};")
        if self.mode != 'full':
            return o
        ya = Y - self.hh
        o.append(rf"\draw[cbox,fill=white] ({X:.3f},{ya:.3f}) rectangle ({X + self.w:.3f},{ya - self.ha:.3f});")
        cy = ya - PADY
        for g in self.attr_lines:
            for i, l in enumerate(g):
                o.append(rf"\node[{cl}] at ({X + PADX + (INDENT if i else 0):.3f},{cy:.3f}) {{{self._fmt(l)}}};")
                cy -= self.lh
        yo = ya - self.ha
        o.append(rf"\draw[cbox,fill=white] ({X:.3f},{yo:.3f}) rectangle ({X + self.w:.3f},{yo - self.ho:.3f});")
        cy = yo - PADY
        for g in self.op_lines:
            for i, l in enumerate(g):
                o.append(rf"\node[{cl}] at ({X + PADX + (INDENT if i else 0):.3f},{cy:.3f}) {{{self._fmt(l)}}};")
                cy -= self.lh
        return o

    def _fmt(self, l):
        return esc(l)


# ------------------------------------------------------------ relationships
TIPS = {
    'assoc': ('', ''),
    'nav': ('', 'nav'),
    'comp': ('compo', ''),
    'aggr': ('aggr', ''),
    'gen': ('', 'gen'),
    'real': ('', 'gen'),
    'dep': ('', 'dep'),
    'aclass': ('', ''),
}


class Rel:
    def __init__(self, kind, a, b, m1='', m2='', label='', route=None, lpos=0.5, lside='above',
                 m1side=None, m2side=None, via=None, stereo=''):
        """a, b = (cid, side, frac). kind in assoc, nav, comp, aggr, gen, real, dep.
        For comp/aggr the whole is a. For gen/real/dep the arrow points at b.
        route: list of 'h'/'v' moves or explicit via points."""
        self.kind, self.a, self.b = kind, a, b
        self.m1, self.m2, self.label, self.lpos, self.lside = m1, m2, label, lpos, lside
        self.m1side, self.m2side = m1side, m2side
        self.via = via or []
        self.stereo = stereo


def points(rel, boxes):
    pa = boxes[rel.a[0]].anchor(rel.a[1], rel.a[2] if len(rel.a) > 2 else 0.5)
    if rel.b[0] == '@':
        return [pa, (rel.b[1], rel.b[2])]
    bb = boxes[rel.b[0]]
    if len(rel.b) > 2:
        pb = bb.anchor(rel.b[1], rel.b[2])
    elif not rel.via and rel.b[1] in 'WE' and rel.a[1] in 'WE':
        pb = (bb.l if rel.b[1] == 'W' else bb.r, pa[1])
    elif not rel.via and rel.b[1] in 'NS' and rel.a[1] in 'NS':
        pb = (pa[0], bb.t if rel.b[1] == 'N' else bb.b)
    else:
        pb = bb.anchor(rel.b[1], 0.5)
    pts = [pa]
    for v in rel.via:
        # v is ('x', value) → vertical/horizontal turn, or (x, y)
        if v[0] == 'x':
            last = pts[-1]
            pts.append((v[1], last[1]))
        elif v[0] == 'y':
            last = pts[-1]
            pts.append((last[0], v[1]))
        elif v[0] == 'hx':    # go horizontally to b's x
            last = pts[-1]
            pts.append((pb[0], last[1]))
        elif v[0] == 'vy':    # go vertically to b's y
            last = pts[-1]
            pts.append((last[0], pb[1]))
        elif v[0] == 'p':     # absolute point
            pts.append((v[1], v[2]))
        else:
            pts.append(v)
    # final elbow if needed
    last = pts[-1]
    if abs(last[0] - pb[0]) > 1e-6 and abs(last[1] - pb[1]) > 1e-6:
        if rel.b[1] in 'NS':
            pts.append((pb[0], last[1]))
        else:
            pts.append((last[0], pb[1]))
    pts.append(pb)
    return pts


def outward(side):
    return {'N': (0, -1), 'S': (0, 1), 'W': (-1, 0), 'E': (1, 0)}[side]


def mult_pos(p, side, which, text, head=False):
    """Place a multiplicity next to the end point p on box side `side`.
    which: 'r'/'l' (right/left of a vertical line), 'a'/'b' (above/below a horizontal one)."""
    dx, dy = outward(side)
    w = tw(text) + 0.06
    off = 0.3 if head else 0.06
    if side in 'NS':
        y = p[1] + dy * (off + 0.14)
        x = p[0] + (0.08 + w / 2) * (-1 if which in ('l', 'a') else 1)
        return (x, y)
    else:
        x = p[0] + dx * (off + 0.04 + w / 2)
        y = p[1] + (0.17 if which in ('b', 'r') else -0.17)
        return (x, y)


# Layout context for compact package diagrams: diagrams.py builds each layout twice, once
# with full signatures to measure it and once with names only, moving every y coordinate
# through the monotone map fy so that shorter boxes close up the gaps above them.
CTX = {'compact': False, 'fy': None}


def shrink_map(full_boxes, compact_boxes):
    """Piecewise-linear map from full-layout y to compact-layout y. Inside the vertical span of
    a box the slope is the largest height ratio of the boxes covering it; between boxes it is 1."""
    ys = sorted({v for b in full_boxes.values() for v in (b.t, b.b)})
    ratio = {k: compact_boxes[k].h / b.h for k, b in full_boxes.items()}
    knots = [(ys[0], ys[0])]
    for y0, y1 in zip(ys, ys[1:]):
        cover = [ratio[k] for k, b in full_boxes.items() if b.t <= y0 + 1e-9 and b.b >= y1 - 1e-9]
        s = max(cover) if cover else 1.0
        knots.append((y1, knots[-1][1] + s * (y1 - y0)))

    def f(y):
        if y <= knots[0][0]:
            return y - knots[0][0] + knots[0][1]
        for (a, fa), (b, fb) in zip(knots, knots[1:]):
            if y <= b:
                return fa + (fb - fa) * (y - a) / (b - a) if b > a else fa
        return y - knots[-1][0] + knots[-1][1]
    return f


class Diagram:
    def __init__(self, name, compact=None):
        self.name = name
        self.compact = CTX['compact'] if compact is None else compact
        self.fy = CTX['fy'] or (lambda y: y)
        self.boxes = {}
        self.rels = []
        self.notes = []
        self.trees = []
        self.problems = []
        self.raw = []

    def add(self, cid, x, y, **kw):
        kw.setdefault('compact', self.compact)
        self.boxes[cid] = Box(cid, x, self.fy(y), **kw)
        return self.boxes[cid]

    def rel(self, *a, **kw):
        if kw.get('via'):
            kw['via'] = [('y', self.fy(v[1])) if v[0] == 'y' else v for v in kw['via']]
        self.rels.append(Rel(*a, **kw))

    def tree(self, kind, whole, parts, bus, m_whole='1'):
        """Composition/aggregation drawn in shared-target style: one diamond on the whole,
        a trunk to a horizontal bus at y=bus and a branch down to each part's top side."""
        self.trees.append((kind, whole, parts, self.fy(bus), m_whole))

    def note(self, x, y, w, text):
        self.notes.append((x, self.fy(y), w, text))

    # ---------------------------------------------------------- checks
    def tree_paths(self):
        out = []
        for kind, whole, parts, bus, mw in self.trees:
            p0 = self.boxes[whole[0]].anchor(whole[1], whole[2] if len(whole) > 2 else 0.5)
            xs = []
            branches = []
            for cid, m in parts:
                b = self.boxes[cid]
                x = b.l + b.w / 2 if len(parts[0]) < 3 else b.l + b.w / 2
                xs.append(x)
                branches.append(((x, bus), (x, b.t), m, cid))
            lo, hi = min(xs + [p0[0]]), max(xs + [p0[0]])
            out.append((kind, whole[0], p0, (p0[0], bus), lo, hi, bus, branches, mw))
        return out

    def check(self):
        rects = {k: (b.l, b.t, b.r, b.b) for k, b in self.boxes.items()}
        names = list(rects)
        for i, a in enumerate(names):
            for b in names[i + 1:]:
                A, B = rects[a], rects[b]
                if A[0] < B[2] + 0.15 and B[0] < A[2] + 0.15 and A[1] < B[3] + 0.15 and B[1] < A[3] + 0.15:
                    self.problems.append(f'boxes overlap/too close: {a} {b}')
        labels = []
        for kind, wc, p0, p1, lo, hi, bus, branches, mw in self.tree_paths():
            segs = [(p0, p1, wc, None), ((lo, bus), (hi, bus), None, None)] + [(a, b, None, cid) for a, b, m, cid in branches]
            for (x1, y1), (x2, y2), own1, own2 in segs:
                lo_x, hi_x = sorted((x1, x2)); lo_y, hi_y = sorted((y1, y2))
                for k, (l, t, rr, bb) in rects.items():
                    if k in (own1, own2):
                        continue
                    if hi_x > l - 0.04 and lo_x < rr + 0.04 and hi_y > t - 0.04 and lo_y < bb + 0.04:
                        self.problems.append(f'tree of {wc} crosses box {k}')
        for r in self.rels:
            pts = points(r, self.boxes)
            for end, p in ((r.a, pts[0]), (r.b, pts[-1])):
                if end[0] == '@':
                    continue
                bx = self.boxes[end[0]]
                on = (abs(p[0] - bx.l) < 1e-3 or abs(p[0] - bx.r) < 1e-3) and bx.t - 1e-3 <= p[1] <= bx.b + 1e-3 \
                    or (abs(p[1] - bx.t) < 1e-3 or abs(p[1] - bx.b) < 1e-3) and bx.l - 1e-3 <= p[0] <= bx.r + 1e-3
                if not on:
                    self.problems.append(f'edge {r.a[0]}->{r.b[0]} does not end on {end[0]}')
            for (x1, y1), (x2, y2) in zip(pts, pts[1:]):
                if abs(x1 - x2) > 1e-6 and abs(y1 - y2) > 1e-6:
                    self.problems.append(f'diagonal segment {r.a[0]}->{r.b[0]}')
                for k, (l, t, rr, bb) in rects.items():
                    ends = (r.a[0], r.b[0])
                    lo_x, hi_x = sorted((x1, x2)); lo_y, hi_y = sorted((y1, y2))
                    if k in ends:
                        # segment may only touch its own box on the border
                        if lo_x > l + 1e-3 and hi_x < rr - 1e-3 and lo_y > t + 1e-3 and hi_y < bb - 1e-3:
                            self.problems.append(f'segment inside own box {k}')
                        continue
                    if hi_x > l - 0.04 and lo_x < rr + 0.04 and hi_y > t - 0.04 and lo_y < bb + 0.04:
                        self.problems.append(f'edge {r.a[0]}->{r.b[0]} crosses box {k}')
            for lab in self.label_rects(r, pts):
                labels.append((lab, r))
        for (lab, r) in labels:
            for k, (l, t, rr, bb) in rects.items():
                if lab[0] < rr and l < lab[2] and lab[1] < bb and t < lab[3]:
                    self.problems.append(f'label "{lab[4]}" of {r.a[0]}->{r.b[0]} overlaps box {k}')
        for i in range(len(labels)):
            for j in range(i + 1, len(labels)):
                A, B = labels[i][0], labels[j][0]
                if A[0] < B[2] and B[0] < A[2] and A[1] < B[3] and B[1] < A[3]:
                    self.problems.append(f'labels overlap: "{A[4]}" "{B[4]}"')
        return self.problems

    def label_rects(self, r, pts):
        out = []
        for text, p, side, which, head in self.ends(r, pts):
            if text:
                x, y = mult_pos(p, side, which, text, head)
                w = tw(text) + 0.06
                out.append((x - w / 2, y - 0.12, x + w / 2, y + 0.12, text))
        if r.label:
            x, y, anchor = self.label_xy(r, pts)
            w = max(tw(s) for s in r.label.split('\n')) + 0.08
            h = 0.25 * len(r.label.split('\n'))
            if anchor == 'south':
                out.append((x - w / 2, y - h - 0.03, x + w / 2, y - 0.03, r.label))
            elif anchor == 'north':
                out.append((x - w / 2, y + 0.03, x + w / 2, y + h + 0.03, r.label))
            elif anchor == 'west':
                out.append((x + 0.04, y - h / 2, x + w + 0.04, y + h / 2, r.label))
            else:
                out.append((x - w - 0.04, y - h / 2, x - 0.04, y + h / 2, r.label))
        return out

    def ends(self, r, pts):
        h1 = r.kind in ('comp', 'aggr')
        h2 = r.kind in ('nav', 'gen', 'real', 'dep')
        sa = r.a[1]
        sb = r.b[1] if r.b[0] != '@' else 'N'
        da = 'b' if sa in 'WE' else 'l'
        db = 'b' if sb in 'WE' else 'l'
        return ((r.m1, pts[0], sa, r.m1side or da, h1), (r.m2, pts[-1], sb, r.m2side or db, h2))

    def label_xy(self, r, pts):
        # put the label on the longest segment at lpos
        segs = list(zip(pts, pts[1:]))
        seg = max(segs, key=lambda s: abs(s[0][0] - s[1][0]) + abs(s[0][1] - s[1][1]))
        (x1, y1), (x2, y2) = seg
        x = x1 + (x2 - x1) * r.lpos
        y = y1 + (y2 - y1) * r.lpos
        horiz = abs(y1 - y2) < 1e-6
        if horiz:
            anchor = 'south' if r.lside == 'above' else 'north'
        else:
            anchor = 'west' if r.lside in ('right', 'above') else 'east'
        return x, y, anchor

    # ---------------------------------------------------------- output
    def tikz(self):
        o = [r'\begin{tikzpicture}[x=1cm,y=1cm]']
        for b in self.boxes.values():
            o += b.tikz()
        for r in self.rels:
            pts = points(r, self.boxes)
            path = ' -- '.join(f'({x:.3f},{-y:.3f})' for x, y in pts)
            style = {'assoc': 'rassoc', 'nav': 'rnav', 'comp': 'rcomp', 'aggr': 'raggr',
                     'gen': 'rgen', 'real': 'rreal', 'dep': 'rdep', 'aclass': 'raclass'}[r.kind]
            o.append(rf'\draw[{style}] {path};')
            for text, p, side, which, head in self.ends(r, pts):
                if text:
                    x, y = mult_pos(p, side, which, text, head)
                    o.append(rf'\node[mult] at ({x:.3f},{-y:.3f}) {{{esc(text)}}};')
            if r.label:
                x, y, anchor = self.label_xy(r, pts)
                lab = r'\\'.join(esc(s) for s in r.label.split('\n'))
                o.append(rf'\node[rlabel,anchor={anchor}] at ({x:.3f},{-y:.3f}) {{{lab}}};')
        for kind, wc, p0, p1, lo, hi, bus, branches, mw in self.tree_paths():
            style = 'rcomp' if kind == 'comp' else 'raggr'
            o.append(rf'\draw[{style}] ({p0[0]:.3f},{-p0[1]:.3f}) -- ({p1[0]:.3f},{-p1[1]:.3f});')
            o.append(rf'\draw[rassoc] ({lo:.3f},{-bus:.3f}) -- ({hi:.3f},{-bus:.3f});')
            if mw:
                o.append(rf'\node[mult] at ({p0[0] + 0.16:.3f},{-(p0[1] + 0.42):.3f}) {{{esc(mw)}}};')
            for (a, b, m, cid) in branches:
                o.append(rf'\draw[rassoc] ({a[0]:.3f},{-a[1]:.3f}) -- ({b[0]:.3f},{-b[1]:.3f});')
                if m:
                    w = tw(m) + 0.06
                    o.append(rf'\node[mult] at ({b[0] + 0.08 + w / 2:.3f},{-(b[1] - 0.17):.3f}) {{{esc(m)}}};')
        o += self.raw
        for (x, y, w, text) in self.notes:
            o.append(rf'\node[cnote,text width={w:.2f}cm,anchor=north west] at ({x:.3f},{-y:.3f}) {{{text}}};')
        o.append(r'\end{tikzpicture}')
        return '\n'.join(o) + '\n'

    def extent(self):
        xs = [b.l for b in self.boxes.values()] + [b.r for b in self.boxes.values()]
        ys = [b.t for b in self.boxes.values()] + [b.b for b in self.boxes.values()]
        return min(xs), min(ys), max(xs), max(ys)


PREAMBLE = r"""% Styles for the generated design class diagrams (tools/design-model/classgen.py)
\providecommand{\cfont}{\fontsize{6.3}{7.4}\selectfont\sffamily}
\providecommand{\cfontc}{\fontsize{7.2}{8.5}\selectfont\sffamily}
\tikzset{
  cbox/.style={draw=lineC,line width=.45pt},
  cline/.style={anchor=north west,inner sep=0pt,font=\cfont,text height=1.55mm,text depth=.45mm},
  clinec/.style={anchor=north west,inner sep=0pt,font=\cfontc,text height=1.77mm,text depth=.51mm},
  mult/.style={font=\cfont,inner sep=.6pt},
  rlabel/.style={font=\cfont\itshape,inner sep=1.2pt,align=center},
  cnote/.style={draw=lineC,fill=PaleAmber,font=\cfont,inner sep=3pt,align=left,line width=.4pt},
  rassoc/.style={draw=lineC,line width=.5pt},
  rnav/.style={rassoc,-{Straight Barb[length=1.9mm,width=1.8mm]}},
  rcomp/.style={rassoc,{Diamond[fill=lineC,length=2.6mm,width=1.7mm]}-},
  raggr/.style={rassoc,{Diamond[fill=white,length=2.6mm,width=1.7mm]}-},
  rgen/.style={rassoc,-{Triangle[open,fill=white,length=2.4mm,width=2.4mm]}},
  rreal/.style={rassoc,dashed,-{Triangle[open,fill=white,length=2.4mm,width=2.4mm]}},
  raclass/.style={rassoc,dashed},
  rdep/.style={rassoc,dashed,-{Straight Barb[length=1.9mm,width=1.8mm]}},
}
"""
