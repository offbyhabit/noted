BEGIN;

CREATE TABLE local_providers (
    owner UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id UUID NOT NULL,
    settings JSONB NOT NULL,
    credential BYTEA,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (owner, id),
    CHECK (credential IS NULL OR octet_length(credential) >= 28)
);

COMMIT;
