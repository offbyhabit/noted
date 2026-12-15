BEGIN;

CREATE TABLE users (
    id UUID PRIMARY KEY,
    email TEXT NOT NULL,
    name TEXT NOT NULL,
    password TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL
);
CREATE UNIQUE INDEX users_email_lower ON users (lower(email));

CREATE TABLE sessions (
    id UUID PRIMARY KEY,
    owner UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    digest BYTEA NOT NULL UNIQUE,
    label TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX sessions_owner ON sessions (owner, expires_at);

CREATE TABLE devices (
    owner UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id UUID NOT NULL,
    cursor BIGINT NOT NULL DEFAULT 0,
    seen_at BIGINT NOT NULL,
    PRIMARY KEY (owner, id)
);

CREATE TABLE folders (
    owner UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id UUID NOT NULL,
    revision BIGINT NOT NULL,
    data JSONB NOT NULL,
    updated_at BIGINT NOT NULL,
    parent_id UUID GENERATED ALWAYS AS (NULLIF(data->>'parentId', '')::UUID) STORED,
    PRIMARY KEY (owner, id),
    FOREIGN KEY (owner, parent_id) REFERENCES folders(owner, id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX folders_parent ON folders (owner, parent_id);

CREATE TABLE notes (
    owner UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id UUID NOT NULL,
    revision BIGINT NOT NULL,
    data JSONB NOT NULL,
    updated_at BIGINT NOT NULL,
    folder_id UUID GENERATED ALWAYS AS (NULLIF(data->>'folderId', '')::UUID) STORED,
    search_document TSVECTOR GENERATED ALWAYS AS (
        setweight(to_tsvector('simple'::regconfig, coalesce(data->>'title','')), 'A') ||
        setweight(to_tsvector('simple'::regconfig, coalesce(data->>'body','')), 'B')
    ) STORED,
    PRIMARY KEY (owner, id),
    FOREIGN KEY (owner, folder_id) REFERENCES folders(owner, id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX notes_recent ON notes (owner, updated_at DESC);
CREATE INDEX notes_folder ON notes (owner, folder_id);
CREATE INDEX notes_search ON notes USING GIN (search_document) WHERE data->>'state' = 'active';

CREATE TABLE note_revisions (
    owner UUID NOT NULL,
    id UUID NOT NULL,
    revision BIGINT NOT NULL,
    data JSONB NOT NULL,
    updated_at BIGINT NOT NULL,
    PRIMARY KEY (owner, id, revision),
    FOREIGN KEY (owner, id) REFERENCES notes(owner, id) ON DELETE CASCADE
);

CREATE TABLE tags (
    owner UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id UUID NOT NULL,
    revision BIGINT NOT NULL,
    data JSONB NOT NULL,
    updated_at BIGINT NOT NULL,
    PRIMARY KEY (owner, id)
);
CREATE TABLE note_tags (
    owner UUID NOT NULL,
    note UUID NOT NULL,
    tag UUID NOT NULL,
    PRIMARY KEY (owner, note, tag),
    FOREIGN KEY (owner, note) REFERENCES notes(owner, id) ON DELETE CASCADE,
    FOREIGN KEY (owner, tag) REFERENCES tags(owner, id) ON DELETE CASCADE
);
CREATE INDEX note_tags_tag ON note_tags (owner, tag);

CREATE TABLE mind_maps (
    owner UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id UUID NOT NULL,
    revision BIGINT NOT NULL,
    data JSONB NOT NULL,
    updated_at BIGINT NOT NULL,
    PRIMARY KEY (owner, id)
);
CREATE TABLE mind_map_nodes (
    owner UUID NOT NULL,
    map UUID NOT NULL,
    id UUID NOT NULL,
    data JSONB NOT NULL,
    PRIMARY KEY (owner, map, id),
    FOREIGN KEY (owner, map) REFERENCES mind_maps(owner, id) ON DELETE CASCADE
);
CREATE TABLE mind_map_edges (
    owner UUID NOT NULL,
    map UUID NOT NULL,
    id UUID NOT NULL,
    source UUID NOT NULL,
    target UUID NOT NULL,
    PRIMARY KEY (owner, map, id),
    FOREIGN KEY (owner, map, source) REFERENCES mind_map_nodes(owner, map, id) ON DELETE CASCADE,
    FOREIGN KEY (owner, map, target) REFERENCES mind_map_nodes(owner, map, id) ON DELETE CASCADE
);
CREATE INDEX mind_map_edges_source ON mind_map_edges (owner, map, source);
CREATE INDEX mind_map_edges_target ON mind_map_edges (owner, map, target);

CREATE TABLE user_preferences (
    owner UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id TEXT NOT NULL CHECK (id = 'appearance'),
    revision BIGINT NOT NULL,
    data JSONB NOT NULL,
    updated_at BIGINT NOT NULL,
    PRIMARY KEY (owner, id)
);

CREATE TABLE sync_counters (
    owner UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    last_sequence BIGINT NOT NULL CHECK (last_sequence >= 0)
);
CREATE TABLE change_log (
    owner UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    sequence BIGINT NOT NULL,
    record JSONB NOT NULL,
    PRIMARY KEY (owner, sequence)
);
CREATE INDEX change_record ON change_log (owner, (record->>'kind'), (record->>'id'));

CREATE TABLE processed_mutations (
    owner UUID NOT NULL,
    device UUID NOT NULL,
    id UUID NOT NULL,
    fingerprint BYTEA NOT NULL,
    result JSONB NOT NULL,
    PRIMARY KEY (owner, device, id),
    FOREIGN KEY (owner, device) REFERENCES devices(owner, id) ON DELETE CASCADE
);
CREATE INDEX processed_record ON processed_mutations (owner, (result #>> '{record,kind}'), (result #>> '{record,id}'));

CREATE TABLE tombstones (
    owner UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    id TEXT NOT NULL,
    revision BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    PRIMARY KEY (owner, kind, id)
);

CREATE TABLE note_shares (
    owner UUID NOT NULL,
    note_id UUID NOT NULL,
    token TEXT UNIQUE,
    mode TEXT NOT NULL CHECK (mode IN ('full', 'title')),
    show_updated BOOLEAN NOT NULL,
    generation BIGINT NOT NULL DEFAULT 1,
    total_views BIGINT NOT NULL DEFAULT 0,
    last_viewed_at BIGINT,
    PRIMARY KEY (owner, note_id),
    FOREIGN KEY (owner, note_id) REFERENCES notes(owner, id) ON DELETE CASCADE
);
CREATE TABLE note_share_visits (
    owner UUID NOT NULL,
    note_id UUID NOT NULL,
    visit UUID NOT NULL,
    viewed_at BIGINT NOT NULL,
    PRIMARY KEY (owner, note_id, visit),
    FOREIGN KEY (owner, note_id) REFERENCES note_shares(owner, note_id) ON DELETE CASCADE
);
CREATE INDEX note_share_visits_recent ON note_share_visits (owner, note_id, viewed_at);

CREATE FUNCTION revoke_inactive_note_share() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
    UPDATE note_shares SET token = NULL, generation = generation + 1
      WHERE owner = NEW.owner AND note_id = NEW.id AND token IS NOT NULL;
    RETURN NEW;
END;
$$;

CREATE TRIGGER notes_disable_share AFTER UPDATE OF data ON notes
FOR EACH ROW WHEN (NEW.data->>'state' <> 'active')
EXECUTE FUNCTION revoke_inactive_note_share();

COMMIT;
