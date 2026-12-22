"""Layouts of the detailed package diagrams (Section 4.1.2).

Coordinates are in cm, x to the right and y downward from the top-left corner.
Each relationship names its end points as (class, side, fraction along side).
Composition and aggregation are drawn with the diamond at the first end (the
whole); generalization, realization and dependency point at the second end.
"""
from classgen import Diagram, Box, CTX, shrink_map

G = 0.62          # horizontal gap between columns
DIAGRAMS = {}


def diagram(fn):
    # measure the layout with full signatures, then rebuild it with names only (Example Report
    # convention); the y map closes the space freed by the shorter class boxes
    CTX['compact'], CTX['fy'] = False, None
    full = fn()
    CTX['compact'] = True
    probe = fn()
    CTX['fy'] = shrink_map(full.boxes, probe.boxes)
    d = fn()
    CTX['compact'], CTX['fy'] = False, None
    DIAGRAMS[d.name] = d
    return fn


def col(i, w=4.95):
    return i * (w + G)


# =================================================================== MODEL
@diagram
def model_accounts():
    d = Diagram('model-accounts')
    d.add('M_Subscription', 0, 0.3)
    d.add('M_CreditTransaction', 0, 3.0)
    d.add('M_Profile', 5.0, 0)
    d.add('M_Notification', 5.0, 6.6)
    d.add('M_RequestLog', 11.4, 0)
    d.add('M_Announcement', 11.4, 3.4)
    d.add('M_SpecialMessage', 11.4, 8.9)
    d.rel('comp', ('M_Profile', 'W', 0.2), ('M_Subscription', 'E'), m1='1', m2='0..1')
    d.rel('comp', ('M_Profile', 'W', 0.75), ('M_CreditTransaction', 'E'), m1='1', m2='*', label='ledger')
    d.rel('comp', ('M_Profile', 'E', 0.25), ('M_RequestLog', 'W'), m1='1', m2='*')
    d.rel('assoc', ('M_Profile', 'S', 0.3), ('M_Notification', 'N'), m1='1', m2='*', label='recipient', lside='left')
    d.rel('assoc', ('M_Profile', 'S', 0.7), ('M_Notification', 'N'), m1='0..1', m2='*', label='actor', lside='right')
    d.rel('assoc', ('M_Profile', 'E', 0.8), ('M_Announcement', 'W'), m1='0..1', m2='*', label='author')
    d.rel('assoc', ('M_Announcement', 'W', 0.9), ('M_Notification', 'E'), m1='0..1', m2='*')
    d.rel('nav', ('M_SpecialMessage', 'N', 0.4), ('M_Announcement', 'S'), m1='*', m2='0..1', label='last sent', lside='right')
    return d


@diagram
def model_tasks():
    d = Diagram('model-tasks')
    d.add('M_Profile', 1.5, 0.2, mode='ref')
    d.add('M_FeaturedTask', 0, 3.2)
    d.add('M_Workspace', 0.6, 9.6, mode='ref')
    d.add('M_Task', 5.4, 0)
    d.add('M_TaskVersion', 5.4, 9.4)
    d.add('M_Tag', 11.2, 0)
    d.add('M_TaskProposal', 11.2, 4.0)
    d.rel('assoc', ('M_Task', 'W', 0.05), ('M_Profile', 'E'), m1='*', m2='0..1', label='creator')
    d.rel('assoc', ('M_Task', 'W', 0.15), ('M_Profile', 'S'), m1='*', m2='*', label='likes', via=[('hx', 0)])
    d.rel('nav', ('M_FeaturedTask', 'E', 0.5), ('M_Task', 'W'), m1='*', m2='1', label='features')
    d.rel('assoc', ('M_Task', 'E', 0.1), ('M_Tag', 'W'), m1='*', m2='*')
    d.rel('comp', ('M_Task', 'S', 0.5), ('M_TaskVersion', 'N'), m1='1', m2='1..*', label='history', lside='right')
    d.rel('comp', ('M_Task', 'E', 0.75), ('M_TaskProposal', 'W'), m1='1', m2='*')
    d.rel('nav', ('M_TaskVersion', 'E', 0.5), ('M_TaskProposal', 'S'), m1='0..1', m2='0..1', label='accepted from', via=[('hx', 0)])
    d.rel('assoc', ('M_Workspace', 'N', 0.5), ('M_Task', 'W', 0.95), m1='*', m2='0..1', label='source question', lside='right')
    d.rel('nav', ('M_Workspace', 'E', 0.5), ('M_TaskVersion', 'W'), m1='*', m2='0..1')
    return d


