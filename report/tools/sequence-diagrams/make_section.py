"""Write sections/03-sequences.tex and install the generated figures."""
import os, re, sys, shutil, collections, json
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import sdgen, sd_specs
from section_text import GROUPS, UC_NAMES, DIAGRAMS, RESP

ROOT = sys.argv[1]
FIG = os.path.join(ROOT, 'figures', 'sequences')

# ------------------------------------------------------------ figures
HEIGHT = {}
for d in sd_specs.D:
    src, H, warn = sdgen.build(d)
    HEIGHT[d.code] = H
    if warn:
        raise SystemExit('\n'.join(warn))
    with open(os.path.join(FIG, d.file + '.tex'), 'w', encoding='utf-8', newline='\n') as f:
        f.write(src)

# ------------------------------------------------------------ operations catalogue
ops = collections.defaultdict(dict)
uses = collections.defaultdict(set)
kinds = {}
for d in sd_specs.D:
    uc = re.sub(r'[abc]$', '', d.code)
    for p in d.parts:
        name = p.name.replace('\n', '')
        name = name.split(':')[-1]
        kinds[name] = p.kind
        uses[name].add(uc)
    for (kind, cls), mk, op, (sk, sc) in sdgen.operations(d):
        cls = cls.split(':')[-1]
        if kind == 'actor':
            continue
        if op.startswith('«create»'):
            op = '«create»'
        if op.startswith('«destroy»'):
            op = '«destroy»'
        vis = '−' if mk == 'self' else '+'
        if op in ops[cls] and ops[cls][op] != vis:
            vis = '+'
        ops[cls][op] = vis


def uckey(u):
    return ('USRTP'.index(u[0]), int(u[1:]))


def uclist(cls):
    return ', '.join(sorted(uses[cls], key=uckey))


def esc(s):
    return (s.replace('&', r'\&').replace('_', r'\_').replace('%', r'\%').replace('#', r'\#'))


def oplist(cls):
    items = sorted(ops.get(cls, {}).items(), key=lambda kv: (kv[0] != '«create»', kv[0] == '«destroy»', kv[1] != '+', kv[0].lower()))
    return ', '.join(r'\mbox{' + esc(v + o) + '}' if len(o) < 24 else esc(v + o).replace('(', r'(\hspace{0pt}') for o, v in items)


ORDER = {
    'boundary': ['SignInForm', 'IdentityServiceInterface', 'AccountMenu', 'CreditUsageView', 'TaskCatalogView', 'TaskPage',
                 'TaskForm', 'DiagramPreview', 'WorkspaceView', 'WritingEditor', 'PlanEditor', 'SessionTimer',
                 'CommentTray', 'FeedbackPanel', 'ChatPanel', 'AIProviderInterface', 'VocabularyForm', 'DashboardView',
                 'ContributorForm', 'NotificationInbox', 'UsageReportView', 'AnnouncementForm'],
    'control': ['SignInControl', 'AccountSetupControl', 'CreditUsageControl', 'TaskCatalogControl', 'TaskAuthoringControl',
                'TaskRevisionControl', 'TaskProposalControl', 'WorkspaceControl', 'EditingLeaseControl',
                'DocumentSaveControl', 'SessionTimerControl', 'VocabularyControl', 'AnnotationControl',
                'FeedbackControl', 'ChatControl', 'ContributorControl', 'DashboardControl', 'NotificationControl',
                'UsageReportControl', 'AnnouncementControl'],
    'entity': ['Profile', 'Subscription', 'CreditTransaction', 'Task', 'Tag', 'TaskVersion', 'TaskProposal', 'Workspace',
               'Membership', 'EditingLease', 'WritingBox', 'PlanningBox', 'Comment', 'FeedbackJob', 'AICallRecord',
               'Conversation', 'VocabularyEntry', 'VocabularyTag', 'Notification', 'Announcement'],
}
for k, lst in ORDER.items():
    have = sorted(c for c, kk in kinds.items() if kk == k)
    if sorted(lst) != have:
        raise SystemExit(f'catalogue mismatch for {k}: missing {set(have) - set(lst)}, extra {set(lst) - set(have)}')
    for c in lst:
        if c not in RESP:
            raise SystemExit(f'no responsibility text for {c}')


