BEGIN;
DROP TRIGGER notes_disable_share ON notes;
DROP FUNCTION revoke_inactive_note_share();
DROP TABLE note_share_visits, note_shares, tombstones, processed_mutations, change_log,
    sync_counters, user_preferences, mind_map_edges, mind_map_nodes, mind_maps,
    note_tags, tags, note_revisions, notes, folders, devices, sessions, users;
COMMIT;
