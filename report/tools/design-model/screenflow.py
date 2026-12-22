"""Screen-flow diagrams (Section "Screen flow") built from screenshot and wireframe thumbnails.

Each screen is drawn as a thumbnail of its prototype: a real screenshot from images/ or the clipped wireframe
figures/design/thumb-*.tex written by wireframes.py.  Arrows are navigation actions taken from the source
(router.push / Link href / buttons); a guard in brackets is the condition under which the action is offered.
A dashed box is a reference to a screen drawn in another flow.

Run:  python tools/design-model/screenflow.py   (after wireframes.py)
"""
import os

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = os.path.join(ROOT, 'figures', 'design')

# id, title, source, aspect (height / width)
SCREENS = {
    'UI01': ('Home (signed out)', 'img:homepage.jpg', 714 / 1270),
    'UI02': ('Home (signed in)', 'img:dashboard.png', 1532 / 2842),
    'UI03': ('Navigation and menus', 'wf:navigation', 4.9 / 15.4),
    'UI04': ('Task detail', 'img:task-detail.jpg', 1228 / 1270),
    'UI05': ('Create a task', 'wf:create-task', 16.2 / 15.4),
    'UI06': ('Task editor dialog', 'wf:task-editor', 12.3 / 15.4),
    'UI07': ('Task requests and history', 'wf:task-requests', 9.4 / 15.4),
    'UI08': ('Writing workspace', 'img:workspace-feedback.png', 1528 / 2826),
    'UI09': ('Planning and timer', 'wf:plan-timer', 7.6 / 15.4),
    'UI10': ('AI feedback', 'wf:feedback', 8.6 / 15.4),
    'UI11': ('Suggestions and Comment Tray', 'wf:comment-tray', 8.4 / 15.4),
    'UI12': ('Contextual chat', 'wf:chat', 8.7 / 15.4),
    'UI13': ('Add to Vocabulary', 'wf:vocab-modal', 9.2 / 15.4),
    'UI14': ('Manage Contributors', 'wf:contributors', 7.4 / 15.4),
    'UI15': ('Workspace lease states', 'wf:occupied', 9.0 / 15.4),
    'UI16': ('Dashboard', 'wf:dashboard', 7.4 / 15.4),
    'UI17': ('Vocabulary study', 'wf:vocab-study', 8.0 / 15.4),
    'UI18': ('Notifications', 'wf:notifications', 7.4 / 15.4),
    'UI19': ('Announcement', 'wf:announcement-view', 6.6 / 15.4),
    'UI20': ('AI usage and credits', 'wf:usage', 10.0 / 15.4),
    'UI21': ('Admin usage stats', 'wf:admin-stats', 11.2 / 15.4),
    'UI22': ('Admin user requests', 'wf:admin-user', 7.6 / 15.4),
    'UI23': ('Announcement management', 'wf:announcements', 10.6 / 15.4),
}

TITLE_H = 0.42  # height taken by the "UIxx title" line above a thumbnail

STYLES = r"""% Screen-flow styles (tools/design-model/screenflow.py)
\tikzset{
  sfscreen/.style={draw=lineC,line width=.6pt,inner sep=0pt,outer sep=0pt},
  sftitle/.style={font=\cfont,inner sep=0pt,anchor=south,align=center},
  sfref/.style={draw=lineC,dashed,line width=.6pt,rounded corners=2pt,font=\cfont,align=center,inner sep=3pt,minimum height=.62cm},
  sfflow/.style={draw=Navy,line width=.7pt,-{Stealth[length=2.2mm,width=1.7mm]},rounded corners=2pt},
  sfback/.style={sfflow,dashed},
  sflab/.style={font=\cfont,fill=white,inner sep=1.2pt,align=center},
}
\makeatletter
\@ifundefined{sfbox@a}{\newsavebox\sfboxa\newsavebox\sfboxb\newsavebox\sfboxc\newsavebox\sfboxd\newsavebox\sfboxe
  \newsavebox\sfboxf\newsavebox\sfboxg\newsavebox\sfboxh\newsavebox\sfboxi\newsavebox\sfboxj\def\sfbox@a{}}{}
\makeatother
"""


