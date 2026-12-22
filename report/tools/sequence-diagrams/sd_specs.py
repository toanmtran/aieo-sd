"""Analysis-level sequence diagram specifications for all 28 Aieo use cases."""
from sdgen import *

# ------------------------------------------------------------------ catalogue
N = {
    # actors
    'V': ('actor', 'Visitor'), 'L': ('actor', 'Learner'), 'AD': ('actor', 'Administrator'),
    'LA': ('actor', 'Task\nmaintainer'), 'VL': ('actor', 'Task\nbrowser'),
    'WO': ('actor', 'Workspace\nowner'), 'WCO': ('actor', 'Workspace\ncontributor'),
    'IDS': ('actor', 'Identity\nservice'), 'AIP': ('actor', 'AI\nprovider'),
    # boundaries
    'SF': ('boundary', 'SignInForm'), 'IDI': ('boundary', 'IdentityService\nInterface'),
    'AM': ('boundary', 'AccountMenu'), 'CUV': ('boundary', 'CreditUsage\nView'),
    'TCV': ('boundary', 'TaskCatalog\nView'), 'TP': ('boundary', 'TaskPage'), 'TF': ('boundary', 'TaskForm'),
    'DP': ('boundary', 'Diagram\nPreview'), 'WV': ('boundary', 'Workspace\nView'),
    'WE': ('boundary', 'Writing\nEditor'), 'PE': ('boundary', 'PlanEditor'), 'ST': ('boundary', 'Session\nTimer'),
    'CTY': ('boundary', 'Comment\nTray'), 'FP': ('boundary', 'Feedback\nPanel'), 'CP': ('boundary', 'ChatPanel'),
    'AII': ('boundary', 'AIProvider\nInterface'), 'VF': ('boundary', 'Vocabulary\nForm'),
    'DV': ('boundary', 'Dashboard\nView'), 'CF': ('boundary', 'Contributor\nForm'),
    'NI': ('boundary', 'Notification\nInbox'), 'URV': ('boundary', 'UsageReport\nView'),
    'AF': ('boundary', 'Announcement\nForm'),
    # controls
    'SC': ('control', 'SignIn\nControl'), 'ASC': ('control', 'AccountSetup\nControl'),
    'CUC': ('control', 'CreditUsage\nControl'), 'TCC': ('control', 'TaskCatalog\nControl'),
    'TAC': ('control', 'TaskAuthoring\nControl'), 'TRC': ('control', 'TaskRevision\nControl'),
    'TPC': ('control', 'TaskProposal\nControl'), 'WC': ('control', 'Workspace\nControl'),
    'ELC': ('control', 'EditingLease\nControl'), 'DSC': ('control', 'DocumentSave\nControl'),
    'STC': ('control', 'SessionTimer\nControl'), 'VC': ('control', 'Vocabulary\nControl'),
    'ANC': ('control', 'Annotation\nControl'), 'FC': ('control', 'Feedback\nControl'),
    'CC': ('control', 'ChatControl'), 'CBC': ('control', 'Contributor\nControl'),
    'DC': ('control', 'Dashboard\nControl'), 'NC': ('control', 'Notification\nControl'),
    'URC': ('control', 'UsageReport\nControl'), 'AC': ('control', 'Announcement\nControl'),
    # entities
    'PR': ('entity', 'Profile'), 'SB': ('entity', 'Subscription'), 'CT': ('entity', 'Credit\nTransaction'),
    'TK': ('entity', 'Task'), 'TG': ('entity', 'Tag'), 'TV': ('entity', 'TaskVersion'),
    'PP': ('entity', 'TaskProposal'), 'WS': ('entity', 'Workspace'), 'MB': ('entity', 'Membership'),
    'EL': ('entity', 'EditingLease'), 'WB': ('entity', 'WritingBox'), 'PB': ('entity', 'PlanningBox'),
    'CM': ('entity', 'Comment'), 'FJ': ('entity', 'FeedbackJob'), 'AIC': ('entity', 'AICallRecord'),
    'CV': ('entity', 'Conversation'), 'VE': ('entity', 'Vocabulary\nEntry'), 'VT': ('entity', 'Vocabulary\nTag'),
    'NO': ('entity', 'Notification'), 'AN': ('entity', 'Announcement'),
}


def P(*keys, new=(), names=None):
    out = []
    for k in keys:
        kind, name = N[k.rstrip('0123456789')]
        key = k
        if names and k in names:
            name = names[k]
        created = k in new
        out.append({'actor': actor, 'boundary': boundary, 'control': control, 'entity': entity}[kind](key, name) if kind == 'actor'
                   else {'boundary': boundary, 'control': control, 'entity': entity}[kind](key, name, created))
    return out


D = []


def add(code, title, parts, events, file):
    D.append(Diagram(code, title, parts, events, file=file))


# ================================================================== U1
add('U1a', 'Sign up with Google', P('V', 'SF', 'SC', 'ASC', 'PR', 'IDI', 'IDS', new=('PR',)), [
    call('V', 'SF', 'signInWithGoogle(requestedPage)',
         call('SF', 'SC', 'signIn(requestedPage)',
              selfcall('SC', 'rememberReturnPage(page)'),
              call('SC', 'IDI', 'requestAuthorization()',
                   call('IDI', 'IDS', 'authorize(profileScope)', ret='code or\ncancellation'),
                   ret='authorization result'),
              note('IDS', 'The visitor chooses a Google\naccount and approves sharing', 'left'),
              opt('authorization code received',
                  call('SC', 'IDI', 'exchangeCode(code)',
                       call('IDI', 'IDS', 'exchange(code)', ret='session, identity'),
                       ret='session, identity'),
                  call('SC', 'ASC', 'setUpAccount(identity)',
                       create('ASC', 'PR', '«create»(identity)'),
                       ref('Grant entitlements and welcome notice (U1b)', 'ASC', 'PR'),
                       ret='profile'),
                  selfcall('SC', 'validateReturnPage(page)')),
              ret='account and page, or error'),
         alt(('signed in', [send('SF', 'V', 'openPage(page, accountMenu)')]),
             ('cancelled, or code missing or invalid', [send('SF', 'V', 'showHome(signed out)')]))),
], 'U1-1')