@diagram
def model_workspace():
    d = Diagram('model-workspace')
    d.add('M_Profile', 1.0, 0.6, mode='ref')
    d.add('M_Membership', 0, 4.1)
    d.add('M_Comment', 0, 7.6)
    d.add('M_BoxRemark', 0, 12.1)
    d.add('M_Workspace', 5.6, 0)
    d.add('M_WritingBox', 5.6, 7.2)
    d.add('M_EditingLease', 11.45, 0)
    d.add('M_PlanningBox', 11.45, 4.7)
    px = d.boxes['M_Profile'].l + d.boxes['M_Profile'].w / 2
    d.rel('assoc', ('M_Workspace', 'W', 0.15), ('M_Profile', 'E'), m1='*', m2='1', label='owner')
    d.rel('assoc', ('M_Workspace', 'W', 0.6), ('M_Profile', 'S'), m1='*', m2='*', label='contributor', via=[('hx', 0)], lpos=0.62)
    yseg = d.boxes['M_Workspace'].anchor('W', 0.6)[1]
    d.rel('aclass', ('M_Membership', 'N', 0.83), ('@', 0.83 * d.boxes['M_Membership'].w, yseg))
    d.rel('assoc', ('M_EditingLease', 'N', 0.5), ('M_Profile', 'N'), m1='*', m2='1', label='holder',
          via=[('y', -0.45), ('hx', 0)], m1side='r', m2side='r')
    d.rel('comp', ('M_Workspace', 'E', 0.2), ('M_EditingLease', 'W'), m1='1', m2='0..1')
    d.rel('comp', ('M_Workspace', 'E', 0.97), ('M_PlanningBox', 'W'), m1='1', m2='*')
    d.rel('comp', ('M_Workspace', 'S', 0.5), ('M_WritingBox', 'N'), m1='1', m2='*', m1side='r', m2side='r')
    d.rel('comp', ('M_WritingBox', 'W', 0.25), ('M_Comment', 'E'), m1='1', m2='*')
    d.rel('comp', ('M_WritingBox', 'S', 0.5), ('M_BoxRemark', 'E'), m1='1', m2='*', via=[('vy', 0)], m1side='r')
    d.rel('assoc', ('M_Comment', 'W', 0.3), ('M_Profile', 'W', 0.3), m1='*', m2='author 1', m2side='a',
          via=[('x', -0.3), ('p', -0.3, d.boxes['M_Profile'].anchor('W', 0.3)[1])])
    d.rel('assoc', ('M_BoxRemark', 'W', 0.5), ('M_Profile', 'W', 0.75), m1='*', m2='author 1',
          via=[('x', -0.55), ('p', -0.55, d.boxes['M_Profile'].anchor('W', 0.75)[1])])
    return d


@diagram
def model_vocabulary():
    d = Diagram('model-vocabulary')
    d.add('M_Profile', 0.9, 0.3, mode='ref')
    d.add('M_VocabularyTag', 0, 2.3)
    d.add('M_VocabularyEntry', 5.6, 0)
    d.add('M_Workspace', 11.9, 1.3, mode='ref')
    d.rel('comp', ('M_Profile', 'S', 0.5), ('M_VocabularyTag', 'N'), m1='1', m2='*', label='own tags', lside='right')
    d.rel('assoc', ('M_VocabularyEntry', 'W', 0.1), ('M_Profile', 'E'), m1='*', m2='1', label='owner')
    d.rel('assoc', ('M_VocabularyEntry', 'W', 0.72), ('M_VocabularyTag', 'E'), m1='*', m2='*', label='tagged with')
    d.rel('assoc', ('M_VocabularyEntry', 'E', 0.35), ('M_Workspace', 'W'), m1='*', m2='0..1', label='collected in')
    return d