class Flow:
    def __init__(self, name):
        self.name = name
        self.pre = []      # \sbox commands (outside the tikzpicture)
        self.o = []
        self.n = 0
        self.geo = {}

    def screen(self, sid, x, y, w=3.4):
        """thumbnail of screen sid whose top-centre (title included) is at (x, y)"""
        title, src, aspect = SCREENS[sid]
        box = r'\sfbox' + 'abcdefghij'[self.n]
        self.n += 1
        kind, ref = src.split(':', 1)
        if kind == 'img':
            body = rf'\includegraphics[width={w}cm]{{images/{ref}}}'
        else:
            body = rf'\resizebox{{{w}cm}}{{!}}{{\input{{figures/design/thumb-{ref}}}}}'
        self.pre.append(rf'\sbox{box}{{{body}}}')
        h = w * aspect
        top = y - TITLE_H
        self.o.append(rf'\node[sftitle] at ({x:.2f},{top + .1:.2f}) {{\textbf{{{sid}}} {title}}};')
        self.o.append(rf'\node[sfscreen,anchor=north,minimum width={w}cm] ({sid}) at ({x:.2f},{top:.2f}) {{\usebox{box}}};')
        self.geo[sid] = (x - w / 2, x + w / 2, y, top - h)   # left, right, top (title), bottom
        return self.geo[sid]

    def ref(self, sid, x, y, name=None, w=2.9):
        title = SCREENS[sid][0]
        key = name or sid
        self.o.append(rf'\node[sfref,anchor=north,text width={w - .2}cm] ({key}) at ({x:.2f},{y:.2f}) {{\textbf{{{sid}}} {title}}};')
        self.geo[key] = (x - w / 2, x + w / 2, y, y - .62)
        return self.geo[key]

    def path(self, pts, label=None, at=0.5, back=False, pos='above', lab_xy=None):
        """polyline through pts; label on segment number int(at) at fraction at % 1 (or at lab_xy)"""
        style = 'sfback' if back else 'sfflow'
        coords = ' -- '.join(f'({x:.2f},{y:.2f})' for x, y in pts)
        self.o.append(rf'\draw[{style}] {coords};')
        if label:
            if lab_xy is None:
                k = min(int(at), len(pts) - 2)
                f = at - k if at != int(at) or k == len(pts) - 2 else 0.5
                (x0, y0), (x1, y1) = pts[k], pts[k + 1]
                lab_xy = (x0 + (x1 - x0) * f, y0 + (y1 - y0) * f)
            self.o.append(rf'\node[sflab] at ({lab_xy[0]:.2f},{lab_xy[1]:.2f}) {{{label}}};')

    def tikz(self):
        return ('% Generated by tools/design-model/screenflow.py -- do not edit.\n\\begingroup\n'
                + '\n'.join(self.pre) + '\n\\begin{tikzpicture}[x=1cm,y=1cm]\n' + '\n'.join(self.o)
                + '\n\\end{tikzpicture}\n\\endgroup\n')


C1, C2, C3 = 1.7, 7.75, 13.8   # column centres (thumbnail width 3.4 cm)


def flow_tasks():
    f = Flow('screenflow-tasks')
    l1, r1, t1, b1 = f.screen('UI01', C1, 0)
    l2, r2, t2, b2 = f.screen('UI02', C2, 0)
    l5, r5, t5, b5 = f.screen('UI05', C3, 0, w=2.7)
    y2 = -4.75
    l4, r4, t4, b4 = f.screen('UI04', C1, y2)
    l6, r6, t6, b6 = f.screen('UI06', C2, y2)
    l7, r7, t7, b7 = f.screen('UI07', C3, y2)
    l8, r8, t8, b8 = f.screen('UI08', C1, b4 - 1.25)
    ym = (b1 - TITLE_H - 1.0)
    f.path([(r1, b1 + .9), (l2, b1 + .9)], r'Sign in with Google\\{[}Google account{]}')
    f.path([(r2, b2 + .9), (l5, b2 + .9)], r'Create a Task\\{[}signed in{]}')
    f.path([(C1, b1), (C1, t4)], r'open a task card\\or search result', lab_xy=(C1, (b1 + t4) / 2))
    f.path([(C2, b2), (C2, -3.55), (2.55, -3.55), (2.55, t4)], 'open a task card', at=1.62)
    f.path([(C3, b5), (C3, -4.15), (3.15, -4.15), (3.15, t4)], 'Create Task: open the new task', at=1.5)
    yb = t4 - TITLE_H - 1.0
    f.path([(r4, yb), (l6, yb)], r'\emph{Community tasks only}\\Edit task {[}task author or\\administrator{]}\\Propose an update {[}other\\signed-in learner{]}', lab_xy=((r4 + l6) / 2, yb + .25))
    f.path([(l6, yb - 1.45), (r4, yb - 1.45)], r'Save changes, Send\\request or Cancel', back=True)
    f.path([(r4, b4 + .2), (C3, b4 + .2), (C3, b7)], None)
    f.o.append(rf'\node[sflab,anchor=north] at ({(r4 + C3) / 2:.2f},{b4 + .05:.2f}) {{Pending Requests, Version History, View request or a notification link (\code{{?request=}})}};')
    f.path([(C1, b4), (C1, t8)], r'Start Writing {[}signed in{]}', lab_xy=(C1, (b4 + t8) / 2))
    f.o.append(rf'\node[sflab,anchor=west,text width=7.2cm,align=left] at ({r8 + .5:.2f},{(t8 + b8) / 2 - .1:.2f}) '
               r'{Signed-out visitors see \emph{Sign in to start practicing} instead of Start Writing. '
               r'On success Start Writing creates a new workspace; an existing workspace is opened from My Writing (UI16). Flow continues in '
               r'Figure~\ref{fig:screenflow-workspace}.};')
    return f


