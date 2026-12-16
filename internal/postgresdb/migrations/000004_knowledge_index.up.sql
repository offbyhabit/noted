BEGIN;

CREATE TABLE embedding_profiles (
    owner UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    provider UUID NOT NULL,
    model TEXT NOT NULL,
    generation UUID NOT NULL,
    dimensions INTEGER CHECK (dimensions BETWEEN 1 AND 8192),
    active BOOLEAN NOT NULL DEFAULT true,
    chunk_bytes INTEGER NOT NULL CHECK (chunk_bytes BETWEEN 256 AND 32768),
    overlap_bytes INTEGER NOT NULL CHECK (overlap_bytes BETWEEN 0 AND chunk_bytes / 3),
    index_version BIGINT NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    FOREIGN KEY (owner, provider) REFERENCES local_providers (owner, id) ON DELETE CASCADE
);

CREATE TABLE embedding_jobs (
    owner UUID NOT NULL REFERENCES embedding_profiles(owner) ON DELETE CASCADE,
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    generation UUID NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('note', 'node')),
    graph UUID NOT NULL,
    source UUID NOT NULL,
    revision BIGINT NOT NULL,
    epoch BIGINT NOT NULL DEFAULT 1,
    state TEXT NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','running','done','failed','cancelled')),
    attempts INTEGER NOT NULL DEFAULT 0,
    available_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    lease UUID,
    lease_until TIMESTAMPTZ,
    failure TEXT NOT NULL DEFAULT '',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY(owner, id),
    UNIQUE(owner, kind, graph, source)
);
CREATE INDEX embedding_jobs_pending ON embedding_jobs (available_at, owner, id) WHERE state='queued';
CREATE INDEX embedding_jobs_expiring ON embedding_jobs (lease_until) WHERE state='running';
CREATE INDEX embedding_jobs_progress ON embedding_jobs (owner, state);

CREATE TABLE knowledge_chunks (
    owner UUID NOT NULL,
    id UUID NOT NULL,
    job UUID NOT NULL,
    epoch BIGINT NOT NULL,
    source_revision BIGINT NOT NULL,
    ordinal INTEGER NOT NULL,
    byte_start INTEGER NOT NULL CHECK (byte_start >= 0),
    byte_end INTEGER NOT NULL CHECK (byte_end >= byte_start),
    block TEXT NOT NULL,
    language TEXT NOT NULL,
    headings JSONB NOT NULL,
    metadata JSONB NOT NULL,
    markdown TEXT NOT NULL,
    content_hash BYTEA NOT NULL CHECK (octet_length(content_hash) = 32),
    PRIMARY KEY (owner, id),
    UNIQUE (owner, job, ordinal),
    FOREIGN KEY (owner, job) REFERENCES embedding_jobs (owner, id) ON DELETE CASCADE
);

CREATE TABLE knowledge_embeddings (
    owner UUID NOT NULL,
    id UUID NOT NULL,
    chunk UUID NOT NULL,
    provider UUID NOT NULL,
    model TEXT NOT NULL,
    generation UUID NOT NULL,
    dimensions INTEGER NOT NULL CHECK (dimensions BETWEEN 1 AND 8192),
    encoding INTEGER NOT NULL CHECK (encoding >= 1),
    content_hash BYTEA NOT NULL CHECK (octet_length(content_hash) = 32),
    vector BYTEA NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (owner, id),
    UNIQUE (owner, chunk),
    FOREIGN KEY (owner, chunk) REFERENCES knowledge_chunks (owner, id) ON DELETE CASCADE,
    FOREIGN KEY (owner, provider) REFERENCES local_providers (owner, id) ON DELETE CASCADE
);
CREATE INDEX knowledge_embeddings_hash ON knowledge_embeddings (owner, generation, content_hash);

CREATE FUNCTION noted_enqueue_embedding(account UUID, source_kind TEXT, graph_id UUID, source_id UUID, source_revision BIGINT)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO embedding_jobs(owner,generation,kind,graph,source,revision)
        SELECT owner,generation,source_kind,graph_id,source_id,source_revision
        FROM embedding_profiles WHERE owner=account AND active
    ON CONFLICT (owner,kind,graph,source) DO UPDATE SET
        generation=excluded.generation, revision=excluded.revision, epoch=embedding_jobs.epoch+1,
        state='queued', attempts=0, available_at=now(), lease=NULL, lease_until=NULL, failure='', updated_at=now();

    IF FOUND THEN
        UPDATE embedding_profiles SET index_version=index_version+1 WHERE owner=account;
    END IF;
