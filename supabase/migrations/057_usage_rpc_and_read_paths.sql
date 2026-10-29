-- Migration 057: faster read paths
--
-- 1. get_my_usage(): everything the AI Usage page shows, in one call the
--    browser makes directly. It used to go through /api/ai-feedback/usage
--    on the app server, which ran six queries one after another and pulled
--    each workspace's whole question_snapshot (chart HTML included) to read
--    one field, plus every chat message ever sent just to add up credits.
--    Here the joins and sums happen in the database. SECURITY DEFINER with
--    every query pinned to auth.uid(), so a caller only ever sees their own
--    rows.
--
-- 2. Let anon execute is_app_admin(). The admin "view any …" SELECT
--    policies from 034/050 apply to every role, and anon couldn't execute
--    the function they call, so any signed-out read of those tables failed
--    with "permission denied" instead of returning what the other policies
--    allow (e.g. a task's accepted contributions). The function only reports
--    whether the caller is an admin, which for anon is always false.
--
-- 3. Indexes for two per-user lookups that couldn't use one: the
--    dashboard's "workspaces I contribute to" (project_contributors' primary
--    key starts with project_id) and the usage page's chat section
--    (chat_conversations' index starts with writing_box_id).
--
-- Additive only, so it is safe to run before deploying the app build that
-- calls get_my_usage().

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

    -- Chat spend per workspace, heaviest first; workspaces with no spend
    -- are left out.
    'chat_usage', coalesce((
      select jsonb_agg(to_jsonb(c) order by c.credits_spent desc)
      from (
        select p.id as project_id,
               coalesce(nullif(p.title, ''), 'Untitled workspace') as project_title,
               case when p.question_snapshot->>'type' in ('task1', 'task2')
                    then p.question_snapshot->>'type' end as task_type,
               coalesce(sum(m.credits_charged), 0)::bigint as credits_spent,
               count(distinct cc.id) as conversation_count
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

revoke all on function public.get_my_usage(int, int) from public, anon;
grant execute on function public.get_my_usage(int, int) to authenticated;

grant execute on function public.is_app_admin() to anon;

create index if not exists idx_project_contributors_user
  on public.project_contributors(user_id);

create index if not exists idx_chat_conversations_user
  on public.chat_conversations(user_id);
