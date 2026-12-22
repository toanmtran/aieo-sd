"""Entity-relationship diagrams (crow's foot notation) and physical table
specifications generated from the effective database schema.

The schema in effective-schema.json was read from a database built by applying
supabase/schema.sql and migrations 001-075 in order (see README.md), so later
migrations override earlier ones.

usage: python tools/design-model/erdgen.py      writes figures/design/erd-*.tex,
                                                sections/04-db-inventory.tex and sections/db/*.tex
"""
import json, os, re, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from classgen import tw, Diagram, Rel, points, outward, esc as cesc, LH, PADX, PADY

ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
S = json.load(open(os.path.join(HERE, 'effective-schema.json'), encoding='utf-8'))
DESC = json.load(open(os.path.join(HERE, 'db-descriptions.json'), encoding='utf-8'))

SHORT = {'timestamp with time zone': 'timestamptz'}
COLS = {}
for c in S['columns']:
    COLS.setdefault(c['t'], []).append(c)
for t in COLS:
    COLS[t].sort(key=lambda c: c['i'])

FKS = []      # (table, column, ref_table, ref_column, action)
for c in S['constraints']:
    if c['contype'] == 'f':
        m = re.match(r'FOREIGN KEY \(([^)]*)\) REFERENCES (\S+)\(([^)]*)\)(.*)', c['def'])
        act = m.group(4).strip() or 'ON DELETE NO ACTION'
        FKS.append((c['t'], m.group(1), m.group(2), m.group(3), act))
FK_OF = {(t, c): (rt, rc, a) for t, c, rt, rc, a in FKS}
PK = {}
UNIQUE1 = set()
for c in S['constraints']:
    cols = re.findall(r'\(([^)]*)\)', c['def'])
    if c['contype'] == 'p':
        PK[c['t']] = [x.strip() for x in cols[0].split(',')]
    elif c['contype'] == 'u':
        cs = [x.strip() for x in cols[0].split(',')]
        if len(cs) == 1:
            UNIQUE1.add((c['t'], cs[0]))
NULLABLE = {(c['t'], c['c']): c['n'] == 'YES' for c in S['columns']}


def key_of(t, col):
    k = []
    if col in PK.get(t, []):
        k.append('PK')
    if (t, col) in FK_OF:
        k.append('FK')
    if not k and (t, col) in UNIQUE1:
        k.append('UQ')
    return ' '.join(k)


def ty(c):
    return SHORT.get(c['ty'], c['ty'])


# ===================================================================== diagrams
HEAD_H = LH + 2 * PADY + 0.04
ROW = LH


class Entity:
    """Table box. mode: 'full' (all columns), 'ref' (primary key only, grey), 'name' (name only)."""

    def __init__(self, t, x, y, mode='full', width=None, mark='', fill=None):
        self.cid, self.x, self.y, self.mode, self.mark = t, x, y, mode, mark
        self.c = None
        cols = COLS[t] if t in COLS else [{'c': 'id', 'ty': 'uuid', 't': t}]
        if mode == 'ref':
            cols = [c for c in cols if c['c'] in PK.get(t, ['id'])]
        if mode == 'name':
            cols = []
        self.rows = [(key_of(t, c['c']) if t in COLS and mode == 'full' else 'PK', c['c'], ty(c)) for c in cols]
        kw = max([tw(k) for k, _, _ in self.rows] + [0]) + 0.12
        nw = max([tw(n) for _, n, _ in self.rows] + [0]) + 0.14
        yw = max([tw(y) for _, _, y in self.rows] + [0])
        self.kw, self.nw = kw, nw
        name = t + (' ' + mark if mark else '')
        self.w = width or max(PADX + kw + nw + yw + PADX + 0.04, tw(name, True) + 0.3)
        self.hh = HEAD_H
        self.h = self.hh + (len(self.rows) * ROW + 2 * PADY if self.rows else 0)
        self.fill = fill or ('PaleGray' if mode == 'ref' else 'LaneBlue')

    l = property(lambda s: s.x)
    r = property(lambda s: s.x + s.w)
    t = property(lambda s: s.y)
    b = property(lambda s: s.y + s.h)

    def anchor(self, side, frac=0.5):
        if side == 'N': return (self.l + frac * self.w, self.t)
        if side == 'S': return (self.l + frac * self.w, self.b)
        if side == 'W': return (self.l, self.t + frac * self.h)
        if side == 'E': return (self.r, self.t + frac * self.h)
        raise ValueError(side)

    def row_y(self, col):
        """Layout y of the middle of a column row (for attaching a line to it)."""
        for i, (_, n, _) in enumerate(self.rows):
            if n == col:
                return self.t + self.hh + PADY + (i + 0.5) * ROW
        raise KeyError(col)

    def tikz(self):
        X, Y = self.x, -self.y
        o = [rf"\draw[ebox,fill={self.fill}] ({X:.3f},{Y:.3f}) rectangle ({X + self.w:.3f},{Y - self.hh:.3f});"]
        nm = cesc(self.cid) + (r'\,' + self.mark if self.mark else '')
        o.append(rf"\node[eline,anchor=north,font=\cfont\bfseries] at ({X + self.w / 2:.3f},{Y - PADY - 0.02:.3f}) {{{nm}}};")
        if not self.rows:
            return o
        yb = Y - self.hh
        o.append(rf"\draw[ebox,fill=white] ({X:.3f},{yb:.3f}) rectangle ({X + self.w:.3f},{Y - self.h:.3f});")
        cy = yb - PADY
        for k, n, t in self.rows:
            if k:
                o.append(rf"\node[eline,font=\cfont\bfseries] at ({X + PADX:.3f},{cy:.3f}) {{{k}}};")
            nn = cesc(n)
            if 'PK' in k:
                nn = r'\underline{' + nn + '}'
            if NULLABLE.get((self.cid, n)):
                nn = r'\textit{' + nn + '}'
            o.append(rf"\node[eline] at ({X + PADX + self.kw:.3f},{cy:.3f}) {{{nn}}};")
            o.append(rf"\node[eline,text=Muted] at ({X + PADX + self.kw + self.nw:.3f},{cy:.3f}) {{{cesc(t)}}};")
            cy -= ROW
        return o


