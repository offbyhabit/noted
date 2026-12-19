import {localRecord, type Entry, type Feed, type Kind, type Live, type Mutation, type MutationResult, type Note} from './model';

type Bind = string | number | null;
export type WorkspaceConnection = {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, ...params: Bind[]): Promise<unknown>;
  getFirstAsync<T>(sql: string, ...params: Bind[]): Promise<T | null>;
  getAllAsync<T>(sql: string, ...params: Bind[]): Promise<T[]>;
  closeAsync(): Promise<void>;
};

type Queue = {
  seq: number; draft: string | null; frozen: string | null; issue: string | null;
  conflict: string | null; updated: number;
};
export type Issue = {seq: number; local: Mutation; remote: Entry | null; message: string};
export type NoteSummary = {
  id: string; revision: number; updatedAt: number; title: string; folderId: string; favorite: number;
  state: Note['state']; tagIds: string; snippet?: string;
};
export type NoteFilter = {
  state?: Note['state']; folder?: string; tag?: string; favorite?: boolean;
  order?: 'title' | 'recent'; query?: string; offset?: number; limit?: number;
};
export const schema = `
  PRAGMA journal_mode = WAL;
  PRAGMA secure_delete = ON;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS meta (name TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS records (
    kind TEXT NOT NULL, id TEXT NOT NULL, revision INTEGER NOT NULL, json TEXT NOT NULL,
    PRIMARY KEY (kind, id)
  );
  CREATE TABLE IF NOT EXISTS queue (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, id TEXT NOT NULL,
    draft TEXT, frozen TEXT, issue TEXT, conflict TEXT, updated INTEGER NOT NULL,
    UNIQUE (kind, id)
  );
  CREATE TABLE IF NOT EXISTS visible (
    kind TEXT NOT NULL, id TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY (kind, id)
  );
  CREATE TABLE IF NOT EXISTS notes (
    id TEXT PRIMARY KEY, revision INTEGER NOT NULL, updatedAt INTEGER NOT NULL,
    title TEXT NOT NULL, folderId TEXT NOT NULL, favorite INTEGER NOT NULL,
    state TEXT NOT NULL, tagIds TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS notes_recent ON notes(state, updatedAt DESC, id);
  CREATE INDEX IF NOT EXISTS notes_folder ON notes(state, folderId, updatedAt DESC, id);
  CREATE VIRTUAL TABLE IF NOT EXISTS note_text USING fts5(id UNINDEXED,title,body, tokenize='unicode61');
  CREATE TABLE IF NOT EXISTS recent_queries (query TEXT PRIMARY KEY, used_at INTEGER NOT NULL);
`;

const parse = <T>(value: string | null | undefined): T | null => value ? JSON.parse(value) as T : null;

export class WorkspaceDB {
  private tail = Promise.resolve();
  constructor(private readonly db: WorkspaceConnection, private readonly randomUUID: () => string) {}

  private serialize<T>(work: () => Promise<T>) {
    const result = this.tail.then(work);
    this.tail = result.then(() => {}, () => {});
    return result;
  }

  private transaction<T>(work: () => Promise<T>) {
    return this.serialize(async () => {
      await this.db.execAsync('BEGIN IMMEDIATE');
      try {
        const result = await work();
        await this.db.execAsync('COMMIT');
        return result;
      } catch (error) {
        await this.db.execAsync('ROLLBACK');
        throw error;
      }
    });
  }

  close() {return this.serialize(() => this.db.closeAsync());}

  private queue(kind: Kind, id: string) {
    return this.db.getFirstAsync<Queue>('SELECT * FROM queue WHERE kind=? AND id=?', kind, id);
  }