def flow_workspace():
    f = Flow('screenflow-workspace')
    l9, r9, t9, b9 = f.screen('UI09', C1, 0)
    l10, r10, t10, b10 = f.screen('UI10', C2, 0)
    l11, r11, t11, b11 = f.screen('UI11', C3, 0)
    y2 = -4.0
    l15, r15, t15, b15 = f.screen('UI15', C1, y2)
    l8, r8, t8, b8 = f.screen('UI08', C2, y2)
    l12, r12, t12, b12 = f.screen('UI12', C3, y2)
    y3 = b8 - 1.7
    l13, r13, t13, b13 = f.screen('UI13', C1, y3)
    l14, r14, t14, b14 = f.screen('UI14', C2, y3)
    top8 = t8 - TITLE_H
    f.path([(C2, top8 + .42), (C2, b10)], r'AI feedback, Submit\\(progress, Stop)', lab_xy=(C2, (b10 + top8) / 2 + .2))
    f.path([(l8 + .3, top8 + .42), (C1 + .6, b9)], r'Plan tab;\\Start timer', at=0.5)
    f.path([(r8 - .3, top8 + .42), (C3 - .6, b11)], r'Comment Tray tab,\\select a suggestion', at=0.5)
    ym = (top8 + b8) / 2
    f.path([(l8, ym), (r15, ym)], r'{[}another member\\holds the lease{]}', lab_xy=((l8 + r15) / 2, ym + .45))
    f.path([(r15, ym - .55), (l8, ym - .55)], r'Take Over {[}owner{]}\\or the holder leaves', back=True, lab_xy=((l8 + r15) / 2, ym - 1.05))
    f.path([(r8, ym), (l12, ym)], r'Chat tab,\\open a thread', lab_xy=((r8 + l12) / 2, ym + .45))
    f.path([(l8 + .3, b8), (C1 + .6, t13 - .02)], r'select text,\\Add to Vocab', at=0.5)
    f.path([(C2, b8), (C2, t14)], r'Manage {[}owner{]}', lab_xy=(C2, (b8 + t14) / 2))
    f.o.append(rf'\node[sflab,anchor=north west,text width=5.0cm,align=left] at ({l12:.2f},{t13 - .1:.2f}) '
               r'{All targets except UI15 are tabs, panels or dialogs inside the workspace page '
               r'(\code{/write/[projectId]}); closing a dialog returns to UI08. UI15 replaces the writing pane '
               r'while another member holds the editing lease, and shows the read-only observer bar to an '
               r'administrator (Figure~\ref{fig:screenflow-admin}).};')
    return f


