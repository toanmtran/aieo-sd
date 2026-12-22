"""Analysis-level UML sequence diagram generator (TikZ output).

Diagrams are described with a small tree DSL (see sd_specs.py). The generator
computes lifeline positions from label widths, lays messages out top-down,
nests activation bars, draws combined fragments and checks the BCE
interaction rules of L06 (slide 25).
"""
import re

# ---------------------------------------------------------------- metrics
_W = {}
for _c, _w in zip("abcdefghijklmnopqrstuvwxyz",
                  [556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500]):
    _W[_c] = _w
for _c, _w in zip("ABCDEFGHIJKLMNOPQRSTUVWXYZ",
                  [667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611]):
    _W[_c] = _w
for _c in "0123456789":
    _W[_c] = 556
_W.update({' ': 278, '(': 333, ')': 333, ',': 278, '.': 278, ':': 278, ';': 278, '[': 278, ']': 278,
           '-': 333, '/': 278, '«': 556, '»': 556, '=': 584, '<': 584, '>': 584, '_': 556, "'": 191,
           '?': 556, '!': 278, '+': 584, '*': 389, '&': 667, '{': 334, '}': 334, '|': 260, '%': 889,
           '–': 556, '≤': 549, '≥': 549, '×': 584, '…': 1000, '#': 556})
FONT_PT = 7.6 * 0.92          # \fontsize{7.6} with Heros Scale=.92
PT_CM = 2.54 / 72.27
LINE = 0.31                   # baseline skip (8.8pt) in cm


def tw(s, bold=False):
    """Estimated width (cm) of one line of label text."""
    w = sum(_W.get(c, 556) for c in s) / 1000.0 * FONT_PT * PT_CM
    return w * (1.07 if bold else 1.0)


def lines_of(s):
    return s.split('\n')


def width_of(s, bold=False):
    return max(tw(l, bold) for l in lines_of(s))


def tex(s):
    s = s.replace('{', r'\{').replace('}', r'\}')
    for a, b in (('&', r'\&'), ('%', r'\%'), ('#', r'\#'), ('_', r'\_'), ('$', r'\$')):
        s = s.replace(a, b)
    return r'\\'.join(lines_of(s))


# ---------------------------------------------------------------- DSL
class Part:
    def __init__(self, kind, key, name, created=False):
        self.kind, self.key, self.name, self.created = kind, key, name, created
        self.x = 0.0
        self.idx = 0

    @property
    def label_lines(self):
        return lines_of(self.name)

    @property
    def is_actor(self):
        return self.kind == 'actor'

    def display_lines(self):
        if self.is_actor:
            return self.label_lines
        ls = self.label_lines
        if ':' in self.name:
            return ls
        return [(':' if i == 0 else '') + l for i, l in enumerate(ls)]

    def name_width(self):
        return max(tw(l) for l in self.display_lines())

    def head_width(self):
        icon = {'actor': 0.5, 'boundary': 0.86, 'control': 0.56, 'entity': 0.64}[self.kind]
        return max(icon, self.name_width())


def actor(key, name):
    return Part('actor', key, name)


def boundary(key, name, created=False):
    return Part('boundary', key, name, created)


def control(key, name, created=False):
    return Part('control', key, name, created)


def entity(key, name, created=False):
    return Part('entity', key, name, created)


class Ev:
    pass


class Msg(Ev):
    """kind: sync | async. ret: reply label or None. body: nested events."""
    def __init__(self, kind, src, dst, label, body, ret=None):
        self.kind, self.src, self.dst, self.label, self.body, self.ret = kind, src, dst, label, list(body), ret


class Self(Ev):
    def __init__(self, p, label, body, kind='sync'):
        self.p, self.label, self.body, self.kind = p, label, list(body), kind


class Create(Ev):
    def __init__(self, src, dst, label, ret=None):
        self.src, self.dst, self.label, self.ret = src, dst, label, ret


class Destroy(Ev):
    def __init__(self, src, dst, label='«destroy»'):
        self.src, self.dst, self.label = src, dst, label


class Frag(Ev):
    def __init__(self, op, operands):
        self.op, self.operands = op, [(g, list(evs)) for g, evs in operands]


class Ref(Ev):
    def __init__(self, text, p1, p2):
        self.text, self.p1, self.p2 = text, p1, p2