add('U1b', 'Grant entitlements and welcome notice', P('ASC', 'SB', 'PR', 'CT', 'NO', new=('SB', 'CT', 'NO')), [
    gate('ASC', 'setUpAccount(identity)',
         par(('', [opt('the account has no subscription yet',
                       create('ASC', 'SB', '«create»(permanent)'),
                       call('ASC', 'PR', 'addCredits(startingCredits)',
                            create('PR', 'CT', '«create»(bonus, 500)'),
                            ret='balance'))]),
             ('', [opt('welcome message active, account newer\nthan the message, no welcome notice yet',
                       create('ASC', 'NO', '«create»(welcome, learner)'))])),
         note('ASC', '{runs at every sign-in; each grant happens at most once}', 'right')),
], 'U1-2')

# ================================================================== U2
add('U2', 'Sign in again', P('V', 'SF', 'SC', 'ASC', 'PR', 'IDI', 'IDS'), [
    call('V', 'SF', 'signInWithGoogle(requestedPage)',
         call('SF', 'SC', 'signIn(requestedPage)',
              selfcall('SC', 'rememberReturnPage(page)'),
              call('SC', 'IDI', 'requestAuthorization()',
                   call('IDI', 'IDS', 'authorize(profileScope)', ret='code or\ncancellation'),
                   ret='authorization result'),
              opt('authorization code received',
                  call('SC', 'IDI', 'exchangeCode(code)',
                       call('IDI', 'IDS', 'exchange(code)', ret='session, identity'),
                       ret='session, identity'),
                  call('SC', 'ASC', 'setUpAccount(identity)',
                       call('ASC', 'PR', 'updateIdentity(name, photo)'),
                       ref('Grant entitlements and welcome notice (U1b)', 'ASC', 'PR'),
                       ret='profile'),
                  selfcall('SC', 'validateReturnPage(page)')),
              ret='account and page, or error'),
         alt(('signed in', [send('SF', 'V', 'openPage(page, accountMenu)')]),
             ('page outside Aieo', [send('SF', 'V', 'openPage(home, accountMenu)')]),
             ('cancelled, or code invalid', [send('SF', 'V', 'showHome(signed out)')]))),
], 'U2')

# ================================================================== U3
add('U3', 'Sign out', P('L', 'AM', 'SC', 'IDI', 'IDS'), [
    call('L', 'AM', 'openMenu()', ret='account name,\nSign out option'),
    call('L', 'AM', 'signOut()',
         call('AM', 'SC', 'signOut()',
              selfcall('SC', 'clearLocalProfile()'),
              call('SC', 'IDI', 'endSession()',
                   call('IDI', 'IDS', 'revokeSession(session)', ret='confirmation or error'),
                   ret='result'),
              ret='signed out, or session\nmay remain'),
         alt(('session ended', [send('AM', 'L', 'showPublicHome()')]),
             ('connection failed', [send('AM', 'L', 'showPublicHome()\n(reload to check the session)')]))),
], 'U3')

# ================================================================== U4
add('U4', 'Check the credit balance and charges', P('L', 'CUV', 'CUC', 'PR', 'CT'), [
    call('L', 'CUV', 'openUsage()',
         call('CUV', 'CUC', 'getUsage(learner, page)',
              alt(('a copy from the last few seconds exists', [selfcall('CUC', 'reuseRecentCopy(learner)')]),
                  ('copy missing or out of date', [
                      call('CUC', 'PR', 'getBalance()', ret='balance'),
                      call('CUC', 'CT', 'findCharges(learner, review, page)', ret='≤ 50 charges'),
                      call('CUC', 'CT', 'totalsByWorkspace(learner, chat)', ret='chat totals'),
                      call('CUC', 'CT', 'findAdjustments(learner)', ret='bonuses, top-ups')])),
              ret='usage page or error'),
         alt(('page available', [send('CUV', 'L', 'showUsage(balance, charges,\nchat totals, adjustments)')]),
             ('first request failed, no saved copy', [send('CUV', 'L', 'showError(try again later)')]))),
    loop('learner pages through the review charges',
         call('L', 'CUV', 'choosePage(direction)',
              call('CUV', 'CUC', 'getCharges(learner, page)',
                   call('CUC', 'CT', 'findCharges(learner, review, page)', ret='≤ 50 charges'),
                   ret='charges'),
              selfcall('CUV', 'updatePager(rows)'),
              ret='selected page')),
], 'U4')

# ================================================================== S1
add('S1', 'Browse and search tasks', P('VL', 'TCV', 'TP', 'TCC', 'TK'), [
    call('VL', 'TCV', 'openCatalogue(taskType)',
         call('TCV', 'TCC', 'listTasks(type, tags, page)',
              call('TCC', 'TK', 'findPublic(type, tags, page)', ret='task cards'),
              ret='featured and public tasks'),
         ret='task cards'),
    opt('reader filters by tag',
        call('VL', 'TCV', 'filter(type, tags)',
             call('TCV', 'TCC', 'listTasks(type, tags, page)',
                  call('TCC', 'TK', 'findPublic(type, tags, page)', ret='matching tasks'),
                  ret='tasks'),
             ret='matching cards or "no match"')),
    opt('reader searches by text',
        call('VL', 'TCV', 'search(text)',
             call('TCV', 'TCC', 'searchTasks(text)',
                  call('TCC', 'TK', 'findPublicByText(text)', ret='ID and text matches'),
                  ret='results'),
             ret='result list')),
    call('VL', 'TCV', 'openTask(taskId)',
         send('TCV', 'TP', 'show(taskId)',
              call('TP', 'TCC', 'getTask(taskId, viewer)',
                   call('TCC', 'TK', 'findReadable(taskId, viewer)', ret='task or none'),
                   ret='task or not found'),
              alt(('task readable', [send('TP', 'VL', 'showTask(question, diagram,\nStart Writing or Sign in)')]),
                  ('withdrawn or private', [send('TP', 'VL', 'showNotFound()')])))),
], 'S1')

