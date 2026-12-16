BEGIN;

CREATE TABLE password_recoveries (
    owner UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    nonce UUID NOT NULL,
    code_digest BYTEA NOT NULL CHECK (octet_length(code_digest) = 32),
    credential_digest BYTEA NOT NULL CHECK (octet_length(credential_digest) = 32),
    issued_at TIMESTAMPTZ NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    attempts SMALLINT NOT NULL CHECK (attempts BETWEEN 0 AND 5),
    window_start TIMESTAMPTZ NOT NULL,
    sent SMALLINT NOT NULL CHECK (sent BETWEEN 1 AND 4)
);
CREATE INDEX password_recoveries_issue_time ON password_recoveries (issued_at);

COMMIT;
