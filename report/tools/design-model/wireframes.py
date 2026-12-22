"""Low-fidelity wireframe prototypes of the Aieo screens that have no screenshot.

Every label, button and field is copied from the React component named in the
docstring of each screen; positions are approximate. Writes figures/design/ui-*.tex.

usage: python tools/design-model/wireframes.py
"""
import os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
sys.path.insert(0, HERE)
from classgen import esc

STYLES = r"""% Wireframe styles (tools/design-model/wireframes.py)
\newsavebox\wfstrikebox
\providecommand{\wfdel}[1]{\sbox\wfstrikebox{#1}\rlap{\rule[.55ex]{\wd\wfstrikebox}{.45pt}}\usebox\wfstrikebox}
\providecommand{\wfchip}[1]{{\setlength\fboxsep{.8pt}\setlength\fboxrule{.35pt}\fbox{#1}}}
\providecommand{\wfont}{\fontsize{6.6}{7.8}\selectfont\sffamily}
\tikzset{
  wf/.style={draw=black!75,line width=.5pt},
  wfthin/.style={draw=black!45,line width=.35pt},
  wfbtn/.style={wf,rounded corners=2pt,fill=white,font=\wfont,inner xsep=3pt,inner ysep=0pt,minimum height=.40cm,anchor=north west},
  wfprim/.style={wfbtn,fill=black!78,text=white,font=\wfont\bfseries},
  wfin/.style={wfthin,fill=white,font=\wfont,text=black!45,anchor=north west,inner xsep=3pt,inner ysep=0pt,minimum height=.40cm,text depth=0pt},
  wflab/.style={font=\wfont\bfseries,anchor=north west,inner sep=0pt},
  wftxt/.style={font=\wfont,anchor=north west,inner sep=0pt,align=left},
  wfdim/.style={font=\wfont,anchor=north west,inner sep=0pt,align=left,text=black!55},
  wfh/.style={font=\fontsize{9}{10.5}\selectfont\sffamily\bfseries,anchor=north west,inner sep=0pt},
  wftab/.style={font=\wfont,anchor=north west,inner sep=0pt},
}
"""


class W:
    def __init__(self, name, w, h, path):
        self.name, self.w, self.h = name, w, h
        self.o = [r'\begin{tikzpicture}[x=1cm,y=1cm]']
        # browser window
        self.o.append(rf'\draw[wf,fill=black!6] (0,0) rectangle ({w},-.32);')
        for i in range(3):
            self.o.append(rf'\draw[wfthin,fill=white] ({0.18 + 0.17 * i:.2f},-.16) circle (.05);')
        self.o.append(rf'\node[wfin,minimum width={w - 1.4:.2f}cm,minimum height=.22cm,text=black!60] at (.9,-.05) {{{esc(path)}}};')
        self.o.append(rf'\draw[wf,fill=white] (0,-.32) rectangle ({w},{-h});')

    def put(self, s):
        self.o.append(s)

    def nav(self, signed_in=True, y=-.32):
        w = self.w
        self.put(rf'\draw[wf,fill=black!3] (0,{y}) rectangle ({w},{y - .55});')
        self.put(rf'\node[font=\fontsize{{10}}{{11}}\selectfont\sffamily\bfseries,anchor=west] at (.2,{y - .275}) {{Aieo}};')
        self.put(rf'\draw[wfthin] (1.25,{y}) -- (1.25,{y - .55});')
        sw = w - 7.0
        self.input(1.45, y - .07, sw, 'Search by ID or keywords…', h=.4, rounded=True)
        x = 1.45 + sw + .25
        self.put(rf'\draw[wfthin] ({x - .12},{y}) -- ({x - .12},{y - .55});')
        self.text(x, y - .2, '+ Create a Task')
        x += 2.05
        self.put(rf'\draw[wfthin] ({x - .12},{y}) -- ({x - .12},{y - .55});')
        if signed_in:
            self.avatar(x + .12, y - .275)
            self.text(x + .35, y - .2, 'Name')
            self.bell(w - .45, y - .275)
            self.put(rf'\draw[wfthin] ({w - .85},{y}) -- ({w - .85},{y - .55});')
        else:
            self.btn(x, y - .08, 'Sign in with Google')
        return y - .55

    # ------------------------------------------------------------ primitives
    def btn(self, x, y, t, prim=False, w=None):
        mw = f',minimum width={w}cm' if w else ''
        self.put(rf'\node[{"wfprim" if prim else "wfbtn"}{mw}] at ({x},{y}) {{{t}}};')

    def input(self, x, y, w, ph='', h=.4, rounded=False, text=None):
        rc = ',rounded corners=6pt' if rounded else ''
        self.put(rf'\draw[wfthin,fill=white{rc}] ({x},{y}) rectangle ({x + w},{y - h});')
        if ph or text:
            col = 'black' if text else 'black!45'
            self.put(rf'\node[font=\wfont,text={col},anchor=west,inner sep=0pt] at ({x + .1},{y - h / 2}) {{{text or ph}}};')

    def area(self, x, y, w, h, ph=''):
        self.put(rf'\draw[wfthin,fill=white] ({x},{y}) rectangle ({x + w},{y - h});')
        if ph:
            self.put(rf'\node[wfdim] at ({x + .1},{y - .1}) {{{ph}}};')

    def label(self, x, y, t):
        self.put(rf'\node[wflab] at ({x},{y}) {{{t}}};')

    def text(self, x, y, t, dim=False):
        t = t.replace('\n', r'\\')
        self.put(rf'\node[{"wfdim" if dim else "wftxt"}] at ({x},{y}) {{{t}}};')

    def head(self, x, y, t):
        self.put(rf'\node[wfh] at ({x},{y}) {{{t}}};')

    def lines(self, x, y, w, n, gap=.17):
        for i in range(n):
            ww = w * (0.62 if i == n - 1 else (0.97 - 0.05 * (i % 3)))
            self.put(rf'\fill[black!14] ({x},{y - i * gap}) rectangle ({x + ww:.2f},{y - i * gap - .07});')

    def box(self, x, y, w, h, fill='white', thick=False, rc=0):
        st = 'wf' if thick else 'wfthin'
        r = f',rounded corners={rc}pt' if rc else ''
        self.put(rf'\draw[{st},fill={fill}{r}] ({x},{y}) rectangle ({x + w},{y - h});')

    def avatar(self, x, y, r=.11):
        self.put(rf'\draw[wfthin,fill=black!35] ({x},{y}) circle ({r});')

    def bell(self, x, y):
        self.put(rf'\draw[wf,fill=white] ({x - .09},{y - .08}) -- ({x - .07},{y + .06}) arc (180:0:.07) -- ({x + .09},{y - .08}) -- cycle;')
        self.put(rf'\fill[black!75] ({x},{y - .12}) circle (.025);')

    def check(self, x, y, t, on=False):
        self.put(rf'\draw[wfthin,fill={"black!70" if on else "white"}] ({x},{y}) rectangle ({x + .2},{y - .2});')
        self.text(x + .3, y - .03, t)

    def radio(self, x, y, t, on=False):
        self.put(rf'\draw[wfthin,fill=white] ({x + .1},{y - .1}) circle (.1);')
        if on:
            self.put(rf'\fill[black!75] ({x + .1},{y - .1}) circle (.05);')
        self.text(x + .3, y - .03, t)

    def tabs(self, x, y, items, active=0, gap=.35):
        cx = x
        for i, t in enumerate(items):
            self.put(rf'\node[wftab{",font=\\wfont\\bfseries" if i == active else ""}] (tb) at ({cx},{y}) {{{t}}};')
            if i == active:
                self.put(r'\draw[black!80,line width=1.1pt] (tb.south west) ++(0,-.05) -- ++($(tb.south east)-(tb.south west)$);')
            import re as _re
            vis = _re.sub(r'\\[a-zA-Z]+', '', t).replace('{', '').replace('}', '')
            cx += 0.115 * len(vis) + gap
        return cx

    def modal(self, x, y, w, h, title=None):
        self.put(rf'\fill[black!28,opacity=.55] (0,-.32) rectangle ({self.w},{-self.h});')
        self.put(rf'\draw[wf,fill=white,line width=.8pt,rounded corners=3pt] ({x},{y}) rectangle ({x + w},{y - h});')
        if title:
            self.head(x + .25, y - .22, title)

    def done(self):
        if self.o[-1] != r'\end{tikzpicture}':
            self.o.append(r'\end{tikzpicture}')
        return '\n'.join(self.o) + '\n'