# ================================================================== S2
add('S2', 'Create a practice task', P('L', 'TF', 'TAC', 'TK', 'TK2', 'TG', 'TV', new=('TK2', 'TV'),
                                        names={'TK': 'public\n:Task', 'TK2': 'new\n:Task'}), [
    loop('learner pauses while entering the question',
         call('L', 'TF', 'enterQuestion(type, text)',
              call('TF', 'TAC', 'findSimilar(text, type)',
                   call('TAC', 'TK', 'findSimilarPublic(text, type)', ret='≤ 5 similar tasks'),
                   ret='similar tasks'),
              send('TF', 'L', 'showSimilar(links, or none)'))),
    call('L', 'TF', 'submit(type, visibility,\nquestion, diagram, tags)',
         call('TF', 'TAC', 'createTask(learner, draft)',
              selfcall('TAC', 'checkLimits(learner)'),
              selfcall('TAC', 'validate(draft)'),
              opt('within limits and all fields valid',
                  create('TAC', 'TK2', '«create»(draft, author)'),
                  call('TAC', 'TK2', 'applyRevision(content, author)',
                       call('TK2', 'TG', 'findOrCreate(names)', ret='tags'),
                       create('TK2', 'TV', '«create»(number, content)'),
                       ret='saved task'),
                  note('TK2', '{task, tag links and first\nversion are saved together}', 'right')),
              ret='saved task or reasons'),
         alt(('task saved', [send('TF', 'L', 'openTaskPage(task)')]),
             ('limit reached or field invalid', [send('TF', 'L', 'showReasons(form kept)')]))),
], 'S2')

# ================================================================== S3
add('S3', 'Preview a Task 1 diagram', P('L', 'TF', 'TAC', 'DP'), [
    call('L', 'TF', 'openPreview()',
         call('TF', 'TAC', 'preparePreview(question,\nimageLink, chartCode, tags)',
              selfcall('TAC', 'chooseSource()'),
              send('TAC', 'DP', 'show(question, diagram, tags)',
                   alt(('chart code supplied', [selfcall('DP', 'runInIsolatedFrame(code)')]),
                       ('image link only', [selfcall('DP', 'loadImage(link)')])),
                   alt(('rendered', [send('DP', 'L', 'displayPreview()')]),
                       ('blank chart or image error', [send('DP', 'L', 'showUnableToRender()')]))))),
    loop('learner corrects the link or code',
         call('L', 'TF', 'editSource(source)',
              call('TF', 'TAC', 'preparePreview(question,\nimageLink, chartCode, tags)',
                   send('TAC', 'DP', 'refresh(diagram)')))),
    note('TF', '{nothing is saved until the task is submitted (S2)}', 'right'),
], 'S3')

# ================================================================== S4
add('S4a', 'Start a new workspace', P('L', 'TP', 'WC', 'TK', 'WS', 'MB', 'WB', new=('WS', 'MB', 'WB')), [
    call('L', 'TP', 'startWriting(taskId)',
         call('TP', 'WC', 'createWorkspace(taskId)',
              call('WC', 'TK', 'canBeUsedBy(learner)', ret='usable or not'),
              opt('task usable by this learner',
                  call('WC', 'TK', 'currentSnapshot()', ret='question snapshot'),
                  create('WC', 'WS', '«create»(snapshot, source task)'),
                  create('WC', 'MB', '«create»(learner, owner)'),
                  create('WC', 'WB', '«create»(position)'),
                  note('WS', '{saved together}', 'right')),
              ret='workspace or "Task unavailable"'),
         alt(('workspace created', [ref('Open a workspace (S4b)', 'L', 'MB')]),
             ('task unavailable', [send('TP', 'L', 'showUnavailable()')]))),
], 'S4-1')

add('S4b', 'Open a workspace', P('L', 'WV', 'WC', 'ELC', 'WS', 'MB', 'EL'), [
    call('L', 'WV', 'openWorkspace(workspace)',
         call('WV', 'WC', 'openWorkspace(workspace)',
              call('WC', 'WS', 'find(workspace)', ret='workspace or none'),
              call('WC', 'MB', 'roleOf(user, workspace)', ret='owner, contributor\nor none'),
              opt('workspace exists and the learner is a member',
                  call('WC', 'ELC', 'requestLease(workspace, learner)',
                       call('ELC', 'EL', 'acquire(learner)', ret='granted or holder'),
                       ret='granted or holder'),
                  opt('lease granted',
                      call('WC', 'WS', 'getDocuments()', ret='boxes, plans,\ncomments'))),
              ret='editable, waiting\nor unavailable'),
         alt(('editable', [send('WV', 'L', 'showEditor(question, documents)')]),
             ('another member holds the lease', [send('WV', 'L', 'showHolder(name)')]),
             ('deleted, not a member, or load failed', [send('WV', 'L', 'showUnavailableOrRetry()')]))),
    loop('every 10 s while the learner holds the lease',
         call('WV', 'ELC', 'renewLease(workspace)',
              call('ELC', 'EL', 'renew(member)', ret='held or lost'),
              ret='held or lost', spont=True)),
], 'S4-2')

# ================================================================== S5
add('S5', 'Time a writing session', P('L', 'ST', 'STC'), [
    call('L', 'ST', 'start(minutes)',
         call('ST', 'STC', 'start(minutes)',
              opt('minutes is a positive number',
                  selfcall('STC', 'setRemaining(minutes × 60)')),
              ret='started, or ignored'),
         ret='countdown shown'),
    par(('', [loop('every second while running and time remains',
                   send('STC', 'ST', 'showRemaining(time)', spont=True))]),
        ('', [opt('learner pauses, resumes or stops',
                  call('L', 'ST', 'changeState(action)',
                       send('ST', 'STC', 'changeState(action)')))])),
    opt('remaining time reaches zero',
        send('STC', 'ST', 'showTimeUp()', send('ST', 'L', 'alert("Time\'s up")'), spont=True),
        call('L', 'ST', 'acknowledge()',
             send('ST', 'STC', 'reset()'))),
    note('STC', '{runs in the browser; the draft stays open}', 'left'),
], 'S5')

# ================================================================== S6
add('S6a', 'Collect an expression', P('L', 'WE', 'VF', 'VC', 'VE', 'VT', new=('VE',)), [
    call('L', 'WE', 'addToVocabulary(selection)',
         call('WE', 'VF', 'open(phrase, context)',
              ret='form with phrase\nand example')),
    opt('learner types a tag',
        call('L', 'VF', 'typeTag(text)',
             call('VF', 'VC', 'suggestTags(learner, text)',
                  call('VC', 'VT', 'findOwn(learner, text)', ret='own tags'),
                  ret='suggestions'),
             ret='suggestions')),
    call('L', 'VF', 'save(example, note, tags, active)',
         call('VF', 'VC', 'saveEntry(workspace, phrase,\nexample, note, tags, active)',
              opt('workspace visible and every tag belongs to the learner',
                  create('VC', 'VE', '«create»(learner, workspace, phrase)'),
                  call('VC', 'VE', 'linkTags(tags)',
                       call('VE', 'VT', 'findOrCreate(learner, names)', ret='tags')),
                  note('VE', '{entry and tag links\nsaved together}', 'left')),
              ret='entry or error'),
         alt(('saved', [send('VF', 'L', 'close(entry)')]),
             ('rejected', [send('VF', 'L', 'showError(draft still open)')]))),
], 'S6-1')

