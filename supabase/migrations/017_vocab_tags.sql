-- Vocab tags: per-user tag system for vocabulary items
-- Adds: enabled column, vocab_tags table, vocab_item_tags junction table

-- ── enabled column ────────────────────────────────────────────────────────────
ALTER TABLE vocab_items ADD COLUMN IF NOT EXISTS enabled BOOLEAN NOT NULL DEFAULT TRUE;

-- ── vocab_tags ────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS vocab_tags (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID        NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  name       TEXT        NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, name)
);

CREATE INDEX IF NOT EXISTS vocab_tags_user_idx ON vocab_tags(user_id);

ALTER TABLE vocab_tags ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users manage own vocab tags" ON vocab_tags
  FOR ALL USING (auth.uid() = user_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.vocab_tags TO authenticated;
GRANT SELECT                         ON TABLE public.vocab_tags TO anon;
GRANT ALL                            ON TABLE public.vocab_tags TO service_role;

-- ── vocab_item_tags ───────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS vocab_item_tags (
  vocab_item_id UUID NOT NULL REFERENCES vocab_items(id) ON DELETE CASCADE,
  vocab_tag_id  UUID NOT NULL REFERENCES vocab_tags(id)  ON DELETE CASCADE,
  PRIMARY KEY (vocab_item_id, vocab_tag_id)
);

ALTER TABLE vocab_item_tags ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users manage own vocab item tags" ON vocab_item_tags
  FOR ALL USING (
    EXISTS (
      SELECT 1 FROM vocab_items WHERE id = vocab_item_id AND user_id = auth.uid()
    )
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.vocab_item_tags TO authenticated;
GRANT SELECT                         ON TABLE public.vocab_item_tags TO anon;
GRANT ALL                            ON TABLE public.vocab_item_tags TO service_role;
