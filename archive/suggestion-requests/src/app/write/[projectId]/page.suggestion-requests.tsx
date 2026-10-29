// Suggestion requests, as they were in src/app/write/[projectId]/page.tsx
// (plus the pieces that had moved to src/components/workspace/ReviewBox.tsx,
// src/components/workspace/types.ts and src/lib/editor-text.ts). Excerpts,
// not a runnable module.

// ─── Types ────────────────────────────────────────────────────────────────────
export interface SuggestionBoxSnap {
  box_id: string
  box_order: number
  title: string
  content_html: string  // with sg-add/sg-del spans
  is_modified: boolean
  is_new: boolean
  remarks: BoxRemark[]
}

export interface SuggestionRequest {
  id: string
  project_id: string
  contributor_id: string
  contributor_name: string
  contributor_email: string
  contributor_avatar: string
  boxes_snapshot: SuggestionBoxSnap[]
  status: 'pending' | 'accepted' | 'declined' | 'partial'
  created_at: string
  reviewed_at: string | null
}

// ─── Applying a suggestion ───────────────────────────────────────────────────
/** Apply tracked changes to an HTML string: keep sg-add content, remove sg-del content */
export function applyTrackedChangesToHtml(html: string): string {
  const div = document.createElement('div')
  div.innerHTML = html
  div.querySelectorAll('.sg-del').forEach(el => el.remove())
  div.querySelectorAll('.sg-add').forEach(el => {
    const par = el.parentNode!
    while (el.firstChild) par.insertBefore(el.firstChild, el)
    el.remove()
  })
  return div.innerHTML
}

