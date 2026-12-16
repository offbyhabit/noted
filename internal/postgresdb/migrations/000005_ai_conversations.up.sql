BEGIN;

CREATE TABLE ai_conversations (
    owner UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id UUID NOT NULL,
    title TEXT NOT NULL CHECK (octet_length(title) BETWEEN 1 AND 240),
    selection JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (owner,id)
);
CREATE INDEX ai_conversations_recent ON ai_conversations (owner,updated_at DESC,id);

CREATE TABLE ai_messages (
    owner UUID NOT NULL,
    conversation UUID NOT NULL,
    id UUID NOT NULL,
    ordinal INTEGER NOT NULL CHECK (ordinal > 0),
    role TEXT NOT NULL CHECK (role IN ('user','assistant')),
    state TEXT NOT NULL CHECK (state IN ('complete','streaming','stopped','failed')),
    body TEXT NOT NULL CHECK (octet_length(body) <= 131072),
    model TEXT NOT NULL DEFAULT '',
    context JSONB,
    latency_ms DOUBLE PRECISION NOT NULL DEFAULT 0,
    failure TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    lease_until TIMESTAMPTZ,
    PRIMARY KEY (owner,conversation,id),
    UNIQUE (owner,conversation,ordinal),
    FOREIGN KEY (owner,conversation) REFERENCES ai_conversations(owner,id) ON DELETE CASCADE,
    CHECK ((state='streaming') = (lease_until IS NOT NULL)),
    CHECK (role='assistant' OR (state='complete' AND context IS NULL AND model=''))
);
CREATE UNIQUE INDEX ai_messages_stream ON ai_messages (owner,conversation) WHERE state='streaming';

COMMIT;
