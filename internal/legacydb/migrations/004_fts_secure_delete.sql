-- Rebuild the index to drop old segments before enabling secure deletes for future changes.
INSERT INTO notes_fts(notes_fts) VALUES('rebuild');
INSERT INTO notes_fts(notes_fts,rank) VALUES('secure-delete',1);
