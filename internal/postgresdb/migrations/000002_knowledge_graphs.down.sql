BEGIN;

-- An application rollback keeps graph writes intact and leaves this migration applied.
-- Refuse a destructive downgrade while any graph or recorded graph change exists.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM knowledge_graphs) OR EXISTS (
        SELECT 1 FROM change_log WHERE record->>'kind' = 'knowledgegraphs'
    ) THEN
        RAISE EXCEPTION 'Knowledge graph data must be preserved';
    END IF;
END;
$$;

DROP TABLE knowledge_graph_layout;
DROP TABLE knowledge_graph_config;
DROP TABLE knowledge_node_tags;
DROP TABLE knowledge_sources;
DROP TABLE knowledge_relationships;
DROP TABLE knowledge_nodes;
DROP TABLE knowledge_graphs;

COMMIT;
