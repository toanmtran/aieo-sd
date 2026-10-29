-- Vocabulary items: phrases saved from writing workspaces

-- ── Table ────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS vocab_items (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id  UUID        NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id     UUID        NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  phrase      TEXT        NOT NULL,
  example     TEXT        NOT NULL DEFAULT '',
  note        TEXT        NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS vocab_items_project_idx ON vocab_items(project_id);
CREATE INDEX IF NOT EXISTS vocab_items_user_idx    ON vocab_items(user_id);
CREATE INDEX IF NOT EXISTS vocab_items_created_idx ON vocab_items(created_at DESC);

ALTER TABLE vocab_items ENABLE ROW LEVEL SECURITY;

-- Project members can view vocab from their projects
CREATE POLICY "Project members view vocab" ON vocab_items
  FOR SELECT USING (
    user_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM projects p
      WHERE p.id = vocab_items.project_id
        AND (
          p.creator_id = auth.uid()
          OR EXISTS (
            SELECT 1 FROM project_contributors pc
            WHERE pc.project_id = p.id AND pc.user_id = auth.uid()
          )
        )
    )
  );

CREATE POLICY "User inserts own vocab" ON vocab_items
  FOR INSERT WITH CHECK (user_id = auth.uid());

CREATE POLICY "User updates own vocab" ON vocab_items
  FOR UPDATE USING (user_id = auth.uid());

CREATE POLICY "User deletes own vocab" ON vocab_items
  FOR DELETE USING (user_id = auth.uid());

-- ── Grants ───────────────────────────────────────────────────────────────────
-- Allow PostgREST (running as `anon` / `authenticated`) to use the table.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.vocab_items TO authenticated;
GRANT SELECT                         ON TABLE public.vocab_items TO anon;

-- Allow the sequence backing the primary key (none here — it's UUID, but grant
-- usage on the table to service_role so admin operations work too).
GRANT ALL ON TABLE public.vocab_items TO service_role;
