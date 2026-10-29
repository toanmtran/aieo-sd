-- ═══════════════════════════════════════════════════════════
-- Migration 025: Per-user remarks on writing boxes
-- Each workspace member (owner + contributors) may create at most
-- ONE remark per writing box. Remarks are editable only by their
-- author. Only workspace members can create or modify remarks.
-- ═══════════════════════════════════════════════════════════

create table if not exists public.writing_box_remarks (
  id uuid default uuid_generate_v4() primary key,
  writing_box_id uuid references public.writing_boxes(id) on delete cascade not null,
  author_id uuid references public.profiles(id) on delete cascade not null,
  text text not null default '',
  created_at timestamptz default now() not null,
  updated_at timestamptz default now() not null,
  -- Enforce: at most one remark per (box, user). This caps any box
  -- at exactly N remarks where N = workspace member count (≤3).
  unique (writing_box_id, author_id)
);

create index if not exists idx_writing_box_remarks_box on public.writing_box_remarks(writing_box_id);
create index if not exists idx_writing_box_remarks_author on public.writing_box_remarks(author_id);

alter table public.writing_box_remarks enable row level security;

-- Viewable by all workspace members (owner + contributors)
create policy "Remarks viewable by project members" on public.writing_box_remarks for select using (
  exists (
    select 1 from public.writing_boxes wb
    join public.projects p on p.id = wb.project_id
    where wb.id = writing_box_remarks.writing_box_id
    and (
      p.creator_id = auth.uid()
      or exists (
        select 1 from public.project_contributors pc
        where pc.project_id = p.id and pc.user_id = auth.uid()
      )
    )
  )
);

-- Only workspace members may insert, and only as themselves
create policy "Members can create own remark" on public.writing_box_remarks for insert with check (
  auth.uid() = author_id
  and exists (
    select 1 from public.writing_boxes wb
    join public.projects p on p.id = wb.project_id
    where wb.id = writing_box_id
    and (
      p.creator_id = auth.uid()
      or exists (
        select 1 from public.project_contributors pc
        where pc.project_id = p.id and pc.user_id = auth.uid()
      )
    )
  )
);

-- Only the author may update their own remark, and they must still be a member
create policy "Author can update own remark" on public.writing_box_remarks for update using (
  author_id = auth.uid()
  and exists (
    select 1 from public.writing_boxes wb
    join public.projects p on p.id = wb.project_id
    where wb.id = writing_box_remarks.writing_box_id
    and (
      p.creator_id = auth.uid()
      or exists (
        select 1 from public.project_contributors pc
        where pc.project_id = p.id and pc.user_id = auth.uid()
      )
    )
  )
) with check (
  author_id = auth.uid()
);

-- Only the author may delete their own remark
create policy "Author can delete own remark" on public.writing_box_remarks for delete using (
  author_id = auth.uid()
);

create trigger writing_box_remarks_updated_at before update on public.writing_box_remarks
  for each row execute function update_updated_at();

-- ── Table-level grants ────────────────────────────────────────────────────────
-- Remarks are only meaningful to authenticated workspace members; anon users
-- have no path to view or modify them (RLS enforces membership separately).
-- service_role needs ALL to support admin operations and realtime relay.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.writing_box_remarks TO authenticated;
GRANT ALL                            ON TABLE public.writing_box_remarks TO service_role;

-- Enable realtime so cross-user updates sync live
alter publication supabase_realtime add table public.writing_box_remarks;