def marker(p, side, kind):
    """TikZ for a crow's foot end symbol at box border point p (layout coords)."""
    dx, dy = outward(side)
    px, py = -dy, dx
    P = lambda s, q=0: (p[0] + dx * s + px * q, -(p[1] + dy * s + py * q))
    o = []
    def bar(s):
        a, b = P(s, 0.1), P(s, -0.1)
        o.append(rf"\draw[erel] ({a[0]:.3f},{a[1]:.3f}) -- ({b[0]:.3f},{b[1]:.3f});")
    def circ(s):
        c = P(s)
        o.append(rf"\draw[erel,fill=white] ({c[0]:.3f},{c[1]:.3f}) circle (.06);")
    def crow():
        c = P(0.26)
        for q in (0.11, -0.11):
            e = P(0, q)
            o.append(rf"\draw[erel] ({c[0]:.3f},{c[1]:.3f}) -- ({e[0]:.3f},{e[1]:.3f});")
    if kind == 'many0':
        crow(); circ(0.36)
    elif kind == 'one0':
        bar(0.13); circ(0.28)
    elif kind == 'one1':
        bar(0.12); bar(0.2)
    return o


class ERD(Diagram):
    def __init__(self, name):
        super().__init__(name)
        self.raw = []

    def ent(self, t, x, y, **kw):
        self.boxes[t] = Entity(t, x, y, **kw)
        return self.boxes[t]

    def fk(self, col, a, b, via=None, label='', lpos=0.5, lside='above'):
        """col = 'table.column' of the foreign key; a is on the referencing table,
        b on the referenced one. A side letter alone attaches to the column row (W/E)."""
        t, c = col.split('.')
        rt = FK_OF[(t, c)][0]
        assert a[0] == t and b[0] == rt, (col, a, b)
        if len(a) == 2 and a[1] in 'WE' and self.boxes[t].mode == 'full':
            e = self.boxes[t]
            a = (t, a[1], (e.row_y(c) - e.t) / e.h)
        r = Rel('assoc', a, b, label=label, via=via or [], lpos=lpos, lside=lside)
        r.fkcol = (t, c)
        self.rels.append(r)

    def ends(self, r, pts):
        return (('', pts[0], r.a[1], 'b', False), ('', pts[-1], r.b[1], 'b', False))

    def tikz(self):
        o = [r'\begin{tikzpicture}[x=1cm,y=1cm]']
        for b in self.boxes.values():
            o += b.tikz()
        for r in self.rels:
            pts = points(r, self.boxes)
            o.append(r'\draw[erel] ' + ' -- '.join(f'({x:.3f},{-y:.3f})' for x, y in pts) + ';')
            t, c = r.fkcol
            child = 'one0' if (c in PK.get(t, []) and len(PK[t]) == 1) or (t, c) in UNIQUE1 else 'many0'
            parent = 'one0' if NULLABLE[(t, c)] else 'one1'
            o += marker(pts[0], r.a[1], child)
            o += marker(pts[-1], r.b[1] if r.b[0] != '@' else 'N', parent)
            if r.label:
                x, y, anchor = self.label_xy(r, pts)
                o.append(rf'\node[rlabel,anchor={anchor}] at ({x:.3f},{-y:.3f}) {{{cesc(r.label)}}};')
        for (x, y, w, text) in self.notes:
            o.append(rf'\node[cnote,text width={w:.2f}cm,anchor=north west] at ({x:.3f},{-y:.3f}) {{{text}}};')
        o += self.raw
        o.append(r'\end{tikzpicture}')
        return '\n'.join(o) + '\n'


ERD_STYLES = r"""% Styles for the generated ER diagrams (tools/design-model/erdgen.py)
\tikzset{
  ebox/.style={draw=lineC,line width=.45pt},
  eline/.style={anchor=north west,inner sep=0pt,font=\cfont,text height=1.55mm,text depth=.45mm},
  erel/.style={draw=lineC,line width=.5pt},
}
"""