def class_table(kind, title, label, intro_cols):
    rows = []
    pre = {'boundary': 'B', 'control': 'C', 'entity': 'E'}[kind]
    for i, c in enumerate(ORDER[kind], 1):
        sub, resp = RESP[c]
        name = r'\textsf{' + (re.sub(r'(?<=[a-z])(?=[A-Z])', r'\\hspace{0pt}', c) if len(c) > 15 else c) + '}'
        if kind == 'boundary':
            name += r'\newline{\footnotesize\color{Muted}' + ('system interface' if sub == 'System' else 'user interface') + '}'
        rows.append(f'{pre}{i:02d} & {name} & {resp} & {{\\sffamily\\footnotesize {oplist(c)}}} & {uclist(c)}\\\\')
    head = r'\thead{ID} & \thead{Class} & \thead{Responsibility} & \thead{Operations required by the diagrams} & \thead{Use cases}\\'
    return '\n'.join([
        r'{\small\setlength{\tabcolsep}{4pt}\renewcommand{\arraystretch}{1.08}\begin{longtable}{@{}L{.75cm}L{2.75cm}L{4.35cm}L{5.35cm}L{1.45cm}@{}}',
        r'\caption{' + title + r'}\label{' + label + r'}\\',
        r'\toprule' + head + r'\midrule\endfirsthead',
        r'\toprule' + head.replace('Use cases}', 'Use cases}') + r'\midrule\endhead',
        r'\bottomrule\endfoot',
        '\n'.join(rows),
        r'\end{longtable}}', ''])


# ------------------------------------------------------------ section text
by_uc = collections.OrderedDict()
for d in sd_specs.D:
    by_uc.setdefault(re.sub(r'[abc]$', '', d.code), []).append(d)

out = []
w = out.append
w(r'''\section{Sequence diagrams}\label{sec:sequences}
\input{figures/sequences/sd-notation}
\providecommand{\sdfigure}[1]{\input{figures/sequences/#1}}

The sequence diagrams show how objects of the analysis classes cooperate to carry out each use case. They belong to the analysis model of L06 \cite{course}: they follow the transfer of responsibility from an actor, through boundary and control objects, to the entities that hold the information, and they leave out screens, frameworks, protocols and database tables \cite{uml}.

\subsection{Modelling approach and notation}\label{sec:seq-approach}

Each diagram was derived from the behaviour of the implementation and then abstracted. Code units that serve one responsibility are represented by one analysis class: the review route, the in-process feedback worker and the browser observer of a job together form \textsf{FeedbackControl}. Responsibilities that the code places in one module are separated: the sign-out logic of the authentication provider belongs to \textsf{SignInControl}, while the provider itself is part of the user interface. The class names describe responsibilities and do not follow file names. Section~\ref{sec:seq-consistency} relates the analysis classes to the design classes of Section~\ref{sec:classspec}.

The diagrams apply the interaction rules of L06. Actors exchange messages only with boundary objects. Boundary objects send messages to control objects and to other boundary objects. Control objects send messages to boundary, control and entity objects, and entity objects send messages only to other entities. A reply returns to the object that made the call and is not an initiating message, and every diagram contains at least one control object.

\begin{figure}[H]\centering\input{figures/sequences/legend}
\caption{Notation used in the sequence diagrams.}\label{fig:seq-legend}
\end{figure}

Lifelines are anonymous objects of analysis classes, written \textsf{:Class}. A role name is added only when two objects of the same class take part, as in R2 and S10a. An object created during the interaction appears at the height of its \guillemotleft create\guillemotright{} message. A diagram that continues another interaction starts with a message entering through its frame, and a \textbf{ref} frame stands for an interaction drawn in another figure. An activation that begins without an incoming message is started by time or by a change saved elsewhere, such as the lease renewal every 10 seconds in S4b. Notes in braces state constraints, mainly which changes are saved together in one transaction. Numbers such as (5a) in the explanations refer to the alternative flows of the use case.

\subsection{Analysis classes}\label{sec:analysis-classes}

The tables list the analysis classes that take part in the diagrams, grouped by stereotype; the actors are those of Table~\ref{tab:actors}. A boundary class is introduced for each actor and use case pair and equivalent ones are then merged: \textsf{TaskForm}, for example, serves task creation, editing and proposals because the same information is exchanged in all three. The operations of each class are those that the messages it receives in the diagrams require. A plus sign marks a public operation, and a minus sign marks a private operation that appears only as a message an object sends to itself. Entity classes also hold the information named in their responsibilities.
''')
w(class_table('boundary', 'Boundary classes', 'tab:seq-boundaries', None))
w(class_table('control', 'Control classes', 'tab:seq-controls', None))
w(class_table('entity', 'Entity classes', 'tab:seq-entities', None))

