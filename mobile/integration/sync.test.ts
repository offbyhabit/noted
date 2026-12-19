import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {API, APIError} from '../src/api';
import {readEvents} from '../src/events';
import {newNote, type Feed, type Live, type Mutation, type MutationResult} from '../src/model';

const rawOrigin = process.env.NOTED_MOBILE_FIXTURE_ORIGIN;
if (!rawOrigin) throw new Error('Set NOTED_MOBILE_FIXTURE_ORIGIN to a disposable loopback backend.');
const url = new URL(rawOrigin);
assert.ok(url.protocol === 'https:' && ['localhost', '127.0.0.1'].includes(url.hostname), 'Integration tests require a loopback HTTPS fixture.');
const origin = url.origin;
const body = '# Shared technical note\r\n\r\n- [x] task\r\n  - nested\r\n\r\n| A | B |\r\n| --- | --- |\r\n| 1 | 2 |\r\n\r\n```go\r\nfunc main() {}\r\n```\r\n\r\n$E=mc^2$\r\n';

test('existing HTTPS backend accepts sessions, revision sync, conflicts, sharing, and account isolation', async () => {
  const anonymous = new API(origin, fetch);
  const id = randomUUID();
  const device = randomUUID();
  const check = await anonymous.check();
  assert.equal(check.registration, true);
  const credentials = {name: 'Mobile test', email: randomUUID() + '@example.test', password: 'Fixture only passphrase 4941!'};
  const webSession = await anonymous.signIn(credentials, true);
  const mobileSession = await anonymous.signIn(credentials);
  const web = new API(origin, fetch, webSession);
  const mobile = new API(origin, fetch, mobileSession);
  assert.equal(webSession.user.id, mobileSession.user.id);
  const otherSession = await anonymous.signIn({...credentials, email: randomUUID() + '@example.test'}, true);
  const other = new API(origin, fetch, otherSession);
  const note = {...newNote(), title: 'Shared technical note', body};
  const path = '/notes/' + id;
  const pull = (cursor: number) => mobile.get<Feed>('/sync?' + new URLSearchParams({device, cursor: String(cursor)}));
  const push = (mutation: Mutation) => mobile.write<MutationResult>('POST', '/sync', {device, mutation});
  const signal = AbortSignal.timeout(10_000);
  const stream = readEvents(mobile, '/sync/events', signal, (event, payload) => {
    assert.equal(event, 'change');
    assert.equal(payload, 'available');
    return false;
  });
  await stream;
  try {
    const created = await web.write<Live<'notes'>>('PUT', path, {base: 0, data: note});
    const first = await pull(0);
    assert.equal(first.changes[0]?.record.data && (first.changes[0]?.record as Live<'notes'>).data.body, body);
    assert.equal(created.revision, 1);
    const offlineData = {...note, body: body + '\nOffline change'};
    const offline: Mutation = {id: randomUUID(), kind: 'notes', recordId: id, base: 1, data: offlineData};
    const success = await push(offline);
    assert.equal(success.status, 'applied');
    assert.deepEqual(await push(offline), success);
    assert.equal((await web.get<Live<'notes'>>(path)).data.body, offlineData.body);

    const updated = await web.write<Live<'notes'>>('PUT', path, {base: 2, data: {...note, body: body + '\nWeb change'}});
    const conflict = await push({...offline, id: randomUUID(), base: 2});
    assert.equal(conflict.status, 'conflict');
    assert.equal(conflict.record.revision, updated.revision);
    assert.equal((await pull(first.cursor)).changes.at(-1)?.record.revision, updated.revision);
    assert.ok((await mobile.get<Live<'notes'>[]>(path + '/revisions')).length >= 3);
    assert.ok((await mobile.get<Live<'notes'>[]>('/search?q=technical')).some(row => row.id === id));
    await assert.rejects(other.get(path), (error: unknown) => error instanceof APIError && error.status === 404);
    const share = await mobile.write<{url: string; enabled: boolean}>('PUT', path + '/share', {mode: 'full', showUpdated: false});
    assert.equal(new URL(share.url).origin, origin);
    assert.equal(share.enabled, true);
    assert.ok((await web.get<string[]>('/notes/shared')).includes(id));
    assert.equal((await web.write<{enabled: boolean}>('DELETE', path + '/share')).enabled, false);
    const deleted = await push({...offline, id: randomUUID(), base: updated.revision, data: undefined, delete: true});
    assert.equal(deleted.record.deleted, true);
    assert.equal((await pull(first.cursor)).changes.at(-1)?.record.deleted, true);
    await mobile.write('POST', '/auth/logout');
    await assert.rejects(mobile.get('/auth/me'), (error: unknown) => error instanceof APIError && error.status === 401);
    assert.equal((await web.get<{id: string}>('/auth/me')).id, webSession.user.id);
  } finally {
    await Promise.allSettled([
      web.write('DELETE', '/account', {password: credentials.password}),
      other.write('DELETE', '/account', {password: credentials.password}),
    ]);
  }
});