@diagram
def model_ai():
    d = Diagram('model-ai')
    d.add('M_FeedbackJob', 0, 1.2)
    d.add('M_AICallRecord', 0, 9.9)
    d.add('M_WritingBox', 6.7, 0.3, mode='ref')
    d.add('M_CreditTransaction', 6.25, 4.4, mode='ref')
    d.add('M_Profile', 6.95, 8.5, mode='ref')
    d.add('M_PromptTemplate', 6.0, 13.4)
    d.add('M_Conversation', 11.6, 1.2)
    d.add('M_ChatMessage', 11.6, 7.8)
    P = d.boxes['M_Profile']
    d.rel('assoc', ('M_FeedbackJob', 'N', 0.5), ('M_WritingBox', 'W'), m1='*', m2='1', label='reviews', via=[('vy', 0)], m1side='l')
    d.rel('assoc', ('M_Conversation', 'N', 0.5), ('M_WritingBox', 'E'), m1='*', m2='1', label='about', via=[('vy', 0)], m1side='r')
    d.rel('assoc', ('M_FeedbackJob', 'E', 0.5), ('M_CreditTransaction', 'W'), m1='0..1', m2='*', label='charged by')
    d.rel('assoc', ('M_FeedbackJob', 'S', 0.85), ('M_Profile', 'W'), m1='*', m2='1', label='requester', via=[('vy', 0)], m1side='r')
    d.rel('assoc', ('M_Conversation', 'W', 0.95), ('M_Profile', 'N'), m1='*', m2='1', label='owner', via=[('hx', 0)], m2side='r')
    d.rel('assoc', ('M_AICallRecord', 'E', 0.06), ('M_Profile', 'S'), m1='*', m2='0..1', label='requester', via=[('hx', 0)])
    d.rel('assoc', ('M_FeedbackJob', 'S', 0.4), ('M_AICallRecord', 'N'), m1='0..1', m2='*', label='attempts', lside='left')
    b = d.boxes['M_AICallRecord']
    d.rel('nav', ('M_AICallRecord', 'S', 0.25), ('M_AICallRecord', 'S', 0.7), m1='*', m2='0..1', label='parent',
          via=[('p', b.l + 0.25 * b.w, b.b + 0.55), ('p', b.l + 0.7 * b.w, b.b + 0.55)], m1side='l', m2side='r', lside='below')
    d.rel('comp', ('M_Conversation', 'S', 0.5), ('M_ChatMessage', 'N'), m1='1', m2='*', label='thread', lside='right')
    return d


# =================================================================== VIEW
@diagram
def view_pages():
    d = Diagram('view-pages')
    d.add('V_NavigationBar', 0, 0)
    d.add('V_AccountMenu', 0.35, 4.0)
    d.add('V_NotificationInbox', 5.3, 1.0, mode='ref')
    d.add('V_TaskCatalog', 11.1, 0)
    d.add('V_TaskForm', 0, 7.3)
    d.add('V_TaskDetail', 5.9, 5.0)
    d.add('V_TaskReviewPanel', 11.1, 5.4)
    d.add('V_DiagramPreview', 6.2, 11.2)
    d.rel('comp', ('V_NavigationBar', 'S', 0.5), ('V_AccountMenu', 'N'), m1='1', m2='0..1', m1side='r', m2side='r')
    d.rel('comp', ('V_NavigationBar', 'E', 0.4), ('V_NotificationInbox', 'W'), m1='1', m2='0..1', label='bell')
    d.rel('comp', ('V_TaskDetail', 'W', 0.75), ('V_TaskForm', 'E'), m1='1', m2='0..1', label='edit, propose')
    d.rel('comp', ('V_TaskDetail', 'E', 0.5), ('V_TaskReviewPanel', 'W'), m1='1', m2='0..1')
    d.rel('comp', ('V_TaskDetail', 'S', 0.5), ('V_DiagramPreview', 'N'), m1='1', m2='0..1', m1side='r', m2side='r')
    d.rel('comp', ('V_TaskForm', 'S', 0.5), ('V_DiagramPreview', 'W'), m1='1', m2='0..1', via=[('vy', 0)], m1side='r')
    d.rel('comp', ('V_TaskReviewPanel', 'S', 0.5), ('V_DiagramPreview', 'E'), m1='1', m2='*', via=[('vy', 0)], m1side='r')
    return d


@diagram
def view_workspace():
    d = Diagram('view-workspace')
    d.add('V_DiagramPreview', 1.1, 0.15, mode='ref')
    d.add('V_SessionTimer', 0, 1.35)
    d.add('V_VocabularyForm', 0, 4.55)
    d.add('V_Workspace', 5.9, 0)
    d.add('V_ContributorDialog', 11.5, 0.2)
    d.add('V_CommentTray', 11.45, 3.8)
    d.add('V_WritingEditor', 0, 9.0)
    d.add('V_PlanEditor', 5.9, 9.0)
    d.add('V_ChatPanel', 11.4, 9.0)
    d.add('V_FeedbackPanel', 0, 14.5)
    d.rel('comp', ('V_Workspace', 'W', 0.07), ('V_DiagramPreview', 'E'), m1='1', m2='0..1', label='task tab')
    d.rel('comp', ('V_Workspace', 'W', 0.5), ('V_SessionTimer', 'E'), m1='1', m2='1')
    d.rel('comp', ('V_Workspace', 'W', 0.96), ('V_VocabularyForm', 'E'), m1='1', m2='0..1')
    d.rel('comp', ('V_Workspace', 'E', 0.2), ('V_ContributorDialog', 'W'), m1='1', m2='0..1')
    d.rel('comp', ('V_Workspace', 'E', 0.85), ('V_CommentTray', 'W'), m1='1', m2='1')
    d.tree('comp', ('V_Workspace', 'S', 0.5), [('V_WritingEditor', '1..*'), ('V_PlanEditor', '*'), ('V_ChatPanel', '1')], bus=8.45)
    d.rel('comp', ('V_WritingEditor', 'S', 0.5), ('V_FeedbackPanel', 'N'), m1='1', m2='0..1', m1side='r', m2side='r')
    return d