SCREENS = {}


def screen(fn):
    SCREENS[fn.__name__] = fn
    return fn


@screen
def ui_navigation():
    """Navbar.tsx, SignInButton.tsx, Sidebar.tsx: signed-out bar and signed-in account menu."""
    W_ = W('ui-navigation', 15.4, 4.9, '/')
    y = W_.nav(signed_in=False)
    W_.text(.25, y - .2, 'Signed out: the bar offers search, Create a Task and Sign in with Google.', dim=True)
    y2 = y - .55
    W_.put(rf'\draw[wfthin,dashed] (0,{y2}) -- (15.4,{y2});')
    W_.nav(signed_in=True, y=y2 - .1)
    W_.text(.25, y2 - .8, 'Signed in: avatar and name open the account menu; the bell opens notifications.', dim=True)
    # account menu
    mx, my = 10.0, y2 - .66
    W_.box(mx, my, 2.6, 1.25, thick=True, rc=2)
    for i, t in enumerate(['Dashboard', 'Create Task', 'Sign Out']):
        W_.text(mx + .2, my - .15 - .37 * i, t)
    W_.text(mx + .15, my - 1.35, 'account menu (Create Task\nonly on narrow screens)', dim=True)
    # sidebar
    sx, sy = .25, y2 - 1.3
    W_.box(sx, sy, 2.6, 1.95, fill='black!3', thick=True)
    W_.text(sx + .2, sy - .15, 'Dashboard'); W_.text(sx + .2, sy - .5, 'AI usage')
    W_.label(sx + .2, sy - .9, 'Admin')
    W_.text(sx + .35, sy - 1.22, 'Usage stats'); W_.text(sx + .35, sy - 1.55, 'Announcements')
    W_.text(sx + 2.8, sy - .15, 'Sidebar on the home, dashboard,\nnotifications and AI usage pages of a\nsigned-in user; the Admin group is\nshown to administrators only.', dim=True)
    return W_


@screen
def ui_create_task():
    """app/task/create/page.tsx, TagInput.tsx, TaskPreview.tsx (single column; Diagram only for Task 1)."""
    W_ = W('ui-create-task', 15.4, 16.2, '/task/create')
    y = W_.nav()
    x0, cw = 1.6, 12.2
    W_.text(x0, y - .35, r'$\leftarrow$'); W_.head(x0 + .4, y - .3, 'Create a Task')
    y0 = y - .95
    W_.label(x0, y0, 'Visibility')
    half = (cw - .2) / 2
    W_.box(x0, y0 - .25, half, .7, fill='black!10', rc=2); W_.text(x0 + .15, y0 - .35, r'\textbf{Public}\\Visible in search results')
    W_.box(x0 + half + .2, y0 - .25, half, .7, rc=2); W_.text(x0 + half + .35, y0 - .35, r'\textbf{Private}\\Only accessible via direct link')
    y0 -= 1.2
    W_.label(x0, y0, 'Task Type')
    W_.box(x0, y0 - .25, half, .7, fill='black!10', rc=2); W_.text(x0 + .15, y0 - .35, r'\textbf{Task 1}\\Report')
    W_.box(x0 + half + .2, y0 - .25, half, .7, rc=2); W_.text(x0 + half + .35, y0 - .35, r'\textbf{Task 2}\\Essay')
    y0 -= 1.2
    W_.label(x0, y0, 'Prompt')
    W_.area(x0, y0 - .25, half, 2.75, 'Enter the IELTS writing task prompt…')
    W_.text(x0 + half - 1.25, y0 - 3.1, '0 / 120 words', dim=True)
    sx = x0 + half + .2
    W_.box(sx, y0 - .25, half, 2.75)
    W_.label(sx + .15, y0 - .4, 'SIMILAR TASKS')
    W_.box(sx + .15, y0 - .65, half - .3, .55, fill='black!10')
    W_.text(sx + .25, y0 - .72, r'\textbf{2 similar tasks found — consider contributing}\\\textbf{instead of creating a duplicate.}')
    W_.text(sx + .15, y0 - 1.35, r'\wfchip{Task 1} \#a1b2 \quad The chart shows the …')
    W_.text(sx + .15, y0 - 1.75, r'\wfchip{Task 1} \#c3d4 \quad The graph compares …')
    W_.text(sx + .15, y0 - 2.15, 'Other states: Start typing your prompt to check for existing\nsimilar tasks. · No similar tasks found. Your prompt looks unique!', dim=True)
    y0 -= 3.5
    W_.label(x0, y0, r'Tags *')
    W_.input(x0, y0 - .25, cw, 'Add tags…')
    W_.text(x0, y0 - .75, 'Multiple tags allowed · each tag must be 3 words or fewer', dim=True)
    y0 -= 1.15
    W_.box(x0, y0, cw, 6.6, thick=True)
    W_.label(x0 + .2, y0 - .2, 'Diagram'); W_.text(x0 + cw - 2.8, y0 - .2, r'How to create diagram code $\rightarrow$')
    W_.text(x0 + .2, y0 - .55, 'Image URL (paste a link to an image)')
    W_.input(x0 + .2, y0 - .8, cw - .4, 'https://example.com/diagram.png')
    W_.text(x0 + .2, y0 - 1.35, 'Diagram Code (HTML/JS)')
    W_.area(x0 + .2, y0 - 1.6, cw - .4, .8, 'Paste your HTML/JS diagram code here…')
    W_.btn(x0 + .2, y0 - 2.6, 'Hide Preview'); W_.text(x0 + 2.0, y0 - 2.7, '(toggles with Preview Task)', dim=True)
    W_.box(x0 + .2, y0 - 3.15, cw - .4, 3.0)
    W_.label(x0 + .35, y0 - 3.3, 'Preview')
    W_.text(x0 + .35, y0 - 3.6, r'\textbf{Task 1}'); W_.lines(x0 + .35, y0 - 3.9, cw - .8, 2)
    W_.box(x0 + 2.5, y0 - 4.35, cw - 5.0, 1.55, fill='black!4')
    W_.text(x0 + 4.6, y0 - 5.0, 'chart drawn in an isolated frame', dim=True)
    W_.text(x0 + .2, y0 - 6.25, 'Chart errors: Unable to render chart. · Unable to load Chart.js.  (Diagram is shown for Task 1 only.)', dim=True)
    y0 -= 6.95
    W_.btn(x0, y0, 'Cancel'); W_.btn(x0 + 1.3, y0, 'Create Task', prim=True, w=cw - 1.3)
    return W_


@screen
def ui_task_editor():
    """TaskEditorDialog.tsx (Propose an update / Edit task) on app/task/[id]/page.tsx."""
    W_ = W('ui-task-editor', 15.4, 12.3, '/task/{id}')
    y = W_.nav()
    W_.lines(.4, y - .4, 14.4, 5)
    x, w = 2.4, 10.6
    W_.modal(x, y - .25, w, 10.2)
    x0 = x + .3
    W_.text(x0, y - .45, r'\wfchip{Task 1} \quad a1b2', dim=True)
    W_.head(x0, y - .8, 'Propose an update'); W_.btn(x + w - .65, y - .45, r'$\times$')
    W_.text(x0, y - 1.2, 'The task’s owner reviews your changes before anything on the task changes.', dim=True)
    W_.tabs(x0, y - 1.6, ['Edit', 'Review changes (2)'], active=0)
    W_.put(rf'\draw[wf] ({x},{y - 1.9}) -- ({x + w},{y - 1.9});')
    y0 = y - 2.15
    cw = w - .6
    W_.label(x0, y0, 'Prompt'); W_.area(x0, y0 - .25, cw, 1.3, 'The IELTS writing task prompt…')
    W_.text(x0 + cw - 1.3, y0 - 1.65, '42 / 120 words', dim=True)
    W_.label(x0, y0 - 1.95, 'Tags'); W_.input(x0, y0 - 2.2, cw, 'Add tags…')
    W_.label(x0, y0 - 2.85, 'Diagram'); W_.text(x0, y0 - 3.1, 'Either a link to an image, or chart code. Check it under Review changes.', dim=True)
    W_.box(x0, y0 - 3.35, cw, 2.3, fill='black!3', rc=3)
    W_.text(x0 + .2, y0 - 3.5, 'Image URL'); W_.input(x0 + .2, y0 - 3.75, cw - .4, 'https://example.com/diagram.png')
    W_.text(x0 + .2, y0 - 4.3, 'Chart code'); W_.area(x0 + .2, y0 - 4.55, cw - .4, .9, 'Chart HTML or a Chart.js configuration…')
    W_.label(x0, y0 - 5.85, 'Visibility'); W_.text(x0 + 1.2, y0 - 5.85, '(Edit task only)', dim=True)
    half = (cw - .2) / 2
    W_.box(x0, y0 - 6.1, half, .6, fill='black!10', rc=3); W_.text(x0 + .15, y0 - 6.18, r'\textbf{Public}\\Anyone can find and practise it')
    W_.box(x0 + half + .2, y0 - 6.1, half, .6, rc=3); W_.text(x0 + half + .35, y0 - 6.18, r'\textbf{Private}\\Only you can see it')
    fy = y - 9.6
    W_.put(rf'\draw[wf,fill=black!3] ({x},{fy}) rectangle ({x + w},{fy - .75});')
    W_.text(x0, fy - .28, 'Changed: prompt, tags.')
    W_.btn(x + w - 3.2, fy - .17, 'Cancel'); W_.btn(x + w - 1.95, fy - .17, 'Send request', prim=True)
    W_.text(.3, -11.55, 'The owner sees Edit task (Saving updates the task for everyone and keeps the current version in your history) and Save changes.\nFooter states: No changes yet. · Add at least one tag. · Limit reached. Closing with changes asks Discard your changes? [Keep editing] [Discard].', dim=True)
    return W_