GROUPS = [
    ('accounts', 'Accounts and credits', ['profiles', 'elevated_users', 'subscriptions', 'credit_transactions', 'ai_feedback_usage', 'chat_usage']),
    ('tasks', 'Tasks, versions and proposals', ['tasks', 'task_versions', 'task_contributions', 'tags', 'task_tags', 'task_likes', 'featured_tasks']),
    ('workspaces', 'Workspaces and documents', ['projects', 'project_contributors', 'workspace_locks', 'writing_boxes', 'planning_boxes', 'comments', 'writing_box_remarks']),
    ('vocabulary', 'Vocabulary', ['vocab_items', 'vocab_tags', 'vocab_item_tags']),
    ('ai', 'AI feedback and chat', ['ai_feedback_jobs', 'ai_feedback_calls', 'ai_prompts', 'chat_conversations', 'chat_messages']),
    ('communication', 'Notifications and announcements', ['notifications', 'announcements', 'special_messages']),
]

# ----------------------------------------------------------------- layouts
ERDS = {}


def erd(fn):
    d = fn()
    ERDS[d.name] = d
    return fn


@erd
def erd_accounts():
    d = ERD('erd-accounts')
    d.ent('auth.users', 0, 0.35, mode='ref', width=2.1)
    p = d.ent('profiles', 4.4, 0)
    d.ent('ai_feedback_usage', 9.6, -0.35)
    d.ent('chat_usage', 9.6, 1.2)
    d.ent('subscriptions', 0, 3.4)
    ct = d.ent('credit_transactions', 5.6, 3.7)
    d.ent('ai_feedback_jobs', 10.6, ct.row_y('job_id') - 0.42, mode='ref', width=2.9)
    d.ent('elevated_users', 0, 6.0)
    d.fk('profiles.id', ('profiles', 'W'), ('auth.users', 'E'))
    d.fk('ai_feedback_usage.user_id', ('ai_feedback_usage', 'W'), ('profiles', 'E'))
    d.fk('chat_usage.user_id', ('chat_usage', 'W'), ('profiles', 'E'))
    d.fk('subscriptions.user_id', ('subscriptions', 'E'), ('profiles', 'S', 0.12), via=[('hx', 0)])
    d.fk('credit_transactions.user_id', ('credit_transactions', 'N', 0.4), ('profiles', 'S'))
    d.fk('credit_transactions.job_id', ('credit_transactions', 'E'), ('ai_feedback_jobs', 'W'))
    d.note(3.1, 6.0, 2.3, r'No foreign key: elevated\_users.\allowbreak email is matched with profiles.email by is\_elevated\_\allowbreak user().')
    return d


@erd
def erd_tasks():
    d = ERD('erd-tasks')
    d.ent('profiles', 3.2, 0, mode='ref', width=9.6)
    d.ent('task_likes', 0, 2.2)
    d.ent('tasks', 4.3, 2.2)
    d.ent('task_contributions', 9.0, 2.2)
    d.ent('featured_tasks', 0, 8.0)
    d.ent('task_tags', 5.0, 8.0)
    d.ent('tags', 4.62, 9.9)
    d.ent('task_versions', 9.0, 7.6)
    d.fk('task_likes.user_id', ('task_likes', 'N', 0.8), ('profiles', 'W'))
    d.fk('task_likes.task_id', ('task_likes', 'E'), ('tasks', 'W'))
    d.fk('tasks.creator_id', ('tasks', 'N', 0.5), ('profiles', 'S'))
    d.fk('task_contributions.contributor_id', ('task_contributions', 'N', 0.3), ('profiles', 'S'), label='contributor_id', lside='left')
    d.fk('task_contributions.reviewed_by', ('task_contributions', 'N', 0.75), ('profiles', 'S'), label='reviewed_by', lside='right')
    d.fk('task_contributions.task_id', ('task_contributions', 'W'), ('tasks', 'E'))
    d.fk('featured_tasks.task_id', ('featured_tasks', 'E'), ('tasks', 'S', 0.1))
    d.fk('task_tags.task_id', ('task_tags', 'N', 0.5), ('tasks', 'S'))
    d.fk('task_tags.tag_id', ('task_tags', 'S', 0.5), ('tags', 'N'))
    d.fk('task_versions.task_id', ('task_versions', 'W'), ('tasks', 'S', 0.85))
    d.fk('task_versions.contribution_id', ('task_versions', 'N', 0.5), ('task_contributions', 'S'))
    d.fk('task_versions.created_by', ('task_versions', 'E'), ('profiles', 'E'), via=[('x', 13.3)])
    return d


