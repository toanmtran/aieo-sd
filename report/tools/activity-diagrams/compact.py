"""Compact the vertical layout of the activity diagrams in figures/activities.

Every node keeps its lane (x position), its row (nodes that share a y stay on one
row) and the order of rows. Each row is moved up as far as the minimum gaps allow:
GAP between boxes that overlap horizontally, CROSS between a node and the row above
when an elbow edge enters it from another lane. All other coordinates (bends of
edges) are mapped by linear interpolation between the old and new row positions.
Run once on the original files:  python tools/activity-diagrams/compact.py figures/activities/*.tex
The figures in the report have already been compacted (and their minimum box height
reduced from 9 mm to 7 mm); running it again only tightens them further, it does not
restore the originals, which are kept in build/c-changes-backup/before-c-changes.zip.
"""
import re, sys, math

GAP = 0.40      # clear space between two boxes in the same column (arrow + guard)
CROSS = 0.42    # clear space above a node entered from the side
CHAR = 0.135    # average width of a footnotesize sans character (cm)
LINE = 0.34     # line height (cm)

NODE = re.compile(r'\\node\[([^\]]*)\]\s*\(([^)]*)\)\s*at\s*\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\)\s*\{(.*?)\};')
COORD = re.compile(r'\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\)')


def size(opts, text):
    kind = opts.split(',')[0].strip()
    if kind == 'start':
        return 0.36, 0.36
    if kind == 'end':
        return 0.48, 0.48
    if kind == 'decision':
        return 0.9, 0.72
    m = re.search(r'text width=([\d.]+)cm', opts)
    w = float(m.group(1)) if m else 3.0
    m = re.search(r'minimum height=([\d.]+)mm', opts)
    minh = float(m.group(1)) / 10 if m else 0.8
    plain = re.sub(r'\\[a-zA-Z]+\{([^}]*)\}', r'\1', text)
    lines = 0
    for part in re.split(r'\\\\', plain):
        lines += max(1, math.ceil(len(part.strip()) * CHAR / w))
    return w + 0.21, max(minh, lines * LINE + 0.22)


def compact(src):
    nodes = []
    for m in NODE.finditer(src):
        opts, name, x, y, text = m.groups()
        w, h = size(opts, text)
        nodes.append(dict(name=name, x=float(x), y=float(y), w=w, h=h))
    rows = sorted({round(n['y'], 2) for n in nodes}, reverse=True)
    new = {}
    for j, ry in enumerate(rows):
        members = [n for n in nodes if round(n['y'], 2) == ry]
        if j == 0:
            new[ry] = ry
            continue
        prev = rows[j - 1]
        hmax = max(n['h'] for n in members)
        cand = new[prev] - (hmax / 2 + CROSS + min(n['h'] for n in nodes if round(n['y'], 2) == prev) / 2 * 0)
        # never closer than CROSS below the centre line of the previous row
        cand = min(cand, new[prev] - (hmax / 2 + CROSS))
        for k in rows[:j]:
            for a in (n for n in nodes if round(n['y'], 2) == k):
                for b in members:
                    if abs(a['x'] - b['x']) < (a['w'] + b['w']) / 2:
                        cand = min(cand, new[k] - (a['h'] / 2 + b['h'] / 2 + GAP))
        # never move a row down, never enlarge a step
        cand = max(cand, new[prev] - (prev - ry))
        new[ry] = round(cand, 3)
    pts = [(0.0, 0.0)] + [(ry, new[ry]) for ry in rows]
    pts.sort(reverse=True)

    def f(y):
        if y >= pts[0][0]:
            return y
        for (y0, n0), (y1, n1) in zip(pts, pts[1:]):
            if y1 <= y <= y0:
                return n0 if y0 == y1 else n1 + (y - y1) * (n0 - n1) / (y0 - y1)
        return y - (pts[-1][0] - pts[-1][1])

    out = []
    for line in src.split('\n'):
        if line.startswith('\\begin{swimlane}'):
            out.append(line)
            continue
        out.append(COORD.sub(lambda m: f'({m.group(1)},{f(float(m.group(2))):.2f})', line))
    return '\n'.join(out), rows[-1], new[rows[-1]]


if __name__ == '__main__':
    for path in sys.argv[1:]:
        s = open(path, encoding='utf-8').read()
        t, old, nw = compact(s)
        open(path, 'w', encoding='utf-8', newline='\n').write(t)
        print(f'{path}: lowest row {old:.2f} -> {nw:.2f}')
