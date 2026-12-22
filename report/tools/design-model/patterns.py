"""Class and sequence diagrams of the three design patterns (Section 4.8).

The class diagrams reuse the design-class boxes of classgen.py but show only the
members that take part in the pattern. A dashed ellipse is a UML collaboration
use: it names the pattern and links each participating class with its role.
External services and function types that are not design classes are added
here only, with a stereotype, and are explained in the report text.

usage: python tools/design-model/patterns.py
"""
import os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
sys.path.insert(0, HERE)
import catalogue as cat
from classgen import Diagram, esc

OUT = os.path.join(ROOT, 'figures', 'design')


def extra(cid, stereo, ops=(), attrs=()):
    """A participant that is not a design class (external API or function type)."""
    cat.CLASSES[cid] = {'id': cid, 'pkg': 'X', 'group': '', 'desc': '', 'real': '', 'analysis': [], 'ucs': '',
                        'stereo': stereo, 'runs': None, 'tparam': None,
                        'attrs': [{'vis': v, 'name': n, 'type': t, 'desc': '', 'props': ''} for v, n, t in attrs],
                        'ops': [{'vis': v, 'name': n, 'params': p, 'ret': r, 'desc': '', 'real': ''} for v, n, p, r in ops]}


def collab(d, x, y, name, roles):
    """Collaboration use at (x, y) (centre, layout coordinates) with role lines.
    roles: list of (role, class id, side, frac, label position)."""
    d.raw.append(rf'\node[draw=lineC,dashed,line width=.5pt,ellipse,fill=white,font=\cfont\itshape,inner xsep=1pt,inner ysep=3pt] (col) at ({x:.2f},{-y:.2f}) {{{name}}};')
    for role, cid, side, frac, pos in roles:
        bx, by = d.boxes[cid].anchor(side, frac)
        d.raw.append(rf'\draw[rassoc,dashed] (col) -- node[rlabel,fill=white,pos={pos}] {{{role}}} ({bx:.3f},{-by:.3f});')


# ------------------------------------------------------------------ class views
def command_class():
    d = Diagram('pattern-command-class')
    d.add('C_DocumentSaveController', 0, 0, show={'queue', 'save', 'persistDocument'})
    d.add('C_SaveQueue', 9.4, 0, show={'tails', 'unsaved', 'enqueue', 'settled'})
    d.add('C_SaveCommand', 9.4, 4.6, show={'write', 'receiver', 'execute'})
    d.add('M_WritingBox', 0, 6.8, show={'contentHtml', 'updateContent'})
    d.add('M_PlanningBox', 6.6, 6.8, show={'contentMd', 'updateContent'})
    d.rel('nav', ('C_DocumentSaveController', 'E', 0.3), ('C_SaveQueue', 'W'), m1='1', m2='1', label='queue')
    d.rel('dep', ('C_DocumentSaveController', 'E', 0.75), ('C_SaveCommand', 'W', 0.3), label='«create»', via=[('x', 7.4)], lpos=0.3)
    d.rel('dep', ('C_SaveQueue', 'S', 0.5), ('C_SaveCommand', 'N'), label='«call» execute()', lside='right')
    d.rel('nav', ('C_SaveCommand', 'W', 0.75), ('C_DocumentSaveController', 'S', 0.75), m1='0..*', m2='receiver 1', via=[('hx', 0)])
    d.rel('dep', ('C_DocumentSaveController', 'S', 0.25), ('M_WritingBox', 'N'), label='«update»', lside='left')
    d.rel('dep', ('C_DocumentSaveController', 'S', 0.5), ('M_PlanningBox', 'N'), label='«update»', via=[('y', 6.15)], lpos=0.8)
    collab(d, 13.8, 2.9, 'Command', [
        ('invoker', 'C_SaveQueue', 'E', .5, .5),
        ('command', 'C_SaveCommand', 'E', .4, .5),
    ])
    d.note(0, 9.7, 8.6, r'Roles: the controller is the \textit{client} (it creates a command per edit) and, through '
           r'\textsf{persistDocument}, the \textit{receiver} that writes the document. The queue is the \textit{invoker}.')
    return d