@erd
def erd_workspaces():
    d = ERD('erd-workspaces')
    d.ent('tasks', 0, 0, mode='ref', width=1.9)
    d.ent('task_versions', 2.2, 0, mode='ref', width=2.4)
    d.ent('profiles', 5.4, 0, mode='ref', width=10.2)
    d.ent('projects', 0, 2.2)
    d.ent('project_contributors', 5.0, 2.2)
    d.ent('workspace_locks', 5.0, 4.2)
    d.ent('planning_boxes', 0, 6.4)
    d.ent('writing_boxes', 4.6, 6.4)
    d.ent('comments', 9.4, 6.2)
    d.ent('writing_box_remarks', 9.4, 9.8)
    d.fk('projects.source_task_id', ('projects', 'N', 0.25), ('tasks', 'S'), label='source_task_id', lside='left')
    d.fk('projects.question_version_id', ('projects', 'N', 0.7), ('task_versions', 'S'))
    d.fk('projects.creator_id', ('projects', 'N', 0.93), ('profiles', 'S', 0.04), via=[('y', 1.5), ('hx', 0)])
    d.fk('project_contributors.project_id', ('project_contributors', 'W'), ('projects', 'E'))
    d.fk('project_contributors.user_id', ('project_contributors', 'N', 0.7), ('profiles', 'S'))
    d.fk('workspace_locks.project_id', ('workspace_locks', 'W'), ('projects', 'E'))
    d.fk('workspace_locks.locked_by', ('workspace_locks', 'E'), ('profiles', 'S', 0.33), via=[('hx', 0)])
    d.fk('planning_boxes.project_id', ('planning_boxes', 'N', 0.5), ('projects', 'S'))
    d.fk('writing_boxes.project_id', ('writing_boxes', 'W'), ('projects', 'S', 0.86), via=[('hx', 0)])
    d.fk('comments.writing_box_id', ('comments', 'W'), ('writing_boxes', 'E'))
    d.fk('comments.author_id', ('comments', 'E'), ('profiles', 'S', 0.74), via=[('hx', 0)])
    d.fk('writing_box_remarks.writing_box_id', ('writing_box_remarks', 'W'), ('writing_boxes', 'S', 0.7), via=[('hx', 0)])
    d.fk('writing_box_remarks.author_id', ('writing_box_remarks', 'E'), ('profiles', 'S', 0.8), via=[('hx', 0)])
    return d


@erd
def erd_vocabulary():
    d = ERD('erd-vocabulary')
    d.ent('profiles', 0, 0, mode='ref', width=11.6)
    d.ent('vocab_items', 0, 2.0)
    d.ent('vocab_item_tags', 4.4, 2.6)
    d.ent('vocab_tags', 8.8, 2.0)
    d.ent('projects', 0, 6.1, mode='ref', width=2.87)
    d.fk('vocab_items.user_id', ('vocab_items', 'N', 0.5), ('profiles', 'S'))
    d.fk('vocab_tags.user_id', ('vocab_tags', 'N', 0.5), ('profiles', 'S'))
    d.fk('vocab_item_tags.vocab_item_id', ('vocab_item_tags', 'W'), ('vocab_items', 'E'))
    d.fk('vocab_item_tags.vocab_tag_id', ('vocab_item_tags', 'E'), ('vocab_tags', 'W'))
    d.fk('vocab_items.project_id', ('vocab_items', 'S', 0.5), ('projects', 'N'))
    return d


@erd
def erd_ai():
    d = ERD('erd-ai')
    d.ent('profiles', 0, 0, mode='ref', width=15.0)
    d.ent('ai_feedback_jobs', 0, 2.0)
    d.ent('ai_feedback_calls', 4.6, 2.0)
    d.ent('chat_conversations', 10.3, 2.0)
    d.ent('chat_messages', 10.3, 6.4)
    d.ent('writing_boxes', 0, 9.2, mode='ref', width=3.0)
    d.ent('ai_prompts', 4.6, 10.3)
    d.fk('ai_feedback_jobs.user_id', ('ai_feedback_jobs', 'N', 0.5), ('profiles', 'S'))
    d.fk('ai_feedback_jobs.writing_box_id', ('ai_feedback_jobs', 'S', 0.4), ('writing_boxes', 'N'))
    d.fk('ai_feedback_calls.job_id', ('ai_feedback_calls', 'W'), ('ai_feedback_jobs', 'E'))
    d.fk('ai_feedback_calls.user_id', ('ai_feedback_calls', 'N', 0.5), ('profiles', 'S'))
    e = d.boxes['ai_feedback_calls']
    d.fk('ai_feedback_calls.parent_call_id', ('ai_feedback_calls', 'E'),
         ('ai_feedback_calls', 'E', (e.row_y('id') - e.t) / e.h), via=[('x', e.r + 0.55)])
    d.fk('chat_conversations.user_id', ('chat_conversations', 'N', 0.5), ('profiles', 'S'))
    d.fk('chat_conversations.writing_box_id', ('chat_conversations', 'W'), ('writing_boxes', 'E'), via=[('x', 9.55)])
    d.fk('chat_messages.conversation_id', ('chat_messages', 'N', 0.5), ('chat_conversations', 'S'))
    return d


