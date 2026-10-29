-- Migration 063: notifications
--
-- One system for everything that tells a user something happened:
--
--   announcement      an admin sent them a message
--   workspace_invite  someone added them to a workspace as a contributor
--   update_request    someone proposed an update to a task they own
--   request_reviewed  the owner accepted or declined their update request
--
-- notifications holds one row per recipient: what happened (kind), who did
-- it (actor_id), what it's about (the project / task / request /
-- announcement it links to, which deletes it if that's deleted), a small
-- snapshot of wording in `data`, and when the recipient read it. The UI
-- composes the sentences; the snapshot keeps an item readable after the
-- workspace or task it mentions is renamed or edited.
--
-- The three automatic kinds come from triggers on the tables where the
-- events happen, in the same transaction, so no screen can forget to send
-- one and none is sent for an event that rolled back. Announcements go out
-- through admin_send_announcement(). A notification goes when what it's
-- about goes, and an invitation when its recipient leaves the workspace.
--
-- Users can read their own notifications and nothing else, and can't write
-- them at all: mark_notifications_read() records reads. An announcement is
-- readable by its recipients and by admins. Realtime publishes
-- notifications, so a new one reaches an open tab at once and reads sync
-- across tabs.

-- ── Announcements ─────────────────────────────────────────────────────────

create table public.announcements (
  id              uuid primary key default gen_random_uuid(),
  author_id       uuid references public.profiles(id) on delete set null,
  title           text not null check (char_length(btrim(title)) between 1 and 120),
  body            text not null check (char_length(btrim(body)) between 1 and 10000),
  audience        text not null check (audience in ('all', 'users')),
  recipient_count int  not null default 0,
  created_at      timestamptz not null default now()
);
create index idx_announcements_created on public.announcements(created_at desc);
alter table public.announcements enable row level security;

-- ── Notifications ─────────────────────────────────────────────────────────

create table public.notifications (
  id              uuid primary key default gen_random_uuid(),
  recipient_id    uuid not null references public.profiles(id) on delete cascade,
  kind            text not null check (kind in ('announcement', 'workspace_invite', 'update_request', 'request_reviewed')),
  actor_id        uuid references public.profiles(id) on delete set null,
  announcement_id uuid references public.announcements(id) on delete cascade,
  project_id      uuid references public.projects(id) on delete cascade,
  task_id         uuid references public.tasks(id) on delete cascade,
  contribution_id uuid references public.task_contributions(id) on delete cascade,
  data            jsonb not null default '{}',
  read_at         timestamptz,
  created_at      timestamptz not null default now(),
  -- An announcement reaches each recipient once.
  unique (announcement_id, recipient_id)
);
-- The bell, the list and its pages: newest first per recipient.
create index idx_notifications_recipient on public.notifications(recipient_id, created_at desc);
-- The unread badge.
create index idx_notifications_unread on public.notifications(recipient_id) where read_at is null;
alter table public.notifications enable row level security;

create policy "Users read their own notifications" on public.notifications
  for select using (recipient_id = auth.uid());

create policy "Recipients and admins read announcements" on public.announcements
  for select using (
    public.is_app_admin()
    or exists (
      select 1 from public.notifications n
      where n.announcement_id = announcements.id and n.recipient_id = auth.uid()
    )
  );

-- Supabase grants every role everything on new tables; take that back and
-- leave reading, which the policies above narrow.
revoke all on public.notifications, public.announcements from anon, authenticated;
grant select on public.notifications, public.announcements to authenticated;

-- A line of plain text from a task prompt or Markdown body.
create or replace function public.notification_excerpt(p_text text, p_len int default 160)
returns text
language sql
immutable
set search_path = public
as $$
  select left(btrim(regexp_replace(
           regexp_replace(
             regexp_replace(coalesce(p_text, ''), '\[([^\]]*)\]\([^)]*\)', '\1', 'g'),  -- [text](link) → text
             '[#*_>`~]+', '', 'g'),                                                      -- Markdown marks
           '\s+', ' ', 'g')), p_len)
$$;

-- ── Reading ───────────────────────────────────────────────────────────────

-- Marks the caller's notifications read: the given ones, or all of them
-- when p_ids is null. Returns how many changed.
create or replace function public.mark_notifications_read(p_ids uuid[] default null)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count int;
begin
  update public.notifications
     set read_at = now()
   where recipient_id = auth.uid()
     and read_at is null
     and (p_ids is null or id = any(p_ids));
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- ── Automatic notifications ───────────────────────────────────────────────

-- Someone was added to a workspace as a contributor. The actor is whoever
-- added them; when the server adds them (no signed-in caller), the owner.
create or replace function public.notify_workspace_invite()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_project public.projects;
  v_task    public.tasks;
  v_actor   uuid;
begin
  if new.role <> 'contributor' then
    return new;
  end if;
  select * into v_project from public.projects where id = new.project_id;
  select * into v_task from public.tasks where id = v_project.source_task_id;
  v_actor := coalesce(auth.uid(), v_project.creator_id);
  if v_actor = new.user_id then
    return new;
  end if;
  insert into public.notifications (recipient_id, kind, actor_id, project_id, task_id, data)
  values (new.user_id, 'workspace_invite', v_actor, new.project_id, v_task.id, jsonb_build_object(
    'workspace_title', coalesce(v_project.title, ''),
    'task_short_id', v_task.short_id,
    'task_type', v_task.type,
    'excerpt', public.notification_excerpt(v_task.prompt)
  ));
  return new;
end;
$$;

create trigger on_contributor_added
  after insert on public.project_contributors
  for each row execute function public.notify_workspace_invite();