def adapter_class():
    extra('Venice chat API', 'external', ops=[('+', 'POST /chat/completions', [('body', 'VeniceRequest')], 'EventStream')])
    extra('OpenRouter chat API', 'external', ops=[('+', 'POST /chat/completions', [('body', 'OpenRouterRequest')], 'EventStream')])
    d = Diagram('pattern-adapter-class')
    d.add('C_FeedbackWorker', 0, 0, show={'runRound'})
    d.add('I_FeedbackProvider', 6.8, 0)
    d.add('I_VeniceAdapter', 3.2, 3.6)
    d.add('I_OpenRouterAdapter', 9.6, 3.6)
    d.add('I_ProviderStream', 6.2, 7.0)
    d.add('Venice chat API', 0.6, 9.6)
    d.add('OpenRouter chat API', 9.2, 9.6)
    d.rel('dep', ('C_FeedbackWorker', 'E', 0.5), ('I_FeedbackProvider', 'W'), label='«use»')
    d.rel('real', ('I_VeniceAdapter', 'N', 0.5), ('I_FeedbackProvider', 'S', 0.3), via=[('y', 2.9)])
    d.rel('real', ('I_OpenRouterAdapter', 'N', 0.5), ('I_FeedbackProvider', 'S', 0.7), via=[('y', 2.9)])
    d.rel('dep', ('I_VeniceAdapter', 'S', 0.7), ('I_ProviderStream', 'W'), label='«use»', via=[('vy', 0)], lpos=0.35)
    d.rel('dep', ('I_OpenRouterAdapter', 'S', 0.3), ('I_ProviderStream', 'E'), label='«use»', via=[('vy', 0)], lpos=0.35)
    d.rel('dep', ('I_VeniceAdapter', 'S', 0.25), ('Venice chat API', 'N'), label='«call»', lpos=0.8)
    d.rel('dep', ('I_OpenRouterAdapter', 'S', 0.75), ('OpenRouter chat API', 'N'), label='«call»', lpos=0.8)
    collab(d, 1.6, 2.4, 'Adapter', [
        ('client', 'C_FeedbackWorker', 'S', .5, .5),
        ('target', 'I_FeedbackProvider', 'W', .8, .5),
        ('adapter', 'I_VeniceAdapter', 'W', .5, .5),
        ('adaptee', 'Venice chat API', 'W', .3, .5),
    ])
    return d


def observer_class():
    extra('ChangeCallback', 'interface', ops=[('+', 'call', [('change', 'RowChange')], 'void')])
    d = Diagram('pattern-observer-class')
    d.add('I_RealtimeChannel', 4.4, 0)
    d.add('ChangeCallback', 12.0, 0.4)
    d.add('C_ReviewProgressObserver', 0, 5.0, show={'job', 'waitForJob', 'update', 'detach'})
    d.add('C_NotificationController', 5.6, 5.0, show={'channel', 'unreadCount', 'onInsert'})
    d.add('C_EditingLeaseController', 11.0, 5.0, show={'channel', 'status', 'acquire'})
    d.rel('nav', ('I_RealtimeChannel', 'E', 0.4), ('ChangeCallback', 'W'), m1='1', m2='0..*', label='listeners')
    for cid, f in (('C_ReviewProgressObserver', .5), ('C_NotificationController', .5), ('C_EditingLeaseController', .3)):
        d.rel('dep', (cid, 'N', f), ('I_RealtimeChannel', 'S', {'C_ReviewProgressObserver': .2, 'C_NotificationController': .5, 'C_EditingLeaseController': .8}[cid]),
              label='«subscribe»' if cid == 'C_NotificationController' else '', via=[('y', 4.2)])
    d.rel('dep', ('C_EditingLeaseController', 'N', 0.75), ('ChangeCallback', 'S', 0.5), label='«create»', lside='right')
    collab(d, 1.6, 1.6, 'Observer', [
        ('subject', 'I_RealtimeChannel', 'W', .5, .5),
        ('observer', 'C_ReviewProgressObserver', 'N', .2, .5),
    ])
    d.note(0, 9.4, 16.0, r'Each observer registers a \textsf{ChangeCallback} (a function) that calls its own update operation: '
           r'\textsf{update(row)}, \textsf{onInsert(notice)} or \textsf{acquire()}; the dependency is drawn once. The concrete subject is '
           r'the Supabase Realtime server, which publishes committed row changes of \textsf{M\_FeedbackJob}, \textsf{M\_Notification} '
           r'and \textsf{M\_EditingLease} and broadcast messages.')
    return d


