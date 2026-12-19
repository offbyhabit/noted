import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {newNote, type Entry} from '../src/model';
import {schema, WorkspaceDB, type WorkspaceConnection} from '../src/workspace-db';

function database() {
  const db = new DatabaseSync(':memory:');
  db.exec(schema);
  const connection: WorkspaceConnection = {
    async execAsync(sql: string) {db.exec(sql);},
    async runAsync(sql: string, ...params: (string | number | null)[]) {return db.prepare(sql).run(...params);},
    async getAllAsync<T>(sql: string, ...params: (string | number | null)[]) {return db.prepare(sql).all(...params) as T[];},
    async getFirstAsync<T>(sql: string, ...params: (string | number | null)[]) {return (db.prepare(sql).get(...params) ?? null) as T | null;},
    async closeAsync() {db.close();},
  };
  return new WorkspaceDB(connection, randomUUID);
}

const technical = '# Technical document\n\n> **A quote**\n\n- [x] task\n  - nested\n\n| x | y |\n| --- | --- |\n| a | b |\n\n```go\nfunc main() {}\n```\n\n$E = mc^2$\n';
const record = (id: string, revision: number, body: string): Entry => ({
  kind: 'notes', id, revision, updatedAt: revision, data: {...newNote(), title: 'Technical', body},
});

test('keeps a sent mutation immutable across retry and advances its successor only after acknowledgement', async () => {
  const db = database();
  try {
    const id = randomUUID();
    const original = record(id, 1, technical);
    await db.pull({changes: [{sequence: 1, record: original}], cursor: 1, more: false});
    assert.equal((await db.get('notes', id))?.data.body, technical);
    await db.save({kind: 'notes', recordId: id, base: 1, data: record(id, 1, 'draft 1').data});
    const sent = (await db.next())!;
    await db.save({kind: 'notes', recordId: id, base: 1, data: record(id, 1, 'draft 2').data});
    assert.deepEqual(await db.next(), sent);
    assert.equal((await db.get('notes', id))?.data.body, 'draft 2');
    await db.acknowledge(sent.seq, {status: 'applied', record: record(id, 2, 'draft 1')}, sent.mutation.id);
    const successor = (await db.next())!;
    assert.notEqual(successor.mutation.id, sent.mutation.id);
    assert.equal(successor.mutation.base, 2);
    assert.equal((await db.notes({query: 'draft 2'})).length, 1);
    await db.acknowledge(successor.seq, {status: 'applied', record: record(id, 3, 'draft 2')}, successor.mutation.id);
    assert.equal(await db.pending(), 0);
  } finally {await db.close();}
});

test('preserves divergent content, rejects a stale resolution, and removes tombstones from offline search', async () => {
  const db = database();
  try {
    const id = randomUUID();
    const base = record(id, 1, 'initial');
    const rival = record(id, 2, 'web text');
    await db.pull({changes: [{sequence: 1, record: base}], cursor: 1, more: false});
    await db.save({kind: 'notes', recordId: id, base: 1, data: record(id, 1, 'mobile text').data});
    const sent = (await db.next())!;
    await db.acknowledge(sent.seq, {status: 'conflict', record: rival}, sent.mutation.id);
    assert.equal((await db.issues())[0]?.remote?.revision, 2);
    assert.equal((await db.get('notes', id))?.data.body, 'mobile text');
    const tombstone: Entry = {kind: 'notes', id, revision: 3, updatedAt: 3, deleted: true};
    await db.pull({changes: [{sequence: 3, record: tombstone}], cursor: 3, more: false});
    await assert.rejects(db.resolve(sent.seq, 'local', 2), /separate copy|changed again/);
    await db.resolve(sent.seq, 'copy', 3);
    assert.equal(await db.get('notes', id), null);
    assert.equal((await db.notes({query: 'mobile'})).length, 1);
    assert.equal((await db.notes({query: 'web'})).length, 0);
    const copy = (await db.next())!.mutation;
    assert.notEqual(copy.recordId, id);
    assert.equal(copy.base, 0);
  } finally {await db.close();}
});
