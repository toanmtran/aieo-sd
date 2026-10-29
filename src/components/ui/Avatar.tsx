// A person's round picture, or the first letter of their name on a colored
// disc when they have none. Google pictures only load without a referrer.
export default function Avatar({ name, src, size = 28, color = 'var(--color-pink)', textColor = 'var(--color-black)', bordered = true }: {
  name: string
  src?: string | null
  size?: number
  /** Background behind the initial. */
  color?: string
  textColor?: string
  /** The 2px black ring; off where a stack draws its own. */
  bordered?: boolean
}) {
  return (
    <span
      style={{
        width: size, height: size, borderRadius: '50%', overflow: 'hidden', flexShrink: 0,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: color, border: bordered ? '2px solid var(--color-black)' : 'none',
        fontSize: Math.round(size * 0.4), fontWeight: 800, color: textColor, lineHeight: 1,
      }}
    >
      {src
        ? <img src={src} alt="" referrerPolicy="no-referrer" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
        : (name || '?').charAt(0).toUpperCase()}
    </span>
  )
}
