// A stand-in for the model API in the proxy tapes: prints what actually arrived, answers like
// the API would. Listens on 127.0.0.1:9999 only. A request with "stream": true gets its answer
// as server-sent events, a few characters at a time, and the answer repeats the first
// placeholder it was sent, the way a model that saw one would (reversible.tape).
import { createServer } from 'node:http'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

createServer((req, res) => {
  let body = ''
  req.on('data', (c) => (body += c))
  req.on('end', async () => {
    let text = body
    let stream = false
    try {
      const j = JSON.parse(body)
      stream = j.stream === true
      text = j.messages.map((m) => m.content).join('\n')
    } catch {}
    process.stdout.write(`\x1b[2mthe API received:\x1b[0m ${text}\n`)
    if (!stream) {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ type: 'message', role: 'assistant', content: [{ type: 'text', text: 'ok' }] }))
      return
    }
    const token = /⟨cx:\d+⟩/.exec(text)?.[0] ?? 'the key'
    const answer = `Put it in .env as OPENAI_API_KEY=${token} and restart.`
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    send('message_start', { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', content: [], model: 'claude-sonnet' } })
    send('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
    // Small pieces, so a placeholder arrives split across events.
    for (let i = 0; i < answer.length; i += 5) {
      send('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: answer.slice(i, i + 5) } })
      await sleep(60)
    }
    send('content_block_stop', { type: 'content_block_stop', index: 0 })
    send('message_stop', { type: 'message_stop' })
    res.end()
  })
}).listen(9999, '127.0.0.1')