class Note(Ev):
    def __init__(self, p, text, side='right'):
        self.p, self.text, self.side = p, text, side


class Gate(Ev):
    """Message entering the interaction through the frame (from an enclosing interaction)."""
    def __init__(self, dst, label, body, kind='async'):
        self.dst, self.label, self.body, self.kind = dst, label, list(body), kind


class Gap(Ev):
    def __init__(self, h):
        self.h = h


def call(src, dst, label, *body, ret=None, spont=False):
    m = Msg('sync', src, dst, label, body, ret)
    m.spont = spont
    return m


def send(src, dst, label, *body, spont=False):
    m = Msg('async', src, dst, label, body)
    m.spont = spont
    return m


def selfcall(p, label, *body):
    return Self(p, label, body)


def selfsend(p, label, *body):
    return Self(p, label, body, kind='async')


def note(p, text, side='right'):
    return Note(p, text, side)


def gate(dst, label, *body, kind='async'):
    return Gate(dst, label, body, kind)


def create(src, dst, label='«create»', ret=None):
    return Create(src, dst, label, ret)


def destroy(src, dst, label='«destroy»'):
    return Destroy(src, dst, label)


def opt(guard, *evs):
    return Frag('opt', [(guard, evs)])


def loop(guard, *evs):
    return Frag('loop', [(guard, evs)])


def brk(guard, *evs):
    return Frag('break', [(guard, evs)])


def alt(*ops):
    return Frag('alt', ops)


def par(*ops):
    return Frag('par', ops)


def ref(text, p1, p2):
    return Ref(text, p1, p2)


def gap(h=0.15):
    return Gap(h)


class Diagram:
    def __init__(self, code, title, parts, events, width=16.0, file=None):
        self.code, self.title, self.parts, self.events = code, title, parts, events
        self.width = width
        self.file = file or code
        self.P = {p.key: p for p in parts}
        for i, p in enumerate(parts):
            p.idx = i


# ---------------------------------------------------------------- rules
ALLOWED = {('actor', 'boundary'), ('boundary', 'boundary'), ('boundary', 'control'), ('control', 'boundary'),
           ('control', 'control'), ('control', 'entity'), ('entity', 'entity'), ('boundary', 'actor')}


def walk(events):
    for e in events:
        yield e
        if isinstance(e, (Msg, Self, Gate)):
            yield from walk(e.body)
        elif isinstance(e, Frag):
            for _, evs in e.operands:
                yield from walk(evs)


def op_name(label):
    l = label.replace('\n', ' ')
    l = re.sub(r'^\[[^\]]*\]\s*', '', l)
    l = re.sub(r'\s+', ' ', l).strip()
    l = re.sub(r'\(\s+', '(', l)
    l = re.sub(r'\s+\)', ')', l)
    return l


def check(d):
    errs = []
    kinds = {p.key: p.kind for p in d.parts}
    used = set()
    for e in walk(d.events):
        if isinstance(e, (Msg, Create, Destroy)):
            used.update([e.src, e.dst])
            pair = (kinds[e.src], kinds[e.dst])
            if pair not in ALLOWED:
                errs.append(f'{d.code}: forbidden {pair[0]}->{pair[1]} {e.src}->{e.dst} "{op_name(e.label)}"')
        elif isinstance(e, Self):
            used.add(e.p)
        elif isinstance(e, Gate):
            used.add(e.dst)
        elif isinstance(e, Note):
            used.add(e.p)
        elif isinstance(e, Ref):
            used.update([e.p1, e.p2])
    if not any(p.kind == 'control' for p in d.parts):
        errs.append(f'{d.code}: no control participant')
    for p in d.parts:
        if p.key not in used:
            errs.append(f'{d.code}: participant {p.key} never used')
    return errs


def operations(d):
    """(receiver class, kind, operation, sender class) for every initiating message."""
    out = []
    names = {p.key: (p.kind, p.name.replace('\n', '')) for p in d.parts}
    for e in walk(d.events):
        if isinstance(e, Msg):
            out.append((names[e.dst], e.kind, op_name(e.label), names[e.src]))
        elif isinstance(e, Self):
            out.append((names[e.p], 'self', op_name(e.label), names[e.p]))
        elif isinstance(e, Gate):
            out.append((names[e.dst], 'gate', op_name(e.label), ('frame', 'enclosing interaction')))
        elif isinstance(e, Create):
            out.append((names[e.dst], 'create', op_name(e.label), names[e.src]))
        elif isinstance(e, Destroy):
            out.append((names[e.dst], 'destroy', op_name(e.label), names[e.src]))
    return out


