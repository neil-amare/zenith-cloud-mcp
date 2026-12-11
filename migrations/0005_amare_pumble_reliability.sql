-- Add soft-delete support on amare_posts and raw_meta_json / attachments indexing support
ALTER TABLE amare_posts ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0;