add('S6b', 'Study vocabulary', P('L', 'DV', 'VC', 'VE'), [
    call('L', 'DV', 'openVocabulary(tags)',
         call('DV', 'VC', 'listEntries(learner, tags)',
              call('VC', 'VE', 'findByOwner(learner, tags)', ret='entries'),
              ret='entries from all workspaces'),
         ret='filtered list'),
    opt('learner includes or excludes an entry',
        call('L', 'DV', 'setActive(entry, active)',
             call('DV', 'VC', 'setActive(entry, active)',
                  call('VC', 'VE', 'setActive(active)', ret='acknowledged'),
                  ret='acknowledged or error'),
             ret='updated entry')),
    call('L', 'DV', 'study(mode)',
         call('DV', 'VC', 'startStudy(entries, mode)',
              selfcall('VC', 'selectActive(entries)'),
              ret='cards'),
         loop('each card', call('L', 'DV', 'turnCard(action)', ret='phrase, example'))),
], 'S6-2')

# ================================================================== S7
add('S7', 'Organize writing boxes', P('L', 'WE', 'WC', 'EL', 'WS', 'WB', new=('WB',)), [
    call('L', 'WE', 'requestBoxChange(change)',
         opt('fewer than 30 boxes for an add, and no change pending',
             call('WE', 'WC', 'changeBoxes(workspace, change)',
                  call('WC', 'EL', 'isHeldBy(learner)', ret='held or not'),
                  opt('lease held and change valid',
                      call('WC', 'WS', 'applyBoxChange(change)',
                           opt('add', create('WS', 'WB', '«create»(position)')),
                           selfcall('WS', 'renumberPositions()'),
                           ret='box IDs in order')),
                  ret='ordered IDs or rejection'),
             alt(('accepted', [selfcall('WE', 'mergeOrder(ids, keep local text)'),
                               send('WE', 'L', 'showNewOrder()')]),
                 ('lease lost, limit reached or box unknown', [send('WE', 'L', 'showError(order unchanged)')])))),
], 'S7')

# ================================================================== S8
add('S8a', 'Submit a review request', P('L', 'FP', 'FC', 'SB', 'PR', 'EL', 'WB', 'FJ', new=('FJ',)), [
    call('L', 'FP', 'requestReview(box, includeQuestion)',
         ref('Save the draft in order (S14a)', 'FP', 'WB'),
         opt('draft saved',
             call('FP', 'FC', 'startReview(box, includeQuestion)',
                  call('FC', 'SB', 'isActive(learner)', ret='active?'),
                  call('FC', 'PR', 'getBalance()', ret='credits'),
                  selfcall('FC', 'checkLengthAndLimits(text)'),
                  call('FC', 'EL', 'isHeldBy(learner)', ret='held?'),
                  call('FC', 'WB', 'hasActiveReview()', ret='busy?'),
                  opt('all checks pass and the box is idle',
                      call('FC', 'WB', 'snapshot()', ret='saved draft'),
                      create('FC', 'FJ', '«create»(box, draft, options)'),
                      selfsend('FC', 'processReview(jobId)')),
                  ret='job ID or reason')),
         alt(('job created', [send('FP', 'L', 'showProgress(pending)')]),
             ('save failed or request declined', [send('FP', 'L', 'showReason()')]))),
], 'S8-1')

add('S8b', 'Generate the review', P('L', 'FP', 'FC', 'FJ', 'AII', 'AIP'), [
    gate('FC', 'processReview(jobId)',
         call('FC', 'FJ', 'claim()', ret='claimed, or no\nlonger pending'),
         opt('claimed',
             loop('each pass: review, refine, format (Task 2)',
                  call('FC', 'FJ', 'recordProgress(pass)'),
                  send('FC', 'FP', 'showProgress(pass)',
                       send('FP', 'L', 'displayProgress()')),
                  loop('until a usable reply or a refusal; at most 2 attempts\nper provider, then OpenRouter for a Venice request\nif configured; a retry needs at least 60 s left',
                       call('FC', 'AII', 'requestReview(input)',
                            call('AII', 'AIP', 'generate(prompt, text)', ret='marked-up text,\ntokens'),
                            ret='reply or failure'),
                       call('FC', 'FJ', 'recordAttempt(provider,\ntokens, outcome)'))),
             alt(('usable reply from the last pass', [ref('Settle the review (S8c)', 'L', 'FJ')]),
                 ('refusal or no usable reply', [
                     call('FC', 'FJ', 'fail(reason)'),
                     send('FC', 'FP', 'showFailure(reason)',
                          send('FP', 'L', 'displayFailure()'))])))),
], 'S8-2')

add('S8c', 'Settle the review', P('L', 'WE', 'FP', 'FC', 'FJ', 'WB', 'MB', 'PR'), [
    gate('FC', 'settle(jobId, reply)',
         selfcall('FC', 'parse(markedUpText)'),
         call('FC', 'FJ', 'currentStatus()', ret='running or ended'),
         call('FC', 'WB', 'matches(snapshot)', ret='unchanged?'),
         call('FC', 'MB', 'isMember(user, workspace)', ret='member?'),
         alt(('job running, draft unchanged, requester still a member', [
                 call('FC', 'WB', 'applyReview(text,\ncomments, remark)'),
                 call('FC', 'FJ', 'billableUsage()', ret='tokens'),
                 call('FC', 'PR', 'charge(credits, reference)', ret='balance'),
                 call('FC', 'FJ', 'complete(result, credits)'),
                 note('FJ', '{checks and writes form\none transaction}', 'right'),
                 send('FC', 'WE', 'showReview(text, comments)',
                      send('WE', 'L', 'displayEdits()')),
                 send('FC', 'FP', 'showCharge(credits, balance)')]),
             ('job running; draft changed or access lost', [
                 call('FC', 'FJ', 'fail(reason)'),
                 send('FC', 'FP', 'showFailure(reason)')]),
             ('job already aborted: status and draft kept', [
                 ref('Stop an active review (S16)', 'FC', 'FJ')]))),
], 'S8-3')

