"""Generate the class specifications (Section 4.2) and the traceability tables
from the design catalogue, so that diagrams and tables cannot drift apart.

usage: python tools/design-model/specgen.py
writes sections/04-classes.tex and sections/04-trace.tex
"""
import os, re, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import catalogue as cat
import diagrams

ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))

VIS = {'+': r'$+$ public', '-': r'$-$ private', '#': r'\# protected', '~': r'\textasciitilde{} package'}
PKG_TITLE = {'M': 'Model package', 'V': 'View package', 'C': 'Controller package', 'I': 'Integration package'}
FIG_OF = {}            # class id -> diagram name where it is drawn in full
for name, d in diagrams.DIAGRAMS.items():
    for b in d.boxes.values():
        if b.mode == 'full':
            FIG_OF[b.cid] = name


def esc(s):
    """Escape raw text (names, types, realization notes)."""
    out = []
    for ch in s:
        out.append({'_': r'\_', '{': r'\{', '}': r'\}', '#': r'\#', '&': r'\&', '%': r'\%',
                    '~': r'\textasciitilde{}', '$': r'\$', '^': r'\textasciicircum{}',
                    '\\': r'\textbackslash{}', '«': r'\guillemotleft{}', '»': r'\guillemotright{}'}.get(ch, ch))
    return ''.join(out)


def brk(s):
    """Escaped text with break points after commas, '<', '|' and '/'."""
    s = esc(s)
    s = s.replace(', ', r',\hspace{0pt} ').replace('<', r'<\hspace{0pt}').replace('|', r'|\hspace{0pt}')
    s = s.replace('/', r'/\hspace{0pt}').replace(r'\_', r'\_\hspace{0pt}')
    # keep nested closing brackets apart so that ">>" is not set as a guillemet ligature
    while '>>' in s:
        s = s.replace('>>', '>{}>')
    return s


def tex(s):
    """Description text is already LaTeX, apart from stray underscores (which may break the line)."""
    return re.sub(r'(?<!\\)_', r'\\_\\hspace{0pt}', s)


def sf(s):
    # allow line breaks inside long camel-case identifiers and after underscores
    s = re.sub(r'(?<=[a-z])(?=[A-Z])', r'\\hspace{0pt}', s).replace(r'\_', r'\_\hspace{0pt}')
    return r'{\sffamily ' + s + '}'


def cid_tex(cid):
    return r'\textsf{' + esc(cid) + '}'


# ----------------------------------------------------------------- relationships
def clean_label(s):
    return s.replace('\n', ' ').replace('«', '').replace('»', '').strip()


def relationships():
    rels = {}
    seen = set()

    def add(cid, text):
        rels.setdefault(cid, [])
        if text not in rels[cid]:
            rels[cid].append(text)

    def lab(r):
        l = clean_label(r.label)
        return f' ({esc(l)})' if l else ''

    for d in diagrams.DIAGRAMS.values():
        for r in d.rels:
            a = r.a[0]
            b = r.b[0]
            if r.kind == 'aclass':
                add(a, r'association class of the \emph{contributor} association between '
                    + cid_tex('M_Workspace') + ' and ' + cid_tex('M_Profile'))
                continue
            if b == '@':
                continue
            key = (r.kind, a, b, r.label)
            if key in seen:
                continue
            seen.add(key)
            m1, m2 = esc(r.m1), esc(r.m2)
            A, B = cid_tex(a), cid_tex(b)
            if r.kind in ('comp', 'aggr'):
                w = 'composition' if r.kind == 'comp' else 'aggregation'
                add(a, f'{w}: owns {m2} {B}{lab(r)}')
                add(b, f'{w}: part of {m1} {A}{lab(r)}')
            elif r.kind == 'assoc':
                if a == b:
                    add(a, f'association with itself{lab(r)}')
                    continue
                add(a, f'association with {m2} {B}{lab(r)}')
                add(b, f'association with {m1} {A}{lab(r)}')
            elif r.kind == 'nav':
                if a == b:
                    add(a, f'navigable association to {m2} {B}{lab(r)}')
                    continue
                add(a, f'navigable association to {m2} {B}{lab(r)}')
                add(b, f'referenced by {m1} {A}{lab(r)}; not navigable back')
            elif r.kind == 'gen':
                add(a, f'specializes {B}')
                add(b, f'generalizes {A}')
            elif r.kind == 'real':
                add(a, f'realizes {B}')
                add(b, f'realized by {A}')
            elif r.kind == 'dep':
                l = clean_label(r.label)
                add(a, f'depends on {B}' + (f' \\guillemotleft{{}}{esc(l)}\\guillemotright{{}}' if l and not l.startswith('call') and not l.startswith('use') and not l.startswith('create') else (f' ({esc(l)})' if l else '')))
                add(b, f'used by {A}' + (f' ({esc(l)})' if l else ''))
        for kind, whole, parts, bus, mw in d.trees:
            w = 'composition' if kind == 'comp' else 'aggregation'
            for cid, m in parts:
                add(whole[0], f'{w}: owns {esc(m)} {cid_tex(cid)}')
                add(cid, f'{w}: part of {esc(mw)} {cid_tex(whole[0])}')
    return rels


