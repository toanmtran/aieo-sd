-- ═══════════════════════════════════════════════════════════
-- Migration 005: Tags system
-- Run in Supabase SQL Editor
-- ═══════════════════════════════════════════════════════════

-- ───────────────────────────────────────
-- TAGS
-- ───────────────────────────────────────
create table public.tags (
  id uuid default uuid_generate_v4() primary key,
  name text unique not null,
  task_count int not null default 0,
  created_at timestamptz default now() not null
);

-- Indexes: fast prefix/contains searches and sorting by popularity
create index idx_tags_name on public.tags using btree (name text_pattern_ops);
create index idx_tags_task_count on public.tags(task_count desc);

alter table public.tags enable row level security;
create policy "Tags viewable by everyone" on public.tags for select using (true);
create policy "Auth users can create tags" on public.tags for insert with check (auth.uid() is not null);
-- Needed for upsert (on conflict do update) to work via the user's client
create policy "Auth users can update tags" on public.tags for update using (auth.uid() is not null);

-- ───────────────────────────────────────
-- TASK TAGS (junction)
-- ───────────────────────────────────────
create table public.task_tags (
  task_id uuid references public.tasks(id) on delete cascade not null,
  tag_id  uuid references public.tags(id)  on delete cascade not null,
  primary key (task_id, tag_id)
);

create index idx_task_tags_task on public.task_tags(task_id);
create index idx_task_tags_tag  on public.task_tags(tag_id);

alter table public.task_tags enable row level security;
create policy "Task tags viewable by everyone" on public.task_tags for select using (true);
create policy "Task creator can add task tags" on public.task_tags for insert with check (
  exists (select 1 from public.tasks where id = task_id and creator_id = auth.uid())
);
create policy "Task creator can remove task tags" on public.task_tags for delete using (
  exists (select 1 from public.tasks where id = task_id and creator_id = auth.uid())
);

-- ───────────────────────────────────────
-- TRIGGERS: keep task_count in sync
-- ───────────────────────────────────────
create or replace function public.tag_count_inc() returns trigger as $$
begin
  update public.tags set task_count = task_count + 1 where id = new.tag_id;
  return new;
end;
$$ language plpgsql security definer;

create or replace function public.tag_count_dec() returns trigger as $$
begin
  update public.tags set task_count = greatest(task_count - 1, 0) where id = old.tag_id;
  return old;
end;
$$ language plpgsql security definer;

create trigger on_task_tag_insert after insert on public.task_tags
  for each row execute function public.tag_count_inc();

create trigger on_task_tag_delete after delete on public.task_tags
  for each row execute function public.tag_count_dec();

-- ───────────────────────────────────────
-- SEED: insert tag names first (safe, no FK deps)
-- ───────────────────────────────────────
insert into public.tags (name) values
  ('bar chart'),
  ('combo chart'),
  ('line graph'),
  ('internet'),
  ('pie chart'),
  ('customer'),
  ('news'),
  ('media'),
  ('crime'),
  ('community service'),
  ('environment'),
  ('government')
on conflict (name) do nothing;

-- ───────────────────────────────────────
-- SEED: link system tasks to tags
-- Each insert is guarded with WHERE EXISTS so it silently
-- skips if the system task UUID is not present in this DB.
-- ───────────────────────────────────────
insert into public.task_tags (task_id, tag_id)
  select t.id, g.id
  from public.tasks t
  cross join public.tags g
  where t.id = 'a0000001-0000-0000-0000-000000000001'
    and g.name in ('bar chart', 'combo chart', 'line graph')
on conflict do nothing;

insert into public.task_tags (task_id, tag_id)
  select t.id, g.id
  from public.tasks t
  cross join public.tags g
  where t.id = 'a0000001-0000-0000-0000-000000000002'
    and g.name in ('line graph', 'internet')
on conflict do nothing;

insert into public.task_tags (task_id, tag_id)
  select t.id, g.id
  from public.tasks t
  cross join public.tags g
  where t.id = 'a0000001-0000-0000-0000-000000000003'
    and g.name in ('pie chart', 'customer')
on conflict do nothing;

insert into public.task_tags (task_id, tag_id)
  select t.id, g.id
  from public.tasks t
  cross join public.tags g
  where t.id = 'a0000001-0000-0000-0000-000000000004'
    and g.name in ('news', 'media')
on conflict do nothing;

insert into public.task_tags (task_id, tag_id)
  select t.id, g.id
  from public.tasks t
  cross join public.tags g
  where t.id = 'a0000001-0000-0000-0000-000000000005'
    and g.name in ('crime', 'community service')
on conflict do nothing;

insert into public.task_tags (task_id, tag_id)
  select t.id, g.id
  from public.tasks t
  cross join public.tags g
  where t.id = 'a0000001-0000-0000-0000-000000000006'
    and g.name in ('environment', 'government')
on conflict do nothing;

-- Recalculate task_count to match actual junction rows
update public.tags t
set task_count = (
  select count(*) from public.task_tags tt where tt.tag_id = t.id
);
