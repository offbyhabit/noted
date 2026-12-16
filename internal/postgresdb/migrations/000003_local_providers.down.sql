BEGIN;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM local_providers) THEN
        RAISE EXCEPTION 'Local provider settings must be preserved';
    END IF;
END;
$$;

DROP TABLE local_providers;

COMMIT;
