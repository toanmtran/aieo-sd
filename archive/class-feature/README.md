# Class feature

Teachers could create a class, add a co-teacher and students, and assign tasks
to the class (with drag-to-reorder). The class page showed each student's
progress on every assigned task. Teachers had a "Teaching" section in the
sidebar and students an "Enrolled" section. Both sections were already
hard-disabled (`{false && ...}`) before the feature was archived.

## Files here

- `src/app/class/create/page.tsx`: the create-class form.
- `src/app/class/[id]/page.tsx`: the class page (members, assigned tasks, student progress).
- `src/app/api/classes/**`: class CRUD, member management and task-assignment routes.

## Removed from live code

- The "Teaching" and "Enrolled" sidebar sections (`src/components/layout/Sidebar.tsx`).
- The `Class`, `ClassMember` and `ClassTask` types, and `Project.class_id` (`src/types/database.ts`).
- `class_id` handling in the create-workspace route (`src/app/api/projects/route.ts`).

## Database

Migration `054_drop_class_feature.sql` drops everything the feature used:

- Tables `classes`, `class_members` and `class_tasks`, plus their RLS policies.
- Column `projects.class_id` (FK `fk_projects_class`, index `idx_projects_class`).
- Policy "Class teachers can view class projects" on `projects`.
- Function `is_class_member_fn(uuid)`.

They were created by `supabase/schema.sql` and migrations 011, 014, 019 and 022.
Those files stay in `supabase/migrations/` because the migration chain has to
replay in order.
