-- Fix for NOT NULL constraint on embeddings.embedding column
-- This allows the workflow to queue embeddings with NULL values initially

ALTER TABLE embeddings ALTER COLUMN embedding DROP NOT NULL;
