-- ═══════════════════════════════════════════════════════════
-- Migration 027: Planning Boxes (per-project markdown plan notes)
-- Each project has its own Plan tab with up to 10 planning boxes
-- stored as markdown. Members can edit like writing boxes.
-- ═══════════════════════════════════════════════════════════

create table if not exists public.planning_boxes (
  id uuid default uuid_generate_v4() primary key,
  project_id uuid references public.projects(id) on delete cascade not null,
  box_order int not null default 0,
  content_md text default '',
  created_at timestamptz default now() not null,
  updated_at timestamptz default now() not null
);

create index if not exists idx_planning_boxes_project on public.planning_boxes(project_id);

alter table public.planning_boxes enable row level security;

create policy "Plan boxes viewable by project members" on public.planning_boxes for select using (
  exists (
    select 1 from public.projects p
    where p.id = project_id
    and (
      p.creator_id = auth.uid()
      or exists (select 1 from public.project_contributors pc where pc.project_id = p.id and pc.user_id = auth.uid())
    )
  )
);

create policy "Members can insert plan boxes" on public.planning_boxes for insert with check (
  exists (
    select 1 from public.projects p
    where p.id = project_id
    and (
      p.creator_id = auth.uid()
      or exists (select 1 from public.project_contributors pc where pc.project_id = p.id and pc.user_id = auth.uid())
    )
  )
);

create policy "Members can update plan boxes" on public.planning_boxes for update using (
  exists (
    select 1 from public.projects p
    where p.id = project_id
    and (
      p.creator_id = auth.uid()
      or exists (select 1 from public.project_contributors pc where pc.project_id = p.id and pc.user_id = auth.uid())
    )
  )
);

create policy "Members can delete plan boxes" on public.planning_boxes for delete using (
  exists (
    select 1 from public.projects p
    where p.id = project_id
    and (
      p.creator_id = auth.uid()
      or exists (select 1 from public.project_contributors pc where pc.project_id = p.id and pc.user_id = auth.uid())
    )
  )
);

create trigger planning_boxes_updated_at before update on public.planning_boxes
  for each row execute function update_updated_at();

-- ── Table-level grants ────────────────────────────────────────────────────────
-- Planning boxes are only meaningful to authenticated workspace members; anon
-- users have no path to view or modify them (RLS enforces membership on top).
-- service_role needs ALL to support admin operations and realtime relay.
grant select, insert, update, delete on table public.planning_boxes to authenticated;
grant all                             on table public.planning_boxes to service_role;

alter publication supabase_realtime add table public.planning_boxes;
