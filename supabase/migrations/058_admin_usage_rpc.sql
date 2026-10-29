-- Migration 058: admin usage stats in one direct call
--
-- The admin Usage Stats page used to call two app-server routes
-- (/api/admin/stats and /api/admin/stats/timeseries). Each one checked
-- admin rights with one database call and then ran the stats with another,
-- so the page waited on browser → server → database → database, twice.
-- These two functions let the page ask the database directly, in one round
-- trip, with the admin check inside:
--
--   admin_usage_stats      everything the page shows on load: per-provider
--                          and per-user summary, failure breakdown, and the
--                          all-activity chart. It first marks calls whose
--                          worker died as 'killed' (admin_finalize_killed_calls)
--                          so they count in the same answer.
--   admin_usage_timeseries the chart alone, for when the admin narrows it to
--                          one provider or user.
--
-- The functions they wrap stay service_role-only; these run them as their
-- owner after checking is_app_admin(), so a non-admin gets 'Forbidden'.
--
-- Additive only, so it is safe to run before deploying the app build that
-- calls them.

create or replace function public.admin_usage_stats(
  p_start  timestamptz,
  p_end    timestamptz,
  p_bucket text          -- 'hour' | 'day', for the chart
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_app_admin() then
    raise exception 'Forbidden' using errcode = '42501';
  end if;

  perform public.admin_finalize_killed_calls();

  return jsonb_build_object(
    'summary', coalesce(
      (select jsonb_agg(s) from public.admin_stats_summary(p_start, p_end) s), '[]'::jsonb),
    'failure_breakdown', coalesce(
      (select jsonb_agg(f) from public.admin_failure_breakdown(p_start, p_end) f), '[]'::jsonb),
    'timeseries', coalesce(
      (select jsonb_agg(t order by t.bucket)
         from public.admin_stats_timeseries(p_start, p_end, p_bucket, 'all', null) t), '[]'::jsonb)
  );
end;
$$;

create or replace function public.admin_usage_timeseries(
  p_start     timestamptz,
  p_end       timestamptz,
  p_bucket    text,      -- 'hour' | 'day'
  p_scope     text,      -- 'all' | 'provider' | 'user'
  p_entity_id text       -- provider name or user uuid; null when scope = 'all'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_app_admin() then
    raise exception 'Forbidden' using errcode = '42501';
  end if;

  return coalesce(
    (select jsonb_agg(t order by t.bucket)
       from public.admin_stats_timeseries(p_start, p_end, p_bucket, p_scope, p_entity_id) t),
    '[]'::jsonb);
end;
$$;

revoke all on function public.admin_usage_stats(timestamptz, timestamptz, text) from public, anon;
grant execute on function public.admin_usage_stats(timestamptz, timestamptz, text) to authenticated;

revoke all on function public.admin_usage_timeseries(timestamptz, timestamptz, text, text, text) from public, anon;
grant execute on function public.admin_usage_timeseries(timestamptz, timestamptz, text, text, text) to authenticated;
