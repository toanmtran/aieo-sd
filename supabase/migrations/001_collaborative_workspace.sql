-- ═══════════════════════════════════════════════════════════
-- Migration 001: Collaborative Workspace Features
-- Run in Supabase SQL Editor after schema.sql
-- ═══════════════════════════════════════════════════════════

-- ───────────────────────────────────────
-- Add Yjs binary state to writing_boxes
-- Stores base64-encoded Y.Doc state for persistence across sessions
-- ───────────────────────────────────────
alter table public.writing_boxes
  add column if not exists yjs_state text default null,
  add column if not exists version bigint not null default 0;

-- ───────────────────────────────────────
-- Add cursor color to profiles
-- Deterministically assigned, persisted for consistency
-- ───────────────────────────────────────
alter table public.profiles
  add column if not exists cursor_color text default null;

-- ───────────────────────────────────────
-- Comments: add threading + resolution
-- ───────────────────────────────────────
alter table public.comments
  add column if not exists parent_id uuid references public.comments(id) on delete cascade default null,
  add column if not exists resolved boolean not null default false,
  add column if not exists resolved_by uuid references public.profiles(id) on delete set null default null,
  add column if not exists resolved_at timestamptz default null;

create index if not exists idx_comments_parent on public.comments(parent_id);
create index if not exists idx_comments_resolved on public.comments(resolved);

-- ───────────────────────────────────────
-- Track Changes: store pending suggestions
-- Each suggestion = one proposed edit (insert or delete)
-- Tied to a writing_box, has an author, and can be accepted/rejected
-- ───────────────────────────────────────
create table if not exists public.suggestions (
  id uuid default uuid_generate_v4() primary key,
  writing_box_id uuid references public.writing_boxes(id) on delete cascade not null,
  author_id uuid references public.profiles(id) on delete cascade not null,
  suggestion_type text not null check (suggestion_type in ('insert', 'delete', 'format')),
  quoted_text text not null default '',
  replacement_text text not null default '',
  status text not null default 'pending' check (status in ('pending', 'accepted', 'rejected')),
  resolved_by uuid references public.profiles(id) on delete set null default null,
  resolved_at timestamptz default null,
  created_at timestamptz default now() not null,
  updated_at timestamptz default now() not null
);

create index if not exists idx_suggestions_box on public.suggestions(writing_box_id);
create index if not exists idx_suggestions_status on public.suggestions(status);
alter table public.suggestions enable row level security;

create policy "Suggestions viewable by project members" on public.suggestions for select using (
  exists (
    select 1 from public.writing_boxes wb
    join public.projects p on p.id = wb.project_id
    where wb.id = suggestions.writing_box_id
    and (
      p.creator_id = auth.uid()
      or exists (select 1 from public.project_contributors pc where pc.project_id = p.id and pc.user_id = auth.uid())
    )
  )
);

create policy "Members can create suggestions" on public.suggestions for insert with check (
  auth.uid() = author_id and
  exists (
    select 1 from public.writing_boxes wb
    join public.projects p on p.id = wb.project_id
    where wb.id = writing_box_id
    and (
      p.creator_id = auth.uid()
      or exists (select 1 from public.project_contributors pc where pc.project_id = p.id and pc.user_id = auth.uid())
    )
  )
);

create policy "Members can resolve suggestions" on public.suggestions for update using (
  exists (
    select 1 from public.writing_boxes wb
    join public.projects p on p.id = wb.project_id
    where wb.id = suggestions.writing_box_id
    and (
      p.creator_id = auth.uid()
      or exists (select 1 from public.project_contributors pc where pc.project_id = p.id and pc.user_id = auth.uid())
    )
  )
);

create policy "Author can delete own suggestion" on public.suggestions for delete using (
  author_id = auth.uid()
);

create trigger suggestions_updated_at before update on public.suggestions
  for each row execute function update_updated_at();

-- ───────────────────────────────────────
-- Enable realtime for new tables
-- ───────────────────────────────────────
alter publication supabase_realtime add table public.suggestions;
