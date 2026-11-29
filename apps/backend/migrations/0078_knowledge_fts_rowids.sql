DELETE FROM knowledge_fts;
INSERT INTO knowledge_fts (rowid, chunk_id, workspace_id, scope, source_kind, source_id, text)
SELECT chunks.rowid, chunks.id, chunks.workspace_id, chunks.scope, chunks.source_kind, chunks.source_id, chunks.text
FROM knowledge_chunks AS chunks;
