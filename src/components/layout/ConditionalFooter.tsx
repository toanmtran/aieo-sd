'use client'

import { useAuth } from '@/components/auth/AuthProvider'

export default function ConditionalFooter() {
  const { user } = useAuth()
  if (user) return <div className="h-10" />
  return (
    <footer className="relative z-[1] border-t-[3px] border-black bg-lavender py-6 text-center">
      <p className="text-xs font-bold text-black flex items-center justify-center gap-1.5">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/></svg>
        aieo.space.info@gmail.com
      </p>
    </footer>
  )
}