# ------------------------------------------------------------------ sequences
class Seq:
    """Minimal UML sequence diagram: lifelines, messages and combined fragments."""
    DY = 0.52

    def __init__(self, name, lifelines, gap=3.15):
        self.name = name
        self.ll = {}
        self.order = []
        x = 0.0
        for key, label, w in lifelines:
            self.ll[key] = (x + w / 2, label, w)
            self.order.append(key)
            x += w + gap - w if False else gap
        self.y = 1.05
        self.o = []
        self.frags = []
        self.stack = []

    def X(self, k):
        return self.ll[k][0]

    def msg(self, a, b, text, kind='sync'):
        y = self.y
        xa, xb = self.X(a), self.X(b)
        style = {'sync': 'sqsync', 'async': 'sqasync', 'ret': 'sqret', 'create': 'sqret'}[kind]
        if kind == 'create':
            text = '«create» ' + text
        anchor = 'south'
        self.o.append(rf'\draw[{style}] ({xa:.3f},{-y:.3f}) -- ({xb:.3f},{-y:.3f}) node[sqlab,midway,anchor={anchor}] {{{text}}};')
        self.y += self.DY

    def self_(self, a, text):
        y, x = self.y, self.X(a)
        self.o.append(rf'\draw[sqsync] ({x:.3f},{-y:.3f}) -- ++(.45,0) -- ++(0,-.3) -- ({x + .05:.3f},{-y - .3:.3f});')
        self.o.append(rf'\node[sqlab,anchor=west] at ({x + .5:.3f},{-y - .15:.3f}) {{{text}}};')
        self.y += self.DY + 0.3

    def begin(self, kind, guard, left, right, pad=0.55):
        self.stack.append((kind, guard, left, right, self.y - 0.12, pad))
        self.y += 0.68 if guard else 0.42

    def mid(self, guard):
        """else-operand separator of the innermost fragment"""
        kind, g, left, right, y0, pad = self.stack[-1]
        self.frags.append(('sep', guard, left, right, self.y - 0.2, pad))
        self.y += 0.3

    def end(self):
        kind, guard, left, right, y0, pad = self.stack.pop()
        self.frags.append(('frag', (kind, guard), left, right, (y0, self.y - 0.12), pad))
        self.y += 0.2

    def note(self, k, text, w=4.0):
        self.o.append(rf'\node[unote,anchor=north west,text width={w}cm,font=\cfont] at ({self.X(k) + .15:.3f},{-self.y:.3f}) {{{text}}};')
        self.y += 0.8

    def tikz(self):
        top, bot = 0.0, self.y + 0.2
        o = [r'\begin{tikzpicture}[x=1cm,y=1cm]']
        for k in self.order:
            x, label, w = self.ll[k]
            o.append(rf'\draw[uline,dashed] ({x:.3f},-.55) -- ({x:.3f},{-bot:.3f});')
            o.append(rf'\node[draw=lineC,line width=.5pt,fill=LaneBlue,font=\cfont,minimum height=.55cm,text width={w:.2f}cm,align=center,inner sep=1.5pt] at ({x:.3f},-.275) {{{label}}};')
        for f in self.frags:
            if f[0] == 'frag':
                (kind, guard), left, right, (y0, y1), pad = f[1], f[2], f[3], f[4], f[5]
                xl, xr = self.X(left) - pad, self.X(right) + pad
                o.append(rf'\draw[uline] ({xl:.3f},{-y0:.3f}) rectangle ({xr:.3f},{-y1:.3f});')
                o.append(rf'\node[font=\cfont\bfseries,anchor=north west,inner sep=1.5pt,draw=lineC,fill=white,line width=.4pt] at ({xl:.3f},{-y0:.3f}) {{{kind}}};')
                if guard:
                    o.append(rf'\node[sqlab,anchor=north west] at ({xl + .75:.3f},{-y0 - .02:.3f}) {{[{guard}]}};')
            else:
                _, guard, left, right, y, pad = f
                xl, xr = self.X(left) - pad, self.X(right) + pad
                o.append(rf'\draw[uline,dashed] ({xl:.3f},{-y:.3f}) -- ({xr:.3f},{-y:.3f});')
                o.append(rf'\node[sqlab,anchor=north west] at ({xl + .1:.3f},{-y - .02:.3f}) {{[{guard}]}};')
        o += self.o
        o.append(r'\end{tikzpicture}')
        return '\n'.join(o) + '\n'


SEQ_STYLES = r"""\tikzset{
  sqsync/.style={draw=lineC,line width=.5pt,-{Triangle[fill=lineC,length=2mm,width=1.6mm]}},
  sqasync/.style={draw=lineC,line width=.5pt,-{Straight Barb[length=1.9mm,width=1.8mm]}},
  sqret/.style={draw=lineC,line width=.5pt,dashed,-{Straight Barb[length=1.9mm,width=1.8mm]}},
  sqlab/.style={font=\cfont,inner sep=1.3pt,align=center},
}
"""


