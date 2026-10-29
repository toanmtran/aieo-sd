export type TagKind = 'year' | 'location' | 'book' | 'chart-type' | 'diagram-type' | 'regular'

const CHART_TYPE_WORDS = ['chart', 'charts', 'graph', 'graphs', 'table', 'tables']
const DIAGRAM_TYPE_WORDS = ['map', 'maps', 'process', 'processes']

export function getTagKind(name: string): TagKind {
  const trimmed = name.trim().toLowerCase()
  if (/^(19|20)\d{2}$/.test(trimmed)) return 'year'
  if (trimmed.startsWith('@') && trimmed.length > 1) return 'location'
  if (/^cambridge \d{1,3}$/.test(trimmed)) return 'book'
  if (CHART_TYPE_WORDS.some(w => trimmed.includes(w))) return 'chart-type'
  if (DIAGRAM_TYPE_WORDS.some(w => trimmed.includes(w))) return 'diagram-type'
  return 'regular'
}

// Neubrutalism tag chips — solid palette fill + black border. Consumers add
// `border-2` for the border width; this returns the fill, text, and border color.
export function tagKindChipClass(kind: TagKind): string {
  switch (kind) {
    case 'year':
    case 'book':
      return 'bg-teal text-white border-black'
    case 'location':
      return 'bg-lavender text-black border-black'
    case 'chart-type':
    case 'diagram-type':
      return 'bg-golden-yellow text-black border-black'
    default:
      return 'bg-white text-black border-black'
  }
}