@diagram
def view_personal():
    d = Diagram('view-personal')
    d.add('V_Dashboard', 0, 0)
    d.add('V_VocabularyList', 0, 5.2)
    d.add('V_ContributorDialog', 5.0, 1.3, mode='ref')
    d.add('V_NotificationInbox', 10.0, 0)
    d.add('V_CreditUsageView', 10.0, 5.0)
    d.add('V_UsageReport', 4.9, 9.4)
    d.add('V_AnnouncementForm', 11.2, 9.4)
    d.rel('comp', ('V_Dashboard', 'S', 0.5), ('V_VocabularyList', 'N'), m1='1', m2='0..1', m1side='r', m2side='r', label='vocabulary tab', lside='left')
    d.rel('comp', ('V_Dashboard', 'E', 0.4), ('V_ContributorDialog', 'W'), m1='1', m2='0..1')
    return d


# =================================================================== CONTROLLER
@diagram
def controller_tasks():
    d = Diagram('controller-tasks')
    d.add('C_SessionController', 0, 0)
    d.add('I_IdentityGateway', 0.9, 3.8, mode='ref')
    d.add('C_AuthCallbackHandler', 0, 5.35)
    d.add('C_CatalogController', 5.6, 0)
    d.add('C_TaskController', 5.75, 3.0)
    d.add('C_TaskProposalController', 11.2, 0)
    d.add('I_EmbeddingClient', 11.6, 4.9, mode='ref')
    d.rel('dep', ('C_SessionController', 'S', 0.6), ('I_IdentityGateway', 'N'), label='«use»', lside='right')
    d.rel('dep', ('C_AuthCallbackHandler', 'N', 0.6), ('I_IdentityGateway', 'S'), label='«use»', lside='right')
    d.rel('dep', ('C_TaskController', 'E', 0.5), ('I_EmbeddingClient', 'W'), label='«use»')
    return d


@diagram
def controller_workspace():
    d = Diagram('controller-workspace')
    d.add('C_WorkspaceController', 0, 0)
    d.add('C_SessionTimerController', 0, 5.0)
    d.add('C_AnnotationController', 0, 7.7)
    d.add('C_EditingLeaseController', 5.75, 0)
    d.add('C_DocumentSaveController', 5.75, 5.4)
    d.add('C_VocabularyController', 5.75, 10.2)
    d.add('I_RealtimeChannel', 11.6, 1.2, mode='ref')
    d.add('C_SaveQueue', 11.6, 5.0)
    d.add('C_SaveCommand', 12.2, 8.9)
    d.rel('dep', ('C_WorkspaceController', 'E', 0.3), ('C_EditingLeaseController', 'W'), label='«use»')
    d.rel('assoc', ('C_EditingLeaseController', 'E', 0.4), ('I_RealtimeChannel', 'W'), m1='1', m2='channel 0..1', m1side='a')
    d.rel('nav', ('C_EditingLeaseController', 'S', 0.5), ('C_DocumentSaveController', 'N'), m1='1', m2='saves 0..1',
          m1side='r', m2side='r')
    d.rel('comp', ('C_DocumentSaveController', 'E', 0.35), ('C_SaveQueue', 'W'), m1='1', m2='1')
    d.rel('dep', ('C_SaveQueue', 'S', 0.5), ('C_SaveCommand', 'N'), label='«call» execute()', lside='right')
    d.rel('dep', ('C_DocumentSaveController', 'S', 0.5), ('C_SaveCommand', 'W'), label='«create»', via=[('vy', 0)], lpos=0.6)
    d.rel('nav', ('C_SaveCommand', 'W', 0.8), ('C_DocumentSaveController', 'E', 0.85), m1='0..*', m2='receiver 1', m1side='a', m2side='a')
    return d


