# Real-time co-editing engine

The workspace was first built for several members typing in the same box at
once, like Google Docs. Each box had a Yjs document (a CRDT) that was kept
in step with the editor's DOM by diffing its plain text on every keystroke.
Updates were broadcast to the other members over a Supabase Realtime
channel, along with live cursor positions, full-HTML snapshots in
suggesting mode, and coloured highlights for remote insertions and
deletions.

The workspace lock (migrations 020/021, `src/lib/workspace-lock.ts`) later
made editing one member at a time: RLS rejects box writes from anyone not
holding the lock, and members without it see a "workspace in use" screen
instead of the editor. After that, nothing was ever merged. Updates from the
same user were ignored, and blocked members had no editor to apply updates
to. The only consumer left was an admin observer watching live, who now
follows the editor's autosaves through Realtime database changes instead.

## Files here

- `src/lib/collab.ts`: `CollabEngine` (presence, cursor, content and Yjs broadcasts) plus DOM helpers for remote cursors and highlighted remote edits.
- `src/lib/ot.ts`: text diffing and operational-transform helpers that turned DOM edits into Yjs operations.
- `src/lib/yjs-binding.ts`: base64 encoding for Yjs updates sent over Realtime and stored in `writing_boxes.yjs_state`.

## Removed from live code

- The workspace page's Y.Doc per box, keystroke diffing, remote cursor overlay, content broadcasts and the dead "pending remote content" queue (about 460 lines).
- The `yjs` dependency, the `[data-rt-ins]` / `[data-rt-del]` styles, and filters for those elements in `src/lib/tracked-changes.ts` and `src/lib/chat/base-context.ts`.
- The AI worker no longer clears `yjs_state` or deletes from the unused `suggestions` table.

Kept: the "who's online" dots on member avatars, now served by the much
smaller `src/lib/workspace-presence.ts`.

## Database

Migration `056_drop_coediting_leftovers.sql` drops what migration 001 added
for this design: `writing_boxes.yjs_state` and `version`,
`profiles.cursor_color`, the comment-threading columns `comments.parent_id` /
`resolved` / `resolved_by` / `resolved_at`, and the `suggestions` table.