// ─── ReviewBox ────────────────────────────────────────────────────────────────
export default function ReviewBox({ snap, checked, onToggle }: {
  snap: SuggestionBoxSnap
  checked: boolean
  onToggle: () => void
}) {
  const hasChanges = snap.is_modified || snap.is_new

  return (
    <div style={{ position: 'relative', marginBottom: 4 }}>
      {/* Red/green dot indicator */}
      {hasChanges && (
        <div style={{ position: 'absolute', left: -6, top: 20, width: 12, height: 12, borderRadius: '50%', background: snap.is_new ? 'var(--color-teal)' : 'var(--color-red)', border: '2px solid var(--color-black)', zIndex: 10 }} />
      )}

      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
        {/* Checkbox */}
        <div onClick={onToggle} style={{ flexShrink: 0, marginTop: 18, cursor: 'pointer' }}>
          <div style={{ width: 18, height: 18, borderRadius: 4, border: '2px solid var(--color-black)', background: checked ? 'var(--color-pink)' : 'var(--color-white)', display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'background 0.15s' }}>
            {checked && <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#000" strokeWidth="3" strokeLinecap="round"><polyline points="20 6 9 17 4 12"/></svg>}
          </div>
        </div>

        {/* Box content */}
        <div className="ws-nb-group" style={{ flex: 1, opacity: checked ? 1 : 0.4, transition: 'opacity 0.2s' }}>
          {snap.title && <div style={{ fontSize: 11, color: 'var(--dim)', padding: '4px 12px', letterSpacing: '1px', textTransform: 'uppercase' }}>{snap.title}</div>}
          <div className="ws-notebook" style={{ pointerEvents: 'none', minHeight: 80 }}>
            <div className="ws-ed-area">
              <div className="ws-ed" style={{ pointerEvents: 'none' }} dangerouslySetInnerHTML={{ __html: snap.content_html || '' }} />
            </div>
          </div>
          {snap.is_new && <div style={{ fontSize: 10, color: 'var(--teal)', padding: '2px 12px 6px', fontWeight: 600, letterSpacing: '1px' }}>NEW BOX</div>}
          {snap.remarks && snap.remarks.length > 0 && (
            <div style={{ paddingBottom: 6 }}>
              {snap.remarks.map(r => (
                <div key={r.id} className="ws-remark-container" style={{ pointerEvents: 'none' }}>
                  <div className="ws-remark-connector" />
                  <div className="ws-remark-box">
                    {r.author_id && (
                      <div className="ws-remark-head">
                        <div className="ws-remark-badge" title={r.author_name}>
                          {r.author_avatar
                            ? <img src={r.author_avatar} alt={r.author_name} />
                            : <span>{(r.author_name || '?').charAt(0).toUpperCase()}</span>}
                        </div>
                        <span className="ws-remark-author">{r.author_name}</span>
                      </div>
                    )}
                    <div className="ws-remark-text ws-remark-md" dangerouslySetInnerHTML={{ __html: renderMarkdown(r.text) }} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

// ─── Page state ───────────────────────────────────────────────────────────────
  const [suggestions, setSuggestions] = useState<SuggestionRequest[]>([])
  const [viewingSuggestion, setViewingSuggestion] = useState<SuggestionRequest | null>(null)
  const [reviewChecks, setReviewChecks] = useState<Record<string, boolean>>({})
  const [sendingsuggestion, setSendingsuggestion] = useState(false)

// ─── Loading (in loadContent, alongside the vocabulary) ──────────────────────
        supabase
          .from('suggestion_requests')
          .select('*')
          .eq('project_id', projectId)
          .order('created_at', { ascending: false }),
      setSuggestions(sugRes.data || [])

// ─── Actions ──────────────────────────────────────────────────────────────────
  // ── Suggestion requests ────────────────────────────────────────────────────
  const sendSuggestions = useCallback(async () => {
    if (!project || !user || isOwner) return
    setSendingsuggestion(true)

    const snap: SuggestionBoxSnap[] = boxes.map(box => {
      const edEl = document.querySelector(`[data-gid="${box.id}"] .ws-ed`) as HTMLElement | null
      const html = edEl ? edEl.innerHTML : (box.content_html || '')
      const savedRemarks = boxRemarks[box.id] || []
      const isModified = html.includes('sg-add') || html.includes('sg-del')
        || savedRemarks.length > 0 || boxRemarkDirtyRef.current.has(box.id)
      return {
        box_id: box.id,
        box_order: box.box_order,
        title: box.title || '',
        content_html: html,
        is_modified: isModified,
        is_new: false,
        remarks: savedRemarks,
      }
    })

    const myProfile = members.find(m => m.user_id === user.id)

    await supabase.from('suggestion_requests').insert({
      project_id: project.id,
      contributor_id: user.id,
      contributor_name: myProfile?.display_name || myProfile?.email || '',
      contributor_email: myProfile?.email || '',
      contributor_avatar: myProfile?.avatar_url || '',
      boxes_snapshot: snap,
      status: 'pending',
    })

    const { data: sug } = await supabase.from('suggestion_requests').select('*').eq('project_id', project.id).order('created_at', { ascending: false })
    setSuggestions(sug || [])
    setSendingsuggestion(false)
  }, [project, user, isOwner, boxes, members, supabase, boxRemarks])

  function reviewSuggestion(s: SuggestionRequest) {
    const checks: Record<string, boolean> = {}
    s.boxes_snapshot.forEach(b => { checks[b.box_id] = true })
    setReviewChecks(checks)
    setViewingSuggestion(s)
  }

  const acceptSuggestion = useCallback(async () => {
    if (!viewingSuggestion) return
    const snap = viewingSuggestion.boxes_snapshot
    const allChecked = snap.every(b => reviewChecks[b.box_id])

    for (const b of snap) {
      if (!reviewChecks[b.box_id]) continue
      const cleanHtml = applyTrackedChangesToHtml(b.content_html)
      await supabase.from('writing_boxes').update({ content_html: cleanHtml }).eq('id', b.box_id)
    }

    const status = allChecked ? 'accepted' : 'partial'
    await supabase.from('suggestion_requests').update({ status, reviewed_at: new Date().toISOString() }).eq('id', viewingSuggestion.id)

    const { data: wb } = await supabase.from('writing_boxes').select('*').eq('project_id', project!.id).order('box_order', { ascending: true })
    if (wb) setBoxes(wb)
    const { data: sug } = await supabase.from('suggestion_requests').select('*').eq('project_id', project!.id).order('created_at', { ascending: false })
    setSuggestions(sug || [])
    setViewingSuggestion(null)
  }, [viewingSuggestion, reviewChecks, project, supabase])

  const declineSuggestion = useCallback(async (id: string) => {
    await supabase.from('suggestion_requests').update({ status: 'declined', reviewed_at: new Date().toISOString() }).eq('id', id)
    const { data: sug } = await supabase.from('suggestion_requests').select('*').eq('project_id', project!.id).order('created_at', { ascending: false })
    setSuggestions(sug || [])
    if (viewingSuggestion?.id === id) setViewingSuggestion(null)
  }, [project, viewingSuggestion, supabase])

// ─── The review screen (in the left pane, in place of the boxes) ─────────────
        {/* Boxes — or suggestion review */}
        {viewingSuggestion ? (
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
            {/* Review banner */}
            <div style={{ flexShrink: 0, padding: '10px 20px', background: 'var(--color-golden-yellow)', borderBottom: '2px solid var(--color-black)', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 800, color: 'var(--color-black)' }}>Reviewing suggestion</div>
                <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-black)' }}>from {viewingSuggestion.contributor_name || viewingSuggestion.contributor_email} · {new Date(viewingSuggestion.created_at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</div>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <button onClick={() => setConfirmModal({ open: true, title: 'Accept selected suggestions?', message: 'This will apply the tracked changes in checked boxes.', onConfirm: acceptSuggestion })}
                  style={{ fontSize: 12, padding: '6px 12px', background: 'var(--color-teal)', color: 'var(--color-white)', border: '2px solid var(--color-black)', borderRadius: 6, cursor: 'pointer', fontWeight: 800 }}>
                  Accept Checked
                </button>
                <button onClick={() => setConfirmModal({ open: true, title: 'Decline this suggestion?', message: undefined, onConfirm: () => declineSuggestion(viewingSuggestion.id), danger: true })}
                  style={{ fontSize: 12, padding: '6px 12px', background: 'var(--color-red)', color: 'var(--color-white)', border: '2px solid var(--color-black)', borderRadius: 6, cursor: 'pointer', fontWeight: 800 }}>
                  Decline
                </button>
                <button onClick={() => setViewingSuggestion(null)}
                  style={{ fontSize: 12, padding: '6px 12px', background: 'var(--color-white)', color: 'var(--color-black)', border: '2px solid var(--color-black)', borderRadius: 6, cursor: 'pointer', fontWeight: 800 }}>
                  Exit
                </button>
              </div>
            </div>
            {/* Check all/none */}
            <div style={{ flexShrink: 0, padding: '6px 20px', display: 'flex', gap: 10, fontSize: 11, color: 'var(--dim)' }}>
              <button onClick={() => { const c: Record<string,boolean> = {}; viewingSuggestion.boxes_snapshot.forEach(b => { c[b.box_id] = true }); setReviewChecks(c) }} style={{ background: 'none', border: 'none', color: 'var(--dim)', cursor: 'pointer', fontSize: 11, textDecoration: 'underline' }}>Check all</button>
              <button onClick={() => { const c: Record<string,boolean> = {}; viewingSuggestion.boxes_snapshot.forEach(b => { c[b.box_id] = false }); setReviewChecks(c) }} style={{ background: 'none', border: 'none', color: 'var(--dim)', cursor: 'pointer', fontSize: 11, textDecoration: 'underline' }}>Uncheck all</button>
            </div>
            {/* Review boxes */}
            <div style={{ flex: 1, overflowY: 'auto', padding: '16px 32px 60px' }}>
              {viewingSuggestion.boxes_snapshot.map(snap => (
                <ReviewBox
                  key={snap.box_id}
                  snap={snap}
                  checked={reviewChecks[snap.box_id] ?? true}
                  onToggle={() => setReviewChecks(prev => ({ ...prev, [snap.box_id]: !prev[snap.box_id] }))}
                />
              ))}
            </div>
          </div>
        ) : (