@erd
def erd_communication():
    d = ERD('erd-communication')
    d.ent('profiles', 3.0, 0, mode='ref', width=10.6)
    n = d.ent('notifications', 5.5, 2.4)
    d.ent('announcements', 10.4, 2.4)
    d.ent('special_messages', 10.4, 5.8)
    d.ent('tasks', 0.2, 8.0, mode='ref', width=1.8)
    d.ent('projects', 3.0, 8.0, mode='ref', width=2.4)
    d.ent('task_contributions', 6.8, 8.0, mode='ref', width=3.3)
    d.fk('notifications.recipient_id', ('notifications', 'N', 0.3), ('profiles', 'S'), label='recipient_id', lside='left')
    d.fk('notifications.actor_id', ('notifications', 'N', 0.75), ('profiles', 'S'), label='actor_id', lside='right')
    d.fk('notifications.announcement_id', ('notifications', 'E'), ('announcements', 'W'))
    d.fk('notifications.task_id', ('notifications', 'S', 0.15), ('tasks', 'N'), via=[('y', 6.6), ('hx', 0)])
    d.fk('notifications.project_id', ('notifications', 'S', 0.5), ('projects', 'N'), via=[('y', 7.1), ('hx', 0)])
    d.fk('notifications.contribution_id', ('notifications', 'S', 0.85), ('task_contributions', 'N'))
    d.fk('announcements.author_id', ('announcements', 'N', 0.5), ('profiles', 'S'))
    d.fk('special_messages.announcement_id', ('special_messages', 'N', 0.5), ('announcements', 'S'))
    return d


GROUP_FILL = {'accounts': 'gray!16', 'tasks': 'Blue!20', 'workspaces': 'Teal!30',
              'vocabulary': 'orange!18', 'ai': 'violet!14', 'communication': 'green!14'}
GROUP_OF = {t: g for g, _, ts in GROUPS for t in ts}
REFS_PROFILES = {t for t, c, rt, *_ in FKS if rt == 'profiles'}


