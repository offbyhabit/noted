BEGIN;

CREATE TABLE knowledge_graphs (
    owner UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id UUID NOT NULL,
    revision BIGINT NOT NULL,
    data JSONB NOT NULL,
    updated_at BIGINT NOT NULL,
    PRIMARY KEY (owner, id)
);
CREATE INDEX knowledge_graphs_recent ON knowledge_graphs (owner, updated_at DESC);

CREATE TABLE knowledge_nodes (
    owner UUID NOT NULL,
    graph UUID NOT NULL,
    id UUID NOT NULL,
    revision BIGINT NOT NULL,
    data JSONB NOT NULL,
    PRIMARY KEY (owner, graph, id),
    FOREIGN KEY (owner, graph) REFERENCES knowledge_graphs (owner, id) ON DELETE CASCADE
);
CREATE INDEX knowledge_nodes_exact ON knowledge_nodes (owner, id);

CREATE TABLE knowledge_relationships (
    owner UUID NOT NULL,
    graph UUID NOT NULL,
    id UUID NOT NULL,
    source UUID NOT NULL,
    target UUID NOT NULL,
    revision BIGINT NOT NULL,
    data JSONB NOT NULL,
    PRIMARY KEY (owner, graph, id),
    FOREIGN KEY (owner, graph, source) REFERENCES knowledge_nodes (owner, graph, id) ON DELETE CASCADE,
    FOREIGN KEY (owner, graph, target) REFERENCES knowledge_nodes (owner, graph, id) ON DELETE CASCADE,
    CHECK (source <> target)
);
CREATE INDEX knowledge_relationships_source ON knowledge_relationships (owner, graph, source);
CREATE INDEX knowledge_relationships_target ON knowledge_relationships (owner, graph, target);

CREATE TABLE knowledge_sources (
    owner UUID NOT NULL,
    graph UUID NOT NULL,
    node UUID NOT NULL,
    note UUID NOT NULL,
    PRIMARY KEY (owner, graph, node, note),
    FOREIGN KEY (owner, graph, node) REFERENCES knowledge_nodes (owner, graph, id) ON DELETE CASCADE,
    FOREIGN KEY (owner, note) REFERENCES notes (owner, id) ON DELETE CASCADE
);
CREATE INDEX knowledge_sources_note ON knowledge_sources (owner, note);

CREATE TABLE knowledge_node_tags (
    owner UUID NOT NULL,
    graph UUID NOT NULL,
    node UUID NOT NULL,
    tag UUID NOT NULL,
    PRIMARY KEY (owner, graph, node, tag),
    FOREIGN KEY (owner, graph, node) REFERENCES knowledge_nodes (owner, graph, id) ON DELETE CASCADE,
    FOREIGN KEY (owner, tag) REFERENCES tags (owner, id) ON DELETE CASCADE
);
CREATE INDEX knowledge_node_tags_tag ON knowledge_node_tags (owner, tag);

CREATE TABLE knowledge_graph_config (
    owner UUID NOT NULL,
    graph UUID NOT NULL,
    data JSONB NOT NULL,
    PRIMARY KEY (owner, graph),
    FOREIGN KEY (owner, graph) REFERENCES knowledge_graphs (owner, id) ON DELETE CASCADE
);
CREATE TABLE knowledge_graph_layout (
    owner UUID NOT NULL,
    graph UUID NOT NULL,
    viewport JSONB NOT NULL,
    positions JSONB NOT NULL,
    PRIMARY KEY (owner, graph),
    FOREIGN KEY (owner, graph) REFERENCES knowledge_graphs (owner, id) ON DELETE CASCADE
);

COMMIT;