# ---------------------------------------------------------------- layout constants
BAR = 0.09     # half activation width
NEST = 0.10    # nested activation offset
PAD = 0.22     # fragment padding around contents
TOP_GAP = 0.10
BOT_GAP = 0.08
SELF_W = 0.42  # self loop width
SELF_H = 0.27  # self loop drop
MIN_BAR = 0.30


def nlines(s):
    return len(lines_of(s))


def frag_depth(events):
    m = 0
    for e in events:
        if isinstance(e, Frag):
            m = max(m, 1 + max(frag_depth(evs) for _, evs in e.operands))
        elif isinstance(e, (Msg, Self, Gate)):
            m = max(m, frag_depth(e.body))
    return m


def _breaks(line):
    """Candidate split positions (index where the second part starts, cut index)."""
    out, depth = [], 0
    for i, c in enumerate(line):
        if c == '(':
            depth += 1
            if i + 1 < len(line) and line[i + 1] != ')':
                out.append((i + 1, i + 1))
        elif c == ')':
            depth -= 1
        elif c == ',' and i + 1 < len(line) and line[i + 1] == ' ':
            out.append((i + 2, i + 1))
        elif c == '»' and i + 1 < len(line) and line[i + 1] == '(':
            out.append((i + 1, i + 1))
        elif c == ' ' and (depth == 0 or True) and i > 0 and line[i - 1] != ',':
            out.append((i + 1, i))
    return out


def split_longest(text):
    ls = lines_of(text)
    k = max(range(len(ls)), key=lambda i: tw(ls[i]))
    line = ls[k]
    best = None
    for nxt, cut in _breaks(line):
        a, b = line[:cut].rstrip(), line[nxt:].lstrip()
        if not a or not b:
            continue
        m = max(tw(a), tw(b))
        if best is None or m < best[0]:
            best = (m, a, b)
    if best is None or best[0] >= tw(line) - 0.05:
        return None
    ls[k:k + 1] = [best[1], best[2]]
    return '\n'.join(ls)


def _constraints(d):
    ps = d.parts
    n = len(ps)
    cons = []
    right_need = ps[-1].head_width() / 2 + 0.12
    for e in walk(d.events):
        if isinstance(e, Msg):
            i, j = sorted((d.P[e.src].idx, d.P[e.dst].idx))
            if i != j:
                cons.append((i, j, width_of(e.label) + 0.5, e, 'label'))
                if e.ret:
                    cons.append((i, j, width_of(e.ret) + 0.5, e, 'ret'))
        elif isinstance(e, Create):
            i, j = d.P[e.src].idx, d.P[e.dst].idx
            a, b = sorted((i, j))
            cons.append((a, b, width_of(e.label) + 0.5 + d.parts[j].head_width() / 2, e, 'label'))
            if e.ret:
                cons.append((a, b, width_of(e.ret) + 0.5, e, 'ret'))
        elif isinstance(e, Destroy):
            a, b = sorted((d.P[e.src].idx, d.P[e.dst].idx))
            cons.append((a, b, width_of(e.label) + 0.5, e, 'label'))
        elif isinstance(e, Self):
            i = d.P[e.p].idx
            need = SELF_W + 0.30 + 0.55 * width_of(e.label)
            if i < n - 1:
                cons.append((i, i + 1, need, e, 'label'))
            else:
                right_need = max(right_need, SELF_W + 0.4 + width_of(e.label) + frag_depth(d.events) * PAD)
    return cons, right_need


def _gaps(d, cons):
    ps = d.parts
    n = len(ps)
    g = [max(ps[i].head_width() / 2 + ps[i + 1].head_width() / 2 + 0.28, 1.05) for i in range(n - 1)]
    for _ in range(200):
        changed = False
        for i, j, req, _e, _w in cons:
            s_ = sum(g[i:j])
            if s_ < req - 1e-6:
                add = (req - s_) / (j - i)
                for k in range(i, j):
                    g[k] += add
                changed = True
        if not changed:
            break
    return g