@erd
def erd_overview():
    d = ERD('erd-overview')
    def n(t, x, y, w=None):
        g = GROUP_OF.get(t, 'accounts')
        d.ent(t, x, y, mode='name', width=w, fill=GROUP_FILL[g], mark=r'$^{\dagger}$' if t in REFS_PROFILES else '')
    n('task_likes', 1.2, 0.0, 2.7); n('featured_tasks', 1.2, 1.4, 2.7); n('tasks', 5.5, 0.6, 3.0)
    n('task_tags', 9.8, 0.6, 2.2); n('tags', 12.8, 0.6, 1.5)
    n('task_contributions', 9.8, 1.9, 2.9); n('task_versions', 9.8, 3.2, 2.9)
    n('project_contributors', 1.2, 3.6, 2.9); n('workspace_locks', 1.2, 4.45, 2.9); n('planning_boxes', 1.2, 5.6, 2.9)
    n('projects', 5.5, 4.4, 3.0); n('vocab_items', 9.8, 5.6, 2.9); n('vocab_item_tags', 9.8, 6.8, 2.5); n('vocab_tags', 13.1, 6.8, 1.75)
    n('comments', 1.2, 7.15, 2.9); n('writing_box_remarks', 1.2, 8.1, 2.9); n('writing_boxes', 5.5, 7.2, 3.0)
    n('chat_conversations', 9.8, 8.1, 2.6); n('chat_messages', 13.1, 8.1, 1.9)
    n('credit_transactions', 1.2, 9.4, 2.9); n('ai_feedback_jobs', 5.5, 9.4, 3.0); n('ai_feedback_calls', 9.8, 9.4, 2.9)
    n('notifications', 13.4, 3.0, 2.2); n('announcements', 11.9, 10.6, 2.5); n('special_messages', 11.9, 11.8, 2.5)
    n('ai_prompts', 1.2, 10.6, 2.9)
    n('profiles', 1.2, 11.8, 2.9); n('auth.users', 5.5, 11.8, 2.0)
    n('subscriptions', 1.2, 12.8, 2.9); n('elevated_users', 5.5, 12.8, 2.0)
    n('ai_feedback_usage', 1.2, 13.8, 2.9); n('chat_usage', 5.5, 13.8, 2.0)
    d.fk('task_likes.task_id', ('task_likes', 'E'), ('tasks', 'N', 0.15), via=[('hx', 0)])
    d.fk('featured_tasks.task_id', ('featured_tasks', 'E'), ('tasks', 'S', 0.15), via=[('hx', 0)])
    d.fk('task_tags.task_id', ('task_tags', 'W'), ('tasks', 'E'))
    d.fk('task_tags.tag_id', ('task_tags', 'E'), ('tags', 'W'))
    d.fk('task_contributions.task_id', ('task_contributions', 'W'), ('tasks', 'S', 0.85), via=[('hx', 0)])
    d.fk('task_versions.contribution_id', ('task_versions', 'N', 0.5), ('task_contributions', 'S'))
    d.fk('task_versions.task_id', ('task_versions', 'W'), ('tasks', 'S', 0.6), via=[('hx', 0)])
    d.fk('projects.source_task_id', ('projects', 'N', 0.3), ('tasks', 'S'))
    d.fk('projects.question_version_id', ('projects', 'E', 0.3), ('task_versions', 'S', 0.3), via=[('hx', 0)])
    d.fk('project_contributors.project_id', ('project_contributors', 'E'), ('projects', 'N', 0.1), via=[('hx', 0)])
    d.fk('workspace_locks.project_id', ('workspace_locks', 'E'), ('projects', 'W'))
    d.fk('planning_boxes.project_id', ('planning_boxes', 'E'), ('projects', 'S', 0.1), via=[('hx', 0)])
    d.fk('vocab_items.project_id', ('vocab_items', 'W'), ('projects', 'S', 0.9), via=[('hx', 0)])
    d.fk('vocab_item_tags.vocab_item_id', ('vocab_item_tags', 'N', 0.5), ('vocab_items', 'S'))
    d.fk('vocab_item_tags.vocab_tag_id', ('vocab_item_tags', 'E'), ('vocab_tags', 'W'))
    d.fk('writing_boxes.project_id', ('writing_boxes', 'N', 0.5), ('projects', 'S'))
    d.fk('comments.writing_box_id', ('comments', 'E'), ('writing_boxes', 'W'))
    d.fk('writing_box_remarks.writing_box_id', ('writing_box_remarks', 'E'), ('writing_boxes', 'S', 0.1), via=[('hx', 0)])
    d.fk('chat_conversations.writing_box_id', ('chat_conversations', 'W'), ('writing_boxes', 'S', 0.9), via=[('hx', 0)])
    d.fk('chat_messages.conversation_id', ('chat_messages', 'W'), ('chat_conversations', 'E'))
    d.fk('ai_feedback_jobs.writing_box_id', ('ai_feedback_jobs', 'N', 0.5), ('writing_boxes', 'S'))
    d.fk('ai_feedback_calls.job_id', ('ai_feedback_calls', 'W'), ('ai_feedback_jobs', 'E'))
    c = d.boxes['ai_feedback_calls']
    d.fk('ai_feedback_calls.parent_call_id', ('ai_feedback_calls', 'S', 0.8), ('ai_feedback_calls', 'E', 0.5),
         via=[('y', c.b + 0.5), ('x', c.r + 0.5)])
    d.fk('credit_transactions.job_id', ('credit_transactions', 'E'), ('ai_feedback_jobs', 'W'))
    d.fk('notifications.contribution_id', ('notifications', 'N', 0.3), ('task_contributions', 'E'), via=[('vy', 0)])
    d.fk('notifications.task_id', ('notifications', 'N', 0.85), ('tasks', 'N', 0.7), via=[('y', -0.45), ('hx', 0)])
    d.fk('notifications.project_id', ('notifications', 'S', 0.3), ('projects', 'E', 0.75), via=[('vy', 0)])
    d.fk('notifications.announcement_id', ('notifications', 'S', 0.85), ('announcements', 'E'), via=[('vy', 0)])
    d.fk('special_messages.announcement_id', ('special_messages', 'N', 0.5), ('announcements', 'S'))
    d.fk('profiles.id', ('profiles', 'E'), ('auth.users', 'W'))
    y = 12.95
    d.raw.append(rf"\node[font=\cfont\bfseries,anchor=west] at (9.8,{-y + 0.35:.2f}) {{Groups}};")
    for i, (g, title, _) in enumerate(GROUPS):
        yy = y + 0.36 * i
        d.raw.append(rf"\draw[ebox,fill={GROUP_FILL[g]}] (9.8,{-yy:.2f}) rectangle (10.2,{-yy - 0.24:.2f});")
        d.raw.append(rf"\node[font=\cfont,anchor=west] at (10.28,{-yy - 0.12:.2f}) {{{title}}};")
    d.raw.append(rf"\node[font=\cfont,anchor=west,align=left] at (9.8,{-y - 0.36 * 6 - 0.1:.2f}) {{$^{{\dagger}}$ also references \textsf{{profiles}}; shown in the group diagrams}};")
    return d


def write_figures():
    out = os.path.join(ROOT, 'figures', 'design')
    open(os.path.join(out, 'erd-styles.tex'), 'w', encoding='utf-8').write(ERD_STYLES)
    bad = 0
    covered = set()
    for name, d in ERDS.items():
        probs = d.check()
        x0, y0, x1, y1 = d.extent()
        print(f'{name}: {x1 - x0:.2f} x {y1 - y0:.2f}')
        for p in probs:
            print('   ', p)
        bad += len(probs)
        for r in d.rels:
            covered.add(r.fkcol)
        open(os.path.join(out, name + '.tex'), 'w', encoding='utf-8').write(
            '% Generated by tools/design-model/erdgen.py -- do not edit.\n' + d.tikz())
    covered_grouped = {r.fkcol for n, d in ERDS.items() if n != 'erd-overview' for r in d.rels}
    missing = [(t, c) for t, c, *_ in FKS if (t, c) not in covered_grouped]
    full = {t for d in ERDS.values() for t, b in d.boxes.items() if b.mode == 'full'}
    print('foreign keys not drawn:', missing)
    print('tables not drawn in full:', sorted(set(COLS) - full))
    return bad


