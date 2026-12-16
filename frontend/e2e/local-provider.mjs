import { createServer } from 'node:http'

// Deterministic discovery fixture for the authenticated settings browser test.
const server = createServer((request, response) => {
  if (request.method !== 'GET' || request.url !== '/v1/models') {
    response.writeHead(404).end()
    return
  }
  response.writeHead(200, { 'Content-Type': 'application/json' })
  response.end(JSON.stringify({ data: [{ id: 'fixture-chat' }, { id: 'fixture-embedding' }] }))
})
server.listen(4184, '127.0.0.1')
