import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS })
  }

  try {
    const { input } = await req.json()
    if (!input || typeof input !== 'string') {
      return new Response(JSON.stringify({ error: 'input required' }), {
        status: 400,
        headers: { ...CORS, 'Content-Type': 'application/json' },
      })
    }

    // Built-in Supabase AI — free, no API key, runs on Supabase infrastructure
    // gte-small outputs 384-dimensional embeddings (matches our vector(384) column)
    const session = new Supabase.ai.Session('gte-small')
    const embedding = await session.run(input.trim(), {
      mean_pool: true,
      normalize: true,
    })

    return new Response(JSON.stringify({ embedding: Array.from(embedding) }), {
      headers: { ...CORS, 'Content-Type': 'application/json' },
    })
  } catch (e) {
    console.error('[embed]', e)
    return new Response(JSON.stringify({ error: String(e) }), {
      status: 500,
      headers: { ...CORS, 'Content-Type': 'application/json' },
    })
  }
})