REL = relationships()


# ----------------------------------------------------------------- class blocks
def attr_rows(c):
    rows = []
    for a in c['attrs']:
        typ = brk(a['type'])
        if a['props']:
            typ += r' {\footnotesize\color{Muted}' + esc(a['props']) + '}'
        rows.append(f"{sf(brk(a['name']))} & {sf(typ)} & {VIS[a['vis']]} & {tex(a['desc'])}\\\\")
    return rows


def op_rows(c):
    rows = []
    for o in c['ops']:
        ins = r'\newline '.join(brk(f'{p}: {t}') for p, t in o['params']) or 'None'
        desc = tex(o['desc'])
        rows.append(f"{sf(esc(o['name']) + '()')} & {sf(ins)} & {sf(brk(o['ret']))} & {VIS[o['vis']]} & {desc}\\\\")
    return rows


ATTR_HEAD = (r'\toprule\rowcolor{LaneBlue}\thead{Attribute} & \thead{Data type} & \thead{Accessibility} & \thead{Description}\\\midrule')
OP_HEAD = (r'\toprule\rowcolor{LaneBlue}\thead{Method} & \thead{Input} & \thead{Output} & \thead{Accessibility} & \thead{Description}\\\midrule')


def class_block(cid):
    c = cat.CLASSES[cid]
    L = []
    head = esc(cid)
    if c['tparam']:
        head += '<' + esc(c['tparam']) + '>'
    if c['stereo']:
        head = r'\guillemotleft{}' + c['stereo'] + r'\guillemotright{} ' + head
    L.append(r'\Needspace{12\baselineskip}')
    L.append(r'\subsubsection{Class ' + head + r'}\label{cls:' + cid + '}')
    # Example-report template: description, attributes, methods. The realizing implementation is kept
    # as one line; analysis classes are traced in Table tab:trace-analysis, relationships are drawn in the diagrams.
    L.append(r'\noindent\textbf{Description:} ' + tex(c['desc']) + r' \textcolor{Muted}{Realized by:} '
             + sf(brk(c['real'])) + r'.\par\smallskip')
    L.append(r'\Needspace{6\baselineskip}\noindent\textbf{Attributes:}')
    if c['attrs']:
        L.append(r'{\small\setlength{\tabcolsep}{4pt}\renewcommand{\arraystretch}{1.05}'
                 r'\begin{longtable}{@{}L{3.0cm}L{4.15cm}L{2.0cm}L{6.15cm}@{}}')
        L.append(ATTR_HEAD + r'\endfirsthead')
        L.append(ATTR_HEAD + r'\endhead')
        L.append(r'\bottomrule\endfoot')
        L += attr_rows(c)
        L.append(r'\end{longtable}}')
    else:
        L.append(r'none; the class keeps no state of its own.\par\smallskip')
    L.append(r'\Needspace{7\baselineskip}\noindent\textbf{Methods:}')
    L.append(r'{\small\setlength{\tabcolsep}{4pt}\renewcommand{\arraystretch}{1.05}'
             r'\begin{longtable}{@{}L{2.75cm}L{3.3cm}L{3.0cm}L{2.0cm}L{3.8cm}@{}}')
    L.append(OP_HEAD + r'\endfirsthead')
    L.append(OP_HEAD + r'\endhead')
    L.append(r'\bottomrule\endfoot')
    L += op_rows(c)
    L.append(r'\end{longtable}}')
    return '\n'.join(L)