def _margins(d, g, right_need):
    ps = d.parts
    depth = frag_depth(d.events)
    left = ps[0].head_width() / 2 + 0.16
    gn = 0
    for e in walk(d.events):
        if isinstance(e, Gate):
            need = width_of(e.label) + 0.55
            gi = d.P[e.dst].idx
            gn = max(gn, need - sum(g[:gi]))
    left = max(left, gn)
    if depth:
        tabs = [tw(e.op, True) + 0.40 for e in walk(d.events) if isinstance(e, Frag)]
        left = max(left, 0.10 + depth * PAD + max(tabs) + 0.14)
    right = max(right_need, 0.12 + depth * PAD + 0.14)
    return left, right


def solve_x(d):
    ps = d.parts
    n = len(ps)
    for e in walk(d.events):
        if isinstance(e, Gate) and width_of(e.label) > 3.2:
            e.label = split_longest(e.label) or e.label
    for _ in range(400):
        cons, right_need = _constraints(d)
        g = _gaps(d, cons)
        left, right = _margins(d, g, right_need)
        total = left + sum(g) + right
        if total <= d.width + 1e-6:
            break
        # wrap the most demanding label among the binding constraints
        binding = [c for c in cons if sum(g[c[0]:c[1]]) - c[2] < 0.02]
        ranked = sorted(binding, key=lambda c: -(c[2] / (c[1] - c[0])))
        done = False
        for i, j, req, e, which in ranked:
            txt = e.ret if which == 'ret' else e.label
            new = split_longest(txt)
            if new:
                if which == 'ret':
                    e.ret = new
                else:
                    e.label = new
                done = True
                break
        if not done:
            break
    total = left + sum(g) + right
    warn = []
    if total > d.width + 1e-6:
        warn.append(f'{d.code}: needs {total:.2f} cm > {d.width} cm')
    else:
        extra = d.width - total
        # water-fill: raise the smallest gaps first
        gs = sorted(g)
        tot = sum(g) + extra
        h = 0
        for k in range(len(gs)):
            rem = tot - sum(gs[:k])
            cand = rem / (len(gs) - k)
            if k == len(gs) - 1 or cand <= gs[k]:
                h = cand
                break
            if cand < gs[k]:
                h = cand
                break
        # recompute precisely
        lo, hi = 0, tot
        for _ in range(60):
            mid = (lo + hi) / 2
            if sum(max(x, mid) for x in g) > tot:
                hi = mid
            else:
                lo = mid
        g = [max(x, lo) for x in g]
        right += tot - sum(g)
    x = left
    for i, p in enumerate(ps):
        p.x = x
        if i < n - 1:
            x += g[i]
    return warn


