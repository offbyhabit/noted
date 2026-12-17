BEGIN;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM knowledge_api_tokens WHERE revoked_at IS NULL AND expires_at>now()) THEN
        RAISE EXCEPTION 'Revoke active API tokens before removing their table';
    END IF;
END;
$$;

DROP TABLE knowledge_api_tokens;

COMMIT;