@screen
def ui_task_requests():
    """OwnerRequests and MyRequests in TaskRequests.tsx, SnapshotTabs in TaskChanges.tsx (below the task on /task/{id})."""
    W_ = W('ui-task-requests', 15.4, 9.4, '/task/{id}')
    y = W_.nav()
    W_.lines(.4, y - .35, 14.4, 2)
    x0, cw = .4, 7.1
    W_.text(x0, y - .85, 'Task author or administrator', dim=True)
    W_.tabs(x0, y - 1.15, ['Pending Requests', 'Version History'], active=0)
    W_.put(r'\fill[black!80] (%.2f,%.2f) circle (.05);' % (x0 + 2.05, y - 1.1))
    W_.put(rf'\draw[wf] ({x0},{y - 1.45}) -- ({x0 + cw},{y - 1.45});')
    c = y - 1.7
    W_.box(x0, c, cw, 3.55, rc=3)
    W_.avatar(x0 + .3, c - .3); W_.text(x0 + .5, c - .23, r'\textbf{Contributor} \quad 2 days ago')
    W_.btn(x0 + 4.25, c - .1, 'Decline'); W_.btn(x0 + 5.45, c - .1, 'Accept', prim=True); W_.text(x0 + 6.65, c - .2, r'$\wedge$')
    W_.put(rf'\draw[wfthin] ({x0},{c - .62}) -- ({x0 + cw},{c - .62});')
    W_.tabs(x0 + .2, c - .8, ['Details', 'Preview'], active=0)
    W_.label(x0 + .2, c - 1.2, 'PROMPT'); W_.text(x0 + .2, c - 1.45, r'The chart shows \wfdel{the number} \underline{the percentage} of …')
    W_.label(x0 + .2, c - 1.85, 'TAGS'); W_.text(x0 + .2, c - 2.1, r'\wfchip{line graph} \wfchip{\underline{population}}')
    W_.label(x0 + .2, c - 2.5, 'DIAGRAM CODE'); W_.text(x0 + .2, c - 2.75, 'Unchanged', dim=True)
    W_.text(x0, c - 3.75, 'Accept and Decline ask Accept this request? / Decline this request?\nEmpty tab: No pending requests.', dim=True)
    x1 = 7.9
    W_.text(x1, y - .85, 'Version History tab', dim=True)
    W_.tabs(x1, y - 1.15, ['Pending Requests', 'Version History'], active=1)
    W_.put(rf'\draw[wf] ({x1},{y - 1.45}) -- ({x1 + cw},{y - 1.45});')
    for i, (v, sub, cur) in enumerate([('Version 4', 'Jun 3 10:24 · from contribution', True), ('Version 3', 'May 28 16:02', False), ('Version 2', 'May 20 09:41', False)]):
        yy = c - .78 * i
        W_.box(x1, yy, cw, .66, rc=3)
        W_.text(x1 + .15, yy - .1, rf'\textbf{{{v}}}' + (r' \wfchip{Current}' if cur else ''))
        W_.text(x1 + .15, yy - .38, sub, dim=True)
        if not cur:
            W_.btn(x1 + 5.55, yy - .13, 'Revert')
        W_.text(x1 + 6.65, yy - .22, r'$\vee$')
    W_.text(x1, c - 2.45, 'Empty tab: No version history yet.', dim=True)
    W_.text(x1, c - 2.95, 'Any other signed-in user who sent requests', dim=True)
    W_.label(x1, c - 3.3, 'MY UPDATE REQUESTS')
    for i, st in enumerate(['Pending', 'Accepted']):
        yy = c - 3.6 - .58 * i
        W_.box(x1, yy, cw, .48, rc=3); W_.text(x1 + .15, yy - .15, 'May 28', dim=True)
        W_.text(x1 + 5.3, yy - .15, rf'\wfchip{{{st}}}'); W_.text(x1 + 6.65, yy - .15, r'$\vee$')
    return W_


@screen
def ui_plan_timer():
    """PlanBox.tsx, WorkspaceTimer.tsx and WorkspaceHeader.tsx (Plan tab)."""
    W_ = W('ui-plan-timer', 15.4, 7.6, '/write/{workspace}')
    y = W_.nav()
    W_.put(rf'\draw[wfthin] (0,{y - .45}) -- (15.4,{y - .45});')
    W_.text(.25, y - .15, r'\textbf{YOUR WORK}'); W_.avatar(1.85, y - .22); W_.btn(2.1, y - .03, 'Manage')
    W_.text(4.6, y - .15, '3,213 credits', dim=True)
    W_.tabs(6.0, y - .15, ['Write', 'Plan'], active=1)
    W_.put(rf'\draw[wfthin] (7.7,{y}) -- (7.7,{-7.2});')
    W_.tabs(7.95, y - .15, ['Task', 'Vocab', 'Comment Tray', 'Chat'], active=0)
    W_.input(13.1, y - .04, .8, 'min', h=.36); W_.btn(14.05, y - .02, 'Start', prim=True)
    W_.label(.3, y - .75, r'$\bullet$ PLANNING')
    W_.text(.3, y - 1.05, 'Map out your approach before you write. You can create up to 10 plan boxes.', dim=True)
    for i, n in enumerate([5, 2]):
        yy = y - 1.45 - 2.25 * i
        W_.box(.3, yy, 7.1, 1.7, thick=True, rc=3)
        W_.text(.45, yy - .12, rf'\textbf{{0{i + 1}}}')
        W_.text(5.9, yy - .12, r'\textbf{B} \quad \textit{i} \quad $\times$', dim=True)
        W_.lines(.5, yy - .5, 6.6, n)
        W_.text(.35, yy - 1.8, r'+ New box \quad\quad Collapse', dim=True)
    W_.text(.3, y - 5.95, r'Empty box: Click to start planning…\\while editing: Draft the plan… · collapsed: Empty plan\\$\times$ = Clear plan (only box) or Delete plan; both ask to confirm.', dim=True)
    # timer states
    tx, ty = 8.0, y - .75
    W_.label(tx, ty, 'Timer states (top right)')
    W_.input(tx, ty - .3, .8, 'min', h=.36); W_.btn(tx + .95, ty - .28, 'Start', prim=True); W_.text(tx + 2.0, ty - .38, 'idle', dim=True)
    W_.text(tx, ty - .95, r'\textbf{24:13}'); W_.btn(tx + .85, ty - .85, 'Pause'); W_.btn(tx + 1.85, ty - .85, r'$\times$'); W_.text(tx + 2.5, ty - .95, 'running (Stop)', dim=True)
    W_.text(tx, ty - 1.5, r'\textbf{24:13}'); W_.btn(tx + .85, ty - 1.4, 'Resume'); W_.text(tx + 2.0, ty - 1.5, 'paused', dim=True)
    W_.box(tx, ty - 2.05, 4.2, 1.4, fill='black!10', thick=True, rc=3)
    W_.text(tx + .2, ty - 2.2, r'\textbf{Time\textquotesingle s up!}\\Your writing time has ended.')
    W_.btn(tx + 3.3, ty - 2.95, 'OK', prim=True)
    W_.text(tx + 4.4, ty - 2.2, 'alert when the\ncountdown ends', dim=True)
    return W_