# ================================================================== S9
add('S9', 'Accept or reject suggested edits', P('L', 'WE', 'ANC', 'DSC', 'EL', 'WB'), [
    call('L', 'WE', 'selectMark(passage)', ret='edit card: author,\nadded or deleted text'),
    call('L', 'WE', 'decide(changeId, decision)',
         alt(('learner confirms', [
                 call('WE', 'ANC', 'resolveChange(box, draft,\nchangeId, decision)',
                      selfcall('ANC', 'applyDecision(changeId, decision)'),
                      call('ANC', 'DSC', 'saveInOrder(document, content)',
                           selfcall('DSC', 'waitForEarlierSaves(document)'),
                           call('DSC', 'EL', 'isHeldBy(learner)', ret='held?'),
                           opt('lease held',
                               call('DSC', 'WB', 'updateContent(content)', ret='saved')),
                           ret='saved or failed'),
                      ret='revised passage,\nsave status'),
                 send('WE', 'L', 'showPassage(saved or retry)')]),
             ('learner cancels', [send('WE', 'L', 'keepMarkOpen()')]))),
], 'S9')

# ================================================================== S10
add('S10a', 'Open or start a conversation', P('L', 'CP', 'CC', 'WB', 'MB', 'CV', 'CV2', new=('CV2',), names={'CV2': 'new\n:Conversation'}), [
    call('L', 'CP', 'openChat(box)',
         call('CP', 'CC', 'listConversations(learner, box)',
              call('CC', 'WB', 'conversationsOf(learner)', ret='own conversations'),
              ret='conversations'),
         ret='conversation list'),
    alt(('learner reopens an earlier conversation', [
            call('L', 'CP', 'select(conversation)',
                 call('CP', 'CC', 'openConversation(conversation)',
                      call('CC', 'CV', 'messages(learner)', ret='messages'),
                      ret='messages'),
                 ret='earlier messages')]),
        ('learner starts a new conversation', [
            call('L', 'CP', 'newConversation()',
                 call('CP', 'CC', 'startConversation(learner, box)',
                      call('CC', 'MB', 'isMember(user, workspace)', ret='member?'),
                      opt('member', create('CC', 'CV2', '«create»(learner, box)')),
                      ret='conversation or error'),
                 ret='empty conversation')])),
], 'S10-1')

add('S10b', 'Send a question', P('L', 'CP', 'CC', 'CV', 'SB', 'PR', 'AII'), [
    call('L', 'CP', 'ask(question, attachedEdits)',
         call('CP', 'CC', 'sendQuestion(conversation,\nquestion, edits, context)',
              call('CC', 'CV', 'isOwnedBy(user)', ret='owner?'),
              call('CC', 'SB', 'isActive(learner)', ret='active?'),
              call('CC', 'CV', 'turnCount()', ret='turns'),
              selfcall('CC', 'checkLengthAndLimits(text)'),
              call('CC', 'PR', 'getBalance()', ret='credits'),
              opt('all checks pass',
                  call('CC', 'CV', 'addQuestion(question, edits, context)'),
                  ref('Stream and save the reply (S10c)', 'L', 'AII')),
              ret='complete, rejected\nor unconfirmed'),
         alt(('save confirmed', [send('CP', 'L', 'showComplete(reply, balance)')]),
             ('message too long, conversation full,\nlimit reached or credits too low', [send('CP', 'L', 'showReason()')]),
             ('connection lost before confirmation', [send('CP', 'L', 'showReloadToCheck()')]))),
], 'S10-2')

add('S10c', 'Stream and save the reply', P('L', 'CP', 'CC', 'CV', 'PR', 'AII', 'AIP'), [
    gate('CC', 'answer(conversation, question)',
         call('CC', 'CV', 'historyForReply()', ret='summary, recent\nmessages'),
         opt('older messages need summarising',
             call('CC', 'AII', 'summarise(messages)',
                  call('AII', 'AIP', 'generate(summaryPrompt)', ret='summary'),
                  ret='summary or failure')),
         call('CC', 'AII', 'streamReply(prompt)',
              call('AII', 'AIP', 'generate(prompt)',
                   loop('each part of the answer',
                        send('AIP', 'AII', 'deliverPart(text)',
                             send('AII', 'CC', 'forwardPart(text)',
                                  send('CC', 'CP', 'showPart(text)',
                                       send('CP', 'L', 'displayPart()'))))),
                   ret='end, tokens'),
              ret='reply, tokens'),
         call('CC', 'CV', 'saveReply(replyId, text,\nstatus, summary, credits)',
              call('CV', 'PR', 'charge(credits, reference)', ret='balance'),
              ret='saved, or already saved'),
         note('CV', '{reply, summary and charge saved together;\nthe same reply ID is charged only once}', 'right')),
], 'S10-3')

# ================================================================== S11
add('S11a', 'Add contributors', P('WO', 'CF', 'CBC', 'WS', 'PR', 'MB', 'NO', new=('MB', 'NO')), [
    call('WO', 'CF', 'openManage(workspace)',
         call('CF', 'CBC', 'listMembers(workspace)',
              call('CBC', 'WS', 'members()', ret='owner, contributors'),
              ret='members'),
         ret='members, places left'),
    loop('owner adds an account (at most three members)',
         call('WO', 'CF', 'searchByEmail(email)',
              call('CF', 'CBC', 'findUser(email)',
                   call('CBC', 'PR', 'findByEmail(email)', ret='account or none'),
                   ret='account or none'),
              selfcall('CF', 'addToPending(account)'),
              ret='pending list')),
    call('WO', 'CF', 'confirm()',
         call('CF', 'CBC', 'addContributors(workspace, accounts)',
              call('CBC', 'WS', 'isOwnedBy(user)', ret='owner?'),
              opt('requester owns the workspace',
                  loop('each selected account, until one fails',
                       create('CBC', 'MB', '«create»(account, contributor)'),
                       create('CBC', 'NO', '«create»(invitation, account)'),
                       note('NO', '{each pair saved together}', 'left'))),
              ret='added, or failed'),
         alt(('all added', [send('CF', 'WO', 'showMembers(updated)')]),
             ('an addition failed', [send('CF', 'WO', 'showError(retry the rest)')]))),
], 'S11-1')

