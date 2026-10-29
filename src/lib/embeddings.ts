/**
 * Generates a 384-dim semantic embedding by calling the Supabase `embed` Edge Function,
 * which uses the built-in free `gte-small` model — no API key, no cost.
 */
export async function getEmbedding(text: string): Promise<number[]> {
  const url = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/embed`
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
      apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    },
    body: JSON.stringify({ input: text }),
  })

  if (!res.ok) {
    throw new Error(`embed function returned ${res.status}: ${await res.text()}`)
  }

  const { embedding } = await res.json()
  return embedding as number[]
}

/** Format a number[] as a pgvector literal string */
export function toVectorLiteral(embedding: number[]): string {
  return `[${embedding.join(',')}]`
}