@screen
def ui_feedback():
    """EditorBox.tsx toolbar, AiFeedbackDialog.tsx, AiProgressStrip.tsx, AiNotice.tsx, CreditsToast.tsx."""
    W_ = W('ui-feedback', 15.4, 8.6, '/write/{workspace}')
    y = W_.nav()
    W_.box(.3, y - .3, 7.2, 3.0, thick=True, rc=3)
    W_.text(.5, y - .45, r'\textbf{Writing box title}')
    W_.text(3.3, y - .45, r'View options \quad $\uparrow$ \quad $\downarrow$ \quad Copy \quad \textbf{AI} \quad Delete', dim=True)
    W_.lines(.5, y - .85, 6.8, 7)
    W_.text(.5, y - 2.8, 'AI button: Get AI feedback; during a review: Stop AI feedback.', dim=True)
    W_.box(.3, y - 3.6, 7.2, .55, fill='black!8', rc=3)
    W_.text(.5, y - 3.78, r'\wfchip{Editing}\wfchip{Suggesting} \quad \textit{Reading more closely now . . .}')
    W_.text(.3, y - 4.3, 'Progress strip beside the mode switch while a review runs; it types\nout messages for the current phase (e.g. Looking at your writing,\nTaking another careful look, Wrapping up).', dim=True)
    W_.box(.3, y - 5.15, 3.4, .7, fill='black!10', rc=3)
    W_.text(.45, y - 5.27, r'\textbf{AI review complete}\\12 credits used · 3,201 remaining')
    W_.text(3.9, y - 5.2, 'Toast after a charged review', dim=True)
    W_.box(.3, y - 6.05, 7.2, 1.35, rc=3)
    W_.text(.45, y - 6.17, r'\textbf{Not enough credits for AI feedback} \quad \underline{AI usage}')
    W_.text(.45, y - 6.5, 'Other notices: Nothing to review yet · Word limit exceeded ·\nToo many requests · AI service is busy · AI feedback timed out ·\nThis doesn’t look like a Task 1 report · AI feedback couldn’t run', dim=True)
    W_.btn(6.3, y - 6.17, 'Got it')
    # dialog
    W_.box(8.1, y - .3, 6.9, 4.3, thick=True, rc=4)
    W_.head(8.35, y - .5, 'Run AI feedback?')
    W_.check(8.35, y - 1.0, r'\textbf{Include Task Prompt}', True); W_.text(8.65, y - 1.3, 'Send the question as context', dim=True)
    W_.label(8.35, y - 1.8, 'AI Provider'); W_.text(8.35, y - 2.1, 'Choose the upstream service for this run', dim=True)
    W_.btn(8.35, y - 2.4, 'Venice', prim=True); W_.btn(9.4, y - 2.4, 'OpenRouter')
    W_.text(11.0, y - 2.45, '(administrators only)', dim=True)
    W_.btn(11.9, y - 3.4, 'Cancel'); W_.btn(13.0, y - 3.4, 'Submit', prim=True)
    W_.text(8.1, y - 4.8, 'Submit always requests a high-thinking review;\nonly administrators can change the provider.', dim=True)
    return W_


@screen
def ui_comment_tray():
    """EditorBox.tsx (Editing / Suggesting modes), selection popup, comment and suggestion cards in
    app/write/[projectId]/page.tsx, and CommentTrayPanel.tsx (Comment Tray tab)."""
    W_ = W('ui-comment-tray', 15.4, 8.4, '/write/{workspace}')
    y = W_.nav()
    # floating comment cards column
    W_.box(.2, y - .3, 2.6, 1.45, rc=3)
    W_.text(.3, y - .4, r'\textbf{Name} added • 2 min')
    W_.text(.3, y - .7, r'“increased”')
    W_.btn(.3, y - .95, 'Accept'); W_.btn(1.4, y - .95, 'Reject')
    W_.box(.2, y - 1.95, 2.6, 1.55, rc=3)
    W_.text(.3, y - 2.05, r'“\$2.50 per kg”')
    W_.area(.3, y - 2.35, 2.4, .5, 'Write a comment…')
    W_.btn(.3, y - 2.95, 'Cancel'); W_.btn(1.4, y - 2.95, r'$\hookleftarrow$ Save', prim=True)
    W_.text(.2, y - 3.65, 'Cards beside the box:\nsuggestion (Accept,\nReject); new comment;\nsaved comment (Edit,\nDelete, Add to chat).', dim=True)
    # writing box
    bx = 3.0
    W_.box(bx, y - .3, 4.7, 5.2, thick=True, rc=3)
    W_.box(bx + .15, y - .42, 2.2, .3, rc=4); W_.text(bx + .25, y - .48, r'\textbf{Editing} \,|\, Suggesting')
    W_.text(bx + .2, y - .9, r'In 2004 the price \wfdel{rose}\,\underline{increased}')
    W_.text(bx + .2, y - 1.15, r'to \colorbox{black!12}{\$2.50 per kg}, while …')
    W_.lines(bx + .2, y - 1.5, 4.3, 3)
    W_.box(bx + 1.0, y - 2.15, 2.15, .36, fill='black!8', rc=2)
    W_.text(bx + 1.1, y - 2.22, r'Comment \,|\, Add to Vocab')
    W_.text(bx + 1.0, y - 2.6, 'selection popup', dim=True)
    W_.lines(bx + .2, y - 3.0, 4.3, 5)
    W_.text(bx + .2, y - 4.0, 'Suggesting records additions\nand deletions. View options:\nView All Changes Accepted / Rejected.', dim=True)
    # tray
    tx = 8.0
    W_.put(rf'\draw[wfthin] ({tx - .2},{y}) -- ({tx - .2},-8.4);')
    W_.tabs(tx, y - .15, ['Task', 'Vocab', r'Comment Tray \wfchip{3}', 'Chat'], active=2)
    W_.label(tx, y - .7, 'COMMENT TRAY'); W_.text(tx, y - 1.0, '3 items in reading order', dim=True)
    W_.text(tx, y - 1.35, 'Writing box'); W_.input(tx, y - 1.6, 4.0, text='Box 1')
    for i, (verb, q, extra) in enumerate([('deleted', r'“\wfdel{rose}”', ''), ('added', r'“\underline{increased}”', ''), ('commented', r'“\$2.50 per kg”', 'Check the unit in the chart.')]):
        yy = y - 2.2 - .95 * i
        W_.box(tx, yy, 7.0, .82, rc=3)
        W_.text(tx + .15, yy - .12, rf'\wfchip{{{i + 1}}} \textbf{{Name}} {verb} • 2 min')
        W_.text(tx + .15, yy - .42, q + (r' \quad ' + extra if extra else ''))
    W_.text(tx, y - 5.15, 'Clicking a card opens it beside the box. Empty tray: No comments,\nadditions or deletions yet — Edits and comments appear here in the\norder they show up in the text. Confirmations: Accept this addition? ·\nReject suggestion? · Delete comment?', dim=True)
    return W_


