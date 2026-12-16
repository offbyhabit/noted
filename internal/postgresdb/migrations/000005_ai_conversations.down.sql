BEGIN;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM ai_conversations) THEN
        RAISE EXCEPTION 'Refusing to remove persisted AI conversations';
    END IF;
END;
$$;

DROP TABLE ai_messages, ai_conversations;

COMMIT;
