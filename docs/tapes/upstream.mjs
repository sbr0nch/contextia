// A stand-in for the model API in the proxy tape: prints what actually arrived, answers
// like the API would. Listens on 127.0.0.1:9999 only.
import { createServer } from 'node:http'

createServer((req, res) => {
  let body = ''
  req.on('data', (c) => (body += c))
  req.on('end', () => {
    let text = body
    try {
      text = JSON.parse(body).messages.map((m) => m.content).join('\n')
    } catch {}
    process.stdout.write(`\x1b[2mthe API received:\x1b[0m ${text}\n`)
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ type: 'message', role: 'assistant', content: [{ type: 'text', text: 'ok' }] }))
  })
}).listen(9999, '127.0.0.1')