# ----------------------------------------------------------------- data types
def types_section():
    L = [r'\subsection{Data types}\label{sec:datatypes}',
         r'The specifications use the following types in addition to the design classes. '
         r'Primitive types are \textsf{String}, \textsf{Integer}, \textsf{Number}, \textsf{Boolean}, '
         r'\textsf{UUID} and \textsf{DateTime}; \textsf{void} means that an operation returns nothing. '
         r'An enumeration is realized as a TypeScript string-literal union and, where it is stored, '
         r'as a \texttt{CHECK} constraint on a \texttt{text} column (Section~\ref{sec:db}). '
         r'A structured type is a TypeScript object type or the JSON object a database function returns; '
         r'it has no behaviour of its own.', '']

    def table(caption, label, heads, widths, rows):
        cols = ''.join(f'L{{{w}cm}}' for w in widths)
        head = r'\toprule\rowcolor{LaneBlue}' + ' & '.join(r'\thead{' + h + '}' for h in heads) + r'\\\midrule'
        out = [r'{\small\setlength{\tabcolsep}{4pt}\renewcommand{\arraystretch}{1.15}\begin{longtable}{@{}' + cols + '@{}}',
               r'\caption{' + caption + r'}\label{' + label + r'}\\', head + r'\endfirsthead', head + r'\endhead',
               r'\bottomrule\endfoot']
        out += rows
        out.append(r'\end{longtable}}')
        return out

    # where each type is used is visible in the class specifications, so it is not repeated here
    L += table('Enumerations', 'tab:enums', ['Enumeration', 'Literals'], [3.4, 12.45],
               [f'{sf(esc(n))} & {sf(lit)}\\\\' for n, lit, u in cat.ENUMS])
    L += table('Structured types', 'tab:structs', ['Type', 'Fields', 'Meaning'], [3.1, 7.5, 5.0],
               [f'{sf(esc(n))} & {sf(brk(f))} & {tex(m)}\\\\' for n, f, m in cat.STRUCTS])
    L += table('Platform and function types', 'tab:ptypes', ['Type', 'Meaning'], [4.6, 11.25],
               [f'{sf(brk(n))} & {tex(m)}\\\\' for n, m in cat.PLATFORM_TYPES] +
               [r'\midrule'] +
               [f'{sf(esc(n))} & {sf(brk(m))}\\\\' for n, m in cat.FUNCTION_TYPES])
    return '\n'.join(L)


def classes_file():
    L = ['% Generated by tools/design-model/specgen.py -- do not edit.',
         r'\section{Class specification design}\label{sec:classspec}',
         r'This section specifies every class drawn in the detailed package diagrams of Section~\ref{sec:detailed-packages}. '
         r'Each class has a description, an attribute table and a method table. '
         r'The description ends with the implementation that realizes the class. The analysis classes behind each design class are traced in Section~\ref{sec:design-trace}, and the relationships between classes are those drawn in the package diagrams.',
         '',
         r'\paragraph{Conventions.} \emph{Accessibility} is UML visibility: $+$ public (used by other classes), $-$ private '
         r'(used only inside the class), \# protected and \textasciitilde{} package (used only inside the package). '
         r'It is not an authorization rule; who may call an operation is stated in its description and enforced as described in Section~\ref{sec:td-auth}. '
         r'A multiplicity such as \textsf{[0..1]} after a data type marks an optional value, \textsf{\{readOnly\}} marks a value that only a database function or trigger changes, '
         r"and a name starting with ``/'' is derived. \textsf{Promise<T>} marks an asynchronous operation that later yields a \textsf{T}. "
         r'The TypeScript code is mostly functions, React components and hooks rather than classes, so a design class is a coherent responsibility '
         r'realized by one or more of these modules; no getters, setters or constructors are listed. '
         r'All other types are defined in Section~\ref{sec:datatypes}.', '']
    for pkg in 'MVCI':
        # packages follow one another without page breaks; each class keeps its own template
        L.append(r'\Needspace{12\baselineskip}')
        L.append(r'\subsection{' + PKG_TITLE[pkg] + r'}\label{sec:spec-' + pkg + '}')
        for cid in cat.ORDER:
            if cat.CLASSES[cid]['pkg'] == pkg:
                L.append(class_block(cid))
                L.append('')
    L.append(r'\Needspace{12\baselineskip}')
    L.append(types_section())
    return '\n'.join(L) + '\n'


