CREATE TABLE note_shares (
 owner TEXT NOT NULL, note_id TEXT NOT NULL,
 token TEXT UNIQUE, mode TEXT NOT NULL CHECK(mode IN ('full','title')),
 show_updated INTEGER NOT NULL CHECK(show_updated IN (0,1)),
 generation INTEGER NOT NULL DEFAULT 1,
 total_views INTEGER NOT NULL DEFAULT 0, last_viewed_at INTEGER,
 PRIMARY KEY(owner,note_id),
 FOREIGN KEY(owner,note_id) REFERENCES notes(owner,id) ON DELETE CASCADE
);
CREATE TABLE note_share_visits (
 owner TEXT NOT NULL, note_id TEXT NOT NULL, visit TEXT NOT NULL,
 viewed_at INTEGER NOT NULL,
 PRIMARY KEY(owner,note_id,visit),
 FOREIGN KEY(owner,note_id) REFERENCES note_shares(owner,note_id) ON DELETE CASCADE
);
CREATE INDEX note_share_visits_recent ON note_share_visits(owner,note_id,viewed_at);
CREATE TRIGGER notes_disable_share AFTER UPDATE OF data ON notes
WHEN json_extract(new.data,'$.state') <> 'active' BEGIN
 UPDATE note_shares SET token=NULL, generation=generation+1
 WHERE owner=new.owner AND note_id=new.id AND token IS NOT NULL;
END;
