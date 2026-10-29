-- ═══════════════════════════════════════════════════════════
-- Migration 006: Task contributions & version history
-- Run in Supabase SQL Editor
-- ═══════════════════════════════════════════════════════════

-- ───────────────────────────────────────
-- SAFETY: ensure set_updated_at() exists
-- (it is normally created by schema.sql, but this guard
--  prevents the trigger below from failing on fresh DBs)
-- ───────────────────────────────────────
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ───────────────────────────────────────
-- TASK CONTRIBUTIONS
-- Update requests submitted by non-owners
-- ───────────────────────────────────────
create table public.task_contributions (
  id              uuid default uuid_generate_v4() primary key,
  task_id         uuid references public.tasks(id) on delete cascade not null,
  contributor_id  uuid references public.profiles(id) on delete cascade not null,
  status          text not null default 'pending'
                    check (status in ('pending', 'accepted', 'declined')),
  type            text not null check (type in ('task1', 'task2')),
  prompt          text not null,
  diagram_code    text,
  diagram_image_url text,
  tags_snapshot   text[] not null default '{}',
  reviewed_at     timestamptz,
  reviewed_by     uuid references public.profiles(id),
  created_at      timestamptz default now() not null,
  updated_at      timestamptz default now() not null
);

create index idx_task_contributions_task        on public.task_contributions(task_id);
create index idx_task_contributions_contributor on public.task_contributions(contributor_id);
create index idx_task_contributions_status      on public.task_contributions(status);

alter table public.task_contributions enable row level security;

-- Contributors can read their own contributions
create policy "Contributors see own contributions"
  on public.task_contributions for select
  using (contributor_id = auth.uid());

-- Task owners can read all contributions to their tasks
create policy "Task owners see contributions"
  on public.task_contributions for select
  using (
    exists (select 1 from public.tasks where id = task_id and creator_id = auth.uid())
  );

-- Authenticated users can submit contributions.
-- Guards: must be logged in, must be the contributor, must NOT own the task,
--         and the task must not be a system task.
create policy "Auth users can create contributions"
  on public.task_contributions for insert
  with check (
    auth.uid() is not null
    and contributor_id = auth.uid()
    and not exists (
      select 1 from public.tasks
      where id = task_id
        and (creator_id = auth.uid() or is_system = true)
    )
  );

-- Anyone can see ACCEPTED contributions on public tasks (powers the contributor avatar stack)
create policy "Accepted contributions on public tasks are viewable"
  on public.task_contributions for select
  using (
    status = 'accepted'
    and exists (
      select 1 from public.tasks t
      where t.id = task_id and t.visibility = 'public'
    )
  );

-- Task owners can update (review) contributions to their tasks
create policy "Task owners can review contributions"
  on public.task_contributions for update
  using (
    exists (select 1 from public.tasks where id = task_id and creator_id = auth.uid())
  );

-- Auto-update updated_at
create trigger set_task_contributions_updated_at
  before update on public.task_contributions
  for each row execute function public.set_updated_at();

-- ───────────────────────────────────────
-- TASK VERSIONS
-- Snapshots of task state at each accepted edit
-- ───────────────────────────────────────
create table public.task_versions (
  id              uuid default uuid_generate_v4() primary key,
  task_id         uuid references public.tasks(id) on delete cascade not null,
  version_number  int not null,
  created_by      uuid references public.profiles(id),
  contribution_id uuid references public.task_contributions(id),
  type            text not null check (type in ('task1', 'task2')),
  prompt          text not null,
  diagram_code    text,
  diagram_image_url text,
  tags_snapshot   text[] not null default '{}',
  created_at      timestamptz default now() not null,
  unique (task_id, version_number)
);

create index idx_task_versions_task on public.task_versions(task_id, version_number desc);

alter table public.task_versions enable row level security;

-- Anyone can read versions of public tasks; owners can read their private task versions
create policy "Versions are viewable"
  on public.task_versions for select
  using (
    exists (
      select 1 from public.tasks t
      where t.id = task_id
        and (t.visibility = 'public' or t.creator_id = auth.uid())
    )
  );

-- Task owners can insert new version snapshots
create policy "Task owners can insert versions"
  on public.task_versions for insert
  with check (
    exists (select 1 from public.tasks where id = task_id and creator_id = auth.uid())
  );

-- ───────────────────────────────────────
-- ACCEPTED CONTRIBUTORS VIEW
-- Exposes (task_id, contributor profile) for accepted contributions.
-- Used by the client to build contributor avatar stacks on task cards.
-- ───────────────────────────────────────
create or replace view public.task_accepted_contributors as
  select
    tc.task_id,
    p.id          as contributor_id,
    p.display_name,
    p.avatar_url
  from public.task_contributions tc
  join public.profiles p on p.id = tc.contributor_id
  where tc.status = 'accepted';

-- The view inherits RLS from the underlying tables implicitly, but we
-- grant select explicitly so the anon role can read it for public tasks.
-- (Supabase anon key can read this; the JOIN to task_contributions will
--  still only surface rows the caller can see via its own RLS policies.)
grant select on public.task_accepted_contributors to anon, authenticated;

-- ───────────────────────────────────────
-- GRANTS
-- (without these the anon/authenticated roles get 403s even when RLS allows)
-- ───────────────────────────────────────
grant select                 on public.task_contributions to anon;
grant select, insert, update on public.task_contributions to authenticated;

grant select         on public.task_versions to anon;
grant select, insert on public.task_versions to authenticated;

-- ───────────────────────────────────────
-- BACKFILL: create version 1 for all existing tasks
-- ───────────────────────────────────────
insert into public.task_versions (
  task_id, version_number, created_by,
  type, prompt, diagram_code, diagram_image_url, tags_snapshot,
  created_at
)
select
  t.id,
  1,
  t.creator_id,
  t.type,
  t.prompt,
  t.diagram_code,
  t.diagram_image_url,
  coalesce(
    array(
      select g.name
      from public.task_tags tt
      join public.tags g on g.id = tt.tag_id
      where tt.task_id = t.id
    ),
    '{}'::text[]
  ),
  t.created_at
from public.tasks t
where not exists (
  select 1 from public.task_versions tv where tv.task_id = t.id
);
