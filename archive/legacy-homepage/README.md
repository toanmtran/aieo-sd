# Legacy homepage pieces

Two modules from the glassmorphism-era homepage that nothing imported any
more after the neubrutalism redesign.

## Files here

- `src/components/home/TaskCard.tsx`: the old task card (`glass-card-flat`, `badge-teal` / `badge-amber` styling). The homepage now renders its own cards in `src/app/page.tsx`.
- `src/data/featured.ts`: featured-task config with Chart.js configs for the system tasks seeded by `supabase/seed.sql`. The homepage now keeps its featured list in `src/app/page.tsx` and previews charts from `public/charts/*.html`.

Nothing else in the live code referred to them, so nothing else changed.
