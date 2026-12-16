import { readFileSync } from 'node:fs'
import { createServer as openHTTP } from 'node:http'
import { createServer as openTLS } from 'node:tls'

// Loopback-only test relay. The capture endpoint exposes only synthetic mail
// submitted to this disposable browser test process.
const messages = new Map()
const relay = openTLS({
  key: readFileSync(process.env.NOTED_E2E_RELAY_KEY), cert: readFileSync(process.env.NOTED_E2E_RELAY_CERT), minVersion: 'TLSv1.2',
}, socket => {
  let buffer = ''
  let body = ''
  let recipient = ''
  let reading = false
  socket.setEncoding('utf8')
  socket.setTimeout(10_000, () => socket.destroy())
  socket.write('220 noted test relay\r\n')
  socket.on('error', () => {})
  socket.on('data', data => {
    buffer += data
    if (buffer.length + body.length > 16_384) { socket.destroy(); return }
    while (buffer.includes('\r\n')) {
      const index = buffer.indexOf('\r\n')
      const line = buffer.slice(0, index)
      buffer = buffer.slice(index + 2)
      if (reading) {
        if (line !== '.') { body += line + '\n'; continue }
        const matched = /Your password reset code is ([0-9]{8})\./.exec(body)
        if (matched && recipient.endsWith('@noted.test')) messages.set(recipient, matched[1])
        reading = false; body = ''
        socket.write('250 accepted\r\n')
      } else if (line.startsWith('EHLO ') || line.startsWith('MAIL FROM:')) socket.write('250 OK\r\n')
      else if (line.startsWith('RCPT TO:')) {
        recipient = /^RCPT TO:<([^>]+)>$/.exec(line)?.[1] || ''
        socket.write(recipient.endsWith('@noted.test') ? '250 OK\r\n' : '550 test addresses only\r\n')
      } else if (line === 'DATA') { reading = true; body = ''; socket.write('354 Send data\r\n') }
      else if (line === 'QUIT') socket.end('221 Finished\r\n')
      else socket.write('500 unsupported\r\n')
    }
  })
})
relay.listen(4185, '127.0.0.1')

openHTTP((request, response) => {
  const url = new URL(request.url, 'http://127.0.0.1')
  const code = messages.get(url.searchParams.get('email'))
  response.writeHead(url.pathname === '/code' && code ? 200 : 404, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  response.end(JSON.stringify({ code }))
}).listen(4186, '127.0.0.1')
