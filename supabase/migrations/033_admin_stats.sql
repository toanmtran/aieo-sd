-- ═══════════════════════════════════════════════════════════
-- Migration 033: Admin stats — API keys, per-call telemetry, RPCs
--
-- Adds three things:
--   1. profiles.is_admin — flag for the admin dashboard.
--   2. api_keys — names + fingerprints for upstream Gemini keys, so the
--      dashboard can label rows without ever exposing the secret.
--      The actual secret stays in env vars (GEMINI_API_KEY[S]); the edge
--      function looks rows up by SHA-256 fingerprint at call time.
--   3. ai_feedback_calls — one row per upstream Gemini call (a job has
--      one or two of these, depending on high_thinking). This is the
--      source of truth for every stat the admin dashboard renders.
--      User and API-key references use ON DELETE SET NULL plus snapshot
--      columns so deleting a profile or retiring a key never destroys
--      historical aggregates.
--
-- Plus two RPCs (admin_stats_summary, admin_stats_timeseries) so the
-- dashboard can pull pre-aggregated data in one round-trip instead of
-- shipping tens of thousands of rows to the API route.
-- ═══════════════════════════════════════════════════════════

-- ─── 1. profiles.is_admin ─────────────────────────────────────────────
alter table public.profiles
  add column if not exists is_admin boolean not null default false;

-- ─── 2. api_keys ──────────────────────────────────────────────────────
create table if not exists public.api_keys (
  id              uuid primary key default uuid_generate_v4(),
  name            text not null,
  key_fingerprint text not null unique,    -- hex(sha256(secret))
  created_at      timestamptz not null default now(),
  retired_at      timestamptz
);

alter table public.api_keys enable row level security;

