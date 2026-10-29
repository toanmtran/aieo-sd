-- Migration 067: the welcome message mentions the starting credits
--
-- New accounts get 500 credits at their first sign-in
-- (ensure_profile_entitlements, migration 052). The welcome message's third
-- step now says so and links to the AI Usage page. If the starting credits
-- change, change this text too (Admin → Announcements → Special messages).
--
-- Saved like an admin's edit (admin_save_special_message, migration 064):
-- the new words are a new announcement row, so anyone who already got the
-- welcome keeps what they were sent. The title stays as it is.

with words as (
  insert into public.announcements (title, body, audience)
  select a.title, $body$Hi, and welcome! Aieo is your studio for IELTS Writing practice.

**Getting started**
1. **Pick a task** on the homepage, or make your own with **Create a Task**.
2. Press **Start Writing** to plan and draft your answer in a workspace.
3. When you're done, press **Get AI feedback** for a detailed review. As a welcome gift, we've added **500 free credits** for AI feedback to your account. You can manage your AI usage anytime on your [AI Usage](/usage) page.

Your essays and saved vocabulary are always in your **Dashboard**. Happy writing!$body$, 'welcome'
    from public.special_messages m
    join public.announcements a on a.id = m.announcement_id
   where m.key = 'welcome'
  returning id
)
update public.special_messages m
   set announcement_id = words.id,
       updated_at = now()
  from words
 where m.key = 'welcome';