@screen
def ui_chat():
    """ChatPanel.tsx, chat/ChatBoxSelect.tsx, chat/ChatComposer.tsx, chat/ChatMessage.tsx (Chat tab: list and thread views)."""
    W_ = W('ui-chat', 15.4, 8.7, '/write/{workspace}')
    y = W_.nav()
    # list view
    x0, cw = .3, 7.1
    W_.text(x0, y - .3, 'Conversation list', dim=True)
    W_.box(x0, y - .6, cw, 6.6, thick=True)
    W_.tabs(x0 + .2, y - .75, ['Task', 'Vocab', 'Comment Tray', 'Chat'], active=3)
    W_.put(rf'\draw[wfthin] ({x0},{y - 1.05}) -- ({x0 + cw},{y - 1.05});')
    W_.label(x0 + .2, y - 1.25, 'CHAT WITH AIEO AI')
    W_.text(x0 + .2, y - 1.55, 'Ask Aieo to clarify edits, comments and remarks — or how to\nimprove this writing box.', dim=True)
    W_.text(x0 + .2, y - 2.15, 'Writing box'); W_.input(x0 + .2, y - 2.4, cw - 1.1, text='Box 1'); W_.btn(x0 + cw - .75, y - 2.4, '+')
    for i, t in enumerate(['Why is this a deletion?', 'Paragraph 2 structure']):
        yy = y - 3.0 - .6 * i
        W_.box(x0 + .2, yy, cw - .4, .5, rc=3); W_.text(x0 + .35, yy - .16, t); W_.text(x0 + cw - 1.45, yy - .16, r'Jun 3 \quad $\times$', dim=True)
    W_.text(x0 + .2, y - 4.4, 'Empty: No conversations on this box yet. Start one above.\nNot subscribed: Chat with Aieo AI is a subscriber feature.', dim=True)
    # thread view
    x1 = 7.9
    W_.text(x1, y - .3, 'Conversation thread', dim=True)
    W_.box(x1, y - .6, cw, 6.6, thick=True)
    W_.tabs(x1 + .2, y - .75, ['Task', 'Vocab', 'Comment Tray', 'Chat'], active=3)
    W_.put(rf'\draw[wfthin] ({x1},{y - 1.05}) -- ({x1 + cw},{y - 1.05});')
    W_.text(x1 + .2, y - 1.25, r'$\leftarrow$ \quad \textbf{Why is this a deletion?}'); W_.text(x1 + cw - .75, y - 1.25, r'\wfchip{2/30}')
    W_.text(x1 + .2, y - 1.65, 'Aieo can’t see the chart, graph, table, or diagram for this Task 1 — …', dim=True)
    W_.box(x1 + 2.6, y - 2.0, cw - 2.8, .45, fill='black!8', rc=4); W_.text(x1 + 2.75, y - 2.12, 'Why was “rose” removed here?')
    W_.box(x1 + .2, y - 2.6, cw - 1.6, 1.3, rc=4); W_.lines(x1 + .35, y - 2.8, cw - 2.0, 5)
    W_.box(x1 + .2, y - 4.3, cw - .4, 1.0, rc=4)
    W_.box(x1 + .3, y - 4.4, 2.2, .28, fill='black!8', rc=2); W_.text(x1 + .38, y - 4.45, r'deleted “rose” \quad $\times$')
    W_.text(x1 + .35, y - 4.85, 'Ask Aieo about your writing…', dim=True); W_.btn(x1 + cw - .8, y - 4.8, r'$\uparrow$', prim=True)
    W_.text(x1 + .2, y - 5.45, 'Composer states: This conversation has reached 30 messages. ·\nYou need at least 150 credits to send a message. ·\nAieo could not respond.', dim=True)
    W_.text(.3, -8.4, 'Add to chat on a comment or suggestion card attaches it to the composer as a removable chip.', dim=True)
    return W_


@screen
def ui_vocab_modal():
    """VocabModal.tsx and VocabTagInput.tsx (Add to Vocabulary; Edit Vocabulary Entry in edit mode)."""
    W_ = W('ui-vocab-modal', 15.4, 9.2, '/write/{workspace}')
    y = W_.nav()
    W_.lines(.4, y - .4, 14.4, 9)
    x, w = 3.7, 8.0
    W_.modal(x, y - .25, w, 7.0)
    x0, cw = x + .3, w - .6
    W_.head(x0, y - .4, 'Add to Vocabulary'); W_.btn(x + w - .65, y - .4, r'$\times$')
    W_.text(x0, y - .78, 'Save phrase with context from your text', dim=True)
    W_.put(rf'\draw[wf] ({x},{y - 1.1}) -- ({x + w},{y - 1.1});')
    y0 = y - 1.3
    W_.label(x0, y0, 'PHRASE'); W_.box(x0, y0 - .25, cw, .42, fill='black!10'); W_.text(x0 + .15, y0 - .37, r'\textbf{relatively stable}')
    W_.label(x0, y0 - .9, 'EXAMPLE CONTEXT')
    cx = x0
    for i, t in enumerate(['Minimal', r'$\uparrow$ + Previous', r'$\downarrow$ + Next', r'$\updownarrow$ Both', 'Custom']):
        W_.btn(cx, y0 - 1.15, t if i else r'\textbf{Minimal}')
        cx += .3 + .12 * len(t.replace('$\\uparrow$', 'x').replace('$\\downarrow$', 'x').replace('$\\updownarrow$', 'x')) + .25
    W_.box(x0, y0 - 1.7, cw, .7, fill='black!4')
    W_.text(x0 + .12, y0 - 1.8, r'\textbf{E.G.,}\\… prices remained \textbf{relatively stable} until 2010 …')
    W_.label(x0, y0 - 2.6, r'DEFINITION / NOTE \textmd{(optional)}'); W_.area(x0, y0 - 2.85, cw, .55, 'Add a definition, translation, or note…')
    W_.label(x0, y0 - 3.6, 'TAGS'); W_.input(x0, y0 - 3.85, cw, 'Add a tag…')
    W_.text(x0, y0 - 4.45, r'\textbf{Active}\\Inactive phrases are greyed out and excluded from shuffle')
    W_.put(rf'\draw[wf,fill=black!55,rounded corners=4pt] ({x0 + cw - .75},{y0 - 4.5}) rectangle ({x0 + cw},{y0 - 4.85});')
    W_.put(rf'\fill[white] ({x0 + cw - .2},{y0 - 4.675}) circle (.12);')
    W_.put(rf'\draw[wf] ({x},{y0 - 5.1}) -- ({x + w},{y0 - 5.1});')
    W_.btn(x + w - 1.3, y0 - 5.3, 'Save', prim=True)
    W_.text(.3, -8.35, 'Custom shows a textbox (Paste or type your own example sentence…, max 100 words).\nEdit mode is titled Edit Vocabulary Entry (Update the example or note) and adds an Example field.', dim=True)
    return W_


@screen
def ui_dashboard():
    """app/dashboard/page.tsx, WritingTab.tsx, QuestionsTab.tsx and ItemRow.tsx (Dashboard: My Writing and My Questions)."""
    W_ = W('ui-dashboard', 15.4, 7.4, '/dashboard')
    y = W_.nav()
    W_.box(0, y, 2.6, 7.4 + y, fill='black!3')
    W_.text(.2, y - .2, r'\textbf{Dashboard}'); W_.text(.2, y - .55, 'AI usage')
    x0, cw = 2.9, 12.2
    W_.head(x0, y - .3, 'Dashboard')
    W_.tabs(x0, y - .8, ['My Writing', 'My Questions', 'Vocabulary'], active=0)
    W_.text(x0, y - 1.25, r'\wfchip{\textbf{Owner (3)}}\wfchip{Contributor (1)}')
    for i, (title, prompt) in enumerate([('Practice 1', 'The climograph below shows average monthly temperatures …'),
                                         ('', 'Some people believe that university education should be free …'),
                                         ('Kolkata draft', 'The graph below shows the internet users as …')]):
        yy = y - 1.7 - .75 * i
        W_.box(x0, yy, cw, .65, rc=3)
        W_.text(x0 + .15, yy - .1, (rf'\textbf{{{title}}} \quad ' if title else '') + (r'\wfchip{Task 1}' if i != 1 else r'\wfchip{Task 2}'))
        W_.text(x0 + .15, yy - .38, prompt, dim=True)
        W_.text(x0 + cw - 1.5, yy - .22, r'\wfchip{Manage} \quad $\times$')
    W_.text(x0, y - 4.1, 'Each row opens its workspace; Manage opens the contributor dialog; the bin asks Delete this writing?', dim=True)
    W_.text(x0, y - 4.55, r'\textbf{My Questions} lists the tasks the learner created (Owner) and the update requests they sent (Contributor,', dim=False)
    W_.text(x0, y - 4.85, 'with a status chip); a task row is marked when it has pending update requests.', dim=False)
    W_.text(x0, y - 5.35, 'Empty states: You haven’t started any writing tasks yet. [Browse Tasks] · You haven’t created any tasks yet. ·\nYou haven’t submitted any update requests yet. Load error: We couldn’t load this list. Please try again. [Try again]', dim=True)
    return W_


