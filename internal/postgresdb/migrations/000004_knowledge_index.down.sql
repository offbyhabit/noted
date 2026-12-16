BEGIN;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM embedding_profiles) THEN
        RAISE EXCEPTION 'Knowledge index preferences must be preserved';
    END IF;
END;
$$;

DROP TRIGGER provider_embedding_changed ON local_providers;
DROP TRIGGER nodes_embedding_changed ON knowledge_nodes;
DROP TRIGGER notes_embedding_deleted ON notes;
DROP TRIGGER notes_embedding_saved ON notes;
DROP FUNCTION noted_provider_embedding_changed();
DROP FUNCTION noted_node_embedding_changed();
DROP FUNCTION noted_note_embedding_changed();
DROP FUNCTION noted_seed_embedding_jobs(UUID);
DROP FUNCTION noted_enqueue_embedding(UUID,TEXT,UUID,UUID,BIGINT);
DROP TABLE knowledge_embeddings;
DROP TABLE knowledge_chunks;
DROP TABLE embedding_jobs;
DROP TABLE embedding_profiles;

COMMIT;
