# Backend compatibility

The native app uses the existing Go API at the verified production HTTPS origin by default, with a user-selectable self-hosted origin. It requires a valid certificate trusted by the device. There is no additional backend, database service, or browser wrapper.

| Operation | Existing contract |
| --- | --- |
| Connection | `GET /readyz` and `GET /api/v1/auth/config` |
| Authentication | `POST /auth/login`, optional `POST /auth/register`, `GET /auth/me`, `POST /auth/logout`, `GET /sessions`, `DELETE /sessions/{id}` |
| Notes and folders | `GET /notes`, `GET /folders`, `GET /tags`, `GET /search`, `GET /notes/{id}/revisions` |
| Offline writes | `POST /sync` with a persistent device UUID, unique mutation UUID, entity revision, and original payload |
| Reconciliation | `GET /sync?device=…&cursor=…` with ordered pages and deletion tombstones. `POST /sync` returns the server version on conflict. |
| Workspace resources | `mindmaps`, `knowledgegraphs`, and `settings/appearance` through the existing resource and sync endpoints |
| Sharing | `/notes/shared`, `/notes/{id}/share`, and existing server-generated public URLs |
| Model capabilities | `/auth/config`, `/local-ai/config`, and the authenticated provider inventory |
| Local inference | Existing conversations, streaming turns, retrieval, and context endpoints |

All relative API paths above are under `/api/v1`. The source contract is [OpenAPI](../internal/server/openapi.yaml).

Mobile authentication uses the signed-in browser session contract through a native transport configured without a native cookie jar. The app reads the issued `__Host-noted` cookie, stores its opaque value through SecureStore, and attaches it explicitly to the selected origin. It refuses redirects. Writes carry the existing origin and request header, and authenticated requests carry the expected server account ID. Browser cookie attributes, access controls, and API-token permissions remain in force.

PostgreSQL remains authoritative. SQLCipher cache partitions are derived from the selected origin and server user ID. Their keys are kept in SecureStore and their contents remain encrypted when the user signs out. A queued mutation retains its UUID and complete payload across retries. A conflict keeps both local and remote data until the user decides how to proceed. Feature discovery uses the connected server's configuration and authenticated capabilities.

The desktop stores Markdown verbatim and renders it with GFM and remark math. Mobile uses the same parser families and displays the resulting document with native components.


Foreground synchronization uses the account-scoped SSE change feed, reconnection, and app resume. The background worker registers when writable mutations are pending and unregisters after the queue drains. Android and iOS control execution time. SecureStore must be available to open the encrypted workspace.

The mobile client uses fixed-duration Go sessions and verifies them on resume. A password change rotates the current session through the existing cookie contract. When the server expires or revokes a session, the user must authenticate again. Registration, recovery, graph support, and local inference are discovered from the connected server.
