import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Under Maintenance — Aieo',
  description: 'Aieo is temporarily down for maintenance. Please come back later.',
}

// Always render fresh — never cache a maintenance response.
export const dynamic = 'force-dynamic'

export default function MaintenancePage() {
  return (
    <div className="flex min-h-[calc(100vh-5rem)] items-center justify-center px-6 py-16">
      <div className="w-full max-w-lg border-2 border-black bg-white p-8 sm:p-12 text-center shadow-[6px_6px_0_0_#000]">
        <div className="mx-auto mb-6 flex h-20 w-20 items-center justify-center border-2 border-black bg-[#FED238] shadow-[4px_4px_0_0_#000]">
          <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#000" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
          </svg>
        </div>

        <h1
          className="text-3xl sm:text-4xl font-extrabold text-black"
          style={{ fontFamily: "'Bricolage Grotesque', sans-serif" }}
        >
          Under Maintenance
        </h1>

        <p className="mt-4 text-base font-medium text-[#242423]">
          Aieo is temporarily offline while we make some improvements.
          Please come back later — thanks for your patience.
        </p>

        <div className="mt-8 inline-flex items-center gap-2 border-2 border-black bg-[#E7F192] px-4 py-2 text-sm font-bold text-black shadow-[2px_2px_0_0_#000]">
          <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#DC341E]" />
          We&apos;ll be back soon
        </div>

        <p className="mt-8 text-xs font-bold text-[#242423]">
          Questions? aieo.space.info@gmail.com
        </p>
      </div>
    </div>
  )
}
