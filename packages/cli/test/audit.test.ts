import { describe, it, expect, afterEach } from 'vitest'
import { request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { auditLines, createProxyServer, proxyEvents, type AuditEvent } from '../src/proxy.js'
import { detect } from '@sbr0nch/contextia-engine'

// --events-file: what a SIEM receives. Counts, where, which detector, what was done; the value
// never, whatever a caller hands over.
const KEY = 'AKIA' + 'IOSFODNN7EXAMPLE'
const WHO = { version: '9.9.9', host: 'laptop-7', user: 'dev' }

const open: Server[] = []
afterEach(async () => {
  await Promise.all(open.splice(0).map((s) => new Promise<void>((r) => s.close(() => r()))))
})

function post(port: number, path: string, body: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, method: 'POST', path, headers: { host: `127.0.0.1:${port}`, 'content-type': 'application/json' } }, (res) => {
      res.resume()
      res.on('end', () => resolve(res.statusCode ?? 0))
    })
    req.on('error', reject)
    req.end(body)
  })
}

describe('audit lines', () => {
  it('writes one JSON object per line, with these fields and no others', () => {
    const text = auditLines(
      [
        { ts: '2026-12-08T10:00:00.000Z', source: 'browser', site: 'chatgpt.com', detector: 'aws_access_key_id', action: 'redact', count: 2 },
        { ts: '2026-12-08T10:00:01.000Z', source: 'proxy', site: 'api.anthropic.com', detector: 'github_token', action: 'block', count: 1 },
      ],
      WHO,
    )
    const lines = text.split('\n')
    expect(lines).toHaveLength(3)
    expect(lines[2]).toBe('')
    expect(JSON.parse(lines[0]!)).toEqual({
      ts: '2026-12-08T10:00:00.000Z', product: 'contextia', version: '9.9.9', source: 'browser',
      host: 'laptop-7', user: 'dev', site: 'chatgpt.com', detector: 'aws_access_key_id', action: 'redact', count: 2,
    })
    expect(JSON.parse(lines[1]!).source).toBe('proxy')
  })

  it('cannot carry a value, even one attached to the event', () => {
    const sneaky = { ts: 't', source: 'proxy', site: 's', detector: 'd', action: 'warn', count: 1, match: KEY } as AuditEvent
    expect(auditLines([sneaky], WHO)).not.toContain(KEY)
  })

  it('counts the proxy’s catches per detector, with the action its mode takes', () => {
    const findings = detect(`${KEY} and ${KEY.replace('EXAMPLE', 'EXAMPLF')}`)
    for (const [mode, action] of [['warn', 'warn'], ['redact', 'redact'], ['block', 'block']] as const) {
      expect(proxyEvents(findings, 'api.openai.com', mode, 'T')).toEqual([
        { ts: 'T', source: 'proxy', site: 'api.openai.com', detector: 'aws_access_key_id', action, count: 2 },
      ])
    }
  })
})

describe('the proxy reports its catches and the browser’s', () => {
  it('hands both to onEvents', async () => {
    const got: AuditEvent[] = []
    const s = createProxyServer({ port: 0, mode: 'block', onEvents: (e) => got.push(...e) })
    open.push(s)
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()))
    const port = (s.address() as AddressInfo).port

    const batch = { events: [{ ts: '2026-12-08T10:00:00.000Z', site: 'claude.ai', detector: 'github_token', action: 'leaked', count: 1 }] }
    expect(await post(port, '/__contextia/events', JSON.stringify(batch))).toBe(204)
    // block mode answers before anything is forwarded: no request leaves this machine
    const body = { model: 'm', messages: [{ role: 'user', content: `deploy with ${KEY}` }] }
    expect(await post(port, '/v1/messages', JSON.stringify(body))).toBe(403)

    expect(got).toEqual([
      { ts: '2026-12-08T10:00:00.000Z', site: 'claude.ai', detector: 'github_token', action: 'leaked', count: 1, source: 'browser' },
      { ts: expect.any(String), source: 'proxy', site: 'api.anthropic.com', detector: 'aws_access_key_id', action: 'block', count: 1 },
    ])
    expect(JSON.stringify(got)).not.toContain(KEY)
  })
})
