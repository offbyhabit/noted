export type User = {id: string; name: string; email: string};
export type Capabilities = {registration: boolean; knowledgeGraphs: boolean; passwordRecovery?: boolean};
export type Session = {origin: string; user: User; token: string; expiresAt: number; capabilities?: Capabilities};
export type Transport = (url: string, init?: RequestInit) => Promise<Response>;

const validToken = /^[A-Za-z0-9_-]{43}$/;
const maxSessionAge = 30 * 24 * 60 * 60;

export class APIError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = 'APIError';
  }
}

export function serverOrigin(input: string): string {
  const value = input.trim();
  if (!value || /[\\\s]/.test(value)) throw new Error('Enter an HTTPS server address.');
  let url: URL;
  try {
    url = new URL(value.includes('://') ? value : 'https://' + value);
  } catch {
    throw new Error('Enter a valid HTTPS server address.');
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('Use the HTTPS origin, for example https://noted.example.com.');
  }
  return url.origin;
}

export function sessionCookie(headers: Headers, now = Date.now()): {token: string; expiresAt: number} {
  const header = headers.get('set-cookie') ?? '';
  const part = header.split(/,(?=\s*[\w-]+=)/).find(item => item.trim().startsWith('__Host-noted='));
  const [cookie, ...attributes] = part?.trim().split(';') ?? [];
  const flags = attributes.map(attr => attr.trim().toLowerCase());
  const token = cookie?.slice('__Host-noted='.length) ?? '';
  const age = Number(flags.find(flag => flag.startsWith('max-age='))?.slice(8));
  if (!validToken.test(token) || !flags.includes('secure') || !flags.includes('httponly') ||
      !flags.includes('path=/') || flags.some(flag => flag.startsWith('domain=')) ||
      !Number.isFinite(age) || age <= 0) {
    throw new Error('The server did not issue a secure noted. session.');
  }
  return {token, expiresAt: now + Math.min(maxSessionAge, age) * 1000};
}

export function readSession(raw: string | null): Session | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Session;
    if (value.origin !== serverOrigin(value.origin) || !validToken.test(value.token) ||
        !Number.isFinite(value.expiresAt) || value.expiresAt <= Date.now() ||
        !value.user?.id || !value.user?.email || typeof value.user.name !== 'string') return null;
    return value;
  } catch {
    return null;
  }
}

export class API {
  readonly origin: string;

  constructor(origin: string, private readonly transport: Transport, private readonly session?: Session) {
    this.origin = serverOrigin(origin);
    if (session && (session.origin !== this.origin || !validToken.test(session.token))) {
      throw new Error('This session belongs to a different server.');
    }
  }

  async response(path: string, options: RequestInit = {}, streaming = false): Promise<Response> {
    if (!path.startsWith('/api/v1/') && path !== '/readyz') throw new Error('Invalid noted. API path.');
    const url = new URL(path, this.origin);
    if (url.origin !== this.origin) throw new Error('Invalid noted. API origin.');
    const headers = new Headers(options.headers);
    headers.set('Accept', streaming ? 'text/event-stream' : 'application/json');
    headers.set('Origin', this.origin);
    headers.set('X-Noted-Request', '1');
    headers.delete('Authorization');
    headers.delete('Cookie');
    if (options.body) headers.set('Content-Type', 'application/json');
    if (this.session) {
      headers.set('Cookie', '__Host-noted=' + this.session.token);
      headers.set('X-Noted-Account', this.session.user.id);
    }
    const timeout = new AbortController();
    const abort = () => timeout.abort();
    const timer = setTimeout(abort, 12_000);
    options.signal?.addEventListener('abort', abort, {once: true});
    if (options.signal?.aborted) abort();
    let response: Response;
    try {
      response = await this.transport(url.href, {...options, headers, redirect: 'manual', credentials: 'omit', signal: timeout.signal});
      if (response.status >= 300 && response.status < 400) {
        throw new Error('The server redirected the request. Enter its final HTTPS address.');
      }
      if (!response.ok) {
        const details = await response.json().catch(() => null) as {error?: string} | null;
        throw new APIError(response.status, details?.error || 'The server could not complete the request.');
      }
    } catch (error) {
      options.signal?.removeEventListener('abort', abort);
      throw error;
    } finally {
      clearTimeout(timer);
      if (!streaming) options.signal?.removeEventListener('abort', abort);
    }
    return response;
  }

  async get<T>(route: string, signal?: AbortSignal): Promise<T> {
    return (await this.response('/api/v1' + route, {signal})).json() as Promise<T>;
  }

  async write<T>(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', route: string, data?: unknown, signal?: AbortSignal) {
    const response = await this.response('/api/v1' + route, {method, signal, body: data === undefined ? undefined : JSON.stringify(data)});
    return response.status === 204 ? undefined as T : await response.json() as T;
  }

  async check() {
    const ready = await this.response('/readyz');
    const status = await ready.json() as {ok?: boolean};
    const caps = await this.get<Capabilities>('/auth/config');
    if (status.ok !== true || typeof caps.registration !== 'boolean' || typeof caps.knowledgeGraphs !== 'boolean') {
      throw new Error('This address did not respond as a compatible noted. server.');
    }
    return caps;
  }

  async signIn(input: {email: string; password: string; name?: string}, register = false): Promise<Session> {
    const response = await this.response('/api/v1/auth/' + (register ? 'register' : 'login'), {
      method: 'POST',
      body: JSON.stringify(input),
    });
    const user = await response.json() as User;
    if (!user.id || typeof user.name !== 'string' || typeof user.email !== 'string') {
      throw new Error('The server returned an invalid account.');
    }
    return {origin: this.origin, user, ...sessionCookie(response.headers)};
  }
}
