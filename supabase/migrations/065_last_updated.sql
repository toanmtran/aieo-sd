-- Migration 065: "last updated" times that mean it, and when chat was
-- last used
--
-- The dashboard can sort by when something was last updated, and the AI
-- usage page by when each workspace last used chat. Neither was recorded
-- reliably:
--
--   projects.updated_at   moved on every update of a writing box
--                         (on_writing_box_update, migration 011), even a
--                         save that changed nothing, but not on a new or
--                         deleted box, a plan, a comment or a remark.
--   tasks.updated_at      moved on every like and every new workspace,
--                         because those update counters on the task row.
--
-- From now on:
--
--   1. A workspace's updated_at is when anything in it last changed: a
--      writing or planning box, a comment or a remark (touch_project, at
--      most once a minute per workspace; an update that changes nothing
--      doesn't count). Chat doesn't: it's private to each member.
--   2. A task's updated_at is when its content last changed: its type,
--      prompt, chart, visibility or tags, or a new version (an edit, an
--      accepted request, a revert).
--   3. get_my_usage() reports, for each workspace, when chat was last used
--      there and what that chat cost. Every chat reply has always stored
--      its own cost and time, so this covers past chats too.
--
-- Past values are rebuilt from the history the database has: box, plan,
-- comment and remark times for workspaces, version times for tasks. Some
-- of those times aren't edits: migrations that updated many rows at once
-- (the AI-review backfills, 044-048) stamped them all with one instant. A
-- time shared by five or more rows of a table is taken to be one of those
-- and ignored; real edits don't land on the same microsecond.

-- ── 1. Workspaces ─────────────────────────────────────────────────────────

drop trigger if exists on_writing_box_update on public.writing_boxes;
drop function if exists public.update_project_updated_at();

create or replace function public.touch_project()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row     jsonb;
  v_project uuid;
begin
  if tg_op = 'DELETE' then
    v_row := to_jsonb(old);
  else
    v_row := to_jsonb(new);
  end if;
  -- An update that changes nothing (a repeated save) isn't a change.
  if tg_op = 'UPDATE' and (to_jsonb(old) - 'updated_at') = (v_row - 'updated_at') then
    return null;
  end if;

  v_project := (v_row->>'project_id')::uuid;
  -- Comments and remarks belong to a box.
  if v_project is null and v_row ? 'writing_box_id' then
    select project_id into v_project from public.writing_boxes where id = (v_row->>'writing_box_id')::uuid;
  end if;
  if v_project is not null then
    update public.projects set updated_at = now()
     where id = v_project and updated_at < now() - interval '1 minute';
  end if;
  return null;
end;
$$;

create trigger touch_project_from_writing_boxes
  after insert or update or delete on public.writing_boxes
  for each row execute function public.touch_project();
create trigger touch_project_from_planning_boxes
  after insert or update or delete on public.planning_boxes
  for each row execute function public.touch_project();
create trigger touch_project_from_comments
  after insert or update or delete on public.comments
  for each row execute function public.touch_project();
create trigger touch_project_from_remarks
  after insert or update or delete on public.writing_box_remarks
  for each row execute function public.touch_project();

-- The latest real change in each workspace so far. projects_updated_at
-- would stamp now() over it, so it's off while this runs.
alter table public.projects disable trigger projects_updated_at;

with
  bulk_boxes    as (select updated_at from public.writing_boxes  group by updated_at having count(*) >= 5),
  bulk_plans    as (select updated_at from public.planning_boxes group by updated_at having count(*) >= 5),
  bulk_projects as (select updated_at from public.projects       group by updated_at having count(*) >= 5),
  activity as (
    select project_id, max(updated_at) as at from public.writing_boxes
     where updated_at not in (select updated_at from bulk_boxes) group by project_id
    union all
    select project_id, max(updated_at) from public.planning_boxes
     where updated_at not in (select updated_at from bulk_plans) group by project_id
    union all
    select wb.project_id, max(c.updated_at) from public.comments c
      join public.writing_boxes wb on wb.id = c.writing_box_id group by wb.project_id
    union all
    select wb.project_id, max(r.updated_at) from public.writing_box_remarks r
      join public.writing_boxes wb on wb.id = r.writing_box_id group by wb.project_id
  )
update public.projects p
   set updated_at = greatest(
         p.created_at,
         case when p.updated_at in (select updated_at from bulk_projects) then null else p.updated_at end,
         (select max(a.at) from activity a where a.project_id = p.id));

alter table public.projects enable trigger projects_updated_at;

-- ── 2. Tasks ──────────────────────────────────────────────────────────────

-- A task's updated_at moves when its content does, or when something sets
-- it on purpose (a new version, below); not when a counter on the row does.
create or replace function public.touch_task_content()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.updated_at is distinct from old.updated_at then
    return new;
  end if;
  if (new.type, new.prompt, new.diagram_code, new.diagram_image_url, new.visibility, new.tags_snapshot)
     is distinct from
     (old.type, old.prompt, old.diagram_code, old.diagram_image_url, old.visibility, old.tags_snapshot) then
    new.updated_at := now();
  end if;
  return new;
end;
$$;

-- An accepted request or a revert can change only a task's tags, which
-- live in task_tags; the version it makes says the task changed.
create or replace function public.touch_task_from_version()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.tasks set updated_at = new.created_at
   where id = new.task_id and updated_at < new.created_at;
  return null;
end;
$$;

drop trigger tasks_updated_at on public.tasks;

-- The latest real change to each task so far: its newest version, or its
-- creation. (Done before the new trigger exists, so nothing overwrites it.)
with bulk_versions as (
  select created_at from public.task_versions group by created_at having count(*) >= 5
)
update public.tasks t
   set updated_at = greatest(t.created_at, (
         select max(v.created_at) from public.task_versions v
          where v.task_id = t.id and v.created_at not in (select created_at from bulk_versions)));

create trigger tasks_updated_at
  before update on public.tasks
  for each row execute function public.touch_task_content();
create trigger touch_task_on_version
  after insert on public.task_versions
  for each row execute function public.touch_task_from_version();

-- ── 3. When chat was last used ────────────────────────────────────────────

-- As in 057, with each workspace's chat row also carrying when chat was
-- last used there (last_used_at) and what that chat cost (last_credits).
create or replace function public.get_my_usage(p_limit int default 50, p_offset int default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_limit  int  := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_offset int  := greatest(coalesce(p_offset, 0), 0);
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;

  return jsonb_build_object(
    'credits', coalesce((select credits from profiles where id = v_uid), 0),

    -- AI feedback charges, newest first, one page at a time. Each links back
    -- to the workspace it was spent in.
    'transactions', coalesce((
      select jsonb_agg(to_jsonb(t) order by t.created_at desc)
      from (
        select ct.id, ct.amount, ct.type, ct.status,
               ct.user_incurred_input  as user_input,
               ct.user_incurred_output as user_output,
               ct.app_incurred_input   as app_input,
               ct.app_incurred_output  as app_output,
               ct.notes, ct.created_at,
               case when j.id is null then null else jsonb_build_object(
                 'id',             j.id,
                 'writing_box_id', j.writing_box_id,
                 'project_id',     p.id,
                 'ai_provider',    j.ai_provider,
                 'high_thinking',  j.high_thinking,
                 'status',         j.status,
                 'task_type',      case when p.question_snapshot->>'type' in ('task1', 'task2')
                                        then p.question_snapshot->>'type' end
               ) end as job
        from credit_transactions ct
        left join ai_feedback_jobs j on j.id = ct.job_id
        left join writing_boxes wb   on wb.id = j.writing_box_id
        left join projects p         on p.id = wb.project_id
        where ct.user_id = v_uid and ct.type = 'usage'
        order by ct.created_at desc
        limit v_limit offset v_offset
      ) t
    ), '[]'::jsonb),

    -- Chat spend per workspace, most recently used first; workspaces with
    -- no spend are left out. A chat is one reply, which carries the cost of
    -- its whole turn.
    'chat_usage', coalesce((
      select jsonb_agg(to_jsonb(c) order by c.last_used_at desc nulls last)
      from (
        select p.id as project_id,
               coalesce(nullif(p.title, ''), 'Untitled workspace') as project_title,
               case when p.question_snapshot->>'type' in ('task1', 'task2')
                    then p.question_snapshot->>'type' end as task_type,
               coalesce(sum(m.credits_charged), 0)::bigint as credits_spent,
               count(distinct cc.id) as conversation_count,
               max(m.created_at) filter (where m.credits_charged > 0) as last_used_at,
               (array_agg(m.credits_charged order by m.created_at desc)
                  filter (where m.credits_charged > 0))[1] as last_credits
        from chat_conversations cc
        join writing_boxes wb on wb.id = cc.writing_box_id
        join projects p       on p.id = wb.project_id
        left join chat_messages m on m.conversation_id = cc.id
        where cc.user_id = v_uid
        group by p.id
        having coalesce(sum(m.credits_charged), 0) > 0
      ) c
    ), '[]'::jsonb),

    -- Every balance change that isn't usage: top-ups, bonuses, adjustments.
    'billing', coalesce((
      select jsonb_agg(to_jsonb(b) order by b.created_at desc)
      from (
        select id, amount, type, notes, created_at
        from credit_transactions
        where user_id = v_uid and type in ('topup', 'bonus', 'adjustment', 'refund')
        order by created_at desc
        limit 100
      ) b
    ), '[]'::jsonb),

    'limit',  v_limit,
    'offset', v_offset
  );
end;
$$;
