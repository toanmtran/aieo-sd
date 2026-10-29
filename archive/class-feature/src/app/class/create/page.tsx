'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { useAuth } from '@/components/auth/AuthProvider'
import { useToast } from '@/components/ui/Toast'
import SignInButton from '@/components/auth/SignInButton'
import UserSearchInput, { type UserResult } from '@/components/ui/UserSearchInput'

export default function CreateClassPage() {
  const { user, loading: authLoading } = useAuth()
  const router = useRouter()
  const { toast } = useToast()
  const supabase = createClient()

  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [coTeacher, setCoTeacher] = useState<UserResult | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const handleSubmit = async () => {
    if (!user) return
    if (!name.trim()) { toast('Please enter a class name', 'error'); return }

    setSubmitting(true)

    const { data, error } = await supabase
      .from('classes')
      .insert({
        name: name.trim(),
        description: description.trim(),
        creator_id: user.id,
      })
      .select()
      .single()

    if (error || !data) {
      toast('Failed to create class', 'error')
      setSubmitting(false)
      return
    }

    // Add creator as teacher
    await supabase.from('class_members').insert({
      class_id: data.id,
      user_id: user.id,
      role: 'teacher',
    })

    // Optionally add co-teacher
    if (coTeacher) {
      const { error: coErr } = await supabase.from('class_members').insert({
        class_id: data.id,
        user_id: coTeacher.id,
        role: 'teacher',
      })
      if (coErr) {
        toast('Class created but could not add co-teacher', 'error')
      }
    }

    toast('Class created!')
    router.push(`/class/${data.id}`)
  }

  if (!authLoading && !user) {
    return (
      <div className="page-container pt-16 max-w-lg mx-auto text-center">
        <h1 className="text-2xl font-bold mb-4">Sign in to create a class</h1>
        <SignInButton />
      </div>
    )
  }

  return (
    <div className="page-container pt-8 pb-20 max-w-2xl mx-auto">
      <div style={{ animation: 'fadeUp 0.7s cubic-bezier(0.25, 1, 0.5, 1) both' }}>
        <div className="flex items-center gap-3 mb-8">
          <button onClick={() => router.back()} className="text-dim hover:text-text transition-colors">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/>
            </svg>
          </button>
          <h1 className="text-xl font-bold">Create a Class</h1>
        </div>

        <div className="space-y-6">
          <div>
            <label className="input-label">Class Name</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. IELTS Writing — Band 7+"
              className="input-field"
              maxLength={100}
            />
          </div>

          <div>
            <label className="input-label">Description (optional)</label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Brief description for your students…"
              className="input-field"
              rows={3}
            />
          </div>

          {/* Co-teacher field */}
          <div>
            <label className="input-label">Co-Teacher (optional)</label>
            <p className="text-xs text-dim mb-3">
              Add one other teacher to this class. They can assign tasks and view student work, but cannot add/remove students or delete the class.
            </p>
            {coTeacher ? (
              <div className="flex items-center gap-3 px-3 py-2.5 rounded-lg bg-[rgba(255,255,255,0.04)] border border-[rgba(255,255,255,0.08)]">
                {coTeacher.avatar_url ? (
                  <img src={coTeacher.avatar_url} alt="" className="w-7 h-7 rounded-full shrink-0" referrerPolicy="no-referrer" />
                ) : (
                  <div className="w-7 h-7 rounded-full bg-[rgba(239,157,106,0.2)] flex items-center justify-center text-xs text-amber font-bold shrink-0">
                    {(coTeacher.display_name || coTeacher.email)[0]?.toUpperCase()}
                  </div>
                )}
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-text truncate">{coTeacher.display_name || coTeacher.email}</p>
                  <p className="text-xs text-dim truncate">{coTeacher.email}</p>
                </div>
                <span className="badge badge-amber text-[10px] shrink-0">Co-Teacher</span>
                <button
                  onClick={() => setCoTeacher(null)}
                  className="text-dim hover:text-[#e76a6a] transition-colors p-1 shrink-0"
                  title="Remove co-teacher"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
                  </svg>
                </button>
              </div>
            ) : (
              <UserSearchInput
                excludeIds={user ? [user.id] : []}
                placeholder="Search by email…"
                onSelect={(u) => setCoTeacher(u)}
                variant="field"
              />
            )}
          </div>

          <div className="glass-card-flat p-5">
            <h3 className="text-sm font-semibold text-text mb-2">How classes work</h3>
            <ul className="text-sm text-dim space-y-2 leading-relaxed">
              <li className="flex items-start gap-2">
                <span className="text-teal mt-0.5">•</span>
                You&apos;ll be the primary teacher — you can add/remove students and delete the class
              </li>
              <li className="flex items-start gap-2">
                <span className="text-teal mt-0.5">•</span>
                A co-teacher can assign tasks and view student work (max 1)
              </li>
              <li className="flex items-start gap-2">
                <span className="text-teal mt-0.5">•</span>
                Add students by their Google email after creating the class
              </li>
              <li className="flex items-start gap-2">
                <span className="text-teal mt-0.5">•</span>
                Students start work on assigned tasks — both teachers are auto-added to each workspace
              </li>
            </ul>
          </div>

          <div className="flex gap-3 pt-4">
            <button onClick={() => router.back()} className="btn-ghost">Cancel</button>
            <button
              onClick={handleSubmit}
              disabled={submitting || !name.trim()}
              className="btn-primary flex-1"
            >
              {submitting ? 'Creating…' : 'Create Class'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
