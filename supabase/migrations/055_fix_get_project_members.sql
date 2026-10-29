-- Migration 055: make get_project_members() callable
--
-- Since 004, the membership gate read
--   where project_id = proj_id and user_id = auth.uid()
-- and `user_id` there is ambiguous: it is both a project_contributors
-- column and one of the function's own output columns. PL/pgSQL rejects
-- the statement when planning it, so every call failed (PostgREST 400) for
-- every caller, owner included. 015 granted EXECUTE assuming a permissions
-- problem, which didn't help. The workspace page has been falling back to
-- a direct project_contributors query, which RLS limits to the caller's
-- own row, so contributors saw an incomplete member list.
--
-- Same function, with the gate's columns qualified. CREATE OR REPLACE
-- keeps the existing grants.

create or replace function public.get_project_members(proj_id uuid)
returns table(
  user_id      uuid,
  role         text,
  display_name text,
  email        text,
  avatar_url   text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner_id uuid;
begin
  -- Resolve owner id once (avoids repeated sub-selects)
  select p.creator_id into v_owner_id from public.projects p where p.id = proj_id;

  -- Gate: caller must be owner or a contributor
  if not (
    v_owner_id = auth.uid()
    or exists (
      select 1 from public.project_contributors pc
      where pc.project_id = proj_id and pc.user_id = auth.uid()
    )
  ) then
    return;
  end if;

  -- Owner (always first)
  return query
    select
      pr.id          as user_id,
      'owner'::text  as role,
      pr.display_name,
      pr.email,
      pr.avatar_url
    from public.profiles pr
    where pr.id = v_owner_id;

  -- Contributors — explicitly exclude owner so no duplicates
  return query
    select
      pc.user_id,
      'contributor'::text as role,
      pr.display_name,
      pr.email,
      pr.avatar_url
    from public.project_contributors pc
    join public.profiles pr on pr.id = pc.user_id
    where pc.project_id = proj_id
      and pc.user_id <> v_owner_id;
end;
$$;
