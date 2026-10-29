-- Migration 039: Admin chargeable-token stats + failure-rate flags
--
-- Token totals shown as user usage should not include wasted provider work
-- from failed attempts or from successful intermediate rounds in a job that
-- ultimately failed. User-aborted jobs are different: if the user clicks Stop,
-- charge the tokens already spent for that job. Keep request/error counts on
-- all completed calls so admins can still diagnose provider instability.

drop function if exists public.admin_stats_summary(timestamptz);

create or replace function public.admin_stats_summary(
  p_start timestamptz,
  p_end   timestamptz
)
returns table (
  scope                          text,
  entity_id                      uuid,
  entity_label                   text,
  total_requests                 bigint,
  total_input_tokens             bigint,
  total_output_tokens            bigint,
  peak_req_per_minute            bigint,
  peak_input_tokens_per_minute   bigint,
  peak_req_per_day               bigint,
  errors                         bigint,
  failure_rate                   double precision,
  failure_level                  text
)
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  with calls as (
    select
      c.*,
      j.status as job_status,
      case
        when j.status = 'aborted'
          then coalesce(c.input_tokens, 0)
        when c.status in ('success', 'fallback_used')
         and (c.job_id is null or j.status = 'done')
        then coalesce(c.input_tokens, 0)
        else 0
      end as chargeable_input_tokens,
      case
        when j.status = 'aborted'
          then coalesce(c.output_text_tokens, 0) + coalesce(c.output_thoughts_tokens, 0)
        when c.status in ('success', 'fallback_used')
         and (c.job_id is null or j.status = 'done')
        then coalesce(c.output_text_tokens, 0) + coalesce(c.output_thoughts_tokens, 0)
        else 0
      end as chargeable_output_tokens,
      case
        when c.status not in ('success', 'fallback_used') then 1
        else 0
      end as is_error
    from public.ai_feedback_calls c
    left join public.ai_feedback_jobs j on j.id = c.job_id
    where c.started_at >= p_start
      and c.started_at <  p_end
      and c.status <> 'in_progress'
  ),
  k_min as (
    select api_key_id, date_trunc('minute', started_at) bucket,
           count(*)::bigint c, sum(chargeable_input_tokens)::bigint it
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
           sum(c.chargeable_input_tokens)::bigint as total_input_tokens,
           sum(c.chargeable_output_tokens)::bigint as total_output_tokens,
           sum(c.is_error)::bigint as errors
    from calls c left join public.api_keys k on k.id = c.api_key_id
    group by c.api_key_id, k.name
  ),
  u_min as (
    select user_id, date_trunc('minute', started_at) bucket,
           count(*)::bigint c, sum(chargeable_input_tokens)::bigint it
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
           sum(c.chargeable_input_tokens)::bigint as total_input_tokens,
           sum(c.chargeable_output_tokens)::bigint as total_output_tokens,
           sum(c.is_error)::bigint as errors
    from calls c left join public.profiles p on p.id = c.user_id
    group by c.user_id, p.email
  )
  select
    'key'::text, t.api_key_id, t.entity_label,
    t.total_requests, t.total_input_tokens, t.total_output_tokens,
    coalesce(kp.peak_min, 0), coalesce(kp.peak_min_in, 0), coalesce(kdp.peak_day, 0),
    t.errors,
    case when t.total_requests > 0 then t.errors::double precision / t.total_requests::double precision else 0 end,
    case
      when t.total_requests < 3 or t.errors = 0 then 'none'
      when t.errors::double precision / t.total_requests::double precision >= 0.50 then 'high'
      when t.errors::double precision / t.total_requests::double precision >= 0.20 then 'mild'
      else 'none'
    end
  from k_totals t
  left join k_peaks     kp  on kp.api_key_id  is not distinct from t.api_key_id
  left join k_day_peaks kdp on kdp.api_key_id is not distinct from t.api_key_id
  union all
  select
    'user'::text, t.user_id, t.entity_label,
    t.total_requests, t.total_input_tokens, t.total_output_tokens,
    coalesce(up.peak_min, 0), coalesce(up.peak_min_in, 0), coalesce(udp.peak_day, 0),
    t.errors,
    case when t.total_requests > 0 then t.errors::double precision / t.total_requests::double precision else 0 end,
    case
      when t.total_requests < 3 or t.errors = 0 then 'none'
      when t.errors::double precision / t.total_requests::double precision >= 0.50 then 'high'
      when t.errors::double precision / t.total_requests::double precision >= 0.20 then 'mild'
      else 'none'
    end
  from u_totals t
  left join u_peaks     up  on up.user_id  is not distinct from t.user_id
  left join u_day_peaks udp on udp.user_id is not distinct from t.user_id;
end;
$$;

revoke all on function public.admin_stats_summary(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.admin_stats_summary(timestamptz, timestamptz) to service_role;

create or replace function public.admin_stats_timeseries(
  p_start     timestamptz,
  p_end       timestamptz,
  p_bucket    text,
  p_scope     text,
  p_entity_id uuid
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
    date_trunc(p_bucket, c.started_at) as bucket,
    count(*)::bigint as requests,
    sum(
      case
        when j.status = 'aborted'
          then coalesce(c.input_tokens, 0)
        when c.status in ('success', 'fallback_used')
         and (c.job_id is null or j.status = 'done')
        then coalesce(c.input_tokens, 0)
        else 0
      end
    )::bigint as input_tokens,
    sum(
      case
        when j.status = 'aborted'
          then coalesce(c.output_text_tokens, 0) + coalesce(c.output_thoughts_tokens, 0)
        when c.status in ('success', 'fallback_used')
         and (c.job_id is null or j.status = 'done')
        then coalesce(c.output_text_tokens, 0) + coalesce(c.output_thoughts_tokens, 0)
        else 0
      end
    )::bigint as output_tokens
  from public.ai_feedback_calls c
  left join public.ai_feedback_jobs j on j.id = c.job_id
  where c.started_at >= p_start
    and c.started_at <  p_end
    and c.status <> 'in_progress'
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
