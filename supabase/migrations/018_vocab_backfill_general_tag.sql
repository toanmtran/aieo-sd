-- Backfill: tag all existing vocab items with "general"
-- Run after 017_vocab_tags.sql

-- 1. Create a "general" vocab_tag row for every user who has vocab items
INSERT INTO vocab_tags (user_id, name)
SELECT DISTINCT user_id, 'general'
FROM vocab_items
ON CONFLICT (user_id, name) DO NOTHING;

-- 2. Link every existing vocab item to its owner's "general" tag
INSERT INTO vocab_item_tags (vocab_item_id, vocab_tag_id)
SELECT vi.id, vt.id
FROM vocab_items vi
JOIN vocab_tags vt ON vt.user_id = vi.user_id AND vt.name = 'general'
ON CONFLICT DO NOTHING;