# ---------------------------------------------------------------- renderer
class R:
    def __init__(self, d):
        self.d = d
        self.P = d.P
        self.stack = {p.key: [] for p in d.parts}
        self.bars, self.arrows, self.labels, self.frags, self.xs = [], [], [], [], []
        self.notes = []
        self.head_y = {}
        self.life_top = {}
        self.life_end = {}
        self.warn = []

    # activation helpers
    def lvl(self, k):
        return len(self.stack[k]) - 1

    def cx(self, k, lv=None):
        if lv is None:
            lv = self.lvl(k)
        return self.P[k].x + max(lv, 0) * NEST

    def edge(self, k, toward):
        lv = self.lvl(k)
        if lv < 0:
            return self.P[k].x
        c = self.cx(k, lv)
        return c + BAR if toward > c else c - BAR

    def open(self, k, y):
        self.stack[k].append(y)
        return len(self.stack[k]) - 1

    def close(self, k, y):
        y0 = self.stack[k].pop()
        lv = len(self.stack[k])
        if y0 - y < MIN_BAR:
            y = y0 - MIN_BAR
        self.bars.append((self.P[k].x + lv * NEST, y0, y))
        return y

    def arrow(self, style, x1, x2, y, label, above=True):
        self.arrows.append((style, x1, y, x2, y))
        if label:
            self.labels.append(((x1 + x2) / 2, y + 0.035, 'south', label))

    # layout
    def run(self, evs, y):
        for e in evs:
            y = self.ev(e, y)
        return y

    def ev(self, e, y):
        P = self.P
        if isinstance(e, Gap):
            return y - e.h
        if isinstance(e, Msg):
            src, dst = e.src, e.dst
            spont = False
            if not P[src].is_actor and not self.stack[src]:
                if getattr(e, 'spont', False):
                    spont = True
                else:
                    self.warn.append(f'{self.d.code}: {src} sends "{op_name(e.label)}" without an activation')
            ya = y - TOP_GAP - LINE * nlines(e.label)
            if spont:
                self.open(src, ya + 0.12)
            x1 = self.edge(src, P[dst].x)
            human = P[dst].is_actor and (P[dst].idx == 0 or e.kind == 'async')
            if human:
                x2 = self.edge(dst, P[src].x)
                self.arrow('sd' + e.kind, x1, x2, ya, e.label)
                return ya - BOT_GAP
            lv = self.open(dst, ya)
            c = self.cx(dst, lv)
            x2 = c - BAR if P[src].x < c else c + BAR
            self.arrow('sd' + e.kind, x1, x2, ya, e.label)
            yb = self.run(e.body, ya - 0.10)
            if e.ret is not None:
                yr = min(yb, ya - MIN_BAR + 0.08) - TOP_GAP + 0.04 - LINE * (nlines(e.ret) - 1) - (0.17 if e.ret else 0)
                if not e.ret:
                    yr = min(yb - 0.06, ya - MIN_BAR)
                xr1 = c + BAR if P[src].x > c else c - BAR
                yend = self.close(dst, yr)
                xr2 = self.edge(src, c)
                self.arrow('sdreply', xr1, xr2, yend, e.ret)
                if spont:
                    self.close(src, yend - 0.08)
                return yend - BOT_GAP
            yend = self.close(dst, min(yb - 0.04, ya - MIN_BAR))
            if spont:
                self.close(src, ya - 0.22 if e.kind == 'async' else yend - 0.06)
            return min(yend - 0.06, ya - BOT_GAP - 0.18)
        if isinstance(e, Gate):
            dst = e.dst
            ya = y - TOP_GAP - LINE * nlines(e.label)
            lv = self.open(dst, ya)
            c = self.cx(dst, lv)
            self.arrow('sd' + e.kind, 0.0, c - BAR, ya, e.label)
            yb = self.run(e.body, ya - 0.10)
            yend = self.close(dst, min(yb - 0.04, ya - MIN_BAR))
            return yend - BOT_GAP
        if isinstance(e, Note):
            n = nlines(e.text)
            w = width_of(e.text) + 0.36
            h = 0.16 + LINE * n
            x = P[e.p].x
            x1 = x + 0.24 if e.side == 'right' else x - 0.24 - w
            x1 = min(max(x1, 0.12), self.d.width - 0.12 - w)
            yt = y - 0.10
            self.notes.append((x1, yt, x1 + w, yt - h, e.text))
            return yt - h - 0.10
        if isinstance(e, Self):
            k = e.p
            n = nlines(e.label)
            ya = y - TOP_GAP - 0.05 - (n - 1) * LINE / 2
            x1 = self.edge(k, P[k].x + 10)
            lv = self.open(k, ya - SELF_H)
            c = self.cx(k, lv)
            xr = c + BAR
            style = 'sd' + e.kind
            self.arrows.append(('path', style, f'({x1:.3f},{ya:.3f}) -- ({xr + SELF_W:.3f},{ya:.3f}) -- ({xr + SELF_W:.3f},{ya - SELF_H:.3f}) -- ({xr:.3f},{ya - SELF_H:.3f})'))
            self.labels.append((xr + SELF_W + 0.08, ya - SELF_H / 2, 'west', e.label))
            yb = self.run(e.body, ya - SELF_H - 0.08)
            yend = self.close(k, min(yb - 0.04, ya - SELF_H - 0.26))
            return min(yend, ya - SELF_H - (n - 1) * LINE / 2 - 0.1) - BOT_GAP
        if isinstance(e, Create):
            src, dst = e.src, e.dst
            p = P[dst]
            yc = y - 0.55 - LINE * (nlines(e.label) - 1)  # icon centre
            self.head_y[dst] = yc
            hw = {'actor': 0.25, 'boundary': 0.44, 'control': 0.27, 'entity': 0.31}[p.kind]
            x1 = self.edge(src, p.x)
            x2 = p.x - hw if P[src].x < p.x else p.x + hw
            self.arrow('sdcreate', x1, x2, yc, e.label)
            ytop = yc - 0.42 - LINE * len(p.display_lines()) - 0.04
            self.life_top[dst] = ytop
            if e.ret:
                yr = ytop - TOP_GAP - LINE * (nlines(e.ret) - 1) - 0.17
                self.arrow('sdreply', p.x - BAR if P[src].x < p.x else p.x + BAR, self.edge(src, p.x), yr, e.ret)
                self.bars.append((p.x, ytop - 0.02, yr))
                return yr - BOT_GAP
            return ytop - 0.10
        if isinstance(e, Destroy):
            src, dst = e.src, e.dst
            ya = y - TOP_GAP - LINE * nlines(e.label)
            x1 = self.edge(src, P[dst].x)
            x2 = P[dst].x - BAR if P[src].x < P[dst].x else P[dst].x + BAR
            self.arrow('sdsync', x1, x2, ya, e.label)
            self.xs.append((P[dst].x, ya - 0.05))
            self.life_end[dst] = ya - 0.05
            return ya - 0.32
        if isinstance(e, Ref):
            x1 = P[e.p1].x - 0.42
            x2 = max(P[e.p2].x + 0.42, x1 + width_of(e.text) + 1.3)
            x2 = min(x2, self.d.width - 0.08)
            yt = y - 0.12
            h = 0.36 + LINE * nlines(e.text)
            self.frags.append(('ref', x1, yt, x2, yt - h, e.text))
            return yt - h - 0.12
        if isinstance(e, Frag):
            yt = y - 0.10
            xl, xr = self.extent([e])
            lvl = getattr(self, 'flevel', 0)
            xl, xr = max(xl, 0.08 + 0.12 * lvl), min(xr, self.d.width - 0.08 - 0.12 * lvl)
            self.flevel = lvl + 1
            rec = {'op': e.op, 'x1': xl, 'x2': xr, 'y1': yt, 'seps': [], 'guards': []}
            yy = yt
            for i, (gd, evs) in enumerate(e.operands):
                extra = (nlines(gd) - 1) * LINE if gd else 0
                if i == 0:
                    rec['guards'].append((yt, gd))
                    yy = yt - 0.46 - extra
                else:
                    ys = yy - 0.06
                    rec['seps'].append(ys)
                    rec['guards'].append((ys, gd))
                    yy = ys - 0.40 - extra
                yy = self.run(evs, yy)
            rec['y2'] = yy - 0.10
            self.flevel = lvl
            self.frags.append(('frag', rec))
            return rec['y2'] - 0.08
        raise TypeError(e)

    def extent(self, evs):
        lo, hi = 1e9, -1e9
        P = self.P
        for e in evs:
            if isinstance(e, Msg):
                a, b = sorted((P[e.src].x, P[e.dst].x))
                lo, hi = min(lo, a - 0.12), max(hi, b + 0.22)
                l2, h2 = self.extent(e.body)
                lo, hi = min(lo, l2), max(hi, h2)
            elif isinstance(e, Self):
                x = P[e.p].x
                lo, hi = min(lo, x - 0.12), max(hi, x + 0.2 + SELF_W + 0.12 + width_of(e.label))
                l2, h2 = self.extent(e.body)
                lo, hi = min(lo, l2), max(hi, h2)
            elif isinstance(e, Create):
                a, b = sorted((P[e.src].x, P[e.dst].x))
                hw = P[e.dst].head_width() / 2
                lo, hi = min(lo, a - 0.12, P[e.dst].x - hw), max(hi, b + 0.12, P[e.dst].x + hw)
            elif isinstance(e, Destroy):
                a, b = sorted((P[e.src].x, P[e.dst].x))
                lo, hi = min(lo, a - 0.12), max(hi, b + 0.2)
            elif isinstance(e, Ref):
                lo, hi = min(lo, P[e.p1].x - 0.42), max(hi, P[e.p2].x + 0.42)
            elif isinstance(e, Note):
                w = width_of(e.text) + 0.36
                x = P[e.p].x
                if e.side == 'right':
                    lo, hi = min(lo, x - 0.12), max(hi, x + 0.24 + w)
                else:
                    lo, hi = min(lo, x - 0.24 - w), max(hi, x + 0.12)
            elif isinstance(e, Gate):
                l2, h2 = self.extent(e.body)
                lo, hi = min(lo, 0.0, l2), max(hi, P[e.dst].x + 0.2, h2)
            elif isinstance(e, Frag):
                l2 = h2 = None
                for _, sub in e.operands:
                    a, b = self.extent(sub)
                    l2 = a if l2 is None else min(l2, a)
                    h2 = b if h2 is None else max(h2, b)
                l2, h2 = l2 - PAD, h2 + PAD
                need = tw(e.op, True) + 0.55 + max(width_of('[' + g + ']') for g, _ in e.operands) + 0.25
                if h2 - l2 < need:
                    h2 = l2 + need
                lo, hi = min(lo, l2), max(hi, h2)
        return lo, hi

    def render(self):
        d = self.d
        P = self.P
        # head geometry
        ICON_Y = -0.98
        name_top = ICON_Y - 0.40
        for p in d.parts:
            if not p.created:
                self.head_y[p.key] = ICON_Y
                self.life_top[p.key] = name_top - LINE * len(p.display_lines()) - 0.04
        y0 = min(self.life_top.values()) - 0.12
        first = d.parts[0]
        actor_bar = first.is_actor and not (d.events and isinstance(d.events[0], Gate))
        if actor_bar:
            self.stack[first.key].append(y0 - 0.20)
        y = self.run(d.events, y0)
        y_end = y - 0.10
        if actor_bar:
            yb = self.stack[first.key].pop()
            self.bars.append((first.x, yb, y_end + 0.05))
        for k, st in self.stack.items():
            if st:
                self.warn.append(f'{d.code}: unclosed activation on {k}')
        H = -(y_end - 0.30)
        return self.emit(H)

    def emit(self, H):
        d = self.d
        W = d.width
        o = []
        o.append(r'\begin{tikzpicture}[sd]')
        o.append(f'% sd {d.code} {d.title}  (generated; analysis-level model)')
        # frame and tab
        tab = r'\textbf{sd}\enspace ' + tex(d.code) + r'\enspace ' + tex(d.title)
        twid = tw('sd  ' + d.code + '  ' + d.title) + 0.12
        o.append(f'\\draw[sdframe] (0,0) rectangle ({W:.3f},{-H:.3f});')
        o.append(f'\\draw[sdframe,fill=white] (0,0) -- ({twid + 0.30:.3f},0) -- ({twid + 0.30:.3f},-0.26) -- ({twid + 0.14:.3f},-0.42) -- (0,-0.42) -- cycle;')
        o.append(f'\\node[sdtext,anchor=west] at (0.12,-0.205) {{{tab}}};')
        # heads
        for p in d.parts:
            yc = self.head_y[p.key]
            icon = {'actor': 'sdActorIcon', 'boundary': 'sdBoundaryIcon', 'control': 'sdControlIcon', 'entity': 'sdEntityIcon'}[p.kind]
            o.append(f'\\{icon}{{{p.x:.3f}}}{{{yc:.3f}}}')
            ls = p.display_lines()
            if p.is_actor:
                txt = r'\\'.join(tex(l) for l in ls)
            else:
                txt = r'\\'.join(r'{\underline{' + tex(l) + '}}' for l in ls)
            o.append(f'\\node[sdname] at ({p.x:.3f},{yc - 0.40:.3f}) {{{txt}}};')
        # lifelines
        for p in d.parts:
            ye = self.life_end.get(p.key, -H + 0.12)
            o.append(f'\\draw[sdlife] ({p.x:.3f},{self.life_top[p.key]:.3f}) -- ({p.x:.3f},{ye:.3f});')
        # fragment frames (tabs and guards are drawn after the bars)
        tabs = []
        for f in self.frags:
            if f[0] == 'ref':
                _, x1, y1, x2, y2, text = f
                o_ = o
                o = tabs
                o.append(f'\\draw[sdframe,fill=white] ({x1:.3f},{y1:.3f}) rectangle ({x2:.3f},{y2:.3f});')
                o.append(f'\\draw[sdframe,fill=white] ({x1:.3f},{y1:.3f}) -- ({x1 + 0.52:.3f},{y1:.3f}) -- ({x1 + 0.52:.3f},{y1 - 0.20:.3f}) -- ({x1 + 0.40:.3f},{y1 - 0.32:.3f}) -- ({x1:.3f},{y1 - 0.32:.3f}) -- cycle;')
                o.append(f'\\node[sdop] at ({x1 + 0.23:.3f},{y1 - 0.16:.3f}) {{ref}};')
                o.append(f'\\node[sdtext] at ({(x1 + x2) / 2 + 0.25:.3f},{(y1 + y2) / 2 - 0.05:.3f}) {{{tex(text)}}};')
                o = o_
                continue
            r = f[1]
            x1, x2, y1, y2 = r['x1'], r['x2'], r['y1'], r['y2']
            opw = tw(r['op'], True) + 0.24
            o.append(f'\\draw[sdframe] ({x1:.3f},{y1:.3f}) rectangle ({x2:.3f},{y2:.3f});')
            tabs.append(f'\\draw[sdframe,fill=white] ({x1:.3f},{y1:.3f}) -- ({x1 + opw + 0.14:.3f},{y1:.3f}) -- ({x1 + opw + 0.14:.3f},{y1 - 0.20:.3f}) -- ({x1 + opw + 0.02:.3f},{y1 - 0.32:.3f}) -- ({x1:.3f},{y1 - 0.32:.3f}) -- cycle;')
            tabs.append(f'\\node[sdop,anchor=west] at ({x1 + 0.09:.3f},{y1 - 0.16:.3f}) {{{r["op"]}}};')
            for ys in r['seps']:
                o.append(f'\\draw[sdsep] ({x1:.3f},{ys:.3f}) -- ({x2:.3f},{ys:.3f});')
            for i, (yg, gd) in enumerate(r['guards']):
                if not gd:
                    continue
                gx = x1 + opw + 0.26
                gy = yg - 0.035 if i == 0 else yg - 0.065
                tabs.append(f'\\node[sdguard,anchor=north west,align=left] at ({gx:.3f},{gy:.3f}) {{[{tex(gd)}]}};')
        # bars
        for x, ya, yb in self.bars:
            o.append(f'\\draw[sdbar] ({x - BAR:.3f},{ya:.3f}) rectangle ({x + BAR:.3f},{yb:.3f});')
        o.extend(tabs)
        # destruction marks
        for x, y in self.xs:
            o.append(f'\\draw[sdx] ({x - 0.15:.3f},{y + 0.15:.3f}) -- ({x + 0.15:.3f},{y - 0.15:.3f}) ({x - 0.15:.3f},{y - 0.15:.3f}) -- ({x + 0.15:.3f},{y + 0.15:.3f});')
        # arrows
        for a in self.arrows:
            if a[0] == 'path':
                o.append(f'\\draw[{a[1]}] {a[2]};')
            else:
                st, x1, y1, x2, y2 = a
                o.append(f'\\draw[{st}] ({x1:.3f},{y1:.3f}) -- ({x2:.3f},{y2:.3f});')
        for x1, y1, x2, y2, txt in self.notes:
            o.append(f'\\draw[sdframe,fill=white] ({x1:.3f},{y1:.3f}) -- ({x2 - 0.16:.3f},{y1:.3f}) -- ({x2:.3f},{y1 - 0.16:.3f}) -- ({x2:.3f},{y2:.3f}) -- ({x1:.3f},{y2:.3f}) -- cycle;')
            o.append(f'\\draw[sdframe] ({x2 - 0.16:.3f},{y1:.3f}) -- ({x2 - 0.16:.3f},{y1 - 0.16:.3f}) -- ({x2:.3f},{y1 - 0.16:.3f});')
            o.append(f'\\node[sdtext,anchor=west,align=left] at ({x1 + 0.14:.3f},{(y1 + y2) / 2:.3f}) {{{tex(txt)}}};')
        for x, y, anc, txt in self.labels:
            o.append(f'\\node[sdmsg,anchor={anc}] at ({x:.3f},{y:.3f}) {{{tex(txt)}}};')
        o.append(r'\end{tikzpicture}')
        return '\n'.join(o) + '\n', H


def build(d):
    warn = solve_x(d)
    r = R(d)
    src, H = r.render()
    return src, H, warn + r.warn + check(d)
