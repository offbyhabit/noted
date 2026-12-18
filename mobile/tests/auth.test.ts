import assert from 'node:assert/strict';
import test from 'node:test';
import {API, APIError, readSession, serverOrigin, sessionCookie, type Session} from '../src/api';

const origin = 'https://noted.example.test';
const token = 'a'.repeat(43);
const user = {id: 'account-id', name: 'Fixture', email: 'fixture@example.test'};
const cookie = '__Host-noted=' + token + '; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax';

test('validates origin and rejects ambiguous or insecure server addresses', () => {
  assert.equal(serverOrigin(' Noted.Example.Test/ '), origin);
  assert.equal(serverOrigin('https://notes.test:444/'), 'https://notes.test:444');
  for (const input of ['', 'http://notes.test', 'https://user:pw@notes.test', 'https://notes.test/workspace',
    'https://notes.test/?malicious=1', 'https://notes.test/#route', 'notes.test\\other.test']) {
    assert.throws(() => serverOrigin(input));
  }
});

test('accepts only the server-issued secure host cookie with a bounded lifetime', () => {
  assert.deepEqual(sessionCookie(new Headers({'Set-Cookie': cookie}), 100), {token, expiresAt: 2_592_000_100});
  for (const bad of [cookie.replace('Secure;', ''), cookie.replace('HttpOnly;', ''), cookie + '; Domain=other.test',
    cookie.replace('Path=/', 'Path=/api'), cookie.replace('2592000', '0')]) {
    assert.throws(() => sessionCookie(new Headers({'Set-Cookie': bad})));
  }
  assert.equal(readSession(JSON.stringify({origin, token, user, expiresAt: Date.now() - 1})), null);
});

test('uses existing login and explicitly binds credentials to the selected server and account', async () => {
  const api = new API(origin, async (url, options) => {
    assert.equal(url, origin + '/api/v1/auth/login');
    const headers = new Headers(options?.headers);
    assert.equal(headers.get('cookie'), null);
    assert.equal(headers.get('x-noted-request'), '1');
    assert.equal(options?.credentials, 'omit');
    assert.equal(options?.redirect, 'manual');
    return Response.json(user, {headers: {'Set-Cookie': cookie}});
  });
  const session = await api.signIn({email: user.email, password: 'fixture test passphrase'});
  assert.equal(session.token, token);
  assert.throws(() => new API('https://other.example.test', fetch, session), /different server/);
  const authenticated = new API(origin, async (url, options) => {
    const headers = new Headers(options?.headers);
    assert.equal(url, origin + '/api/v1/auth/me');
    assert.equal(headers.get('cookie'), '__Host-noted=' + token);
    assert.equal(headers.get('x-noted-account'), user.id);
    return Response.json(user);
  }, session);
  assert.deepEqual(await authenticated.get('/auth/me'), user);
});

test('rejects a redirect and propagates unauthorized status', async () => {
  const session: Session = {origin, token, user, expiresAt: Date.now() + 10000};
  const redirect = new API(origin, async () => Response.redirect('https://other.test'), session);
  await assert.rejects(redirect.get('/auth/me'), /redirected/);
  const denied = new API(origin, async () => Response.json({error: 'Sign in again.'}, {status: 401}), session);
  await assert.rejects(denied.get('/auth/me'), (error: unknown) => error instanceof APIError && error.status === 401);
});
