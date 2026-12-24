-- Files, notes and company brain facts move to their own vector index (CONTEXT_VECTORS).
-- vector_state 'stored': the vector is in that index. 'refused': the embedding model does not take
-- the text, so only keyword search finds it. NULL: the context.vectors job must still embed the text.
ALTER TABLE knowledge_chunks ADD COLUMN vector_state TEXT;
CREATE INDEX IF NOT EXISTS knowledge_chunks_without_vector
  ON knowledge_chunks(created_at) WHERE vector_state IS NULL;

-- The rows from before this migration name vectors in the old index, so they get NULL.
ALTER TABLE brain_vectors ADD COLUMN vector_state TEXT;