def flow_personal():
    f = Flow('screenflow-personal')
    l3, r3, t3, b3 = f.screen('UI03', C2, 0)
    l16, r16, t16, b16 = f.screen('UI16', C1, 0)
    l20, r20, t20, b20 = f.screen('UI20', C3, 0)
    y2 = -3.6
    l17, r17, t17, b17 = f.screen('UI17', C1, y2)
    l18, r18, t18, b18 = f.screen('UI18', C2, y2)
    lr7, rr7, tr7, br7 = f.ref('UI07', C3, y2 - 1.0)
    y3 = b18 - 1.6
    lr8, rr8, tr8, br8 = f.ref('UI08', C1, y3 - .2, name='R08')
    lr4, rr4, tr4, br4 = f.ref('UI04', C1, y3 - 1.25, name='R04')
    lr14, rr14, tr14, br14 = f.ref('UI14', C1, y3 - 2.5, name='R14')
    l19, r19, t19, b19 = f.screen('UI19', C3, y3)
    yy = (t3 - TITLE_H + b3) / 2
    f.path([(l3, yy), (r16, yy)], r'Dashboard\\(menu, sidebar)', lab_xy=((l3 + r16) / 2, yy + .45))
    f.path([(r3, yy), (l20, yy)], r'AI usage\\(sidebar)', lab_xy=((r3 + l20) / 2, yy + .45))
    f.path([(C2, b3), (C2, t18)], r'bell: a notice or\\View all notifications', lab_xy=(C2, (b3 + t18) / 2))
    f.path([(C1, b16), (C1, t17)], 'Vocabulary tab', lab_xy=(C1, (b16 + t17) / 2))
    f.path([(l16, (t16 - TITLE_H + b16) / 2), (-0.45, (t16 - TITLE_H + b16) / 2), (-0.45, (tr8 + br8) / 2), (lr8, (tr8 + br8) / 2)],
           'My Writing: select a row', lab_xy=(-0.45, (b17 + tr8) / 2 + .1))
    f.path([(-0.45, (tr8 + br8) / 2), (-0.45, (tr4 + br4) / 2), (lr4, (tr4 + br4) / 2)], None)
    f.o.append(rf'\node[sflab,anchor=west] at ({lr4 - .55:.2f},{(br4) - .3:.2f}) {{My Questions: open a task}};')
    f.path([(-0.45, (tr4 + br4) / 2), (-0.45, (tr14 + br14) / 2), (lr14, (tr14 + br14) / 2)], None)
    f.o.append(rf'\node[sflab,anchor=west] at ({lr14 - .55:.2f},{(br14) - .3:.2f}) {{My Writing: Manage contributors {{[}}owner{{]}}}};')
    yr = (t18 - TITLE_H + b18) / 2
    f.path([(r18, yr), (lr7, yr)], r'task-request\\notice', lab_xy=((r18 + lr7) / 2, yr + .4))
    f.path([(C2 - .7, b18), (C2 - .7, (tr8 + br8) / 2), (rr8, (tr8 + br8) / 2)], r'workspace notice', at=1.5)
    f.path([(C2 + .7, b18), (C2 + .7, (t19 - TITLE_H + b19) / 2), (l19, (t19 - TITLE_H + b19) / 2)], r'announcement\\notice', at=1.5)
    return f


def flow_admin():
    f = Flow('screenflow-admin')
    l3, r3, t3, b3 = f.screen('UI03', C1, 0)
    l21, r21, t21, b21 = f.screen('UI21', C2, 0)
    l22, r22, t22, b22 = f.screen('UI22', C3, 0)
    y2 = min(b21, b22) - 1.6
    l23, r23, t23, b23 = f.screen('UI23', C1, y2)
    l15, r15, t15, b15 = f.screen('UI15', C3, y2)
    lr19, rr19, tr19, br19 = f.ref('UI19', C1, b23 - 1.2, name='R19')
    yy = (t3 - TITLE_H + b3) / 2
    f.path([(r3, yy), (l21, yy)], r'Usage stats\\{[}administrator{]}', lab_xy=((r3 + l21) / 2, yy + .45))
    y21 = (t21 - TITLE_H + b21) / 2
    f.path([(r21, y21 + .2), (l22, y21 + .2)], r'a subscribed user\\or a request row', lab_xy=((r21 + l22) / 2, y21 + .7))
    f.path([(l22, y21 - .45), (r21, y21 - .45)], r'Back to stats', back=True, lab_xy=((r21 + l22) / 2, y21 - .75))
    f.path([(C3, b22), (C3, t15)], r'Open $\rightarrow$ (new tab,\\read-only observer)', lab_xy=(C3, (b22 + t15) / 2))
    f.path([(C2, b21), (C2, (t15 - TITLE_H + b15) / 2), (l15, (t15 - TITLE_H + b15) / 2)], r'All requests:\\Open $\rightarrow$', at=1.5)
    f.path([(C1, b3), (C1, t23)], r'Announcements\\{[}administrator{]}', lab_xy=(C1, (b3 + t23) / 2))
    f.path([(C1, b23), (C1, tr19)], r'View a special message', lab_xy=(C1, (b23 + tr19) / 2))
    return f


def main():
    open(os.path.join(OUT, 'screenflow-styles.tex'), 'w', encoding='utf-8').write(STYLES)
    for fn in (flow_tasks, flow_workspace, flow_personal, flow_admin):
        f = fn()
        open(os.path.join(OUT, f.name + '.tex'), 'w', encoding='utf-8').write(f.tikz())
        lo = min(g[0] for g in f.geo.values()); hi = max(g[1] for g in f.geo.values())
        bot = min(g[3] for g in f.geo.values())
        print(f'{f.name}: width {hi - lo:.2f}, height {-bot:.2f}')


if __name__ == '__main__':
    main()
