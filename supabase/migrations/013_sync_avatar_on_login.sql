-- ═══════════════════════════════════════════════════════════
-- Migration 013: Sync avatar_url + display_name on every login
-- The existing handle_new_user() trigger only fires on INSERT,
-- so profile pics never update when a user changes their Google
-- account photo and logs back in.
-- ═══════════════════════════════════════════════════════════

create or replace function public.handle_user_updated()
returns trigger as $$
begin
  -- Only sync if metadata actually changed (avoids redundant writes)
  if (old.raw_user_meta_data is distinct from new.raw_user_meta_data)
     or (old.email is distinct from new.email) then
    update public.profiles
    set
      display_name = coalesce(
        new.raw_user_meta_data->>'full_name',
        new.raw_user_meta_data->>'name',
        split_part(new.email, '@', 1)
      ),
      avatar_url = coalesce(
        new.raw_user_meta_data->>'avatar_url',
        new.raw_user_meta_data->>'picture',
        ''
      )
    where id = new.id;
  end if;
  return new;
end;
$$ language plpgsql security definer;

create trigger on_auth_user_updated
  after update on auth.users
  for each row execute function public.handle_user_updated();

-- Grant execute to the roles Supabase uses internally when auth.users is mutated.
-- The function is security definer (runs as owner/postgres), but the trigger
-- dispatcher still checks execute privilege on the function for the calling role.
grant execute on function public.handle_user_updated() to postgres, service_role, supabase_auth_admin;
