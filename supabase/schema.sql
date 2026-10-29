-- ═══════════════════════════════════════════════════════════
-- AIEO Database Schema v2 (CORRECTED)
-- Run this ONCE in Supabase SQL Editor
-- ═══════════════════════════════════════════════════════════

create extension if not exists "uuid-ossp";

-- Grant schema access to Supabase roles (required for all table-level grants to work)
grant usage on schema public to anon, authenticated, service_role;
grant all privileges on all tables in schema public to service_role;
grant all privileges on all sequences in schema public to service_role;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;

-- Table-level grants for anon + authenticated
-- (RLS policies still control row visibility; these allow the roles to talk to the tables at all)
alter default privileges in schema public grant select on tables to anon;
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public grant usage on sequences to anon, authenticated;

-- ───────────────────────────────────────
-- SHORT ID: 4-char alphanumeric (36^4 = 1,679,616 combos)
-- Uses a-z + 0-9 (no confusing chars like l/1/0/o)
-- ───────────────────────────────────────
create or replace function generate_short_id(len int default 4)
returns text as $$
declare
  chars text := 'abcdefghjkmnpqrstuvwxyz23456789';
  result text := '';
  i int;
begin
  for i in 1..len loop
    result := result || substr(chars, floor(random() * length(chars) + 1)::int, 1);
  end loop;
  return result;
end;
$$ language plpgsql;

-- ───────────────────────────────────────
-- PROFILES
-- ───────────────────────────────────────
create table public.profiles (
  id uuid references auth.users on delete cascade primary key,
  email text unique not null,
  display_name text not null default '',
  avatar_url text default '',
  created_at timestamptz default now() not null
);
alter table public.profiles enable row level security;
create policy "Profiles viewable by everyone" on public.profiles for select using (true);
create policy "Users can insert own profile" on public.profiles for insert with check (auth.uid() = id);
create policy "Users can update own profile" on public.profiles for update using (auth.uid() = id);

create or replace function public.handle_new_user()
returns trigger as $$
begin
  insert into public.profiles (id, email, display_name, avatar_url)
  values (
    new.id, new.email,
    coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', split_part(new.email, '@', 1)),
    coalesce(new.raw_user_meta_data->>'avatar_url', new.raw_user_meta_data->>'picture', '')
  );
  return new;
end;
$$ language plpgsql security definer;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ───────────────────────────────────────
-- TASKS (4-char short_id)
-- ───────────────────────────────────────
create table public.tasks (
  id uuid default uuid_generate_v4() primary key,
  short_id text unique not null default generate_short_id(4),
  creator_id uuid references public.profiles(id) on delete set null,
  type text not null check (type in ('task1', 'task2')),
  prompt text not null,
  diagram_code text,
  diagram_image_url text,
  visibility text not null default 'public' check (visibility in ('public', 'private')),
  is_system boolean not null default false,
  like_count int not null default 0,
  created_at timestamptz default now() not null,
  updated_at timestamptz default now() not null
);

create index idx_tasks_short_id on public.tasks(short_id);
create index idx_tasks_visibility on public.tasks(visibility);
create index idx_tasks_type on public.tasks(type);
create index idx_tasks_creator on public.tasks(creator_id);
create index idx_tasks_likes on public.tasks(like_count desc);

alter table public.tasks add column search_vector tsvector
  generated always as (to_tsvector('english', coalesce(prompt, '') || ' ' || coalesce(short_id, ''))) stored;
create index idx_tasks_search on public.tasks using gin(search_vector);

alter table public.tasks enable row level security;
-- Note: Task RLS Policies moved to the bottom to avoid relation reference errors