@screen
def ui_vocab_study():
    """VocabTab.tsx (Dashboard, Vocabulary tab) and VocabFlashcards.tsx; VocabShuffle.tsx is the shuffle view."""
    W_ = W('ui-vocab-study', 15.4, 8.0, '/dashboard')
    y = W_.nav()
    W_.head(.4, y - .3, 'Dashboard')
    W_.tabs(.4, y - .8, ['My Writing', 'My Questions', 'Vocabulary'], active=2)
    W_.text(.4, y - 1.2, '12 entries across all workspaces', dim=True)
    W_.btn(3.6, y - 1.55, 'Learning'); W_.btn(4.85, y - 1.55, 'Shuffle'); W_.btn(6.0, y - 1.55, 'Flashcards')
    W_.input(.4, y - 1.55, 3.0, 'Filter by tag…')
    for i, (p, off) in enumerate([('relatively stable', False), ('fluctuated', False), ('in stark contrast', True)]):
        yy = y - 2.2 - 1.05 * i
        W_.box(.4, yy, 7.0, .92, rc=3, fill='black!4' if off else 'white')
        W_.text(.55, yy - .12, rf'\textbf{{{p}}} \quad \wfchip{{trend}}' + (r' \quad INACTIVE' if off else ''))
        W_.text(4.6, yy - .12, r'Workspace $\nearrow$ \quad', dim=True)
        W_.put(rf'\draw[wf,fill={"black!20" if off else "black!55"},rounded corners=3pt] (6.35,{yy - .1}) rectangle (6.8,{yy - .33});')
        W_.text(6.95, yy - .12, r'$\times$')
        W_.text(.55, yy - .48, r'\textit{… prices remained relatively stable until 2010 …}', dim=True)
    W_.text(.4, y - 5.45, 'Toggle: Enable phrase / Disable phrase; $\\times$: Remove.\nEmpty: No vocabulary saved yet. Select text in any\nworkspace and click Add to Vocab.', dim=True)
    # flashcards overlay
    fx = 8.0
    W_.text(fx, y - .3, 'Flashcards (full-screen)', dim=True)
    W_.box(fx, y - .6, 7.0, 5.0, fill='black!6', thick=True, rc=4)
    W_.btn(fx + 6.25, y - .75, r'$\times$')
    W_.box(fx + .7, y - 1.3, 2.6, 2.6, fill='white', thick=True, rc=4)
    W_.text(fx + .95, y - 2.45, r'\textbf{relatively stable}')
    W_.text(fx + .9, y - 3.95, 'front', dim=True)
    W_.box(fx + 3.7, y - 1.3, 2.6, 2.6, fill='white', thick=True, rc=4)
    W_.text(fx + 3.85, y - 1.45, r'EXAMPLE\\\textit{… remained relatively}\\\textit{stable until 2010 …}\\[3pt]DEFINITION\\not changing much')
    W_.text(fx + 3.7, y - 3.95, 'back (after turning)', dim=True)
    W_.text(fx + 2.9, y - 4.35, r'$\bullet\,\bullet\,\circ\,\circ\,\circ$')
    W_.text(fx, y - 5.75, 'Keys: arrows move between cards, Space or Enter turns\nthe card, Escape exits. Shuffle and Flashcards use\nactive phrases only.', dim=True)
    return W_


@screen
def ui_contributors():
    """ContributorModal.tsx and UserSearchInput.tsx (Manage Contributors; Workspace Members for non-owners)."""
    W_ = W('ui-contributors', 15.4, 7.4, '/write/{workspace}')
    y = W_.nav()
    W_.lines(.4, y - .4, 14.4, 8)
    x, w = 4.2, 7.0
    W_.modal(x, y - .25, w, 5.0)
    x0, cw = x + .3, w - .6
    W_.head(x0, y - .45, 'Manage Contributors'); W_.text(x + w - .45, y - .45, r'$\times$')
    for i, (n, mail, role, pend) in enumerate([('Owner name', 'owner@…', 'owner', False), ('Member name', 'member@…', 'contributor', False), ('New member', 'new.member@…', 'contributor', True)]):
        yy = y - 1.0 - .62 * i
        W_.avatar(x0 + .2, yy - .25)
        W_.text(x0 + .45, yy - .08, rf'\textbf{{{n}}}\\{mail}')
        W_.text(x0 + 3.6, yy - .17, rf'\wfchip{{{role}}}' + (r' \wfchip{pending}' if pend else ''))
        if i:
            W_.text(x0 + cw - .2, yy - .17, r'$\times$')
        W_.put(rf'\draw[black!15] ({x0},{yy - .55}) -- ({x0 + cw},{yy - .55});')
    W_.label(x0, y - 3.0, 'ADD CONTRIBUTOR')
    W_.input(x0, y - 3.25, cw, 'Their full email address…')
    W_.text(x0, y - 3.8, 'Typing shows matching users; picking one adds a pending row.', dim=True)
    W_.btn(x + w - 2.55, y - 4.6, 'Discard'); W_.btn(x + w - 1.2, y - 4.6, 'OK', prim=True)
    W_.text(.3, -6.5, 'At the member limit the input is replaced by: Maximum reached — workspaces support up to 3 collaborators.\nNon-owners see the read-only Workspace Members list with a Close button. Save errors such as Failed to save changes appear above the buttons.', dim=True)
    return W_


@screen
def ui_occupied():
    """Editing-lease states in app/write/[projectId]/page.tsx: Workspace occupied (blocked), Owner has taken over (kicked),
    the administrator observer bar, and the save-failure banner."""
    W_ = W('ui-occupied', 15.4, 9.0, '/write/{workspace}')
    y = W_.nav()
    # (a) blocked: left pane replaced, right pane still visible
    W_.text(.3, y - .3, '(a) Writing pane while another member holds the workspace', dim=True)
    W_.box(.3, y - .6, 7.2, 5.0, thick=True)
    W_.box(3.55, y - .9, .7, .7, fill='black!10', rc=4); W_.text(3.68, y - 1.12, r'\textbf{lock}')
    W_.text(2.75, y - 1.8, r'\textbf{Workspace occupied}')
    W_.text(.8, y - 2.15, r'\textbf{Member name} is currently working in this workspace.\\You can edit once they leave.', dim=False)
    W_.box(1.6, y - 2.75, 4.4, .65, rc=4); W_.avatar(1.95, y - 3.07, r=.16)
    W_.text(2.25, y - 2.88, r'\textbf{Member name}\\member@…'); W_.put(rf'\fill[black!60] (5.7,{y - 3.07}) circle (.06);')
    W_.btn(3.2, y - 3.6, 'Take Over', prim=True)
    W_.text(.8, y - 4.2, 'The workspace will unlock automatically when the current user leaves.', dim=True)
    W_.text(.3, y - 5.75, 'Take Over is shown to the owner only and asks Take over workspace?\n(This will remove … from the workspace. Their unsaved changes in\nthe current session may be lost.)  [Cancel] [Take Over]', dim=True)
    # (b) kicked
    x1 = 7.9
    W_.text(x1, y - .3, '(b) Writing pane after the owner took over', dim=True)
    W_.box(x1, y - .6, 7.2, 2.1, thick=True)
    W_.text(x1 + 2.4, y - .85, r'\textbf{Owner has taken over}')
    W_.text(x1 + .35, y - 1.2, 'The workspace owner has reclaimed this workspace. Your recent\nchanges have been saved. You can work here again once the\nworkspace is vacant.', dim=True)
    # (c) observer
    W_.text(x1, y - 3.0, '(c) Administrator observing a workspace', dim=True)
    W_.box(x1, y - 3.3, 7.2, .7, fill='black!12')
    W_.text(x1 + .15, y - 3.4, r'Observing as admin · read-only · invisible to members\\\hspace*{3.2cm}Currently locked by \textbf{Name}')
    W_.text(x1 + .15, y - 4.1, 'or, with no holder: Workspace vacant', dim=True)
    # (d) save failure
    W_.text(x1, y - 4.6, '(d) Banner when queued edits could not be saved', dim=True)
    W_.box(x1, y - 4.9, 7.2, .45, fill='black!12')
    W_.text(x1 + .4, y - 5.03, r'Some edits have not saved. Keep this workspace open. \underline{\textbf{Retry saves}}')
    return W_


