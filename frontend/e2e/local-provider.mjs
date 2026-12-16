import { createServer } from 'node:http'

// Deterministic protocol fixture for provider, indexing, and streaming browser checks.
const server = createServer(async (request, response) => {
  response.setHeader('Content-Type', 'application/json')
  if (request.method === 'GET' && request.url === '/v1/models') {
    response.end(JSON.stringify({ data: [{ id: 'fixture-chat' }, { id: 'fixture-other' }, { id: 'fixture-embedding' }] }))
    return
  }
  if (request.method === 'POST' && request.url === '/v1/chat/completions') {
    const parts = []
    for await (const part of request) parts.push(part)
    const { messages, model } = JSON.parse(Buffer.concat(parts).toString('utf8'))
    if (!['fixture-chat', 'fixture-other'].includes(model)) { response.writeHead(422).end('{}'); return }
    response.setHeader('Content-Type', 'text/event-stream')
    const send = text => response.write('data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content: text } }] }) + '\n\n')
    if (messages.at(-1).content.includes('slow cancellation')) {
      send('Partial reply before cancellation.')
      response.on('close', () => response.end())
      return
    }
    const fence = String.fromCharCode(96).repeat(3)
    send('## Recovery checklist\n\n')
    await new Promise(resolve => setTimeout(resolve, 75))
    send(`| Model | Status |\n| --- | --- |\n| ${model} | Ready |\n\n`)
    send(fence + 'go\npackage recovery\n' + fence + '\n')
    response.end('data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":80,"completion_tokens":42}}\n\ndata: [DONE]\n\n')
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
