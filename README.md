# Aieo

A collaborative IELTS writing application: task browsing and authoring, shared writing workspaces, tracked edits and comments, vocabulary practice, AI feedback, and chat.

The application runs as one Next.js service with Supabase Auth, Postgres and Realtime. Feature modules separate browser interaction, data access and server workflows. Database policies enforce access even when a client bypasses the interface.

## Start here

- [Update the existing production app](SETUP.md#update-the-existing-production-app): deploy to the current Render service using the existing Supabase and Google OAuth setup.
- [Fresh installation](SETUP.md#fresh-installation-only) and [local development](SETUP.md#local-development): create a separate environment for a teammate or a new installation.
- [Architecture guide](docs/architecture.md): module responsibilities, runtime diagrams, important flows and design decisions.
- [Course mapping and presentation walkthrough](docs/design/course-mapping.md): explain the design using concrete code and course concepts.
- [Detailed file and database inventory](structure.txt): find the relevant implementation.

Teammates setting up local development use their own development Supabase project and `.env.local`. Updating the existing production app does not require a new project or OAuth configuration. Production credentials and private AI prompts are not distributed with this repository. The public chart-creation prompt remains available under `public/prompts/`.

## Check a change

Use Node 22.23.5 (`.nvmrc`), then install the committed dependencies with `npm ci`:

```sh
npm audit --audit-level=high
npm run check
npm run db:verify
npm run build
```

GitHub Actions runs these checks without production secrets. `check` runs TypeScript, dependency-boundary checks, and offline regression suites. `db:verify` rebuilds the database in memory and checks real PostgreSQL permissions and core flows; it never connects to a Supabase project. The production build needs the public Supabase environment variables from setup.

Before deploying interaction changes, also exercise the affected flow in a development browser. Automated checks cover important failure paths but do not simulate every browser interaction or external AI response.

## Working on the code

Put visual controls in `src/components`, route composition in `src/app`, and reusable feature behavior in `src/lib`. Shared contracts belong in `src/types` or their feature's `src/lib` folder. Library modules should not depend on components or route modules. Keep private configuration and provider calls out of browser import chains.

Prefer a small module with a clear input and result when separating responsibilities. Preserve existing permissions, autosave/lock ordering, credit accounting and response formats when refactoring. Add a regression case for consequential behavior being moved.

Pushes update GitHub. Production deployment is a separate owner action: in the existing Render service, choose **Manual Deploy → Deploy latest commit** after reviewing and validating the commit. Keep production administration with the owner.
