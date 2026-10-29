-- Migration 064: announcements come from "Admin"; special messages
--
-- 1. Recipients no longer see which admin sent an announcement: it comes
--    from Admin. Its notifications carry no actor, and recipients can read
--    an announcement's title, body and date but not its author. Admins
--    still see the author through admin_announcements.
--
-- 2. Special messages: announcements the app sends when something happens,
--    not when an admin presses Send. The first is the welcome message, sent
--    once to each account created from now on, at its first sign-in.
--    deliver_welcome_message() is called by the OAuth callback, like
--    ensure_profile_entitlements (migration 052) and for the same reason:
--    nothing more may run inside the signup transaction. It's idempotent,
--    so an account whose first call failed gets it at its next sign-in.
--    Admins switch each special message on and off and reword it.
--
-- A special message's words are an announcement row whose audience is the
-- message's key. Editing the words makes a new row, so people who already
-- got the message keep what they were sent.
--
-- 3. Makes sure removing a contributor withdraws their workspace invitation
--    (in 063, but not in every copy of it that was run).

-- ── Announcements are from Admin ──────────────────────────────────────────

update public.notifications set actor_id = null where kind = 'announcement';

-- A column grant does nothing while the table grant from 063 stands.
revoke select on public.announcements from authenticated;
grant select (id, title, body, created_at) on public.announcements to authenticated;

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

  -- No actor: recipients see it as from Admin.
  insert into public.notifications (recipient_id, kind, announcement_id, data)
  select p.id, 'announcement', v_id, jsonb_build_object(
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

-- As in 063, leaving out special messages (admin_special_messages lists
-- those).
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
    'total', (select count(*) from public.announcements where audience in ('all', 'users')),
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
         where a.audience in ('all', 'users')
         order by a.created_at desc
         limit p_limit offset p_offset
      ) x
    ), '[]'::jsonb)
  );
end;
$$;

-- ── Special messages ──────────────────────────────────────────────────────

alter table public.announcements drop constraint announcements_audience_check;
alter table public.announcements add constraint announcements_audience_check
  check (audience in ('all', 'users', 'welcome'));

-- One row per special message. announcement_id is its current words;
-- starts_at is when it was last switched on: only accounts created since
-- then get it.
create table public.special_messages (
  key             text primary key check (key in ('welcome')),
  enabled         boolean not null default true,
  announcement_id uuid references public.announcements(id) on delete set null,
  starts_at       timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
alter table public.special_messages enable row level security;
-- Read and changed only through the functions below.
revoke all on public.special_messages from anon, authenticated;

with welcome as (
  insert into public.announcements (title, body, audience)
  values ('Welcome to Aieo', $body$Hi, and welcome! Aieo is your studio for IELTS Writing practice.

**Getting started**
1. **Pick a task** on the homepage, or make your own with **Create a Task**.
2. Press **Start Writing** to plan and draft your answer in a workspace.
3. When you're done, press **Get AI feedback** for a detailed review.

Your essays and saved vocabulary are always in your **Dashboard**. Happy writing!$body$, 'welcome')
  returning id
)
insert into public.special_messages (key, announcement_id)
select 'welcome', id from welcome;

-- Sends the caller the welcome message, if it's on, their account was
-- created since it was switched on, and they've never had it.
create or replace function public.deliver_welcome_message()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user    uuid := auth.uid();
  v_message public.special_messages;
  v_words   public.announcements;
begin
  if v_user is null then
    return;
  end if;
  select * into v_message from public.special_messages where key = 'welcome';
  if not found or not v_message.enabled or v_message.announcement_id is null then
    return;
  end if;
  if not exists (select 1 from public.profiles where id = v_user and created_at >= v_message.starts_at) then
    return;
  end if;
  if exists (
    select 1 from public.notifications n join public.announcements a on a.id = n.announcement_id
     where n.recipient_id = v_user and a.audience = 'welcome'
  ) then
    return;
  end if;

  select * into v_words from public.announcements where id = v_message.announcement_id;
  insert into public.notifications (recipient_id, kind, announcement_id, data)
  values (v_user, 'announcement', v_words.id, jsonb_build_object(
    'title', v_words.title,
    'excerpt', public.notification_excerpt(v_words.body, 200)))
  on conflict (announcement_id, recipient_id) do nothing;
  if found then
    update public.announcements set recipient_count = recipient_count + 1 where id = v_words.id;
  end if;
end;
$$;

-- Every special message with its current words, whether it's on, and how
-- many accounts have been sent it and have read it (all versions).
create or replace function public.admin_special_messages()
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
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'key', m.key,
             'enabled', m.enabled,
             'starts_at', m.starts_at,
             'updated_at', m.updated_at,
             'announcement_id', a.id,
             'title', a.title,
             'body', a.body,
             'sent_count', (select count(*) from public.notifications n
                              join public.announcements v on v.id = n.announcement_id
                             where v.audience = m.key),
             'read_count', (select count(*) from public.notifications n
                              join public.announcements v on v.id = n.announcement_id
                             where v.audience = m.key and n.read_at is not null)
           ) order by m.key)
      from public.special_messages m
      left join public.announcements a on a.id = m.announcement_id
  ), '[]'::jsonb);
end;
$$;

-- Saves a special message's words and whether it's on. New words become a
-- new version; switching it on sends it to accounts created from then on.
create or replace function public.admin_save_special_message(
  p_key     text,
  p_title   text,
  p_body    text,
  p_enabled boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_message public.special_messages;
  v_words   public.announcements;
  v_title   text := btrim(coalesce(p_title, ''));
  v_body    text := btrim(coalesce(p_body, ''));
begin
  if not public.is_app_admin() then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  select * into v_message from public.special_messages where key = p_key for update;
  if not found then
    raise exception 'No such message' using errcode = '22023';
  end if;
  if char_length(v_title) = 0 or char_length(v_body) = 0 then
    raise exception 'A message needs a title and a message' using errcode = '22023';
  end if;
  if char_length(v_title) > 120 or char_length(v_body) > 10000 then
    raise exception 'That message is too long' using errcode = '22023';
  end if;

  select * into v_words from public.announcements where id = v_message.announcement_id;
  if v_words.id is null or v_words.title <> v_title or v_words.body <> v_body then
    insert into public.announcements (author_id, title, body, audience)
    values (auth.uid(), v_title, v_body, p_key)
    returning * into v_words;
  end if;

  update public.special_messages
     set announcement_id = v_words.id,
         starts_at = case when coalesce(p_enabled, enabled) and not enabled then now() else starts_at end,
         enabled = coalesce(p_enabled, enabled),
         updated_at = now()
   where key = p_key;
  return public.admin_special_messages();
end;
$$;

revoke all on function public.deliver_welcome_message() from public, anon;
grant execute on function public.deliver_welcome_message() to authenticated;
revoke all on function public.admin_special_messages() from public, anon;
grant execute on function public.admin_special_messages() to authenticated;
revoke all on function public.admin_save_special_message(text, text, text, boolean) from public, anon;
grant execute on function public.admin_save_special_message(text, text, text, boolean) to authenticated;

-- ── Removing a contributor withdraws their invitation ─────────────────────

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

drop trigger if exists on_contributor_removed on public.project_contributors;
create trigger on_contributor_removed
  after delete on public.project_contributors
  for each row execute function public.withdraw_workspace_invite();