END;
$$;

CREATE FUNCTION noted_seed_embedding_jobs(account UUID)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO embedding_jobs(owner,generation,kind,graph,source,revision)
        SELECT p.owner,p.generation,'note','00000000-0000-0000-0000-000000000000'::uuid,n.id,n.revision
        FROM embedding_profiles p JOIN notes n ON n.owner=p.owner
        WHERE p.owner=account AND p.active AND n.data->>'state'='active'
        UNION ALL
        SELECT p.owner,p.generation,'node',n.graph,n.id,n.revision
        FROM embedding_profiles p JOIN knowledge_nodes n ON n.owner=p.owner
        WHERE p.owner=account AND p.active;
END;
$$;

CREATE FUNCTION noted_note_embedding_changed()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    owner_id UUID;
    note_id UUID;
    note_state TEXT := 'deleted';
    linked RECORD;
BEGIN
    IF TG_OP = 'DELETE' THEN
        owner_id := OLD.owner;
        note_id := OLD.id;
    ELSE
        owner_id := NEW.owner;
        note_id := NEW.id;
        note_state := NEW.data->>'state';
    END IF;

    IF note_state IS DISTINCT FROM 'active' THEN
        DELETE FROM embedding_jobs WHERE owner=owner_id AND kind='note' AND source=note_id;
        IF FOUND THEN
            UPDATE embedding_profiles SET index_version=index_version+1 WHERE owner=owner_id;
        END IF;
    ELSE
        PERFORM noted_enqueue_embedding(owner_id,'note','00000000-0000-0000-0000-000000000000',note_id,NEW.revision);
    END IF;

    FOR linked IN
        SELECT n.graph,n.id,n.revision FROM knowledge_sources s
        JOIN knowledge_nodes n ON n.owner=s.owner AND n.graph=s.graph AND n.id=s.node
        WHERE s.owner=owner_id AND s.note=note_id
    LOOP
        PERFORM noted_enqueue_embedding(owner_id,'node',linked.graph,linked.id,linked.revision);
    END LOOP;
    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER notes_embedding_saved AFTER INSERT OR UPDATE ON notes
    FOR EACH ROW EXECUTE FUNCTION noted_note_embedding_changed();
CREATE TRIGGER notes_embedding_deleted BEFORE DELETE ON notes
    FOR EACH ROW EXECUTE FUNCTION noted_note_embedding_changed();

CREATE FUNCTION noted_node_embedding_changed()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        DELETE FROM embedding_jobs WHERE owner=OLD.owner AND kind='node' AND graph=OLD.graph AND source=OLD.id;
        IF FOUND THEN
            UPDATE embedding_profiles SET index_version=index_version+1 WHERE owner=OLD.owner;
        END IF;
    ELSE
        PERFORM noted_enqueue_embedding(NEW.owner,'node',NEW.graph,NEW.id,NEW.revision);
    END IF;
    RETURN NULL;
END;
$$;

CREATE TRIGGER nodes_embedding_changed AFTER INSERT OR UPDATE OR DELETE ON knowledge_nodes
    FOR EACH ROW EXECUTE FUNCTION noted_node_embedding_changed();

CREATE FUNCTION noted_provider_embedding_changed()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF (OLD.settings->>'embeddingModel',OLD.settings->>'endpoint',OLD.settings->>'kind')
        IS DISTINCT FROM (NEW.settings->>'embeddingModel',NEW.settings->>'endpoint',NEW.settings->>'kind')
        AND EXISTS(SELECT 1 FROM embedding_profiles WHERE owner=NEW.owner AND provider=NEW.id)
    THEN
        DELETE FROM embedding_jobs WHERE owner=NEW.owner;
        UPDATE embedding_profiles SET model=NEW.settings->>'embeddingModel',
            generation=gen_random_uuid(), dimensions=NULL, active=active AND NEW.settings->>'embeddingModel'<>'',
            index_version=index_version+1, updated_at=now()
        WHERE owner=NEW.owner;
        PERFORM noted_seed_embedding_jobs(NEW.owner);
    END IF;
    RETURN NULL;
END;
$$;

CREATE TRIGGER provider_embedding_changed AFTER UPDATE OF settings ON local_providers
    FOR EACH ROW EXECUTE FUNCTION noted_provider_embedding_changed();

COMMIT;
