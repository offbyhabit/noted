import { newNote, type Live, type MindMap } from './model'

const date = (day: number) => Date.UTC(2026, 11, day, 12)
export const sampleFolders: Live<'folders'>[] = [
  { kind: 'folders', id: 'engineering', revision: 1, updatedAt: date(9), data: { name: 'Engineering', parentId: '' } },
  { kind: 'folders', id: 'research', revision: 1, updatedAt: date(6), data: { name: 'Research', parentId: '' } },
  { kind: 'folders', id: 'personal', revision: 1, updatedAt: date(2), data: { name: 'Personal projects', parentId: '' } },
]
export const sampleTags: Live<'tags'>[] = [
  { kind: 'tags', id: 'architecture', revision: 1, updatedAt: date(9), data: { name: 'Architecture' } },
  { kind: 'tags', id: 'infra', revision: 1, updatedAt: date(8), data: { name: 'Infrastructure' } },
  { kind: 'tags', id: 'reading', revision: 1, updatedAt: date(6), data: { name: 'Reading' } },
]

export const samples: Live<'notes'>[] = [
  { id: 'caching', kind: 'notes', revision: 1, updatedAt: date(9), data: {
    ...newNote('API caching strategy', `Cache public reads at the edge. Keep authenticated requests uncached so private data stays out of shared caches.

## Cache policy

- **Public endpoints** · cache for five minutes at the edge.
- **Authenticated routes** · send \`Cache-Control: no-store\`.
- **Writes** · invalidate the affected resource after commit.

\`\`\`http
Cache-Control: public, max-age=0, s-maxage=300
ETag: "resources-v4"
\`\`\`

See [[Service architecture]] for the request path.`, 'engineering'),
    favorite: true, tagIds: ['architecture', 'infra'],
  } },
  { id: 'architecture-note', kind: 'notes', revision: 1, updatedAt: date(8), data: {
    ...newNote('Service architecture', '## Request path\n\n1. The edge proxy terminates TLS.\n2. The API verifies the session and routes the request.\n3. PostgreSQL stores the records. A background worker processes the queue.\n\nReview [[API caching strategy]] before changing the proxy.', 'engineering'),
    tagIds: ['architecture'],
  } },
  { id: 'release', kind: 'notes', revision: 1, updatedAt: date(8), data: {
    ...newNote('Release checklist', '## Production rollout\n\n- [x] Run database migrations in staging\n- [x] Verify the readiness endpoint\n- [ ] Review error rates after the release\n- [ ] Record the deployed image tag\n\nSee [[Service architecture]].', 'engineering'),
    tagIds: ['infra'],
  } },
  { id: 'research-note', kind: 'notes', revision: 1, updatedAt: date(6), data: {
    ...newNote('Local-first research', '## Reading notes\n\nCompare append-only logs and snapshots for offline applications.\n\n| Approach | Trade-off |\n| --- | --- |\n| Operation log | Fine-grained merging |\n| Snapshots | Simpler recovery |\n\n**Next:** measure startup time with a month of edits.', 'research'),
    tagIds: ['reading'],
  } },
  { id: 'home', kind: 'notes', revision: 1, updatedAt: date(5), data: newNote('Home lab inventory', '## Services\n\n- Reverse proxy and DNS\n- Nightly backups to a second disk\n- A test instance for verifying upgrades\n\nRecord the current versions before patching.', 'personal') },
  { id: 'decisions', kind: 'notes', revision: 1, updatedAt: date(2), data: newNote('Decision log', '## Keep the deployment simple\n\nUse one service image and a separate data volume. Version the image tags so rollbacks point to an exact release.\n\nRevisit this after the next load test.', 'personal') },
]

export const sampleMap: MindMap = {
  title: 'Service architecture',
  nodes: [
    { id: 'system', x: 0, y: 110, label: 'Service architecture', color: 'blue', noteId: 'architecture-note' },
    { id: 'edge', x: 230, y: 12, label: 'Edge proxy', color: 'rose', noteId: 'caching' },
    { id: 'api', x: 230, y: 110, label: 'Application API', color: 'slate', noteId: '' },
    { id: 'worker', x: 230, y: 208, label: 'Background worker', color: 'sand', noteId: '' },
    { id: 'database', x: 460, y: 110, label: 'PostgreSQL', color: 'mint', noteId: '' },
  ],
  edges: [
    { id: 'edge-link', source: 'system', target: 'edge' },
    { id: 'api-link', source: 'system', target: 'api' },
    { id: 'worker-link', source: 'system', target: 'worker' },
    { id: 'database-link', source: 'api', target: 'database' },
    { id: 'jobs-link', source: 'worker', target: 'database' },
  ],
}