-- ───────────────────────────────────────
-- TASK LIKES (one per user per task)
-- ───────────────────────────────────────
create table public.task_likes (
  task_id uuid references public.tasks(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete cascade,
  created_at timestamptz default now() not null,
  primary key (task_id, user_id)
);
alter table public.task_likes enable row level security;
create policy "Likes viewable by everyone" on public.task_likes for select using (true);
create policy "Auth users can like" on public.task_likes for insert with check (auth.uid() = user_id);
create policy "Users can unlike own" on public.task_likes for delete using (auth.uid() = user_id);

-- Auto-increment/decrement like_count
create or replace function update_like_count_inc() returns trigger as $$
begin
  update public.tasks set like_count = like_count + 1 where id = new.task_id;
  return new;
end;
$$ language plpgsql security definer;

create or replace function update_like_count_dec() returns trigger as $$
begin
  update public.tasks set like_count = greatest(like_count - 1, 0) where id = old.task_id;
  return old;
end;
$$ language plpgsql security definer;

create trigger on_like_insert after insert on public.task_likes
  for each row execute function update_like_count_inc();
create trigger on_like_delete after delete on public.task_likes
  for each row execute function update_like_count_dec();

-- ───────────────────────────────────────
-- FEATURED TASKS (configurable set of IDs)
-- ───────────────────────────────────────
create table public.featured_tasks (
  id serial primary key,
  task_id uuid references public.tasks(id) on delete cascade not null,
  display_order int not null default 0,
  title text not null default '',
  created_at timestamptz default now() not null
);
alter table public.featured_tasks enable row level security;
create policy "Featured tasks viewable by everyone" on public.featured_tasks for select using (true);

-- ───────────────────────────────────────
-- PROJECTS
-- ───────────────────────────────────────
create table public.projects (
  id uuid default uuid_generate_v4() primary key,
  type text not null check (type in ('task_edit', 'writing')),
  source_task_id uuid references public.tasks(id) on delete cascade not null,
  creator_id uuid references public.profiles(id) on delete cascade not null,
  class_id uuid,
  title text default '',
  created_at timestamptz default now() not null,
  updated_at timestamptz default now() not null
);
create index idx_projects_creator on public.projects(creator_id);
create index idx_projects_source on public.projects(source_task_id);
create index idx_projects_class on public.projects(class_id);
alter table public.projects enable row level security;

-- ───────────────────────────────────────
-- PROJECT CONTRIBUTORS
-- ───────────────────────────────────────
create table public.project_contributors (
  project_id uuid references public.projects(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete cascade,
  role text not null default 'contributor' check (role in ('owner', 'contributor')),
  created_at timestamptz default now() not null,
  primary key (project_id, user_id)
);
alter table public.project_contributors enable row level security;

create policy "Contributors can view projects" on public.projects for select using (
  creator_id = auth.uid() or exists (select 1 from public.project_contributors where project_id = projects.id and user_id = auth.uid())
);
create policy "Users can create projects" on public.projects for insert with check (auth.uid() is not null and creator_id = auth.uid());
create policy "Members can update project" on public.projects for update using (
  creator_id = auth.uid() or exists (select 1 from public.project_contributors where project_id = projects.id and user_id = auth.uid())
);
create policy "Owner can delete project" on public.projects for delete using (creator_id = auth.uid());

create policy "Contributors viewable by members" on public.project_contributors for select using (
  user_id = auth.uid()
);
create policy "Owner can manage contributors" on public.project_contributors for insert with check (
  exists (select 1 from public.projects where id = project_id and creator_id = auth.uid())
);
create policy "Owner/self can remove contributors" on public.project_contributors for delete using (
  exists (select 1 from public.projects where id = project_id and creator_id = auth.uid()) or user_id = auth.uid()
);

-- ───────────────────────────────────────
-- CLASSES
-- ───────────────────────────────────────
create table public.classes (
  id uuid default uuid_generate_v4() primary key,
  short_id text unique not null default generate_short_id(6),
  name text not null,
  description text default '',
  creator_id uuid references public.profiles(id) on delete cascade not null,
  created_at timestamptz default now() not null
);
alter table public.projects add constraint fk_projects_class foreign key (class_id) references public.classes(id) on delete set null;
create index idx_classes_creator on public.classes(creator_id);
alter table public.classes enable row level security;

-- ───────────────────────────────────────
-- CLASS MEMBERS
-- ───────────────────────────────────────
create table public.class_members (
  class_id uuid references public.classes(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete cascade,
  role text not null default 'student' check (role in ('teacher', 'student')),
  joined_at timestamptz default now() not null,
  primary key (class_id, user_id)
);
alter table public.class_members enable row level security;

create policy "Anyone can view classes" on public.classes for select using (true);
create policy "Auth users can create class" on public.classes for insert with check (auth.uid() is not null and creator_id = auth.uid());
create policy "Creator can update class" on public.classes for update using (creator_id = auth.uid());
create policy "Creator can delete class" on public.classes for delete using (creator_id = auth.uid());

create policy "Members viewable by class members" on public.class_members for select using (
  user_id = auth.uid()
  or class_id in (select id from public.classes where creator_id = auth.uid())
);
create policy "Teacher can add members" on public.class_members for insert with check (
  exists (select 1 from public.classes c where c.id = class_id and c.creator_id = auth.uid())
  or exists (select 1 from public.class_members cm where cm.class_id = class_members.class_id and cm.user_id = auth.uid() and cm.role = 'teacher')
);
create policy "Teacher or self can remove members" on public.class_members for delete using (
  exists (select 1 from public.classes c where c.id = class_id and c.creator_id = auth.uid())
  or user_id = auth.uid()
);

-- ───────────────────────────────────────
-- CLASS TASKS
-- ───────────────────────────────────────
create table public.class_tasks (
  class_id uuid references public.classes(id) on delete cascade,
  task_id uuid references public.tasks(id) on delete cascade,
  assigned_at timestamptz default now() not null,
  primary key (class_id, task_id)
);
alter table public.class_tasks enable row level security;
create policy "Class tasks viewable by members" on public.class_tasks for select using (
  exists (select 1 from public.class_members where class_id = class_tasks.class_id and user_id = auth.uid())
  or exists (select 1 from public.classes c where c.id = class_tasks.class_id and c.creator_id = auth.uid())
);
create policy "Teacher can assign tasks" on public.class_tasks for insert with check (
  exists (select 1 from public.classes c where c.id = class_id and c.creator_id = auth.uid())
  or exists (select 1 from public.class_members cm where cm.class_id = class_tasks.class_id and cm.user_id = auth.uid() and cm.role = 'teacher')
);
create policy "Teacher can unassign tasks" on public.class_tasks for delete using (
  exists (select 1 from public.classes c where c.id = class_id and c.creator_id = auth.uid())
);

-- ───────────────────────────────────────
-- WRITING BOXES
-- ───────────────────────────────────────
create table public.writing_boxes (
  id uuid default uuid_generate_v4() primary key,
  project_id uuid references public.projects(id) on delete cascade not null,
  box_order int not null default 0,
  title text default '',
  content_html text default '',
  mode text default 'editing' check (mode in ('editing', 'suggesting')),
  updated_at timestamptz default now() not null
);
create index idx_writing_boxes_project on public.writing_boxes(project_id);
alter table public.writing_boxes enable row level security;

create policy "Boxes viewable by project members" on public.writing_boxes for select using (
  exists (select 1 from public.projects p where p.id = project_id and (p.creator_id = auth.uid() or exists (select 1 from public.project_contributors pc where pc.project_id = p.id and pc.user_id = auth.uid())))
);
create policy "Members can insert boxes" on public.writing_boxes for insert with check (
  exists (select 1 from public.projects p where p.id = project_id and (p.creator_id = auth.uid() or exists (select 1 from public.project_contributors pc where pc.project_id = p.id and pc.user_id = auth.uid())))
);
create policy "Members can update boxes" on public.writing_boxes for update using (
  exists (select 1 from public.projects p where p.id = project_id and (p.creator_id = auth.uid() or exists (select 1 from public.project_contributors pc where pc.project_id = p.id and pc.user_id = auth.uid())))
);
create policy "Members can delete boxes" on public.writing_boxes for delete using (
  exists (select 1 from public.projects p where p.id = project_id and (p.creator_id = auth.uid() or exists (select 1 from public.project_contributors pc where pc.project_id = p.id and pc.user_id = auth.uid())))
);

-- ───────────────────────────────────────
-- COMMENTS (persisted)
-- ───────────────────────────────────────
create table public.comments (
  id uuid default uuid_generate_v4() primary key,
  writing_box_id uuid references public.writing_boxes(id) on delete cascade not null,
  author_id uuid references public.profiles(id) on delete cascade not null,
  text text not null,
  quoted_text text default '',
  comment_type text default 'comment' check (comment_type in ('comment', 'add', 'del')),
  span_data jsonb default '{}',
  created_at timestamptz default now() not null,
  updated_at timestamptz default now() not null
);
create index idx_comments_box on public.comments(writing_box_id);
alter table public.comments enable row level security;

create policy "Comments viewable by project members" on public.comments for select using (
  exists (select 1 from public.writing_boxes wb join public.projects p on p.id = wb.project_id where wb.id = comments.writing_box_id and (p.creator_id = auth.uid() or exists (select 1 from public.project_contributors pc where pc.project_id = p.id and pc.user_id = auth.uid())))
);
create policy "Members can add comments" on public.comments for insert with check (
  auth.uid() = author_id and exists (select 1 from public.writing_boxes wb join public.projects p on p.id = wb.project_id where wb.id = writing_box_id and (p.creator_id = auth.uid() or exists (select 1 from public.project_contributors pc where pc.project_id = p.id and pc.user_id = auth.uid())))
);
create policy "Authors can update comments" on public.comments for update using (author_id = auth.uid());
create policy "Authors can delete comments" on public.comments for delete using (author_id = auth.uid());

-- ───────────────────────────────────────
-- TASK POLICIES (Moved here to fix dependencies)
-- ───────────────────────────────────────
create policy "Public tasks viewable by everyone" on public.tasks for select using (
  visibility = 'public' or is_system = true or creator_id = auth.uid()
  or exists (select 1 from public.project_contributors pc join public.projects p on p.id = pc.project_id where p.source_task_id = tasks.id and pc.user_id = auth.uid())
);
create policy "Auth users can create tasks" on public.tasks for insert with check (auth.uid() is not null and creator_id = auth.uid());
create policy "Creator can update task" on public.tasks for update using (creator_id = auth.uid());
create policy "Creator can delete non-system task" on public.tasks for delete using (creator_id = auth.uid() and is_system = false);

-- ───────────────────────────────────────
-- UPDATED_AT TRIGGERS
-- ───────────────────────────────────────
create or replace function update_updated_at() returns trigger as $$
begin new.updated_at = now(); return new; end;
$$ language plpgsql;

create trigger tasks_updated_at before update on public.tasks for each row execute function update_updated_at();
create trigger projects_updated_at before update on public.projects for each row execute function update_updated_at();
create trigger writing_boxes_updated_at before update on public.writing_boxes for each row execute function update_updated_at();
create trigger comments_updated_at before update on public.comments for each row execute function update_updated_at();

-- ───────────────────────────────────────
-- ENABLE REALTIME for collaborative editing
-- ───────────────────────────────────────
alter publication supabase_realtime add table public.writing_boxes;
alter publication supabase_realtime add table public.comments;