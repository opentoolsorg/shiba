CREATE TABLE knowledge_vector_cleanup (
  chunk_id TEXT PRIMARY KEY,
  source_kind TEXT NOT NULL CHECK(source_kind IN ('file', 'note')),
  source_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX knowledge_vector_cleanup_source ON knowledge_vector_cleanup(source_kind, source_id);
