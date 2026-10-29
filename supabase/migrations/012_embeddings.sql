-- Enable pgvector extension (free on Supabase)
create extension if not exists vector;

-- Add embedding column to tasks (all-MiniLM-L6-v2 outputs 384 dimensions)
alter table public.tasks add column if not exists embedding vector(384);

-- HNSW index for fast cosine similarity search
create index if not exists idx_tasks_embedding
  on public.tasks using hnsw (embedding vector_cosine_ops);

-- RPC: find semantically similar tasks via cosine similarity
create or replace function find_similar_tasks(
  query_embedding vector(384),
  task_type text,
  match_count int default 5,
  similarity_threshold float default 0.25
)
returns table (
  id uuid,
  short_id text,
  type text,
  prompt text,
  visibility text,
  like_count int,
  is_system boolean,
  similarity float
)
language sql stable
security definer
as $$
  select
    t.id,
    t.short_id,
    t.type,
    t.prompt,
    t.visibility,
    t.like_count,
    t.is_system,
    1 - (t.embedding <=> query_embedding) as similarity
  from public.tasks t
  where t.visibility = 'public'
    and t.type = task_type
    and t.embedding is not null
    and 1 - (t.embedding <=> query_embedding) > similarity_threshold
  order by t.embedding <=> query_embedding
  limit match_count;
$$;

-- Grant execute to roles used by Supabase client (anon = unauthenticated, authenticated = logged-in)
grant execute on function find_similar_tasks(vector, text, int, float) to anon, authenticated;

-- Allow the service role to update the embedding column (used by the task creation API)
grant update (embedding) on public.tasks to service_role;