  private async project(kind: Kind, id: string) {
    const q = await this.queue(kind, id);
    const local = parse<Mutation>(q?.draft ?? q?.frozen);
    const record = local && q
      ? localRecord(local, q.updated)
      : parse<Entry>((await this.db.getFirstAsync<{json: string}>('SELECT json FROM records WHERE kind=? AND id=?', kind, id))?.json);
    if (record?.data && !record.deleted) {
      await this.db.runAsync('INSERT OR REPLACE INTO visible VALUES (?, ?, ?)', kind, id, JSON.stringify(record));
    } else {
      await this.db.runAsync('DELETE FROM visible WHERE kind=? AND id=?', kind, id);
    }
    if (kind !== 'notes') return;
    await this.db.runAsync('DELETE FROM note_text WHERE rowid=(SELECT rowid FROM notes WHERE id=?)', id);
    if (record?.kind === 'notes' && record.data && !record.deleted) {
      const note = record.data;
      await this.db.runAsync('INSERT OR REPLACE INTO notes VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        id, record.revision, record.updatedAt, note.title, note.folderId, Number(note.favorite), note.state, JSON.stringify(note.tagIds ?? []));
      await this.db.runAsync('INSERT INTO note_text(rowid,id,title,body) VALUES ((SELECT rowid FROM notes WHERE id=?), ?, ?, ?)', id, id, note.title, note.body);
    } else {
      await this.db.runAsync('DELETE FROM notes WHERE id=?', id);
    }
  }

  private async store(record: Entry) {
    if (!record.revision) return;
    await this.db.runAsync(`INSERT INTO records VALUES (?, ?, ?, ?)
      ON CONFLICT(kind,id) DO UPDATE SET revision=excluded.revision,json=excluded.json WHERE excluded.revision>records.revision`,
    record.kind, record.id, record.revision, JSON.stringify(record));
  }

  position() {
    return this.serialize(async () => {
      const row = await this.db.getAllAsync<{name: string; value: string}>('SELECT * FROM meta');
      const meta = Object.fromEntries(row.map(item => [item.name, item.value]));
      if (!meta.device) throw new Error('The sync device is unavailable.');
      return {device: meta.device, cursor: Number(meta.cursor ?? 0)};
    });
  }

  pull(feed: Feed) {
    return this.transaction(async () => {
      const affected = new Map<string, Entry>();
      for (const {record} of feed.changes) {
        await this.store(record);
        affected.set(record.kind + ':' + record.id, record);
      }
      for (const record of affected.values()) await this.project(record.kind, record.id);
      await this.db.runAsync(`INSERT INTO meta VALUES (?, ?)
        ON CONFLICT(name) DO UPDATE SET value=excluded.value WHERE CAST(excluded.value AS INTEGER)>CAST(meta.value AS INTEGER)`, 'cursor', String(feed.cursor));
    });
  }

  save(mutation: Omit<Mutation, 'id'>) {
    return this.transaction(async () => {
      const q = await this.queue(mutation.kind, mutation.recordId);
      const previous = parse<Mutation>(q?.draft ?? q?.frozen);
      const draft = {...mutation, base: previous?.base ?? mutation.base, id: this.randomUUID()};
      await this.db.runAsync(`INSERT INTO queue(kind,id,draft,updated) VALUES (?,?,?,?)
        ON CONFLICT(kind,id) DO UPDATE SET draft=excluded.draft,updated=excluded.updated,
        issue=CASE WHEN queue.frozen IS NULL THEN NULL ELSE queue.issue END`,
      draft.kind, draft.recordId, JSON.stringify(draft), Date.now());
      await this.project(draft.kind, draft.recordId);
    });
  }

  next() {
    return this.transaction(async () => {
      const q = await this.db.getFirstAsync<Queue>('SELECT * FROM queue WHERE issue IS NULL ORDER BY seq LIMIT 1');
      if (!q) return null;
      const mutation = parse<Mutation>(q.frozen ?? q.draft);
      if (!mutation) throw new Error('The pending change could not be opened.');
      if (!q.frozen) await this.db.runAsync('UPDATE queue SET frozen=draft,draft=NULL WHERE seq=?', q.seq);
      return {seq: q.seq, mutation};
    });
  }

  acknowledge(seq: number, result: MutationResult, mutationID: string) {
    return this.transaction(async () => {
      const q = await this.db.getFirstAsync<Queue>('SELECT * FROM queue WHERE seq=?', seq);
      if (!q || parse<Mutation>(q.frozen)?.id !== mutationID) return;
      const {kind, id} = result.record;
      await this.store(result.record);
      if (result.status === 'conflict') {
        await this.db.runAsync('UPDATE queue SET issue=?,conflict=? WHERE seq=?',
          'This item also changed on the server.', JSON.stringify(result.record), seq);
      } else if (q.draft) {
        const draft = JSON.parse(q.draft) as Mutation;
        draft.base = result.record.revision;
        await this.db.runAsync('UPDATE queue SET draft=?,frozen=NULL WHERE seq=?', JSON.stringify(draft), seq);
      } else {
        await this.db.runAsync('DELETE FROM queue WHERE seq=?', seq);
      }
      await this.project(kind, id);
    });
  }

  block(seq: number, message: string, mutationID: string) {
    return this.serialize(() => this.db.runAsync("UPDATE queue SET issue=? WHERE seq=? AND json_extract(frozen, '$.id')=?", message, seq, mutationID));
  }

  hasWork() {
    return this.serialize(async () => !!await this.db.getFirstAsync('SELECT 1 FROM queue WHERE issue IS NULL LIMIT 1'));
  }

  resolve(seq: number, choice: 'remote' | 'local' | 'copy', expectedRevision?: number) {
    return this.transaction(async () => {
      const q = await this.db.getFirstAsync<Queue>('SELECT * FROM queue WHERE seq=? AND issue IS NOT NULL', seq);
      const mutation = parse<Mutation>(q?.draft ?? q?.frozen);
      if (!q || !mutation) return;
      const {kind, recordId} = mutation;
      const remote = parse<Entry>((await this.db.getFirstAsync<{json: string}>('SELECT json FROM records WHERE kind=? AND id=?', kind, recordId))?.json);
      if (choice === 'local' && q.conflict && remote?.deleted) throw new Error('Save a separate copy of the deleted note to preserve your edit.');
      if (choice === 'local' && q.conflict && expectedRevision !== (remote?.revision ?? 0)) {
        throw new Error('The server version changed again. Review the latest version before applying your edit.');
      }
      await this.db.runAsync('DELETE FROM queue WHERE seq=?', seq);
      if (choice !== 'remote') {
        const copy = choice === 'copy';
        const next = {...mutation, id: this.randomUUID(), recordId: copy ? this.randomUUID() : recordId,
          base: copy ? 0 : q.conflict ? remote?.revision ?? 0 : mutation.base};
        if (copy && kind === 'notes' && next.data && !next.delete) {
          const note = next.data as Note;
          next.data = {...note, title: note.title.slice(0, 145) + ' (local copy)', folderId: '', tagIds: [], state: 'active'};
        }
        await this.db.runAsync('INSERT INTO queue(kind,id,draft,updated) VALUES (?,?,?,?)',
          kind, next.recordId, JSON.stringify(next), Date.now());
        if (copy) await this.project(kind, next.recordId);
      }
      await this.project(kind, recordId);
    });
  }

  issues() {
    return this.serialize(async () => {
      const rows = await this.db.getAllAsync<Queue & {latest: string | null}>(`
        SELECT queue.*, records.json AS latest FROM queue
        LEFT JOIN records ON queue.kind=records.kind AND queue.id=records.id
        WHERE queue.issue IS NOT NULL ORDER BY queue.seq`);
      return rows.map(row => ({seq: row.seq, local: JSON.parse((row.draft ?? row.frozen)!) as Mutation,
        remote: row.conflict ? parse<Entry>(row.latest ?? row.conflict) : null, message: row.issue!}));
    });
  }

  pending() {
    return this.serialize(async () => (await this.db.getFirstAsync<{count: number}>('SELECT count(*) AS count FROM queue'))?.count ?? 0);
  }

  get<K extends Kind>(kind: K, id: string) {
    return this.serialize(async () => parse<Live<K>>((await this.db.getFirstAsync<{json: string}>(
      'SELECT json FROM visible WHERE kind=? AND id=?', kind, id))?.json));
  }

  list<K extends Kind>(kind: K) {
    return this.serialize(async () => (await this.db.getAllAsync<{json: string}>(
      'SELECT json FROM visible WHERE kind=? ORDER BY id', kind)).map(row => JSON.parse(row.json) as Live<K>));
  }

  notes(filter: NoteFilter) {
    return this.serialize(() => {
      const tokens = filter.query?.match(/[\p{L}\p{N}_]+/gu)?.slice(0, 12);
      if (filter.query && !tokens?.length) return Promise.resolve([]);
      const match = tokens?.map(word => '"' + word + '"*').join(' AND ');
      const where = ['n.state=?'];
      const params: (string | number)[] = [filter.state ?? 'active'];
      if (filter.folder !== undefined) {where.push('n.folderId=?'); params.push(filter.folder);}
      if (filter.tag) {where.push('EXISTS (SELECT 1 FROM json_each(n.tagIds) WHERE value=?)'); params.push(filter.tag);}
      if (filter.favorite) where.push('n.favorite=1');
      if (match) {where.push('note_text MATCH ?'); params.push(match);}
      const order = match ? 'bm25(note_text,0,4,1),n.updatedAt DESC' :
        filter.order === 'title' ? 'n.title COLLATE NOCASE' : 'n.updatedAt DESC';
      return this.db.getAllAsync<NoteSummary>(
        `SELECT n.* ${match ? ",snippet(note_text,-1,'⟦','⟧','…',18) AS snippet" : ''} FROM notes n
        ${match ? 'JOIN note_text ON note_text.rowid=n.rowid' : ''} WHERE ${where.join(' AND ')}
        ORDER BY ${order},n.id LIMIT ? OFFSET ?`, ...params, filter.limit ?? 40, filter.offset ?? 0);
    });
  }

  recentQueries() {
    return this.serialize(async () => (await this.db.getAllAsync<{query: string}>(
      'SELECT query FROM recent_queries ORDER BY used_at DESC LIMIT 8')).map(row => row.query));
  }

  remember(query: string) {
    return this.transaction(async () => {
      await this.db.runAsync('INSERT OR REPLACE INTO recent_queries VALUES (?,?)', query, Date.now());
      await this.db.runAsync('DELETE FROM recent_queries WHERE query NOT IN (SELECT query FROM recent_queries ORDER BY used_at DESC LIMIT 8)');
    });
  }
}