@diagram
def controller_ai():
    d = Diagram('controller-ai')
    d.add('C_FeedbackRequestHandler', 0, 0)
    d.add('C_FeedbackWorker', 0, 4.5)
    d.add('C_ReviewParser', 0, 8.7)
    d.add('C_ReviewProgressObserver', 6.2, 0)
    d.add('I_FeedbackProvider', 5.9, 5.4, mode='ref')
    d.add('I_ChatProviderClient', 5.9, 9.3, mode='ref')
    d.add('I_RealtimeChannel', 11.6, 0.55, mode='ref')
    d.add('C_ChatController', 11.2, 3.0)
    d.add('C_ChatTurnHandler', 11.2, 7.9)
    d.rel('dep', ('C_FeedbackRequestHandler', 'S', 0.4), ('C_FeedbackWorker', 'N'), label='«call» runProcessJob()', lside='right')
    d.rel('dep', ('C_FeedbackWorker', 'S', 0.4), ('C_ReviewParser', 'N'), label='«use»', lside='right')
    d.rel('nav', ('C_FeedbackWorker', 'E', 0.4), ('I_FeedbackProvider', 'W'), m1='1', m2='1..* {ordered}', label='attempts')
    d.rel('dep', ('C_ReviewProgressObserver', 'W', 0.5), ('C_FeedbackRequestHandler', 'E'), label='«call»\ncheckStuck()')
    d.rel('assoc', ('C_ReviewProgressObserver', 'E', 0.3), ('I_RealtimeChannel', 'W'), m1='1', m2='0..1')
    d.rel('dep', ('C_ChatController', 'S', 0.5), ('C_ChatTurnHandler', 'N'), label='«call» POST /api/chat', lside='right')
    d.rel('dep', ('C_ChatTurnHandler', 'W', 0.45), ('I_ChatProviderClient', 'E'), label='«use»')
    return d


@diagram
def controller_personal():
    d = Diagram('controller-personal')
    d.add('C_DashboardController', 0, 0)
    d.add('C_RecentCopyCache', 6.55, 0.5)
    d.add('C_CreditUsageController', 11.45, 0)
    d.add('C_ContributorController', 0, 3.4)
    d.add('C_NotificationController', 5.7, 3.4)
    d.add('I_RealtimeChannel', 11.8, 4.2, mode='ref')
    d.add('C_UsageReportController', 0, 7.2)
    d.add('C_AnnouncementController', 5.7, 7.2)
    d.rel('nav', ('C_DashboardController', 'E', 0.4), ('C_RecentCopyCache', 'W'), m1='*', m2='3')
    d.rel('nav', ('C_CreditUsageController', 'W', 0.75), ('C_RecentCopyCache', 'E'), m1='*', m2='1')
    d.rel('assoc', ('C_NotificationController', 'E', 0.4), ('I_RealtimeChannel', 'W'), m1='1', m2='channel 0..1', m1side='a')
    return d


# =================================================================== INTEGRATION
@diagram
def integration():
    d = Diagram('integration')
    d.add('I_SupabaseClients', 0, 0)
    d.add('I_EmbeddingClient', 0, 4.6)
    d.add('I_IdentityGateway', 5.6, 0)
    d.add('I_RealtimeChannel', 11.3, 0)
    d.add('I_FeedbackProvider', 6.3, 5.0)
    d.add('I_ChatProviderClient', 12.4, 4.6)
    d.add('I_VeniceAdapter', 1.6, 8.4)
    d.add('I_OpenRouterAdapter', 9.6, 8.4)
    d.add('I_ProviderStream', 5.8, 11.2)
    d.rel('dep', ('I_SupabaseClients', 'E', 0.3), ('I_IdentityGateway', 'W'), label='«create»')
    d.rel('dep', ('I_SupabaseClients', 'S', 0.6), ('I_RealtimeChannel', 'S'), label='«create»', via=[('y', 3.65), ('hx', 0)], lpos=0.6)
    d.rel('dep', ('I_EmbeddingClient', 'N', 0.25), ('I_SupabaseClients', 'S'), label='«use»', lside='right')
    d.rel('real', ('I_VeniceAdapter', 'N', 0.8), ('I_FeedbackProvider', 'S', 0.3), via=[('y', 7.6)])
    d.rel('real', ('I_OpenRouterAdapter', 'N', 0.2), ('I_FeedbackProvider', 'S', 0.7), via=[('y', 7.6)])
    d.rel('dep', ('I_VeniceAdapter', 'S', 0.5), ('I_ProviderStream', 'W'), label='«use»', via=[('vy', 0)], lpos=0.6)
    d.rel('dep', ('I_OpenRouterAdapter', 'S', 0.5), ('I_ProviderStream', 'E'), label='«use»', via=[('vy', 0)], lpos=0.6)
    return d