def command_seq():
    s = Seq('pattern-command-seq', [('ed', r':V\_WritingEditor', 2.4), ('ctl', r':C\_DocumentSave\\Controller', 2.6),
                                    ('cmd', r'cmd:C\_SaveCommand', 2.4), ('q', r':C\_SaveQueue', 2.2), ('box', r':M\_WritingBox', 2.2)])
    s.msg('ed', 'ctl', 'save(write)')
    s.msg('ctl', 'cmd', '(write, persist)', 'create')
    s.msg('ctl', 'q', 'enqueue(cmd)')
    s.self_('q', r'unsaved[key] := cmd.write;\\ chain after tails[key]')
    s.msg('q', 'cmd', 'execute()')
    s.msg('cmd', 'ctl', 'persistDocument(snapshot)')
    s.msg('ctl', 'box', 'updateContent(html)')
    s.msg('box', 'ctl', 'rows changed', 'ret')
    s.begin('opt', 'no row changed', 'ctl', 'box')
    s.self_('ctl', 'renew the lease once, then retry')
    s.end()
    s.msg('ctl', 'cmd', 'saved: Boolean', 'ret')
    s.msg('cmd', 'q', 'saved', 'ret')
    s.begin('opt', 'latest', 'ctl', 'box', pad=0.6)
    s.self_('q', r'delete tails[key]')
    s.begin('opt', 'saved', 'ctl', 'box', pad=0.3)
    s.self_('q', r'delete unsaved[key]')
    s.end()
    s.end()
    s.msg('q', 'ctl', 'saved', 'ret')
    return s


def adapter_seq():
    s = Seq('pattern-adapter-seq', [('w', r':C\_FeedbackWorker', 2.4), ('ad', r'adapter:\\I\_FeedbackProvider', 2.5),
                                    ('st', r':I\_ProviderStream', 2.3), ('api', r'«external»\\Venice chat API', 2.3)], gap=3.6)
    s.self_('w', r'attempts := feedbackAttempts(provider)')
    s.begin('loop', r'for each attempt, until a usable reply or a refusal; a retry needs $\geq$ 60\,s left', 'w', 'api', pad=0.75)
    s.msg('w', 'ad', 'review(request)')
    s.msg('ad', 'st', 'streamFeedback(config, controls)')
    s.msg('st', 'api', 'POST /chat/completions')
    s.msg('api', 'st', 'event stream', 'ret')
    s.msg('st', 'ad', 'StreamResult', 'ret')
    s.self_('ad', r'map usage and reasoning\\ tokens to ReviewResult')
    s.msg('ad', 'w', 'ReviewResult', 'ret')
    s.end()
    return s


def observer_seq():
    s = Seq('pattern-observer-seq', [('obs', r':C\_ReviewProgress\\Observer', 2.5), ('ch', r'ch:I\_RealtimeChannel', 2.4),
                                     ('rt', r'«external»\\Supabase Realtime', 2.3), ('job', r':M\_FeedbackJob', 2.1),
                                     ('w', r':C\_FeedbackWorker', 2.2)], gap=3.25)
    s.msg('obs', 'ch', r'on(change, filter, callback)')
    s.msg('obs', 'ch', 'subscribe()')
    s.msg('ch', 'rt', 'join channel', 'async')
    s.begin('loop', 'until the job is finished', 'obs', 'w', pad=0.6)
    s.msg('w', 'job', 'recordProgress(phase, attempt)')
    s.msg('job', 'rt', 'committed row change', 'async')
    s.msg('rt', 'ch', 'change (WebSocket)', 'async')
    s.msg('ch', 'obs', 'callback(row) $\\rightarrow$ update(row)')
    s.end()
    s.begin('opt', 'job ended', 'obs', 'ch', pad=0.6)
    s.msg('obs', 'ch', 'unsubscribe()')
    s.self_('obs', 'resolve result')
    s.end()
    return s


def main():
    open(os.path.join(OUT, 'pattern-styles.tex'), 'w', encoding='utf-8').write('% Sequence styles for the pattern diagrams (tools/design-model/patterns.py)\n' + SEQ_STYLES)
    for fn in (command_class, adapter_class, observer_class):
        d = fn()
        for p in d.check():
            print(d.name, p)
        x0, y0, x1, y1 = d.extent()
        print(f'{d.name}: {x1 - x0:.2f} x {y1 - y0:.2f}')
        open(os.path.join(OUT, d.name + '.tex'), 'w', encoding='utf-8').write('% Generated by tools/design-model/patterns.py -- do not edit.\n' + d.tikz())
    for fn in (command_seq, adapter_seq, observer_seq):
        s = fn()
        open(os.path.join(OUT, s.name + '.tex'), 'w', encoding='utf-8').write('% Generated by tools/design-model/patterns.py -- do not edit.\n' + s.tikz())
        print(s.name, f'height {s.y:.2f}')


if __name__ == '__main__':
    main()
