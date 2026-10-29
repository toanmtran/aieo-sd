'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'


function CopyBlock({ accent, promptUrl }: { accent: 'teal' | 'amber'; promptUrl: string }) {
  const [copied, setCopied] = useState(false)
  const [content, setContent] = useState<string | null>(null)

  useEffect(() => {
    fetch(promptUrl).then(r => r.text()).then(setContent)
  }, [promptUrl])

  async function handleCopy() {
    if (!content) return
    await navigator.clipboard.writeText(content)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const isTeal = accent === 'teal'
  const idleBg = isTeal ? 'bg-teal text-white' : 'bg-golden-yellow text-black'

  return (
    <button
      onClick={handleCopy}
      disabled={!content}
      className={`inline-flex items-center gap-2 px-5 py-2.5 border-2 border-black text-base font-extrabold shadow-nb-sm transition-all disabled:opacity-40 disabled:cursor-not-allowed ${
        copied ? 'bg-bright-yellow text-black' : idleBg
      } ${content ? 'hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-nb active:translate-x-0 active:translate-y-0 active:shadow-none' : ''}`}
    >
      {!content ? (
        <span className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
      ) : copied ? (
        <>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
            <polyline points="20 6 9 17 4 12" />
          </svg>
          Copied!
        </>
      ) : (
        <>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
            <rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
          </svg>
          Copy Prompt
        </>
      )}
    </button>
  )
}

function Step({ n, accent, children }: { n: number; accent: 'teal' | 'amber'; children: React.ReactNode }) {
  const isTeal = accent === 'teal'
  return (
    <li className="flex gap-3">
      <span className={`shrink-0 w-7 h-7 border-2 border-black text-sm font-extrabold flex items-center justify-center ${
        isTeal ? 'bg-teal text-white' : 'bg-golden-yellow text-black'
      }`}>{n}</span>
      <span className="text-base font-medium text-dark-gray leading-relaxed pt-0.5">{children}</span>
    </li>
  )
}

export default function DiagramInstructionsPage() {
  return (
    <div className="page-container pt-8 pb-24 max-w-3xl mx-auto" style={{ animation: 'fadeUp 0.7s cubic-bezier(0.25,1,0.5,1) both' }}>

      <Link
        href="/task/create"
        className="link-underline inline-flex items-center gap-2 text-sm font-extrabold text-black mb-8"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
          <line x1="19" y1="12" x2="5" y2="12" /><polyline points="12 19 5 12 12 5" />
        </svg>
        Back to Create Task
      </Link>

      <h1 className="text-3xl sm:text-4xl font-extrabold text-black mb-3">How to Create Diagram Code</h1>
      <p className="text-base font-medium text-dark-gray leading-relaxed mb-12">
        Use Claude, Gemini, or ChatGPT to generate the code.
      </p>

      {/* ── Task 1 ─────────────────────────────────────────── */}
      {/* Task 2 illustration support is hidden for now — the section was removed. */}
      <section className="border-2 border-black bg-white shadow-nb p-6 sm:p-8">
        <div className="flex items-center gap-3 mb-6">
          <span className="badge badge-teal">Task 1</span>
          <h2 className="text-2xl font-extrabold text-black">Diagram Code</h2>
        </div>

        <ol className="space-y-4 mb-7">
          <Step n={1} accent="teal">
            Copy the prompt below and paste it into a new chat.
          </Step>
          <Step n={2} accent="teal">
            Include your <strong className="font-extrabold text-black">chart image</strong> and send.
          </Step>
          <Step n={3} accent="teal">
            Paste the generated HTML into the <strong className="font-extrabold text-black">Diagram Code</strong> field.
          </Step>
          <Step n={4} accent="teal">
            Preview. If it doesn&apos;t look right, refine your instructions—e.g.,{' '}
            <em className="font-semibold text-black">&ldquo;use a single legend,&rdquo;</em>{' '}
            <em className="font-semibold text-black">&ldquo;change the title to X,&rdquo;</em> or{' '}
            <em className="font-semibold text-black">&ldquo;set the second bar&apos;s value to Y.&rdquo;</em>—or try a different AI.
          </Step>
          <Step n={5} accent="teal">
            For maps or process diagrams, use the <strong className="font-extrabold text-black">Image URL</strong> field instead.
          </Step>
        </ol>

        <CopyBlock accent="teal" promptUrl="/prompts/task1-diagram.txt" />
      </section>

    </div>
  )
}