-- Someone was removed from a workspace: the invitation goes too, so it
-- can't lead them to a workspace they can no longer open.
create or replace function public.withdraw_workspace_invite()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.notifications
   where kind = 'workspace_invite' and project_id = old.project_id and recipient_id = old.user_id;
  return old;
end;
$$;

create trigger on_contributor_removed
  after delete on public.project_contributors
  for each row execute function public.withdraw_workspace_invite();

-- Someone proposed an update to a task: tell its owner.
create or replace function public.notify_update_request()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_task public.tasks;
begin
  if new.status <> 'pending' then
    return new;
  end if;
  select * into v_task from public.tasks where id = new.task_id;
  if v_task.creator_id is null or v_task.creator_id = new.contributor_id then
    return new;
  end if;
  insert into public.notifications (recipient_id, kind, actor_id, task_id, contribution_id, data)
  values (v_task.creator_id, 'update_request', new.contributor_id, new.task_id, new.id, jsonb_build_object(
    'task_short_id', v_task.short_id,
    'task_type', v_task.type,
    'excerpt', public.notification_excerpt(new.prompt)
  ));
  return new;
end;
$$;

create trigger on_update_request_sent
  after insert on public.task_contributions
  for each row execute function public.notify_update_request();

-- A pending request was accepted or declined: tell the person who sent it.
create or replace function public.notify_request_reviewed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_task  public.tasks;
  v_actor uuid;
begin
  if old.status <> 'pending' or new.status not in ('accepted', 'declined') then
    return new;
  end if;
  v_actor := coalesce(new.reviewed_by, auth.uid());
  if v_actor = new.contributor_id then
    return new;
  end if;
  select * into v_task from public.tasks where id = new.task_id;
  insert into public.notifications (recipient_id, kind, actor_id, task_id, contribution_id, data)
  values (new.contributor_id, 'request_reviewed', v_actor, new.task_id, new.id, jsonb_build_object(
    'outcome', new.status,
    'task_short_id', v_task.short_id,
    'task_type', v_task.type,
    'excerpt', public.notification_excerpt(new.prompt)
  ));
  return new;
end;
$$;

create trigger on_update_request_reviewed
  after update of status on public.task_contributions
  for each row execute function public.notify_request_reviewed();

-- ── Announcements ─────────────────────────────────────────────────────────

-- Sends an announcement to the given users, or to everyone (but its author)
-- when p_recipient_ids is null, in one transaction. Unknown ids are
-- skipped. Returns the announcement's id and how many it reached.
create or replace function public.admin_send_announcement(
  p_title         text,
  p_body          text,
  p_recipient_ids uuid[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id    uuid;
  v_count int;
begin
  if not public.is_app_admin() then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_title, ''))) = 0 or char_length(btrim(coalesce(p_body, ''))) = 0 then
    raise exception 'An announcement needs a title and a message' using errcode = '22023';
  end if;
  if p_recipient_ids is not null and cardinality(p_recipient_ids) = 0 then
    raise exception 'Choose at least one recipient' using errcode = '22023';
  end if;

  insert into public.announcements (author_id, title, body, audience)
  values (auth.uid(), btrim(p_title), btrim(p_body), case when p_recipient_ids is null then 'all' else 'users' end)
  returning id into v_id;

  insert into public.notifications (recipient_id, kind, actor_id, announcement_id, data)
  select p.id, 'announcement', auth.uid(), v_id, jsonb_build_object(
           'title', btrim(p_title),
           'excerpt', public.notification_excerpt(p_body, 200))
    from public.profiles p
   where (p_recipient_ids is null and p.id is distinct from auth.uid())
      or p.id = any(p_recipient_ids);
  get diagnostics v_count = row_count;

  if v_count = 0 then
    raise exception 'None of those users exist' using errcode = '22023';
  end if;
  update public.announcements set recipient_count = v_count where id = v_id;
  return jsonb_build_object('id', v_id, 'recipient_count', v_count);
end;
$$;

-- Sent announcements, newest first, with how many recipients have read
-- each and, for one sent to chosen users, their emails. Also how many users
-- "everyone" would reach now, for the composer's confirmation.
create or replace function public.admin_announcements(p_limit int default 20, p_offset int default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_app_admin() then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'total', (select count(*) from public.announcements),
    'everyone', (select count(*) from public.profiles where id is distinct from auth.uid()),
    'items', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.created_at desc)
      from (
        select a.id, a.title, a.audience, a.recipient_count, a.created_at,
               public.notification_excerpt(a.body, 160) as excerpt,
               (select count(*) from public.notifications n
                 where n.announcement_id = a.id and n.read_at is not null) as read_count,
               (select p.display_name from public.profiles p where p.id = a.author_id) as author_name,
               case when a.audience = 'users' then (
                 select jsonb_agg(p.email order by p.email)
                   from public.notifications n join public.profiles p on p.id = n.recipient_id
                  where n.announcement_id = a.id
               ) end as recipients
          from public.announcements a
         order by a.created_at desc
         limit p_limit offset p_offset
      ) x
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.mark_notifications_read(uuid[]) from public, anon;
grant execute on function public.mark_notifications_read(uuid[]) to authenticated;
revoke all on function public.admin_send_announcement(text, text, uuid[]) from public, anon;
grant execute on function public.admin_send_announcement(text, text, uuid[]) to authenticated;
revoke all on function public.admin_announcements(int, int) from public, anon;
grant execute on function public.admin_announcements(int, int) to authenticated;

-- ── Realtime ──────────────────────────────────────────────────────────────

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications'
  ) then
    execute 'alter publication supabase_realtime add table public.notifications';
  end if;
end $$;