-- No client-side reads or writes. The admin UI talks to /api/admin/*
-- routes that use the service-role client.
--
-- The project sets default privileges in schema.sql:17-18 that grant
-- anon SELECT and authenticated SELECT/INSERT/UPDATE/DELETE on every new
-- table in public. RLS would still deny those calls (no policies are
-- defined for these roles), but defence-in-depth: revoke them explicitly
-- so PostgREST rejects the request before RLS even runs.
revoke all on table public.api_keys from anon, authenticated;
grant all on table public.api_keys to service_role;
grant all on table public.api_keys to postgres;

-- ─── 3. ai_feedback_calls ─────────────────────────────────────────────
create table if not exists public.ai_feedback_calls (
  id                       uuid primary key default uuid_generate_v4(),

  -- Foreign keys: SET NULL on delete so historical stats survive even if
  -- the job, user, or key row is removed. Snapshot columns below preserve
  -- enough identity to still render the row in the dashboard.
  job_id                   uuid references public.ai_feedback_jobs(id) on delete set null,
  parent_call_id           uuid references public.ai_feedback_calls(id) on delete set null,
  user_id                  uuid references public.profiles(id) on delete set null,
  api_key_id               uuid references public.api_keys(id) on delete set null,

  -- Snapshots taken at insert time. Rendered as fallback labels when the
  -- referenced row is gone.
  user_email_snapshot      text,
  user_name_snapshot       text,

  -- Call shape
  round_index              int not null,                -- 0 (round 1) or 1 (round 2)
  is_high_thinking         boolean not null default false,
  task_type                text check (task_type in ('task1','task2')),
  model                    text,

  -- Timing
  started_at               timestamptz not null,
  completed_at             timestamptz,
  duration_ms              int,

  -- Tokens (Gemini reports promptTokenCount, candidatesTokenCount, thoughtsTokenCount)
  input_tokens             int default 0,
  output_text_tokens       int default 0,
  output_thoughts_tokens   int default 0,

  -- Outcome. 'fallback_used' = round 2 finished but produced something
  -- unusable (empty / refusal sentinel) and round 1 was kept instead.
  status                   text not null
                             check (status in ('success','error','aborted','refusal','timeout','fallback_used')),
  error_message            text
);

create index if not exists idx_calls_started_at
  on public.ai_feedback_calls(started_at desc);
create index if not exists idx_calls_key_started
  on public.ai_feedback_calls(api_key_id, started_at desc);
create index if not exists idx_calls_user_started
  on public.ai_feedback_calls(user_id, started_at desc);
create index if not exists idx_calls_job
  on public.ai_feedback_calls(job_id);

alter table public.ai_feedback_calls enable row level security;

-- Defence-in-depth: revoke the default authenticated/anon grants from
-- schema.sql:17-18 so PostgREST refuses any non-admin call. Every read
-- goes through /api/admin/* routes that gate on profiles.is_admin and
-- use the service-role client.
revoke all on table public.ai_feedback_calls from anon, authenticated;
grant all on table public.ai_feedback_calls to service_role;
grant all on table public.ai_feedback_calls to postgres;

-- ─── 4. RPC: admin_register_api_key ───────────────────────────────────
-- Atomic upsert by fingerprint. The edge function calls this on first
-- use of a key and caches the returned id for subsequent calls. New keys
-- get an auto-generated default name ("Key abc123…") that admins can
-- rename later via the dashboard.
create or replace function public.admin_register_api_key(
  p_fingerprint text,
  p_default_name text
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  select id into v_id from public.api_keys where key_fingerprint = p_fingerprint;
  if v_id is null then
    insert into public.api_keys (name, key_fingerprint)
    values (p_default_name, p_fingerprint)
    on conflict (key_fingerprint) do update set name = public.api_keys.name
    returning id into v_id;
  end if;
  return v_id;
end;
$$;

-- Functions default to EXECUTE granted to public on create. Revoke from
-- public AND from anon/authenticated explicitly (revoking from public
-- doesn't strip privileges that were granted directly to a named role).
revoke all on function public.admin_register_api_key(text, text) from public, anon, authenticated;
grant execute on function public.admin_register_api_key(text, text) to service_role;

-- ─── 5. RPC: admin_stats_summary ──────────────────────────────────────
-- Returns one row per (api_key) and one row per (user), with totals and
-- peak-per-window metrics computed in SQL. Cheaper than shipping raw
-- rows over the wire, and lets us add an index-friendly time filter.
create or replace function public.admin_stats_summary(p_start timestamptz)
returns table (
  scope                          text,           -- 'key' or 'user'
  entity_id                      uuid,
  entity_label                   text,
  total_requests                 bigint,
  total_input_tokens             bigint,
  total_output_tokens            bigint,
  peak_req_per_minute            bigint,
  peak_input_tokens_per_minute   bigint,
  peak_req_per_day               bigint,
  errors                         bigint
)
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  with calls as (
    select * from public.ai_feedback_calls where started_at >= p_start
  ),
  -- Per-minute / per-day rollups for peak calculations.
  k_min as (
    select api_key_id,
           date_trunc('minute', started_at) bucket,
           count(*)::bigint c,
           sum(coalesce(input_tokens,0))::bigint it
    from calls group by 1, 2
  ),
  k_day as (
    select api_key_id, date_trunc('day', started_at) bucket, count(*)::bigint c
    from calls group by 1, 2
  ),
  k_peaks as (
    select api_key_id,
           coalesce(max(c), 0)  as peak_min,
           coalesce(max(it), 0) as peak_min_in
    from k_min group by api_key_id
  ),
  k_day_peaks as (
    select api_key_id, coalesce(max(c), 0) as peak_day
    from k_day group by api_key_id
  ),
  k_totals as (
    select c.api_key_id,
           coalesce(k.name, '(unknown key)') as entity_label,
           count(*)::bigint as total_requests,
           sum(coalesce(c.input_tokens,0))::bigint as total_input_tokens,
           sum(coalesce(c.output_text_tokens,0)
             + coalesce(c.output_thoughts_tokens,0))::bigint as total_output_tokens,
           sum(case when c.status not in ('success','fallback_used') then 1 else 0 end)::bigint as errors
    from calls c left join public.api_keys k on k.id = c.api_key_id
    group by c.api_key_id, k.name
  ),
  u_min as (
    select user_id,
           date_trunc('minute', started_at) bucket,
           count(*)::bigint c,
           sum(coalesce(input_tokens,0))::bigint it
    from calls group by 1, 2
  ),
  u_day as (
    select user_id, date_trunc('day', started_at) bucket, count(*)::bigint c
    from calls group by 1, 2
  ),
  u_peaks as (
    select user_id,
           coalesce(max(c), 0)  as peak_min,
           coalesce(max(it), 0) as peak_min_in
    from u_min group by user_id
  ),
  u_day_peaks as (
    select user_id, coalesce(max(c), 0) as peak_day
    from u_day group by user_id
  ),
  u_totals as (
    select c.user_id,
           coalesce(p.email, max(c.user_email_snapshot), '(deleted user)') as entity_label,
           count(*)::bigint as total_requests,
           sum(coalesce(c.input_tokens,0))::bigint as total_input_tokens,
           sum(coalesce(c.output_text_tokens,0)
             + coalesce(c.output_thoughts_tokens,0))::bigint as total_output_tokens,
           sum(case when c.status not in ('success','fallback_used') then 1 else 0 end)::bigint as errors
    from calls c left join public.profiles p on p.id = c.user_id
    group by c.user_id, p.email
  )
  select 'key'::text, t.api_key_id, t.entity_label,
         t.total_requests, t.total_input_tokens, t.total_output_tokens,
         coalesce(kp.peak_min, 0), coalesce(kp.peak_min_in, 0), coalesce(kdp.peak_day, 0),
         t.errors
  from k_totals t
  left join k_peaks     kp  on kp.api_key_id  is not distinct from t.api_key_id
  left join k_day_peaks kdp on kdp.api_key_id is not distinct from t.api_key_id
  union all
  select 'user'::text, t.user_id, t.entity_label,
         t.total_requests, t.total_input_tokens, t.total_output_tokens,
         coalesce(up.peak_min, 0), coalesce(up.peak_min_in, 0), coalesce(udp.peak_day, 0),
         t.errors
  from u_totals t
  left join u_peaks     up  on up.user_id  is not distinct from t.user_id
  left join u_day_peaks udp on udp.user_id is not distinct from t.user_id;
end;
$$;

revoke all on function public.admin_stats_summary(timestamptz) from public, anon, authenticated;
grant execute on function public.admin_stats_summary(timestamptz) to service_role;

-- ─── 6. RPC: admin_stats_timeseries ───────────────────────────────────
-- Bucketed counts for the dashboard chart. Bucket = 'hour' for short
-- ranges, 'day' for long ones. Scope = 'all' | 'key' | 'user'.
create or replace function public.admin_stats_timeseries(
  p_start     timestamptz,
  p_end       timestamptz,
  p_bucket    text,           -- 'hour' or 'day'
  p_scope     text,           -- 'all' | 'key' | 'user'
  p_entity_id uuid             -- nullable when scope='all'
)
returns table (
  bucket        timestamptz,
  requests      bigint,
  input_tokens  bigint,
  output_tokens bigint
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_bucket not in ('hour','day') then
    raise exception 'p_bucket must be ''hour'' or ''day''';
  end if;
  if p_scope not in ('all','key','user') then
    raise exception 'p_scope must be ''all'', ''key'', or ''user''';
  end if;

  return query
  select
    date_trunc(p_bucket, c.started_at)               as bucket,
    count(*)::bigint                                  as requests,
    sum(coalesce(c.input_tokens, 0))::bigint          as input_tokens,
    sum(coalesce(c.output_text_tokens, 0)
      + coalesce(c.output_thoughts_tokens, 0))::bigint as output_tokens
  from public.ai_feedback_calls c
  where c.started_at >= p_start
    and c.started_at <  p_end
    and (
      p_scope = 'all'
      or (p_scope = 'key'  and c.api_key_id = p_entity_id)
      or (p_scope = 'user' and c.user_id    = p_entity_id)
    )
  group by 1
  order by 1;
end;
$$;

revoke all on function public.admin_stats_timeseries(timestamptz, timestamptz, text, text, uuid) from public, anon, authenticated;
grant execute on function public.admin_stats_timeseries(timestamptz, timestamptz, text, text, uuid) to service_role;