add('S11b', 'Remove a contributor', P('WO', 'CF', 'CBC', 'WS', 'MB', 'NO'), [
    call('WO', 'CF', 'remove(contributor)',
         call('CF', 'CBC', 'removeContributor(workspace, member)',
              call('CBC', 'WS', 'isOwnedBy(user)', ret='owner?'),
              opt('requester owns the workspace',
                  call('CBC', 'NO', 'withdrawInvitation(workspace, member)'),
                  destroy('CBC', 'MB')),
              ret='updated members'),
         ret='updated list'),
    note('MB', '{an ordinary removed member loses\naccess, even with the link}', 'left'),
], 'S11-2')

# ================================================================== S12
add('S12', 'Return to saved work', P('L', 'DV', 'DC', 'WS', 'TK', 'PP', 'VE'), [
    call('L', 'DV', 'openTab(tab)',
         call('DV', 'DC', 'getList(learner, tab)',
              alt(('copy from the last few seconds', [selfcall('DC', 'reuseCopy(tab)')]),
                  ('same list already requested', [selfcall('DC', 'joinRequest(tab)')]),
                  ('otherwise', [
                      selfcall('DC', 'checkSameAccount(learner)'),
                      alt(('My Writing', [call('DC', 'WS', 'findForMember(learner)', ret='owned and shared')]),
                          ('My Questions', [call('DC', 'TK', 'findByCreator(learner)', ret='own tasks'),
                                            call('DC', 'PP', 'findByProposer(learner)', ret='own proposals')]),
                          ('Vocabulary', [call('DC', 'VE', 'findByOwner(learner, tags)', ret='entries')]))])),
              ret='list or error'),
         alt(('list loaded', [send('DV', 'L', 'showList(items, or empty)')]),
             ('first load failed', [send('DV', 'L', 'showError(Retry)')]),
             ('refresh failed', [send('DV', 'L', 'keepPreviousList()')]))),
    loop('each other tab, after the visible list loads',
         send('DV', 'DC', 'preload(learner, tab)', spont=True)),
    call('L', 'DV', 'select(item)',
         ref('Open a workspace (S4b) or a task page (S1)', 'L', 'DC')),
], 'S12')

# ================================================================== S13
add('S13', 'Draft and save a plan', P('L', 'PE', 'DSC', 'EL', 'PB'), [
    call('L', 'PE', 'selectNote(plan)', ret='editable Markdown'),
    loop('while the learner types',
         call('L', 'PE', 'type(text)',
              selfcall('PE', 'restartDelay(1.2 s)'))),
    opt('1.2 s without typing, or the learner leaves the note',
        selfsend('PE', 'saveNote()',
                 call('PE', 'DSC', 'saveInOrder(document, content)',
                      selfcall('DSC', 'waitForEarlierSaves(document)'),
                      call('DSC', 'EL', 'isHeldBy(learner)', ret='held?'),
                      opt('lease held',
                          call('DSC', 'PB', 'updateContent(content)', ret='saved')),
                      ret='saved or failed'),
                 alt(('saved', [send('PE', 'L', 'showFormattedOutline()')]),
                     ('failed', [send('PE', 'L', 'showRetry(text kept)')])))),
], 'S13')

# ================================================================== S14
add('S14a', 'Save edits in order', P('L', 'WE', 'DSC', 'EL', 'WB'), [
    loop('while the learner edits',
         call('L', 'WE', 'edit(box, text)',
              opt('1.5 s pause, or focus leaves the box',
                  send('WE', 'DSC', 'queueSave(document, content)',
                       selfcall('DSC', 'waitForEarlierSaves(document)'),
                       call('DSC', 'EL', 'isHeldBy(learner)', ret='held?'),
                       call('DSC', 'WB', 'updateContent(content)', ret='saved or rejected'),
                       alt(('saved, and no newer edit is queued', [selfcall('DSC', 'clearUnsaved(document)')]),
                           ('rejected or failed', [selfcall('DSC', 'keepUnsaved(document)')])),
                       send('DSC', 'WE', 'showSaveStatus(status)'))))),
    note('DSC', '{saves of one document are sent in order;\ndifferent documents save independently}', 'right'),
], 'S14-1')

add('S14b', 'Leave the workspace', P('L', 'WV', 'WE', 'DSC', 'ELC', 'EL', 'WB'), [
    call('L', 'WV', 'leave()',
         call('WV', 'WE', 'flushEdits()',
              send('WE', 'DSC', 'queueSave(document, content)')),
         call('WV', 'ELC', 'leaveWorkspace(workspace)',
              call('ELC', 'DSC', 'awaitSaves(workspace)', ret='unsaved writes'),
              call('ELC', 'EL', 'isHeldBy(learner)', ret='held?'),
              loop('each unsaved write', call('ELC', 'WB', 'updateContent(content)')),
              call('ELC', 'EL', 'release()'),
              note('EL', '{one transaction: a rejected write undoes\nthis request only and keeps the lease;\nearlier saves stay committed}', 'left'),
              ret='released, or error'),
         opt('the final save failed', selfcall('WV', 'logFailure()')),
         send('WV', 'L', 'exitWorkspace()')),
], 'S14-2')

# ================================================================== S15
add('S15', 'Read notifications', P('L', 'NI', 'NC', 'NO', 'AN'), [
    call('L', 'NI', 'openInbox()',
         call('NI', 'NC', 'getNotices(learner, page)',
              call('NC', 'NO', 'unreadCount(learner)', ret='count'),
              call('NC', 'NO', 'findRecent(learner, page)', ret='notices'),
              ret='count, notices'),
         ret='unread count and notices,\nor empty inbox'),
    alt(('learner selects a notice', [
            call('L', 'NI', 'select(notice)',
                 call('NI', 'NC', 'markRead(learner, notice)',
                      call('NC', 'NO', 'markRead(learner)', ret='read')),
                 alt(('announcement', [
                         call('NI', 'NC', 'openAnnouncement(id)',
                              call('NC', 'AN', 'findForRecipient(learner)', ret='title, body,\nor unavailable'),
                              ret='announcement')]),
                     ('invitation, request or decision', [
                         ref('Open the linked workspace (S4b) or task page (S1)', 'L', 'NC')])))]),
        ('learner marks every notice as read', [
            call('L', 'NI', 'markAllRead()',
                 call('NI', 'NC', 'markAllRead(learner)',
                      call('NC', 'NO', 'markAllRead(learner)', ret='done')),
                 ret='count = 0')])),
], 'S15')