# ----------------------------------------------------------------- traceability
def analysis_ids():
    s = open(os.path.join(ROOT, 'sections', '03-sequences.tex'), encoding='utf-8').read()
    seg = s[s.index('tab:seq-boundaries'):s.index(r'\subsection', s.index('tab:seq-entities'))]
    seg = seg.replace(r'\hspace{0pt}', '')
    return [(m.group(1), m.group(2)) for m in re.finditer(r'^([BCE]\d\d) & \\textsf\{([^}]*)\}', seg, re.M)]


def trace_file():
    amap = {}
    for k in cat.ORDER:
        for a in cat.CLASSES[k]['analysis']:
            amap.setdefault(a, []).append(k)
    L = ['% Generated by tools/design-model/specgen.py -- do not edit.']
    head = (r'\toprule\rowcolor{LaneBlue}\thead{ID} & \thead{Analysis class} & \thead{Design classes} & \thead{Transformation}\\\midrule')
    L.append(r'{\small\setlength{\tabcolsep}{4pt}\renewcommand{\arraystretch}{1.13}\begin{longtable}{@{}L{.8cm}L{3.6cm}L{5.0cm}L{5.85cm}@{}}')
    L.append(r'\caption{Analysis classes and the design classes that realize them}\label{tab:trace-analysis}\\')
    L.append(head + r'\endfirsthead')
    L.append(head + r'\endhead')
    L.append(r'\bottomrule\endfoot')
    for aid, an in analysis_ids():
        ds = amap[an]
        if len(ds) > 1:
            notes = [f"{cid_tex(d)} also realizes " + ', '.join(r'\textsf{' + x + '}' for x in cat.CLASSES[d]['analysis'] if x != an)
                     for d in ds if len(cat.CLASSES[d]['analysis']) > 1]
            t = f'split into {len(ds)} classes' + ('; ' + '; '.join(notes) if notes else '')
        else:
            d = ds[0]
            others = [x for x in cat.CLASSES[d]['analysis'] if x != an]
            if others:
                t = 'merged with ' + ', '.join(r'\textsf{' + x + '}' for x in others)
            elif d.split('_', 1)[1] == an:
                t = 'one to one'
            else:
                t = 'one to one, renamed'
        L.append(f"{aid} & \\textsf{{{an}}} & {', '.join(cid_tex(d) for d in ds)} & {t}\\\\")
    L.append(r'\end{longtable}}')
    extra = [k for k in cat.ORDER if not cat.CLASSES[k]['analysis']]
    if extra:
        L.append('')
        L.append(r'Classes introduced in design without an analysis counterpart: '
                 + ', '.join(cid_tex(k) for k in extra) + '.')
    return '\n'.join(L) + '\n'


if __name__ == '__main__':
    open(os.path.join(ROOT, 'sections', '04-classes.tex'), 'w', encoding='utf-8').write(classes_file())
    open(os.path.join(ROOT, 'sections', '04-trace.tex'), 'w', encoding='utf-8').write(trace_file())
    n = len(cat.ORDER)
    print(f'{n} classes, {sum(len(cat.CLASSES[k]["attrs"]) for k in cat.ORDER)} attributes, '
          f'{sum(len(cat.CLASSES[k]["ops"]) for k in cat.ORDER)} operations written')
