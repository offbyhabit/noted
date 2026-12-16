import { createServer } from 'node:http'

// Deterministic protocol fixture for the authenticated provider and indexing browser checks.
const server = createServer(async (request, response) => {
  response.setHeader('Content-Type', 'application/json')
  if (request.method === 'GET' && request.url === '/v1/models') {
    response.end(JSON.stringify({ data: [{ id: 'fixture-chat' }, { id: 'fixture-embedding' }] }))
    return
  }
  if (request.method === 'POST' && request.url === '/v1/embeddings') {
    const parts = []
    for await (const part of request) parts.push(part)
    const { input } = JSON.parse(Buffer.concat(parts).toString('utf8'))
    response.end(JSON.stringify({ data: input.map((_, index) => ({ index, embedding: [1, .5, .25] })) }))
    return
  }
  response.writeHead(404).end('{}')
})
server.listen(4184, '127.0.0.1')