# ================================================================== S16
add('S16', 'Stop an active review', P('L', 'FP', 'FC', 'FJ', 'PR'), [
    call('L', 'FP', 'stopReview()',
         call('FP', 'FC', 'cancelReview(jobId)',
              call('FC', 'FJ', 'cancel(requester)', ret='aborted, or unchanged if\nfinished or not the requester\'s'),
              ret='acknowledged')),
    opt('a worker was running the job; the worker\'s next\nstatus check finds the job aborted',
        call('FC', 'FJ', 'billableUsage()', ret='tokens already used', spont=True),
        call('FC', 'PR', 'charge(credits, reference)', ret='balance', spont=True),
        call('FC', 'FJ', 'settleCancelled(credits)', ret='', spont=True)),
    send('FC', 'FP', 'showOutcome(status)',
         alt(('aborted', [send('FP', 'L', 'unlockEditor()')]),
             ('review finished first', [send('FP', 'L', 'showCompletedReview()')])), spont=True),
], 'S16')

# ================================================================== R1
add('R1', 'Review a shared draft', P('WCO', 'WE', 'CTY', 'ANC', 'CM', 'DSC', new=('CM',)), [
    ref('Open a workspace (S4b): the contributor holds the lease', 'WCO', 'DSC'),
    call('WCO', 'WE', 'selectPassage(range)', ret='Comment option'),
    call('WCO', 'WE', 'addComment()',
         selfcall('WE', 'markPassage(box, quote)'),
         send('WE', 'CTY', 'openComposer(quote)')),
    alt(('contributor writes and saves the comment', [
            call('WCO', 'CTY', 'saveComment(text)',
                 call('CTY', 'ANC', 'addComment(box, passage, text)',
                      create('ANC', 'CM', '«create»(author, box, quote, text)'),
                      call('ANC', 'DSC', 'saveInOrder(document, content)', ret='saved or failed'),
                      ret='comment or failure'),
                 alt(('saved', [send('CTY', 'WCO', 'showComment(author, passage)')]),
                     ('comment not saved', [send('CTY', 'WE', 'removeMark(passage)'),
                                            send('CTY', 'WCO', 'showError()')])))]),
        ('contributor cancels', [
            call('WCO', 'CTY', 'cancel()',
                 send('CTY', 'WE', 'removeMark(passage)'))])),
], 'R1')

# ================================================================== R2
add('R2', 'Take over editing', P('WO', 'WV', 'WC', 'ELC', 'WS', 'EL', 'WV2', names={'WV2': 'contributor\n:WorkspaceView'}), [
    ref('Open a workspace (S4b): a contributor holds the lease', 'WO', 'EL'),
    call('WO', 'WV', 'takeOver()',
         call('WV', 'ELC', 'takeOver(workspace)',
              call('ELC', 'WS', 'isOwnedBy(user)', ret='owner?'),
              opt('requester owns the workspace',
                  call('ELC', 'EL', 'assignTo(owner)', ret='previous holder'),
                  send('ELC', 'WV2', 'leaseTaken(owner)',
                       selfcall('WV2', 'showWaiting(owner)'))),
              ret='lease or refusal'),
         alt(('lease obtained', [
                 call('WV', 'WC', 'loadDocuments(workspace)',
                      call('WC', 'WS', 'getDocuments()', ret='last saved version'),
                      ret='documents'),
                 send('WV', 'WO', 'showEditor(documents)')]),
             ('refused', [send('WV', 'WO', 'showError()')]))),
    opt('the contributor\'s view missed the notice',
        call('WV2', 'ELC', 'renewLease(workspace)',
             call('ELC', 'EL', 'renew(member)', ret='lost'),
             ret='lost', spont=True)),
], 'R2')

# ================================================================== T1
add('T1a', 'Edit a task', P('LA', 'TP', 'TF', 'TRC', 'TK', 'TG', 'TV', new=('TV',)), [
    call('LA', 'TP', 'edit(task)',
         send('TP', 'TF', 'open(currentTask)',
              send('TF', 'LA', 'showDraft(prefilled)'))),
    call('LA', 'TF', 'save(question, tags,\ndiagram, visibility)',
         call('TF', 'TRC', 'reviseTask(task, user, draft)',
              call('TRC', 'TK', 'isEditableBy(user)', ret='author or admin?'),
              selfcall('TRC', 'validate(draft)'),
              selfcall('TRC', 'checkLimits(user, task)'),
              opt('permitted, valid and within the limits',
                  call('TRC', 'TK', 'applyRevision(content, author)',
                       call('TK', 'TG', 'findOrCreate(names)', ret='tags'),
                       create('TK', 'TV', '«create»(number, content)'),
                       ret='revised task'),
                  note('TG', '{task, tags and version\nsaved together}', 'right')),
              ret='revised task or reasons'),
         alt(('saved', [send('TF', 'TP', 'showRevision(task, history)',
                             send('TP', 'LA', 'display()'))]),
             ('refused', [send('TF', 'LA', 'showReasons(draft kept)')]))),
], 'T1-1')

add('T1b', 'Restore an earlier version', P('LA', 'TP', 'TRC', 'TK', 'TG', 'TV', new=('TV',)), [
    call('LA', 'TP', 'openHistory(task)',
         call('TP', 'TRC', 'getHistory(task)',
              call('TRC', 'TK', 'versions()', ret='versions'),
              ret='versions'),
         ret='version history'),
    call('LA', 'TP', 'restore(version)',
         call('TP', 'TRC', 'restoreVersion(task, user, version)',
              call('TRC', 'TK', 'isEditableBy(user)', ret='author or admin?'),
              call('TRC', 'TK', 'versionContent(version)', ret='content, or not\nthis task\'s version'),
              selfcall('TRC', 'checkLimits(user, task)'),
              opt('permitted and the version belongs to this task',
                  call('TRC', 'TK', 'applyRevision(content, author)',
                       call('TK', 'TG', 'findOrCreate(names)', ret='tags'),
                       create('TK', 'TV', '«create»(number, content)'),
                       ret='revised task')),
              ret='revised task or reason'),
         ret='question and history,\nor error'),
], 'T1-2')

