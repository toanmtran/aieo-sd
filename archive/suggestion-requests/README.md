# Suggestion requests

A contributor could send the workspace owner a snapshot of their tracked
changes and remarks (`suggestion_requests.boxes_snapshot`). The owner opened
it in a review screen that replaced the boxes, ticked the boxes to take, and
accepted (applying the checked boxes' tracked changes) or declined.

By October 2026 nothing in the app could reach it: there was no button that
sent a request, no list of requests and no tab to open one, so the review
screen never showed. The workspace still read every request each time it
opened. Members now edit in turn under the workspace lock, with tracked
changes and comments made directly in the boxes.

## Files here

- `src/app/write/[projectId]/page.suggestion-requests.tsx`: excerpts of the
  workspace code (types, `ReviewBox`, state, loading, actions and the review
  screen).

## Removed from live code

- The page's state, loading, actions and review screen, the `ReviewBox`
  component, the `SuggestionBoxSnap` / `SuggestionRequest` types and
  `applyTrackedChangesToHtml`.

## Database

The `suggestion_requests` table (migration 002, grants in 015) was dropped
by migration 068, with its rows.
