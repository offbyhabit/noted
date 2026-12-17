BEGIN;

CREATE TABLE knowledge_api_tokens (
    owner UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id UUID NOT NULL,
    name TEXT NOT NULL CHECK (octet_length(name) BETWEEN 1 AND 100),
    digest BYTEA NOT NULL UNIQUE CHECK (octet_length(digest)=32),
    knowledge_read BOOLEAN NOT NULL,
    ai_chat BOOLEAN NOT NULL,
    grants JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,
    last_used_at TIMESTAMPTZ,
    PRIMARY KEY (owner,id),
    CHECK (knowledge_read OR ai_chat),
    CHECK (expires_at>created_at)
);
CREATE INDEX knowledge_api_tokens_recent ON knowledge_api_tokens(owner,created_at DESC,id);

COMMIT;