# ================================================================== T2
add('T2', 'Propose a task correction', P('L', 'TP', 'TF', 'TPC', 'TK', 'PP', 'NO', new=('PP', 'NO')), [
    call('L', 'TP', 'proposeUpdate(task)',
         send('TP', 'TF', 'open(currentTask)',
              send('TF', 'L', 'showDraft(prefilled)'))),
    call('L', 'TF', 'sendRequest(question,\ntags, diagram)',
         call('TF', 'TPC', 'submitProposal(task, learner, draft)',
              call('TPC', 'TK', 'isReadableBy(user)', ret='readable?'),
              call('TPC', 'TK', 'isEditableBy(user)', ret='own task?'),
              call('TPC', 'TK', 'proposalsBy(learner)', ret='pending, total,\nlast time'),
              selfcall('TPC', 'validate(draft)'),
              selfcall('TPC', 'checkLimits(user)'),
              opt('eligible, nothing pending, valid, same task type',
                  create('TPC', 'PP', '«create»(draft, proposer)'),
                  create('TPC', 'NO', '«create»(update request, author)'),
                  note('PP', '{saved together; the task is unchanged}', 'right')),
              ret='pending proposal\nor reason'),
         alt(('sent', [send('TF', 'TP', 'showRequestStatus(status)')]),
             ('refused', [send('TF', 'L', 'showReason(draft kept)')]))),
], 'T2')

# ================================================================== T3
add('T3', 'Accept or decline a task change', P('LA', 'TP', 'TPC', 'TRC', 'PP', 'TK', 'NO', new=('NO',)), [
    call('LA', 'TP', 'openRequest(proposal)',
         call('TP', 'TPC', 'getProposal(proposal)',
              call('TPC', 'PP', 'details()', ret='content, base version'),
              ret='differences'),
         ret='proposed changes'),
    call('LA', 'TP', 'decide(decision)',
         call('TP', 'TPC', 'decide(proposal, reviewer, decision)',
              call('TPC', 'TK', 'isEditableBy(user)', ret='author or admin?'),
              selfcall('TPC', 'checkLimits(user)'),
              call('TPC', 'PP', 'isPending()', ret='pending?'),
              opt('permitted and still pending',
                  alt(('accept', [
                          call('TPC', 'TRC', 'applyProposal(task, proposal)',
                               call('TRC', 'TK', 'applyRevision(content, author)', ret='revised task'),
                               ret='revised task'),
                          call('TPC', 'PP', 'accept(reviewer)')]),
                      ('decline', [call('TPC', 'PP', 'decline(reviewer)')])),
                  create('TPC', 'NO', '«create»(decision, proposer)'),
                  note('TK', '{one transaction: a failure\nleaves the proposal pending}', 'left')),
              ret='decision or error'),
         ret='decision, refreshed task'),
], 'T3')

# ================================================================== P1
add('P1', 'Check AI usage and failed requests', P('AD', 'URV', 'URC', 'PR', 'AIC'), [
    call('AD', 'URV', 'chooseRange(range)',
         call('URV', 'URC', 'getSummary(admin, range)',
              call('URC', 'PR', 'isAdmin()', ret='admin?'),
              opt('administrator',
                  call('URC', 'AIC', 'summarise(range)', ret='calls, tokens and\nfailures per provider\nand user'),
                  call('URC', 'AIC', 'failuresByReason(range)', ret='failure breakdown')),
              ret='summary or Forbidden'),
         alt(('summary', [send('URV', 'AD', 'showSummary(chart, totals)')]),
             ('no calls in range', [send('URV', 'AD', 'showNoActivity()')]),
             ('not an administrator', [send('URV', 'AD', 'showForbidden()')]))),
    opt('administrator focuses on a provider or user',
        call('AD', 'URV', 'selectScope(scope)',
             call('URV', 'URC', 'getTimeSeries(range, scope)',
                  call('URC', 'AIC', 'countOverTime(range, scope)', ret='series'),
                  ret='series'),
             ret='chart for scope')),
    call('AD', 'URV', 'openRequests(filters)',
         call('URV', 'URC', 'listCalls(range, filters)',
              call('URC', 'AIC', 'find(range, filters)', ret='calls'),
              selfcall('URC', 'groupByReviewJob(calls)'),
              ret='jobs with attempts'),
         ret='status and duration\nof each call'),
], 'P1')

# ================================================================== P2
add('P2', 'Publish an announcement', P('AD', 'AF', 'AC', 'PR', 'AN', 'NO', new=('AN', 'NO')), [
    call('AD', 'AF', 'compose(title, body)', ret='preview'),
    opt('specific people',
        call('AD', 'AF', 'findRecipients(query)',
             call('AF', 'AC', 'findUsers(query)',
                  call('AC', 'PR', 'search(query)', ret='accounts'),
                  ret='accounts'),
             ret='selected recipients')),
    call('AD', 'AF', 'send()',
         selfcall('AF', 'validateDraft()'),
         ret='confirm: N recipients'),
    alt(('administrator confirms', [
            call('AD', 'AF', 'confirm()',
                 call('AF', 'AC', 'publish(sender, title,\nbody, audience)',
                      call('AC', 'PR', 'isAdmin()', ret='admin?'),
                      opt('administrator, valid draft, at least one recipient',
                          create('AC', 'AN', '«create»(title, body, audience)'),
                          loop('each recipient',
                               create('AC', 'NO', '«create»(announcement, recipient)')),
                          call('AC', 'AN', 'setRecipientCount(n)'),
                          note('AN', '{saved together}', 'right')),
                      ret='recipient count\nor error'),
                 ret='delivered to N,\nor error (draft kept)')]),
        ('administrator cancels', [call('AD', 'AF', 'cancel()', ret='draft kept')])),
], 'P2')

# ================================================================== P3
add('P3', 'Observe a workspace for support', P('AD', 'WV', 'WC', 'ELC', 'PR', 'WS', 'MB', 'EL'), [
    call('AD', 'WV', 'openFromJobList(workspace)',
         call('WV', 'WC', 'openWorkspace(workspace)',
              call('WC', 'WS', 'find(workspace)', ret='workspace or none'),
              call('WC', 'MB', 'roleOf(user, workspace)', ret='none'),
              call('WC', 'PR', 'isAdmin()', ret='admin?'),
              opt('administrator who is not a member',
                  call('WC', 'ELC', 'peekHolder(workspace)',
                       call('ELC', 'EL', 'holder()', ret='holder or vacant'),
                       ret='holder or vacant'),
                  call('WC', 'WS', 'getDocuments()', ret='boxes, plans,\ncomments')),
              ret='read-only view,\nor denied'),
         alt(('administrator', [send('WV', 'AD', 'showReadOnly(documents,\nholder, no controls)')]),
             ('neither member nor administrator', [send('WV', 'AD', 'showDenied()')]))),
    loop('while observing: a member saves a change',
         send('WC', 'WV', 'showChange(document)', spont=True,
              ),
         ),
], 'P3')