# ===================================================================== specifications
TABLE_DESC = {
    'profiles': 'Application account linked one to one with the Supabase Auth user: name, photo, administrator flag and credit balance.',
    'elevated_users': 'E-mail addresses allowed higher task-creation limits.',
    'subscriptions': 'Period during which an account may use AI feedback and chat.',
    'credit_transactions': 'Ledger of every credit change: review and chat charges, top-ups, bonuses, adjustments and refunds.',
    'ai_feedback_usage': 'One row per admitted review request; used for the rolling request limits.',
    'chat_usage': 'One row per admitted chat question; used for the rolling request limits.',
    'tasks': 'Current content of an IELTS writing question, with counters, search vector and embedding.',
    'task_versions': 'Numbered history of a task\'s content; a version may record the proposal it came from.',
    'task_contributions': 'A proposed change to someone else\'s task and its review decision.',
    'tags': 'Shared topic labels for tasks, with the number of tasks using each label.',
    'task_tags': 'Association table between tasks and tags.',
    'task_likes': 'Association table recording which account liked which task.',
    'featured_tasks': 'Tasks pinned to the catalogue by an administrator, with title and order.',
    'projects': 'A writing workspace and the copy of the question it was started from.',
    'project_contributors': 'Membership of an account in a workspace, with its role.',
    'workspace_locks': 'The editing lease of a workspace: holder and last heartbeat (at most one per workspace).',
    'writing_boxes': 'A response document in a workspace, with its review flags and editing mode.',
    'planning_boxes': 'A Markdown planning note in a workspace.',
    'comments': 'A comment or suggested edit anchored to a passage of a writing box.',
    'writing_box_remarks': 'The overall remark of one author on a writing box.',
    'vocab_items': 'A phrase saved by a learner, with example, note and study flag.',
    'vocab_tags': 'A learner\'s own vocabulary labels.',
    'vocab_item_tags': 'Association table between vocabulary entries and labels.',
    'ai_feedback_jobs': 'One review request: options, snapshot of the draft, status, progress, result and charge.',
    'ai_feedback_calls': 'One attempt to call an AI provider during a review, with tokens, status and failure reason.',
    'ai_prompts': 'Editable system prompts used by reviews and chat.',
    'chat_conversations': 'A chat thread about one writing box, with its running summary.',
    'chat_messages': 'One question or reply in a chat thread, with token usage and charge.',
    'notifications': 'A notice for one recipient about an invitation, proposal, decision or announcement.',
    'announcements': 'A message an administrator sent, with audience and number of recipients.',
    'special_messages': 'Configuration of the welcome announcement sent to new accounts.',
}


def simp(expr):
    e = re.sub(r"::[a-z_ ]+(\[\])?", '', expr)
    e = re.sub(r"\((\w+) = ANY \(ARRAY\[(.*?)\]\)\)", r"\1 IN (\2)", e)
    e = re.sub(r"(\w+) = ANY \(ARRAY\[(.*?)\]\)", r"\1 IN (\2)", e)
    while e.startswith('(') and e.endswith(')'):
        depth = 0
        ok = True
        for k, ch in enumerate(e):
            depth += ch == '('
            depth -= ch == ')'
            if depth == 0 and k < len(e) - 1:
                ok = False
                break
        if not ok:
            break
        e = e[1:-1]
    return e


def tt(s):
    return r'{\sffamily ' + cesc(s).replace(', ', r',\hspace{0pt} ').replace('(', r'(\hspace{0pt}').replace(r'\_', r'\_\hspace{0pt}').replace('\u2192', r'$\rightarrow$').replace("''", r'\textquotesingle\kern.12em\textquotesingle{}').replace("'", r'\textquotesingle{}').replace(r'\textquotesingle\kern.12em\textquotesingle{}{}', r'\textquotesingle\kern.12em\textquotesingle{}') + '}'


def col_constraints(t, c):
    out = []
    pk = PK.get(t, [])
    if c['c'] in pk:
        out.append('PK' if len(pk) == 1 else 'PK (composite)')
    if (t, c['c']) in FK_OF:
        rt, rc, act = FK_OF[(t, c['c'])]
        out.append('FK ' + r'$\rightarrow$ ' + tt(f'{rt}({rc})') + ', ' + act.lower().replace('on delete ', 'on delete '))
    if (t, c['c']) in UNIQUE1:
        out.append('UNIQUE')
    for k in S['constraints']:
        if k['t'] == t and k['contype'] == 'c':
            names = set(re.findall(r'[a-z_]+', re.sub(r"'[^']*'", '', k['def'])))
            if c['c'] in names:
                out.append('CHECK ' + tt(simp(k['def'][6:])))
    if c['d']:
        d = simp(c['d'])
        d = re.sub(r"nextval\('(\w+)'\)", r'nextval(\1)', d)
        out.append('DEFAULT ' + tt(d))
    if c['g'] == 'ALWAYS':
        out.append('GENERATED ALWAYS AS ' + tt(simp(c['ge'])) + ' STORED')
    return r'\newline '.join(out) or '--'


