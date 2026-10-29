-- Migration 061: lock down profiles
--
-- Step two (after 060 and the app build that uses it). Until now profiles
-- had a SELECT policy of `true` and Supabase's default table grants, so:
--
--   * anyone, signed in or not, could read every user's email, credit
--     balance and admin flag through the API with the public anon key;
--   * any signed-in user could UPDATE their own is_admin and credits. The
--     "update own profile" policy checks the row, not the columns, and 041's
--     column-level REVOKE on credits had no effect while the table-level
--     UPDATE grant stood. So anyone could make themselves an admin (and with
--     it read every workspace) or give themselves unlimited credits.
--
-- From here:
--   * Anyone can read who someone is: id, display_name, avatar_url,
--     created_at. Email, credits and is_admin can't be read through the API
--     at all; get_my_profile() returns the caller's own (060). SECURITY
--     DEFINER functions (is_app_admin, get_project_members, the admin_* and
--     credit functions, the auth triggers) run as their owner and are
--     unaffected.
--   * Signed-in users can update only their own display_name and avatar_url
--     (synced from Google at sign-in). Nobody inserts or deletes profiles
--     through the API: the auth trigger creates them.
--   * task_accepted_contributors is dropped. Nothing uses it, and as a plain
--     view it ran with its owner's rights, so it listed the accepted
--     contributors of private tasks too.
--
-- Realtime still reports changes to a profile row, but only with the columns
-- the subscriber may read; the workspace refetches its balance through
-- get_my_profile() when that happens.

-- Column-level grants only take effect once the table-level ones are gone.
revoke select, insert, update, delete on public.profiles from anon, authenticated;

grant select (id, display_name, avatar_url, created_at) on public.profiles to anon, authenticated;
grant update (display_name, avatar_url) on public.profiles to authenticated;

-- Dead without the INSERT privilege; dropped so it doesn't suggest otherwise.
drop policy if exists "Users can insert own profile" on public.profiles;

drop view if exists public.task_accepted_contributors;