@screen
def ui_notifications():
    """NotificationBell.tsx (drop-down), NotificationItem.tsx and app/notifications/page.tsx."""
    W_ = W('ui-notifications', 15.4, 7.4, '/notifications')
    y = W_.nav()
    # bell drop-down
    bx = 10.5
    W_.box(bx, y - .05, 4.75, 3.75, thick=True, rc=3)
    W_.text(bx + .15, y - .2, r'\textbf{Notifications} 2 unread'); W_.text(bx + 2.95, y - .2, r'\underline{Mark all as read}')
    for i, t in enumerate(['Name added you to a workspace', 'Name proposed an update to your task', 'Name accepted your update request']):
        yy = y - .55 - .78 * i
        W_.box(bx + .1, yy, 4.55, .68, rc=2, fill='black!4' if i < 2 else 'white')
        W_.avatar(bx + .35, yy - .25); W_.text(bx + .55, yy - .1, rf'\textbf{{{t}}}'); W_.text(bx + .55, yy - .4, r'Task 1 · a1b2 — excerpt …', dim=True)
    W_.text(bx + 1.2, y - 3.0, r'\underline{View all notifications}')
    W_.text(bx, y - 4.0, 'Bell drop-down; the badge shows\nthe unread count.\nEmpty: You’re all caught up.', dim=True)
    # page
    W_.head(.4, y - .3, 'Notifications'); W_.text(.4, y - .75, '2 unread', dim=True)
    W_.text(.4, y - 1.15, r'\wfchip{\textbf{All}}\wfchip{Unread · 2}'); W_.text(3.0, y - 1.15, r'Sort \wfchip{Newest first $\vee$}'); W_.btn(8.2, y - 1.05, 'Mark all as read')
    for i, t in enumerate(['Announcement title', 'Name added you to a workspace', 'Name proposed an update to your task', 'Name declined your update request']):
        yy = y - 1.6 - .72 * i
        W_.box(.4, yy, 9.8, .62, rc=2, fill='black!4' if i < 2 else 'white')
        W_.avatar(.65, yy - .31); W_.text(.9, yy - .1, rf'\textbf{{{t}}}'); W_.text(.9, yy - .38, 'excerpt …', dim=True)
        W_.text(9.3, yy - .1, '2 h ago', dim=True)
    W_.text(4.2, y - 4.6, r'$\langle$ \quad 1 \quad 2 \quad 3 \quad $\rangle$')
    W_.text(.4, y - 5.1, 'States: No notifications yet · No unread notifications (You’re all caught up.) · Couldn’t load your notifications [Try again].\nSelecting a row marks it read and opens the workspace, the task request, or the announcement.', dim=True)
    return W_


@screen
def ui_usage():
    """app/usage/page.tsx (AI Usage: balance, chat usage per workspace, feedback charges, billing)."""
    W_ = W('ui-usage', 15.4, 10.0, '/usage')
    y = W_.nav()
    W_.box(0, y, 2.6, 10.0 + y, fill='black!3')
    W_.text(.2, y - .2, 'Dashboard'); W_.text(.2, y - .55, r'\textbf{AI usage}')
    x0, cw = 2.9, 12.2
    W_.head(x0, y - .3, 'AI Usage')
    W_.box(x0, y - .75, 4.2, 1.0, thick=True, rc=3)
    W_.text(x0 + .2, y - .87, 'BALANCE', dim=True); W_.text(x0 + .2, y - 1.2, r'\textbf{\large 3,213} credits')
    W_.label(x0, y - 2.0, 'CHAT'); W_.text(x0 + 8.6, y - 2.0, r'\wfchip{\textbf{Last used}}\wfchip{Most credits}')
    for i in range(2):
        yy = y - 2.35 - .55 * i
        W_.box(x0, yy, cw, .46, rc=2)
        W_.text(x0 + .15, yy - .14, r'\textbf{Workspace title} \wfchip{Task 1} \quad 3 conversations')
        W_.text(x0 + 7.0, yy - .14, r'Jun 3 \quad $-$38 \quad Open workspace $\rightarrow$', dim=True)
    W_.label(x0, y - 3.6, 'FEEDBACK')
    W_.text(x0, y - 3.9, 'Credits spent on AI feedback: spending for the same job may vary due to the probabilistic nature of\ngenerative models and potential rate updates.', dim=True)
    for i in range(3):
        yy = y - 4.45 - .55 * i
        W_.box(x0, yy, cw, .46, rc=2)
        W_.text(x0 + .15, yy - .14, r'\textbf{AI feedback} \wfchip{Task 2} \quad Jun 3, 10:24')
        W_.text(x0 + 8.4, yy - .14, r'$-$12 \quad Open workspace $\rightarrow$', dim=True)
    W_.text(x0 + 8.9, y - 6.15, r'$\leftarrow$ Previous \quad Next $\rightarrow$', dim=True)
    W_.label(x0, y - 6.6, 'BILLING'); W_.text(x0, y - 6.9, 'Top-ups, bonuses, and any other change to your balance.', dim=True)
    for i, t in enumerate(['Top-up', 'Bonus']):
        yy = y - 7.25 - .55 * i
        W_.box(x0, yy, cw, .46, rc=2); W_.text(x0 + .15, yy - .14, rf'\textbf{{{t}}} \quad May 28, 16:02'); W_.text(x0 + 10.9, yy - .14, '+1,000', dim=True)
    W_.text(2.9, -9.65, 'Empty states: No chat usage yet. · No AI feedback usage yet. · No billing activity yet.', dim=True)
    return W_


@screen
def ui_admin_stats():
    """app/admin/page.tsx (Admin · Usage Stats: Summary tab), TimeseriesChart.tsx and AllRequestsTab.tsx (All requests tab)."""
    W_ = W('ui-admin-stats', 15.4, 11.2, '/admin')
    y = W_.nav()
    x0, cw = .4, 14.6
    W_.head(x0, y - .3, r'Admin · Usage Stats'); W_.text(x0, y - .75, r'Per-call telemetry from ai\_feedback\_calls.', dim=True)
    W_.text(x0 + 8.0, y - .35, r'\wfchip{\textbf{Last 7 days}}\wfchip{Last 14 days}\wfchip{Last 30 days}\wfchip{Lifetime}\wfchip{Custom}')
    W_.btn(x0, y - 1.1, r'\textbf{Summary}'); W_.btn(x0 + 1.55, y - 1.1, 'All requests')
    W_.box(x0, y - 1.7, cw, 2.6, rc=3)
    W_.text(x0 + .15, y - 1.82, r'\textbf{All activity} \quad (toggle a series) \quad Requests · Input tokens · Output tokens', dim=False)
    W_.put(rf'\draw[black!60,line width=.7pt] ({x0 + .4},{y - 3.95}) -- ({x0 + 2.5},{y - 3.3}) -- ({x0 + 4.8},{y - 3.6}) -- ({x0 + 7.2},{y - 2.7}) -- ({x0 + 9.6},{y - 3.2}) -- ({x0 + 12.0},{y - 2.5}) -- ({x0 + 14.2},{y - 2.9});')
    W_.put(rf'\draw[black!30,line width=.7pt,dashed] ({x0 + .4},{y - 4.1}) -- ({x0 + 2.5},{y - 3.8}) -- ({x0 + 4.8},{y - 3.95}) -- ({x0 + 7.2},{y - 3.4}) -- ({x0 + 9.6},{y - 3.7}) -- ({x0 + 12.0},{y - 3.3}) -- ({x0 + 14.2},{y - 3.5});')
    W_.box(x0, y - 4.5, cw, 1.15, rc=3)
    W_.text(x0 + .15, y - 4.62, r'\textbf{ERRORS BY CATEGORY} \quad 41 total')
    W_.text(x0 + .15, y - 4.95, r'\wfchip{Attempt timeout 12}\,\wfchip{Stuck thinking 9}\,\wfchip{Upstream busy (429/503) 8}\,\wfchip{Empty response 5}\,\wfchip{Safety block 4}\,\wfchip{Aborted by user 3}')
    for k, (title, ent) in enumerate([('AI PROVIDERS', 'Provider'), ('SUBSCRIBED USERS', 'User')]):
        yy = y - 5.85 - 1.85 * k
        W_.text(x0, yy, rf'\textbf{{{title}}} \quad 2', dim=False)
        W_.box(x0, yy - .3, cw, 1.4)
        W_.text(x0 + .15, yy - .4, rf'\textbf{{{ent}}}\hspace{{2.2cm}}\textbf{{Requests}} \quad \textbf{{Peak/min}} \quad \textbf{{Peak/day}} \quad \textbf{{Peak in/min}} \quad \textbf{{Input tokens}} \quad \textbf{{Output tokens}} \quad \textbf{{Errors}} \quad \textbf{{Failure rate}}')
        W_.lines(x0 + .15, yy - .8, cw - .3, 2, gap=.28)
    W_.text(x0, -10.45, 'All requests tab: filters (Type email…, Provider, Status, Task, Round, High thinking, Duration min/max) and a table with\nTime, Email, Duration, Input tok, Output tok, Round 1–3, Status, Provider, Task, Workspace.', dim=True)
    return W_


