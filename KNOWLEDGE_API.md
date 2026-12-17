# Knowledge API

The API uses the same local retrieval and provider services as the workspace. Create credentials under **Settings → API tokens**. Copy the secret when it is first shown and store it in a secret manager. Pass it as `Authorization: Bearer <token>` over HTTPS. These endpoints use bearer authentication independently of workspace cookies. A browser integration on a different origin needs its own backend because noted. does not enable cross-origin API access.

## Permissions and source grants

| Permission | Access |
| --- | --- |
| `knowledge:read` | Read explicitly granted graphs and retrieve authorized note or node excerpts. Hybrid retrieval can query the account's approved embedding model. |
| `ai:chat` | Run stateless inference through an account-owned local provider. Contextual chat also requires `knowledge:read`. |

When creating a read token, select specific graphs, notebooks, or notes. The following sources form the token's maximum scope.

- Graph grants cover their nodes and active linked notes.
- Notebook grants cover current descendant notebooks and their active notes.
- Individual note grants cover the chosen active notes.

Omit `scope` to use those grants. Supply `scope.graphIds`, `scope.folderIds`, `scope.noteIds`, or `scope.tagId` to narrow a request. An explicitly selected resource outside the grants is unavailable. Removing, archiving, or moving a note can change whether it remains eligible. Tokens cannot read ordinary workspace routes, share settings, conversation history, provider credentials, or account data. To retrieve a graph ID, use the graph listing. A chat provider ID is available under **Settings → Local AI → Generation limits** for the saved provider.

## Endpoints

| Method and path | Result |
| --- | --- |
| `GET /api/v1/knowledge/graphs` | Metadata for explicitly granted graphs |
| `GET /api/v1/knowledge/graphs/{id}` | Current graph content and revision |
| `POST /api/v1/knowledge/search` | Native lexical results without graph expansion |
| `POST /api/v1/knowledge/retrieve` | Ranked excerpts with source revisions, scores, and optional relationship paths |
| `POST /api/v1/knowledge/context` | Structured context and the corresponding system and user messages |
| `POST /api/v1/ai/chat` | A JSON response or streamed chat response using a selected provider |

The knowledge request bodies accept `query` (up to 400 UTF-8 bytes), `scope`, and `config`. Useful configuration fields include `topK`, `contextTokens`, `mode`, `graphDepth`, and `relationshipTypes`. `contextTokens` limits a conservative UTF-8 byte estimate for serialized excerpts. Use the server's OpenAPI document at `/api/v1/openapi.yaml` for the complete request and response schemas and numeric bounds.

`/ai/chat` accepts `text`, `providerId`, optional `model`, `useKnowledge`, `scope`, `config`, and `stream`. Providers must be approved in the deployment and saved by the same account. With `stream: true`, clients receive SSE events named `preview`, `delta`, `done`, and `error`. The preview contains the actual role and content messages, each delta contains `text`, and done reports measured inference latency and any usage reported by the provider. Cancel by closing the connection. Chat does not save a conversation. Treat returned Markdown and retrieved content as untrusted data.

Each token permits 60 requests per minute. An ingress limit applies to authenticated and unauthenticated requests, with a ceiling of 240 per client address and 1,800 across the process per minute. Honor `Retry-After` on `429`. Other common responses are `401` for invalid, expired, or revoked tokens, `403` for an unavailable permission, `404` for a missing or ungranted source, `422` for invalid limits, and `503` or `504` for a capacity or timeout failure. The token list records recent use approximately every 30 seconds. Revocation invalidates subsequent requests and interrupts an open model stream on its next authorization check.

## cURL

Set `NOTED_URL` to your instance's HTTPS origin and supply `NOTED_TOKEN` through your usual secret management mechanism.

```sh
curl --fail-with-body --silent --show-error \
  -H "Authorization: Bearer $NOTED_TOKEN" \
  -H 'Content-Type: application/json' \
  --data '{"query":"PostgreSQL restore","config":{"topK":5,"contextTokens":1800,"relationshipTypes":["requires"]}}' \
  "$NOTED_URL/api/v1/knowledge/retrieve"
```

For streaming chat, set `NOTED_PROVIDER_ID` to an account-owned provider. The example uses `jq` to encode the selected ID.

```sh
jq -n --arg provider "$NOTED_PROVIDER_ID" '{providerId:$provider,text:"Summarize the restore procedure",useKnowledge:true,stream:true}' |
  curl --no-buffer --fail-with-body --silent --show-error \
    -H "Authorization: Bearer $NOTED_TOKEN" -H 'Content-Type: application/json' \
    --data-binary @- "$NOTED_URL/api/v1/ai/chat"
```

## Go

```go
package main

import (
    "context"
    "fmt"
    "io"
    "log"
    "net/http"
    "os"
    "strings"
    "time"
)

func main() {
    ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
    defer cancel()
    url := strings.TrimRight(os.Getenv("NOTED_URL"), "/") + "/api/v1/knowledge/context"
    body := strings.NewReader(`{"query":"PostgreSQL restore","config":{"topK":4}}`)
    req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, body)
    if err != nil {
        log.Fatal(err)
    }
    req.Header.Set("Authorization", "Bearer " + os.Getenv("NOTED_TOKEN"))
    req.Header.Set("Content-Type", "application/json")
    resp, err := http.DefaultClient.Do(req)
    if err != nil {
        log.Fatal(err)
    }
    defer resp.Body.Close()
    if resp.StatusCode != http.StatusOK {
        log.Fatal(fmt.Errorf("noted returned %s", resp.Status))
    }
    if _, err := io.Copy(os.Stdout, resp.Body); err != nil {
        log.Fatal(err)
    }
}
```

## JavaScript

This example runs in a server-side JavaScript environment.

```js
const origin = process.env.NOTED_URL.replace(/\/$/, '')
const response = await fetch(origin + '/api/v1/knowledge/search', {
  method: 'POST',
  signal: AbortSignal.timeout(15000),
  headers: {
    Authorization: `Bearer ${process.env.NOTED_TOKEN}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({ query: 'PostgreSQL restore', config: { topK: 5 } }),
})
if (!response.ok) throw new Error(`noted returned HTTP ${response.status}`)
const { sources, diagnostics } = await response.json()
console.log(sources.map(({ title, id, revision }) => ({ title, id, revision })))
console.log(diagnostics.durationMs)
```
