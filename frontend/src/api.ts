export class ApiError extends Error {
  constructor(public status: number, message: string, public code = '') { super(message) }
}
export async function api<T>(path: string, options: { method?: string; body?: unknown; account?: string; signal?: AbortSignal } = {}): Promise<T> {
  const { method = 'GET', body, account, signal } = options
  const headers = new Headers({ 'X-Noted-Request': '1' })
  if (account) headers.set('X-Noted-Account', account)
  if (body !== undefined) headers.set('Content-Type', 'application/json')
  const response = await fetch('/api/v1' + path, { method, headers, signal, credentials: 'same-origin', body: body === undefined ? undefined : JSON.stringify(body) })
  if (!response.ok) {
    const error = await response.json().catch(() => ({}))
    throw new ApiError(response.status, error.error ?? 'The server could not complete the request.', typeof error.code === 'string' ? error.code : '')
  }
  return response.status === 204 ? undefined as T : response.json()
}
