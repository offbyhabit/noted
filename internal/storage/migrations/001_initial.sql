CREATE TABLE users (
 id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL,
 password TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE sessions (
 id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 digest BLOB NOT NULL UNIQUE, label TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_owner ON sessions(owner, expires_at);
CREATE TABLE devices (
 owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, id TEXT NOT NULL,
 cursor INTEGER NOT NULL DEFAULT 0, seen_at INTEGER NOT NULL, PRIMARY KEY(owner, id)
);
CREATE TABLE notes (
 owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, id TEXT NOT NULL,
 revision INTEGER NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)), updated_at INTEGER NOT NULL, PRIMARY KEY(owner,id)
);
CREATE INDEX notes_recent ON notes(owner,updated_at DESC);
CREATE INDEX notes_folder ON notes(owner,json_extract(data,'$.folderId'));
CREATE TABLE note_revisions (
 owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, id TEXT NOT NULL, revision INTEGER NOT NULL,
 data TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(owner,id,revision)
);
CREATE TABLE folders (
 owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, id TEXT NOT NULL,
 revision INTEGER NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)), updated_at INTEGER NOT NULL, PRIMARY KEY(owner,id)
);
CREATE INDEX folders_parent ON folders(owner,json_extract(data,'$.parentId'));
CREATE TABLE tags (
 owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, id TEXT NOT NULL,
 revision INTEGER NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)), updated_at INTEGER NOT NULL, PRIMARY KEY(owner,id)
);
CREATE TABLE note_tags (
 owner TEXT NOT NULL, note TEXT NOT NULL, tag TEXT NOT NULL, PRIMARY KEY(owner,note,tag),
 FOREIGN KEY(owner,note) REFERENCES notes(owner,id) ON DELETE CASCADE,
 FOREIGN KEY(owner,tag) REFERENCES tags(owner,id) ON DELETE CASCADE
);
CREATE INDEX note_tags_tag ON note_tags(owner,tag);
CREATE TABLE mind_maps (
 owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, id TEXT NOT NULL,
 revision INTEGER NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)), updated_at INTEGER NOT NULL, PRIMARY KEY(owner,id)
);
CREATE TABLE mind_map_nodes (
 owner TEXT NOT NULL, map TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL,
 PRIMARY KEY(owner,map,id), FOREIGN KEY(owner,map) REFERENCES mind_maps(owner,id) ON DELETE CASCADE
);
CREATE TABLE mind_map_edges (
 owner TEXT NOT NULL, map TEXT NOT NULL, id TEXT NOT NULL, source TEXT NOT NULL, target TEXT NOT NULL,
 PRIMARY KEY(owner,map,id), FOREIGN KEY(owner,map,source) REFERENCES mind_map_nodes(owner,map,id) ON DELETE CASCADE,
 FOREIGN KEY(owner,map,target) REFERENCES mind_map_nodes(owner,map,id) ON DELETE CASCADE
);
CREATE TABLE user_preferences (
 owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, id TEXT NOT NULL CHECK(id='appearance'),
 revision INTEGER NOT NULL, data TEXT NOT NULL CHECK(json_valid(data)), updated_at INTEGER NOT NULL, PRIMARY KEY(owner,id)
);
CREATE TABLE change_log (
 sequence INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 record TEXT NOT NULL
);
CREATE INDEX change_owner ON change_log(owner,sequence);
CREATE TABLE processed_mutations (
 owner TEXT NOT NULL, device TEXT NOT NULL, id TEXT NOT NULL, fingerprint BLOB NOT NULL, result TEXT NOT NULL,
 PRIMARY KEY(owner,device,id), FOREIGN KEY(owner,device) REFERENCES devices(owner,id) ON DELETE CASCADE
);
CREATE TABLE tombstones (
 owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL, id TEXT NOT NULL,
 revision INTEGER NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(owner,kind,id)
);
CREATE VIRTUAL TABLE notes_fts USING fts5(owner UNINDEXED, id UNINDEXED, title, body, tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER notes_ai AFTER INSERT ON notes WHEN json_extract(new.data,'$.state')='active' BEGIN
 INSERT INTO notes_fts VALUES (new.owner,new.id,json_extract(new.data,'$.title'),json_extract(new.data,'$.body'));
END;
CREATE TRIGGER notes_ad AFTER DELETE ON notes BEGIN
 DELETE FROM notes_fts WHERE owner=old.owner AND id=old.id;
END;
CREATE TRIGGER notes_au AFTER UPDATE ON notes BEGIN
 DELETE FROM notes_fts WHERE owner=old.owner AND id=old.id;
 INSERT INTO notes_fts SELECT new.owner,new.id,json_extract(new.data,'$.title'),json_extract(new.data,'$.body') WHERE json_extract(new.data,'$.state')='active';
END;
