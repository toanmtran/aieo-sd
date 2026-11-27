# Aieo — Deployment and Setup Guide

## Update the existing production app

**For the owner updating `aieo.space`, start here.** Keep the existing Supabase project, Google OAuth configuration, Render service, domain, keys and private prompts. Creating a new project or following the fresh-installation steps below is not part of an update.

The application fixes are in commit **`bd60f60`** on **`toanmtran/aieo-sd` → `main`**. Migrations **070–075 have already been applied and verified on the existing production database** for this capstone upgrade. There is no remaining Supabase setup for this release. Do not rerun those migrations or run `fresh-setup.sql` against production.

To deploy this release using the existing Render service:

1. Open [Render Dashboard](https://dashboard.render.com) and click the existing **aieo-sg** web service.
2. Click **Settings** in the left sidebar. Under **Build & Deploy**, confirm the repository is `toanmtran/aieo-sd` and the branch is `main`. Beside **Build Command**, click **Edit**, enter `npm ci --include=dev && npm run build`, and save the change. If it already matches, leave it as it is.
3. Click **Environment** in the left sidebar, then **Edit** under **Environment Variables**. Set **NODE_VERSION** to **22.23.5** (add that variable only if absent). Use the save dropdown and select **Save only**; the next step starts the build. Existing keys, AI settings and other variables stay as configured.
4. Open the service's **Deploys** page. Click **Manual Deploy → Deploy latest commit**. This is the action that starts the application deployment; pushing to GitHub or closing the source-update form does not deploy it.
5. Open the new deployment and wait until it shows **Live**. Confirm it deployed `bd60f60` or a later commit containing those fixes. If it shows **Failed**, inspect that deployment's build/runtime log; the update is not live yet.
6. Open [aieo.space](https://aieo.space), refresh, sign in, and check the dashboard and a workspace. Make and save a small edit, then reload to verify it persisted.

Use Node **22.23.5** (the version in `.nvmrc`) for local development, CI and Render. Updating `render.yaml` in Git does not by itself guarantee that an existing service's settings have changed.

Render documents the [environment save options](https://render.com/docs/configure-environment-variables#in-the-render-dashboard) and [manual deployment menu](https://render.com/docs/deploys#manual-deploys).

### Other existing installations

The production status above applies to the owner's existing `aieo.space` deployment. For a separate installation, check its applied migrations and apply only the missing ones before deploying code that requires them. An installation at 069 needs **070_workspace_creation.sql**, **071_ai_completion.sql**, and **072_workspace_mutations.sql**, in order. An installation at 072 needs **073_save_and_release_workspace.sql**, **074_task_revisions.sql**, and **075_feedback_draft_guard.sql**, in order. Apply 073–075 in one transaction (`BEGIN;` before the first file, `COMMIT;` after the last), rolling back on any failure. Never use the fresh database bundle to upgrade an existing database.

### Who starts from scratch?

The steps below are **only for a new, separate installation**, such as a teammate's development environment. For local development, also see [Local Development](#local-development). They are not instructions to recreate the live app.

---

## Fresh installation only

For a brand-new environment, follow Steps 1–7 in order.

## Step 1: Create a Supabase Project

1. Go to [supabase.com](https://supabase.com) and sign up (free).
2. Click **New Project**.
3. Choose your org, name it `aieo`, set a database password (save this!), pick the nearest region.
4. Wait for it to finish provisioning (~2 min).
5. Go to **Settings → API**. Copy these values:
   - `Project URL` → this is your `NEXT_PUBLIC_SUPABASE_URL`
   - `anon public` key → this is your `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `service_role` key → this is your `SUPABASE_SERVICE_ROLE_KEY` (keep secret!)

---

## Step 2: Set Up Google OAuth in Supabase

1. Go to [Google Cloud Console](https://console.cloud.google.com/).
2. Create a new project (name it `Aieo`).
3. Go to **APIs & Services → OAuth consent screen**:
   - Choose **External** user type.
   - Fill in app name: `Aieo`, user support email: your email.
   - Add your app's domain (e.g., `aieo.onrender.com`) to authorized domains.
   - Save and continue through the remaining steps.
4. Go to **APIs & Services → Credentials**:
   - Click **Create Credentials → OAuth 2.0 Client IDs**.
   - Application type: **Web application**.
   - Name: `Aieo Web`
   - Authorized redirect URIs: Add `https://<YOUR_SUPABASE_PROJECT_REF>.supabase.co/auth/v1/callback`
     (Find your project ref in Supabase Settings → General.) This is the only redirect URI Google needs; the app's own `/auth/callback` is configured in Supabase in Step 6.
   - Click **Create**.
   - Copy the **Client ID** and **Client Secret**.
5. Back in Supabase, go to **Authentication → Providers → Google**:
   - Enable it.
   - Paste your Client ID and Client Secret.
   - Save.

---

## Step 3: Set Up the Database

1. In this repo, run `npm ci` (if you haven't yet), then `npm run db:bundle`. It writes `supabase/fresh-setup.sql`, which is `schema.sql`, `seed.sql` (the featured system tasks) and every migration, in order, in one file.
2. In Supabase, go to **SQL Editor**, paste the whole of `supabase/fresh-setup.sql`, and click **Run**.
   If the editor won't take a script that large, run `supabase/schema.sql`, then `supabase/seed.sql`, then each file in `supabase/migrations/` in numeric order instead.
3. Go to **Table Editor** to check that the tables exist (profiles, tasks, writing_boxes, ai_feedback_jobs, etc.).

### Deploy the `embed` Edge Function

Task creation stores an embedding of each prompt, and the duplicate-task warning searches those embeddings. They come from the `embed` Edge Function in `supabase/functions/embed/`, which uses Supabase's built-in `gte-small` model (no API key needed). Deploy it with the Supabase CLI:

```bash
npx supabase login
npx supabase link --project-ref <YOUR_SUPABASE_PROJECT_REF>
npx supabase functions deploy embed
```

---

## Step 4: Deploy to Render

The app runs as a single Render web service, described in `render.yaml`. The AI feedback worker runs inside that same process.

1. Push this code to a GitHub repository.
2. Go to [render.com](https://render.com) and sign in with GitHub.
3. Click **New → Blueprint** and pick your `aieo` repo. Render reads `render.yaml` and creates the `aieo` web service.
4. Render asks for the variables marked `sync: false` in `render.yaml`. Fill in at least:
   ```
   NEXT_PUBLIC_SUPABASE_URL       = <from Step 1>
   NEXT_PUBLIC_SUPABASE_ANON_KEY  = <from Step 1>
   SUPABASE_SERVICE_ROLE_KEY      = <from Step 1>
   VENICE_API_KEY                 = <see Step 5>
   OPENROUTER_API_KEY             = <see Step 5>
   NEXT_PUBLIC_SITE_URL           = https://aieo.onrender.com  (your service URL or custom domain)
   ```
   For AI features, also configure the model and pricing variables described in Step 5. Production values belong in the owner's Render dashboard; the repository contains only variable names.
5. Click **Apply** and wait for the first deploy to finish. Your app is at `https://<service-name>.onrender.com`.

Deployments are manual (`autoDeploy: false`). The owner reviews the chosen commit before deploying it from Render. Code running in production can access server secrets, so collaborators must not have uncontrolled deployment access. Keep production Render/Supabase access with the owner and do not enable production-secret-bearing previews for unreviewed branches.

If you manage the service with a Blueprint, also set the Blueprint's **Settings → Auto Sync → No**. Service auto-deploy and Blueprint auto-sync are separate controls; a Blueprint change can otherwise trigger a deployment. See [Render's manual sync instructions](https://render.com/docs/infrastructure-as-code#disabling-automatic-sync).

---

## Step 5: Configure AI Feedback

AI feedback runs in a background worker inside the Next.js server process (`src/lib/ai-feedback/worker.ts`), so the provider keys are ordinary server environment variables: set them in the Render dashboard for production and in `.env.local` for local development.

Venice is the default provider for subscribed users; when Venice errors, the worker falls back to OpenRouter. Admins can also pick OpenRouter directly from the AI modal.

1. Add the provider keys (skip this if you already did it in Step 4):
   ```
   VENICE_API_KEY     = <your-venice-api-key>
   OPENROUTER_API_KEY = <your-openrouter-api-key>
   ```
2. Set the model IDs for each enabled provider. There are no model defaults in the code:
   ```
   VENICE_MODEL        = <your chosen Venice model ID>
   OPENROUTER_MODEL    = <your chosen OpenRouter model ID>
   OPENROUTER_SITE_URL = https://your-domain.example
   OPENROUTER_APP_NAME = Aieo
   ```
3. Set `AI_OPENROUTER_INPUT_RATE_USD_PER_M`, `AI_OPENROUTER_OUTPUT_RATE_USD_PER_M`, `AI_VENICE_INPUT_RATE_USD_PER_M`, `AI_VENICE_OUTPUT_RATE_USD_PER_M`, and `AI_FEEDBACK_USD_PER_CREDIT`. Rates are USD per million tokens; the credit conversion must be positive. Use your provider's rates and your own commercial settings. Configure rates for both feedback providers, even if only one provider is enabled.
4. To enable chat, also set `OPENROUTER_CHAT_MODEL`, `AI_CHAT_INPUT_RATE_USD_PER_M`, `AI_CHAT_CACHED_INPUT_RATE_USD_PER_M`, `AI_CHAT_OUTPUT_RATE_USD_PER_M`, `AI_CHAT_MARKUP_PERCENT`, and `AI_FEEDBACK_MARKUP_PERCENT`. Chat uses the same feedback credit conversion to price its shared wallet. Set routing preferences with `OPENROUTER_CHAT_PROVIDER_ORDER` and `OPENROUTER_CHAT_PROVIDER_ONLY`; use your chosen provider slugs.
5. Redeploy (or restart `npm run dev`) so the app picks up the new variables.
6. Load the AI prompts (below).

`render.yaml` and `.env.local.example` list the configuration names. Private values have no source-code fallback: incomplete configuration disables the affected AI feature before a paid provider call. For an existing Render service, `sync: false` does not supply new values: add them manually in **Environment** before deploying. Existing dashboard values are retained. See [Render's Blueprint reference](https://render.com/docs/blueprint-spec#setting-environment-variables).

### AI prompts

The system prompts for AI feedback and chat are private: they are not in this repository. The server reads them from the `ai_prompts` table (migration 069) with the service-role key and keeps them for five minutes. The migration enables RLS and revokes table access from the `anon` and `authenticated` roles; database owners and service-role credentials can still read it. Until the prompts are loaded, AI feedback and chat report that they are not configured.

The app reads these keys:

| Key | Used for |
|-----|----------|
| `task1_chart_review`, `task1_chart_refine` | Task 1 with a chart: round 1, round 2 |
| `task1_diagram_review`, `task1_diagram_refine` | Task 1 with a process or map |
| `task2_review`, `task2_refine`, `task2_format` | Task 2: review, content refinement, markup fixes |
| `chat_system`, `chat_summary` | Chat with Aieo AI, and folding older turns into a summary |

The owner keeps the editable copy outside git, one file per key, in `private/ai-prompts/<key>.md` (the `private/` folder is git-ignored). To load or change prompts:

1. Edit the files in `private/ai-prompts/`.
2. Run `npm run prompts:sql`. It writes `private/ai-prompts.sql`.
3. Run that file in the Supabase SQL Editor. Prompts with the same key are replaced; the server picks them up within five minutes.

Never commit or share `private/`, and keep the service-role key to yourself: it can read the prompts. Without the owner's prompts, a copy of this project still runs, with its AI features answering that they aren't set up; to try them, add prompts of your own under the keys above.

---

## Step 5b: Admin Stats Dashboard

The `/admin` page shows per-call usage (requests, peak/min, peak/day, input/output tokens) for each AI provider and each subscribed user, with a time-series chart and a per-user detail page. It reads `ai_feedback_calls`, which gets one row per provider call, through the `admin_stats_summary` and `admin_stats_timeseries` functions (migrations 033 and 053). The admin pages call the database directly through `admin_usage_stats`, `admin_usage_timeseries`, `admin_calls` and `admin_search_users` (migrations 058 and 059), which check admin rights themselves.

1. Promote yourself to admin in the SQL Editor:
   ```sql
   update public.profiles set is_admin = true where email = 'you@example.com';
   ```
2. The next time you sign in (or refresh), an **Admin → Usage stats** link appears in the sidebar.

**Removing a subscribed user does not delete their stats.** `ai_feedback_calls.user_id` is `ON DELETE SET NULL` and each row carries an email/name snapshot, so historical totals stay accurate; the deleted user just shows up labelled `(deleted user)` in the dashboard.

### Managing subscriptions (migration 037)

Three SQL helpers, all callable from the SQL Editor. Access is restricted at the GRANT layer: only `service_role` (and the SQL Editor's `postgres` superuser) can EXECUTE these functions. Authenticated users cannot call them from the client API at all — even a hijacked admin account is locked out, because PostgREST rejects the call before any function code runs. A future admin web UI for these must call them from the app server with the service-role key, never from the browser. (The read-only admin pages are different: they call database functions that check `is_admin` themselves, migrations 058 and 059.)

```sql
-- Grant a permanent subscription to one user:
select public.admin_grant_subscription('user@example.com');

-- Grant a 30-day subscription:
select public.admin_grant_subscription('user@example.com', now() + interval '30 days');

-- Soft-terminate a user (their subscription row stays so stats survive
-- and re-subscribing later preserves their original created_at):
select public.admin_terminate_subscription('user@example.com');

-- Soft-terminate several users at once:
select public.admin_terminate_subscriptions(array[
  'alice@example.com',
  'bob@example.com',
  'carol@example.com'
]);

-- Re-subscribe a previously-terminated user — same call as the initial
-- grant, no special "reactivate" needed:
select public.admin_grant_subscription('alice@example.com');
```

**Soft termination** = `subscriptions.expires_at` is set to `now()`. The `/api/ai-feedback` route already rejects calls when `expires_at` is in the past, so the user stops being able to use AI feedback immediately. Their `subscriptions` row stays so their `created_at` (when they first subscribed) is preserved across termination/re-subscription cycles. Their `ai_feedback_calls` history is unaffected because those rows reference `user_id`, not subscription status.

To add credits to a user by hand, run `node --env-file=.env.local scripts/topup-credits.mjs <email> <amount>`.

### Admin observer mode (migration 034)

Migration 034 gives admins read-only visibility into any workspace:

- Each row in the per-user detail page (`/admin/users/[id]`) gets a **Workspace → Open** link that opens `/write/[projectId]` in a new tab.
- The workspace recognises the admin and enters **observer mode**: the lock is never acquired, the admin never appears in the members' online list, and every mutation (add/delete/move/collapse box, edit content, create/edit/delete remark) is blocked at the click handler, the SQL policy, and the lock check (defence in depth).
- The member holding the lock autosaves about 1.5 seconds after they stop typing, and the observer's view updates each time a save lands.
- A purple banner across the top of the workspace reminds the admin they're observing and shows who currently holds the lock (or "Workspace vacant").
- The admin never blocks the real user — to a member, the workspace stays vacant unless another member is actually editing it.

### Notifications and announcements (migrations 063, 064)

Signed-in users get a bell in the navbar with their unread count, the latest five notifications in its dropdown, and every notification on `/notifications`. A notification is created in the database, in the same transaction as the event, when:

- someone is added to a workspace as a contributor (removing them takes it back);
- someone proposes an update to a task the user owns;
- the owner accepts or declines the user's update request;
- an admin sends the user an announcement;
- the user signs in for the first time (the welcome message, below).

New notifications reach open tabs through Supabase Realtime and show a toast in the bottom-right corner. Users can only read their own and mark them read (`mark_notifications_read`).

Admins write announcements at **Admin → Announcements** (`/admin/announcements`): to everyone, or to people chosen by name or email (a pasted list of emails works too). The message supports Markdown and has a preview. Each announcement opens on its own page (`/announcements/[id]`), and the admin page lists every announcement sent with how many recipients have read it. Recipients see announcements as from **Admin**, with the app's icon: they can't see which admin sent one (migration 064).

**Special messages** are announcements the app sends by itself. There is one, the **welcome message**: each account created after migration 064 gets it once, at its first sign-in (`deliver_welcome_message`, called from `/auth/callback`). On the same admin page it can be switched off and on, and reworded. Switching it back on sends it only to accounts created from then on. New words go to whoever gets it next; people who already got it keep the words they were sent. Announcements go out through `admin_send_announcement` and are listed by `admin_announcements`, both of which check admin rights themselves. An announcement can't be unsent from the app; to remove one, delete it in the SQL Editor (`delete from public.announcements where id = '…'`), which also removes its notifications.

Notifications are small (one row per recipient), but they are never cleared on their own. If the database ever gets close to its limit, old read ones can go:

```sql
delete from public.notifications where read_at < now() - interval '1 year';
```

---

## Step 6: Update Supabase Auth Settings

1. In Supabase → **Authentication → URL Configuration**:
   - Site URL: `https://aieo.onrender.com` (your Render URL or custom domain)
   - Redirect URLs: Add `https://aieo.onrender.com/auth/callback`, plus `http://localhost:3000/auth/callback` for local development
2. Save.

---

## Step 7: Publish Google OAuth

1. Back in Google Cloud Console → **OAuth consent screen**.
2. If still in "Testing" mode, you can add test users (your email) to use it immediately.
3. When ready for public launch, click **Publish App** and go through verification.
   - Note: Until published, only test users can log in. Add your own email first to test.

---

## You're Done!

Visit your Render URL. The app should be live.

### Limits and Costs to Monitor

| Service    | Limit                               | What Happens                                                            |
|------------|-------------------------------------|-------------------------------------------------------------------------|
| Supabase   | 500MB database                      | Writes fail                                                             |
| Supabase   | 50k MAU                             | Auth fails                                                              |
| Supabase   | 1GB file storage                    | Uploads fail                                                            |
| Supabase   | 200 concurrent Realtime connections, 2M messages a month | Live updates (notifications, workspace locks, request changes) stop arriving; pages catch up when reloaded or refocused |
| Render     | Free service sleeps after 15 min idle | The next request takes a while because it has to wake the service up |
| Venice / OpenRouter | Your prepaid balance with each provider | Users see "system busy" when a provider rejects calls |

Supabase and Render free plans don't charge you; they stop working when a limit is hit. Venice and OpenRouter are paid per token, which is what the user credit system pays for. Check usage in each dashboard.

### Local Development

```bash
npm ci
cp .env.local.example .env.local
# Fill in YOUR development Supabase project values; AI is optional
npm run dev
```

Visit `http://localhost:3000`.

Each teammate should use a separate development Supabase project (Steps 1–3), including that project's service-role key. Non-AI server features such as project creation also need this key. Never share the production `.env.local` or production service-role key. Without the owner's AI settings and prompts, the core app can be developed against your own database; AI remains disabled until you configure your own models, rates, provider keys, and prompts.

`.env.local` and other `.env.*` files are ignored by Git; `.env.local.example` is a tracked template with blank/placeholder values. `private/` is also ignored. Ordinary commits and pushes exclude ignored, untracked files, but manually sending the folder or force-adding a file can still disclose them. Share the new repository's clone URL, not the owner's whole working folder. The chart-creation prompt in `public/prompts/task1-diagram.txt` is intentionally public.

### Changing the Database

Every schema change is a new file in `supabase/migrations/`, numbered after the last one (for example `056_short_description.sql`). Don't edit a migration that has already been applied to a real project; write a new one that changes it.

1. Write the migration, then run `npm run db:verify`. It builds a fresh database in memory from `schema.sql`, `seed.sql` and every migration, then checks the core flows (sign-up, tasks, workspaces, the editing lock, AI jobs, credits, admin stats, notifications) as real users under Row Level Security. It takes a few seconds and needs no Supabase account or Docker.
2. Apply the new migration to the shared Supabase project in the SQL Editor. If it removes a table or column that the deployed code still uses, deploy the code first.

### Chart Libraries

Task 1 charts load Chart.js, rough.js and Google Fonts from CDNs. Chart previews run in sandboxed frames, which browsers don't cache, so the app writes local copies from `public/vendor/` into each frame instead (`src/lib/chart-frames.ts`). `src/lib/chart-frame-assets.json` lists which CDN URLs are served this way; a chart that loads anything else still fetches it from the CDN.

If the chart prompt (`public/prompts/task1-diagram.txt`) starts using a new library version or font, add its URL and a local path to that list, then run `npm run vendor:charts` and commit the files it writes.
