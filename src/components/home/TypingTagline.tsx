'use client'

import { useEffect, useState } from 'react'

// The homepage headline, typed out letter by letter; the "Band 9" box
// pops in once the rest is done.
export default function TypingTagline() {
  // Type only the prefix; the "Band 9" box pops in afterward.
  const prefix = 'From First Line to '
  const [count, setCount] = useState(0)
  const typed = count >= prefix.length

  useEffect(() => {
    if (count >= prefix.length) return
    const t = setTimeout(() => setCount((c: number) => c + 1), 55)
    return () => clearTimeout(t)
  }, [count])

  return (
    <>
      {prefix.slice(0, count)}
      {!typed && <span className="text-lavender" style={{ animation: 'blink 0.9s step-end infinite' }}>|</span>}
      {typed && (
        <span
          className="inline-block align-middle bg-bright-yellow text-black border-[3px] border-black px-3 py-0.5"
          style={{ animation: 'band9Pop 0.55s cubic-bezier(0.34,1.56,0.64,1) both' }}
        >
          Band 9
        </span>
      )}
    </>
  )
}