seen_groups = set()
for gname, ucs in GROUPS:
    # keep the headings with the first diagram: headings + figure + caption
    w(r'\Needspace{%.1fcm}' % (HEIGHT[by_uc[ucs[0]][0].code] + 4.6))
    w(r'\subsection{' + gname + '}')
    w('')
    for k, uc in enumerate(ucs):
        name = UC_NAMES[uc]
        if k:
            w(r'\Needspace{%.1fcm}' % (HEIGHT[by_uc[uc][0].code] + 3.2))
        w(r'\phantomsection\label{seq:' + uc + r'}\pdfbookmark[3]{' + uc + ' ' + name + r'}{seq-' + uc + '}')
        w('')
        w(r'\subsubsection{' + uc + r'\quad ' + name + '}')
        w('')
        ds = by_uc[uc]
        for j, d in enumerate(ds):
            cap, text = DIAGRAMS[d.code]
            w(r'\begin{figure}[H]\centering\sdfigure{' + d.file + '}')
            w(r'\caption[Sequence ' + d.code + '. ' + d.title + ']{' + cap + r'}\label{fig:seq-' + d.code + '}')
            w(r'\end{figure}')
            w('')
            w(text)
            w('')
        w(r'\nopagebreak{\sffamily\footnotesize Case on p.~\hyperref[uc:' + uc + r']{\pageref*{uc:' + uc + r'}}\hfill Activity on p.~\hyperref[act:' + uc + r']{\pageref*{act:' + uc + r'}}\par}')
        w('')

w(r'''\subsection{Consistency with the structural model}\label{sec:seq-consistency}

The interaction diagrams were compared with the structural model. Every object in the diagrams belongs to a class in Tables~\ref{tab:seq-boundaries}--\ref{tab:seq-entities}, every class there takes part in at least one diagram, and every call received by an analysis object corresponds to an operation of the receiving class with the same name and parameters. In Figure~\ref{fig:seq-S8b}, for example, \texttt{requestReview(input)} is an operation of \textsf{AIProviderInterface}; the message \texttt{generate(prompt, text)} goes to the AI provider, an actor, and dashed replies return results, so neither is an operation of the model. Each sender is a class whose responsibility includes the request, and no message runs between an actor and a control or entity object, or from an entity to a boundary or control object.

The messages also show which classes must know each other (slide~70). A message alone needs only a temporary dependency; an association is proposed where one object retains a link to another. Between entities there are six such associations: a \textsf{Task} keeps its \textsf{Tag} and \textsf{TaskVersion} objects, a \textsf{Profile} its \textsf{CreditTransaction} objects, a \textsf{VocabularyEntry} its \textsf{VocabularyTag} objects, a \textsf{Conversation} the \textsf{Profile} it charges, and a \textsf{Workspace} its \textsf{WritingBox} objects. A \textsf{WritingBox} also keeps its conversations and review jobs, which \texttt{conversationsOf()} and \texttt{hasActiveReview()} query, and each \textsf{FeedbackJob} retains its attempts as \textsf{AICallRecord} objects. By contrast, \textsf{:FeedbackControl} uses the provider interface only for one request, which is a dependency.

The analysis classes are not meant to match the design classes one to one. Section~\ref{sec:design-trace} traces every analysis class to the design classes that realize it (Table~\ref{tab:trace-analysis}) and records where a responsibility was split, merged or renamed during design.

When the learner requests feedback, for example, the panel asks \textsf{FeedbackControl} to start a review. \textsf{FeedbackControl} checks the subscription and the editing lease before it creates a job. Table~\ref{tab:trace-analysis} shows how the design divides this work among several classes.
''')

with open(os.path.join(ROOT, 'sections', '03-sequences.tex'), 'w', encoding='utf-8', newline='\n') as f:
    f.write('\n'.join(out))
print('figures:', len(sd_specs.D), 'section written')