def table_notes(t):
    notes = []
    for k in S['constraints']:
        if k['t'] == t and k['contype'] in ('p', 'u') and ',' in k['def']:
            notes.append(('Composite key', tt(k['def'])))
    # Indexes and per-table policy counts are physical detail outside the example report's table layout;
    # Realtime tables are listed in the database overview and policy rules in the authorization design.
    trg = [tt(f"{k['trigger_name']}: {k['action_timing'].lower()} {k['ev'].lower().replace(',', ', ')} → {k['action_statement'].replace('EXECUTE FUNCTION ', '')}")
           for k in S['triggers'] if k['t'] == t]
    if t == 'profiles':
        trg += [tt(f"{k['trigger_name']} on auth.users → {k['action_statement'].replace('EXECUTE FUNCTION ', '')}") for k in S['authtriggers']]
    if trg:
        notes.append(('Triggers', '; '.join(trg)))
    return notes


SPEC_HEAD = (r'\toprule\rowcolor{LaneBlue}\thead{Index} & \thead{Field name} & \thead{Data type} & \thead{Nullable} & '
             r'\thead{Constraint} & \thead{Description}\\\midrule')


def table_spec(t):
    L = [r'\Needspace{11\baselineskip}', r'\subsubsection{Table ' + cesc(t) + r'}\label{tbl:' + t + '}',
         r'\noindent ' + TABLE_DESC[t] + r'\par\smallskip',
         r'{\small\setlength{\tabcolsep}{3pt}\renewcommand{\arraystretch}{1.13}\begin{longtable}{@{}L{.85cm}L{2.85cm}L{1.95cm}L{1.3cm}L{3.85cm}L{4.25cm}@{}}',
         SPEC_HEAD + r'\endfirsthead', SPEC_HEAD + r'\endhead', r'\bottomrule\endfoot']
    for i, c in enumerate(COLS[t], 1):
        L.append(f"{i} & {tt(c['c'])} & {tt(ty(c))} & {'Yes' if c['n'] == 'YES' else 'No'} & "
                 f"{{\\footnotesize {col_constraints(t, c)}}} & {DESC[t + '.' + c['c']]}\\\\")
    L.append(r'\end{longtable}}')
    L.append(r'{\footnotesize\setlength{\tabcolsep}{3pt}\renewcommand{\arraystretch}{1.08}\noindent\begin{tabularx}{\linewidth}{@{}L{2.3cm}Y@{}}')
    for k, v in table_notes(t):
        L.append(r'\textcolor{Muted}{' + k + '} & ' + v + r'\\')
    L.append(r'\end{tabularx}}\par\medskip')
    return '\n'.join(L)


def tables_file():
    L = ['% Generated by tools/design-model/erdgen.py -- do not edit.']
    head = r'\toprule\rowcolor{LaneBlue}\thead{Index} & \thead{Table name} & \thead{Group} & \thead{Description}\\\midrule'
    L.append(r'{\small\setlength{\tabcolsep}{4pt}\renewcommand{\arraystretch}{1.13}\begin{longtable}{@{}L{.9cm}L{3.5cm}L{2.9cm}L{8.05cm}@{}}')
    L.append(r'\caption{Tables of the effective schema}\label{tab:db-tables}\\')
    L += [head + r'\endfirsthead', head + r'\endhead', r'\bottomrule\endfoot']
    n = 0
    for g, title, ts in GROUPS:
        for t in ts:
            n += 1
            L.append(f'{n} & ' + r'\hyperref[tbl:' + t + ']{' + tt(t) + '} & ' + title + ' & ' + TABLE_DESC[t] + r'\\')
    L.append(r'\end{longtable}}')
    L.append('%%TABLES-END-INVENTORY')
    for g, title, ts in GROUPS:
        L.append(r'%%GROUP ' + g)
        for t in ts:
            L.append(table_spec(t))
    return '\n'.join(L) + '\n'


if __name__ == '__main__' and len(sys.argv) > 1 and sys.argv[1] == 'sizes':
    for _, _, ts in GROUPS:
        for t in ts:
            e = Entity(t, 0, 0)
            print(f'{t:22s} w={e.w:.2f} h={e.h:.2f}')
    print('ref', Entity('profiles', 0, 0, mode='ref').h, 'name', Entity('profiles', 0, 0, mode='name').h)
elif __name__ == '__main__':
    write_figures()
    txt = tables_file()
    inv, rest = txt.split('%%TABLES-END-INVENTORY\n')
    open(os.path.join(ROOT, 'sections', '04-db-inventory.tex'), 'w', encoding='utf-8').write(inv)
    parts = rest.split('%%GROUP ')
    for part in parts[1:]:
        g, body = part.split('\n', 1)
        open(os.path.join(ROOT, 'sections', 'db', f'{g}.tex'), 'w', encoding='utf-8').write(
            '% Generated by tools/design-model/erdgen.py -- do not edit.\n' + body)
    print('table specifications written')