@screen
def ui_announcements():
    """app/admin/announcements/page.tsx, AnnouncementEditor.tsx, RecipientPicker.tsx, SpecialMessages.tsx."""
    W_ = W('ui-announcements', 15.4, 10.6, '/admin/announcements')
    y = W_.nav()
    x0, cw = 1.6, 12.2
    W_.head(x0, y - .3, r'Admin · Announcements')
    W_.box(x0, y - .8, cw, 4.95, thick=True, rc=4)
    xi = x0 + .3; wi = cw - .6
    W_.label(xi, y - 1.0, 'TO')
    W_.text(xi, y - 1.3, r'\wfchip{Everyone · 214}\wfchip{\textbf{Specific people}}')
    W_.input(xi, y - 1.65, wi, text=r'\wfchip{name@… $\times$} \wfchip{other@… $\times$} \quad \textcolor{black!45}{Add more…}')
    W_.text(xi, y - 2.15, '2 people chosen', dim=True); W_.text(xi + wi - 1.0, y - 2.15, r'\underline{Clear all}', dim=True)
    W_.label(xi, y - 2.55, 'TITLE'); W_.text(xi + wi - .6, y - 2.55, '0/120', dim=True)
    W_.input(xi, y - 2.8, wi, 'e.g. New Task 1 charts are live')
    W_.text(xi, y - 3.4, r'\wfchip{\textbf{Message}}\wfchip{Preview}')
    W_.area(xi, y - 3.7, wi, 1.0, 'Write your announcement…')
    W_.text(xi, y - 4.8, 'Markdown works: **bold**, \\_italic\\_, [link](https://…), - lists, \\#\\# headings', dim=True)
    W_.put(rf'\draw[black!15] ({xi},{y - 5.15}) -- ({xi + wi},{y - 5.15});')
    W_.text(xi, y - 5.35, 'Goes to 2 people.', dim=True); W_.btn(xi + wi - 3.0, y - 5.25, 'Send announcement', prim=True)
    W_.label(x0, y - 6.0, 'Special messages'); W_.text(x0 + 2.4, y - 6.0, 'Sent automatically when something happens.', dim=True)
    W_.box(x0, y - 6.3, cw, .62, rc=3)
    W_.text(x0 + .15, y - 6.4, r'\textbf{Welcome message}\\Sent once to each new account at its first sign-in.'); W_.btn(x0 + cw - 2.2, y - 6.4, 'View'); W_.btn(x0 + cw - 1.2, y - 6.4, 'Edit')
    W_.label(x0, y - 7.2, 'Sent')
    for i in range(2):
        yy = y - 7.5 - .7 * i
        W_.box(x0, yy, cw, .6, rc=3)
        W_.text(x0 + .15, yy - .1, r'\textbf{Announcement title} \quad \wfchip{Everyone}')
        W_.text(x0 + .15, yy - .36, 'Jun 3 · Read by 120 of 214', dim=True)
        W_.put(rf'\draw[wfthin] ({x0 + 9.5},{yy - .38}) rectangle ({x0 + 11.9},{yy - .48}); \fill[black!50] ({x0 + 9.5},{yy - .38}) rectangle ({x0 + 10.85},{yy - .48});')
    W_.text(x0, y - 9.0, 'Show more · Nothing sent yet. Checks before sending appear in the status line; sending asks Send to everyone? or Send to 2 people?', dim=True)
    return W_


@screen
def ui_admin_user():
    """app/admin/users/[id]/page.tsx with JobRow from JobsTable.tsx: one user's feedback requests; Open opens the workspace in observer mode."""
    W_ = W('ui-admin-user', 15.4, 7.6, '/admin/users/{id}')
    y = W_.nav()
    x0, cw = .4, 14.6
    W_.text(x0, y - .3, r'\underline{\textbf{← Back to stats}}')
    W_.head(x0, y - .75, 'User name'); W_.text(x0, y - 1.2, 'user@example.com', dim=True)
    W_.text(x0 + 8.0, y - .8, r'\wfchip{\textbf{Last 7 days}}\wfchip{Last 14 days}\wfchip{Last 30 days}\wfchip{Lifetime}\wfchip{Custom}')
    W_.box(x0, y - 1.65, cw, .95, rc=3)
    for i, (lab, val) in enumerate([('TASK', 'All'), ('HIGH THINKING', 'All'), ('STATUS', 'All'), ('PROVIDER', 'All')]):
        W_.text(x0 + .2 + 2.3 * i, y - 1.75, lab, dim=True); W_.text(x0 + .2 + 2.3 * i, y - 2.1, rf'\wfchip{{{val} $\vee$}}')
    W_.text(x0 + 9.4, y - 1.75, 'DURATION (SECONDS)', dim=True); W_.text(x0 + 9.4, y - 2.1, r'\wfchip{min} → \wfchip{max}')
    W_.text(x0 + 12.9, y - 2.1, r'\underline{\textbf{Reset filters}}')
    W_.box(x0, y - 2.85, cw, 2.35, rc=3)
    W_.put(rf'\fill[black!80] ({x0},{y - 2.85}) rectangle ({x0 + cw},{y - 3.25});')
    W_.text(x0 + .15, y - 2.92, r'\color{white}\textbf{TIME}\hspace{.9mm}\textbf{DURATION}\hspace{.9mm}\textbf{INPUT TOK}\hspace{.9mm}\textbf{OUTPUT TOK}\hspace{.9mm}\textbf{HIGH THINKING}\hspace{.9mm}\textbf{ROUND 1}\hspace{.9mm}\textbf{ROUND 2}\hspace{.9mm}\textbf{ROUND 3}\hspace{.9mm}\textbf{STATUS}\hspace{.9mm}\textbf{PROVIDER}\hspace{.9mm}\textbf{TASK}\hspace{.9mm}\textbf{WORKSPACE}')
    for i in range(3):
        yy = y - 3.45 - .5 * i
        W_.lines(x0 + .15, yy - .1, 12.9, 1)
        W_.text(x0 + 13.45, yy, r'\underline{\textbf{Open →}}')
    W_.text(x0 + 11.6, y - 5.4, r'\textbf{42} requests total')
    W_.text(x0, y - 5.85, 'States: No requests in this range. · No requests match the current filters.  Open → opens /write/{workspace} in a new tab in\nadmin observer mode (read-only, invisible to members).', dim=True)
    return W_


@screen
def ui_announcement_view():
    """app/announcements/[id]/page.tsx: an announcement opened from a notification (sender shown as Admin)."""
    W_ = W('ui-announcement-view', 15.4, 6.6, '/announcements/{id}')
    y = W_.nav()
    x0 = 3.7
    W_.text(x0, y - .3, r'$\langle$ Notifications')
    W_.box(x0, y - .75, 8.0, 4.15, thick=True, rc=4)
    W_.text(x0 + .35, y - .95, 'ANNOUNCEMENT', dim=True)
    W_.head(x0 + .35, y - 1.3, 'New Task 1 charts are live')
    W_.avatar(x0 + .55, y - 2.05, r=.17); W_.text(x0 + .85, y - 1.88, r'\textbf{Admin}'); W_.text(x0 + .85, y - 2.18, 'December 14, 2026, 9:00 AM', dim=True)
    W_.put(rf'\draw[black!15] ({x0 + .35},{y - 2.6}) -- ({x0 + 7.65},{y - 2.6});')
    W_.lines(x0 + .35, y - 2.85, 7.2, 4)
    W_.text(x0, y - 5.1, 'Opening the page marks its notification read. Missing: This announcement isn’t available\n(It may have been removed, or it wasn’t sent to you.)', dim=True)
    return W_


def main():
    out = os.path.join(ROOT, 'figures', 'design')
    open(os.path.join(out, 'wireframe-styles.tex'), 'w', encoding='utf-8').write(STYLES)
    for name, fn in SCREENS.items():
        w = fn()
        open(os.path.join(out, w.name + '.tex'), 'w', encoding='utf-8').write(
            '% Generated by tools/design-model/wireframes.py -- do not edit.\n% Source: ' + ' '.join((fn.__doc__ or '').split()) + '\n' + w.done())
        # thumbnail for the screen-flow diagrams: the same picture clipped to the browser frame (notes outside it are cut)
        body = w.done().split('\n')
        body.insert(1, rf'\clip (0,0) rectangle ({w.w},{-w.h});')
        open(os.path.join(out, 'thumb-' + w.name[3:] + '.tex'), 'w', encoding='utf-8').write(
            '% Generated by tools/design-model/wireframes.py -- do not edit.\n' + '\n'.join(body))
    print(len(SCREENS), 'wireframes')


if __name__ == '__main__':
    main()
